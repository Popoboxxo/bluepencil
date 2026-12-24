/**
 * Options page logic (#34, FR-6.37).
 *
 * The page edits one stored config: hub connections, the profiles that use them, and what happens to
 * single sites. It is the only writer of that config. Validation and every rule about sites and
 * connections live in `profiles.ts` and `settings.ts`, the modules the service worker also uses, so
 * the page cannot save a value the worker would later reject.
 *
 * Two copies of this page can be open. Each save therefore starts from a fresh read and changes only
 * the edited object (`updateConfig`), so an older copy cannot undo what a newer one decided.
 */
import { insecureEndpointRefusal, probeConnection } from "./connection";
import { configuredCredential, type CredentialMode } from "./credential";
import { badgeFor, PENDING_KEY } from "./pending";
import {
  decideSave,
  hubOriginPattern,
  permissionState,
  type PermissionState,
  type SaveDecision,
} from "./permissions";
import {
  assignOrigin,
  changeEndpoint,
  CONFIG_KEY,
  configFrom,
  deleteConnection,
  endpointKey,
  parseSiteOrigin,
  resolveOrigin,
  switchOff,
  switchOn,
  wakeConnection,
  wakeReferenced,
  type ExtensionConfig,
  type HubConnection,
  type Profile,
} from "./profiles";
import { normaliseOrigin } from "../../src/core/origin";
import { DEFAULT_SETTINGS, expiryOfToken, normalizeSettings, type ExtensionSettings } from "./settings";
import { describeShortcut, type AssignedCommand } from "./shortcut";

/** The part of a `chrome.storage` area this page uses. */
export interface StorageArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

declare const chrome: {
  storage: { local: StorageArea; session: StorageArea };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
    request(permissions: { origins: string[] }): Promise<boolean>;
    remove(permissions: { origins: string[] }): Promise<boolean>;
  };
  commands: {
    getAll(): Promise<AssignedCommand[]>;
  };
};

/** The settings of 0.19 and older: read until a v2 config is stored, never written. */
const SETTINGS_KEY = "bluepencil:settings";

/** The save in progress. Two quick clicks would otherwise both read before either has written. */
let lastUpdate: Promise<unknown> = Promise.resolve();

/**
 * Applies one change to what is stored now, not to what this page showed when it was opened.
 *
 * A change that throws stores nothing. A connection some profile uses is never stored as dormant.
 */
export function updateConfig(
  area: StorageArea,
  change: (config: ExtensionConfig) => ExtensionConfig,
): Promise<ExtensionConfig> {
  const update = lastUpdate.then(async () => {
    const current = configFrom(await area.get([CONFIG_KEY, SETTINGS_KEY]));
    const next = wakeReferenced(change(current));
    await area.set({ [CONFIG_KEY]: next });
    return next;
  });
  lastUpdate = update.catch(() => undefined);
  return update;
}

/**
 * The host permission to give back once `removedEndpoint` is gone, or `null` while another connection
 * needs it. A Chrome pattern has no port, so two hubs on one host share one grant.
 */
export function grantToRemove(after: ExtensionConfig, removedEndpoint: string): string | null {
  const pattern = hubOriginPattern(removedEndpoint);
  const needed = after.connections.some((entry) => hubOriginPattern(entry.endpoint) === pattern);
  return needed ? null : pattern;
}

/**
 * The seams the save flow needs, injected so the gesture rule is testable without a browser.
 *
 * `request` is the critical one: `chrome.permissions.request` only answers while the click that
 * started the save still holds the user gesture, so it is called **synchronously** from the submit
 * handler — before any `await`. Everything else (persisting, remembering a refusal) may resolve
 * later.
 */
export interface SaveGesturePorts {
  request(pattern: string): Promise<boolean>;
  persist(): Promise<void>;
  onDenied?(pattern: string): void;
}

/**
 * Runs one save, with the host-permission request still in the click context.
 *
 * The order is the contract (AC-B19): decide first (a local store never asks, an unusable URL is
 * rejected before Chrome sees anything), then — for an `unknown` hub origin — hand the pattern to
 * `request` *before returning this function's promise*, so the browser still associates it with the
 * click. Only a granted answer persists; a refusal is reported as `permission_denied` and writes
 * nothing.
 */
export function saveInGesture(
  input: { store: string; endpoint: string; permission: PermissionState },
  ports: SaveGesturePorts,
): Promise<SaveDecision> {
  const decision = decideSave(input);
  if (!decision.ok) return Promise.resolve(decision);

  if (decision.requestOrigin === null) {
    return ports.persist().then(() => decision);
  }

  const pattern = decision.requestOrigin;
  // No `await` above this line: the call below has to happen inside the submit handler's gesture.
  const granted = ports.request(pattern);
  return granted.then((ok) => {
    if (!ok) {
      ports.onDenied?.(pattern);
      // Reuse `decideSave` for the refusal so the message (and its chrome://extensions pointer) has
      // exactly one source. A "denied" permission can never produce an ok decision.
      const refused = decideSave({ ...input, permission: "denied" });
      if (refused.ok) throw new Error("a refused permission must not produce a save decision");
      return refused;
    }
    return ports.persist().then(() => decision);
  });
}

/** One-click suggestion of today's round label (issue #135 decision #4), freely editable. */
export function todayLabel(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * The save-time refusal for a cleartext endpoint, or `null` when the save may run.
 *
 * A thin adapter over `insecureEndpointRefusal`: the rule itself lives in `connection.ts`, so the
 * save and the probe cannot disagree, and this gives the refusal the named code the spec records
 * (`insecure_endpoint`, AC-B60) in the same shape a `SaveDecision` uses. `save_` renders the message
 * and returns before it asks for a permission or writes anything.
 */
export function insecureSaveRefusal(input: {
  endpoint: string;
  auth: CredentialMode;
  allowInsecure?: boolean;
}):
  | { ok: false; code: "insecure_endpoint"; message: string }
  | null {
  const message = insecureEndpointRefusal(input);
  return message === null ? null : { ok: false, code: "insecure_endpoint", message };
}

/**
 * What this options session has learned about each origin.
 *
 * `contains` is the only truth for a grant. Chrome has no "denied" state, so a `request` that
 * answered `false` is remembered for this page's lifetime — deliberately not persisted: the next
 * browser session may ask again. A grant is also cached, so a later save does not need to ask (and
 * a fresh grant in `chrome://extensions` is picked up by the refresh in `load()`/after a save).
 */
const observedGrants = new Set<string>();
const deniedPatterns: string[] = [];

async function containsPattern(pattern: string): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [pattern] });
  } catch {
    // A pattern Chrome rejects is not a grant; "unknown" is the honest answer in that case too.
    return false;
  }
}

/** The permission state for an endpoint, from the cached `contains` answer and this session's refusals. */
function permissionFor(endpoint: string): PermissionState {
  const pattern = hubOriginPattern(endpoint);
  if (pattern === null) return "unknown";
  return permissionState({
    contains: observedGrants.has(pattern),
    pattern,
    deniedPatterns,
  });
}

/** Refreshes the cached `contains` answer for an endpoint; a failed probe leaves the state unknown. */
async function observePermission(endpoint: string): Promise<void> {
  const pattern = hubOriginPattern(endpoint);
  if (pattern === null) return;
  if (await containsPattern(pattern)) observedGrants.add(pattern);
  else observedGrants.delete(pattern);
}

/**
 * Asks for one origin, synchronously, and turns a rejection into an answer.
 *
 * `chrome.permissions.request` throws (as a rejected promise) when the calling context has no user
 * gesture — a synthetic `requestSubmit()`, for instance. That is not a refusal by the user: if the
 * origin is already granted, the save may proceed. Anything else is reported as not granted.
 */
function requestPattern(pattern: string): Promise<boolean> {
  // The call itself is synchronous; only its result is awaited by the caller.
  let asked: Promise<boolean>;
  try {
    asked = chrome.permissions.request({ origins: [pattern] });
  } catch {
    return containsPattern(pattern);
  }
  return asked.catch(() => containsPattern(pattern));
}

/** Gives a hub's host permission back. A refusal by Chrome leaves only an unused grant behind. */
async function releaseGrant(after: ExtensionConfig, removedEndpoint: string): Promise<void> {
  const pattern = grantToRemove(after, removedEndpoint);
  if (pattern === null) return;
  observedGrants.delete(pattern);
  try {
    await chrome.permissions.remove({ origins: [pattern] });
  } catch {
    // The connection is deleted either way; the user can remove the grant in chrome://extensions.
  }
}

// --- config edits --------------------------------------------------------------------------------
//
// Pure. An error thrown here is the sentence the user reads, and nothing is stored.

type ConnectionDraft = Omit<HubConnection, "id" | "dormant">;

/** Adds (`existing: false`) or replaces one connection, and wakes it: the user saved it. */
function putConnection(
  config: ExtensionConfig,
  id: string,
  existing: boolean,
  draft: ConnectionDraft,
): ExtensionConfig {
  const key = endpointKey(draft.endpoint);
  if (key === null) throw new Error("the hub URL must not contain a user name or password.");
  const twin = config.connections.find((entry) => entry.id !== id && endpointKey(entry.endpoint) === key);
  if (twin !== undefined) {
    throw new Error(`there is already a connection to ${twin.endpoint}. Edit that one, or use it in a profile.`);
  }
  if (!existing) {
    return { ...config, connections: [...config.connections, { ...draft, id, dormant: false }] };
  }
  const moved = changeEndpoint(config, id, draft.endpoint);
  if (moved === null) throw new Error("this connection was deleted in another tab.");
  // `changeEndpoint` drops the credential of the old host; the one from the form goes in after it.
  return wakeConnection(
    {
      ...moved,
      connections: moved.connections.map((entry) => (entry.id === id ? { ...entry, ...draft } : entry)),
    },
    id,
  );
}

interface ProfileDraft {
  id: string;
  existing: boolean;
  fields: Pick<Profile, "appName" | "environment" | "sessionLabel" | "sessionStrategy" | "connectionId">;
  /** Only what the user changed in this form, so a decision made in another tab survives. */
  added: string[];
  removed: string[];
}

function putProfile(config: ExtensionConfig, draft: ProfileDraft): ExtensionConfig {
  const { id, existing, fields, added, removed } = draft;
  const current = config.profiles.find((entry) => entry.id === id);
  if (existing && current === undefined) throw new Error("this profile was deleted in another tab.");
  const { appName, sessionLabel, sessionStrategy } = fields;

  let next: Profile;
  if (current?.source === "hub") {
    // The hub owns name, environment and connection; a different name is kept as a local override.
    const { appNameOverride: _previous, ...rest } = current;
    next = {
      ...rest,
      sessionLabel,
      sessionStrategy,
      ...(appName === "" || appName === current.appName ? {} : { appNameOverride: appName }),
      origins: current.origins.map((entry) =>
        removed.includes(entry.origin) ? { ...entry, state: "declined" as const } : entry,
      ),
    };
  } else {
    if (fields.connectionId !== null && !config.connections.some((entry) => entry.id === fields.connectionId)) {
      throw new Error("the chosen connection no longer exists. Choose another one.");
    }
    next = {
      id,
      ...fields,
      source: "local",
      origins: (current?.origins ?? []).filter((entry) => !removed.includes(entry.origin)),
    };
  }
  const profiles =
    current === undefined
      ? [...config.profiles, next]
      : config.profiles.map((entry) => (entry.id === id ? next : entry));
  return added.reduce((result, site) => assignOrigin(result, site, id), { ...config, profiles });
}

function removeProfile(config: ExtensionConfig, id: string): ExtensionConfig {
  return {
    ...config,
    profiles: config.profiles.filter((entry) => entry.id !== id),
    catchAllProfileId: config.catchAllProfileId === id ? null : config.catchAllProfileId,
  };
}

function profilesUsing(config: ExtensionConfig, site: string): Profile[] {
  return config.profiles.filter((profile) =>
    profile.origins.some((entry) => entry.origin === site && entry.state === "on"),
  );
}

/** Which profiles would lose one of these sites to `targetId`; empty when nothing has to be asked. */
function describeMove(config: ExtensionConfig, sites: readonly string[], targetId: string): string {
  return sites
    .flatMap((site) => {
      const owners = profilesUsing(config, site).filter((profile) => profile.id !== targetId);
      return owners.length === 0 ? [] : [`${site} is used by ${owners.map(profileLabel).join(" and ")}.`];
    })
    .join(" ");
}

/** The owner shown to the user has to be the one that loses the site when the save runs. */
function requireSameMove(config: ExtensionConfig, sites: readonly string[], targetId: string, shown: string): void {
  const now = describeMove(config, sites, targetId);
  if (now !== "" && now !== shown) throw new Error(`${now} That changed in the meantime, so please try again.`);
}

function profileLabel(profile: Profile): string {
  const name = profile.appNameOverride ?? profile.appName;
  return `${name === "" ? "(no app name)" : name} (${profile.environment})`;
}

// --- the page ------------------------------------------------------------------------------------

/**
 * The text/select fields, in the shape the settings object uses.
 *
 * Split from the checkboxes (#70) because the two kinds do not read or write alike: a text field
 * exposes its value as a *string*, a checkbox as a *boolean*. Listing them in one array would force
 * `settings[field]` to `string | boolean` and lose exactly the distinction that keeps a hand-edited
 * `mountAlongsideHost: "false"` from being read as on.
 */
const FIELDS = [
  "language",
  "identity",
  "store",
  "endpoint",
  "auth",
  "token",
  "deviceName",
  "appName",
  "environment",
  "sessionLabel",
  "sessionStrategy",
] as const satisfies readonly (keyof ExtensionSettings)[];

/** The checkbox fields — booleans, read from `.checked` rather than `.value`. */
const CHECKBOXES = [
  "mountAlongsideHost",
  "allowInsecureEndpoint",
] as const satisfies readonly (keyof ExtensionSettings)[];

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`options: #${id} is missing`);
  return node as T;
}

const input = (id: string): HTMLInputElement => byId<HTMLInputElement>(id);
const select = (id: string): HTMLSelectElement => byId<HTMLSelectElement>(id);

/**
 * The page's elements, bound by `wirePage()`.
 *
 * They are not resolved at module scope so that importing this file outside `options.html` (the
 * unit suite imports `saveInGesture`) does not throw on a missing form. Every function that touches
 * the DOM is only reachable from a listener or `load()`, both of which run after wiring.
 */
let status: HTMLElement;
let save: HTMLButtonElement;
let testConnection: HTMLButtonElement;

/** The stored config as last read or written. What is shown; every save reads again. */
let config: ExtensionConfig = configFrom({});
/** Sites the toolbar button was used on without a profile, from `chrome.storage.session`. */
let clickedSites: string[] = [];
/** Whether the config still comes from the settings of 0.19, so the catch-all needs an explanation. */
let migrated = false;
/** The connection in the form, as it was when it was opened; `null` for a new one. */
let editedConnection: HubConnection | null = null;
/** The hub host the credential in the form was entered for. */
let credentialHost: string | null = null;
/** The profile in the form, as it was when it was opened; `null` for a new one. */
let editedProfile: Profile | null = null;

type StatusKind = "ok" | "error" | "warn" | "";

/**
 * The newest writer of the status line.
 *
 * A probe and a save can overlap: the probe is a network round trip and Save stays usable while it
 * runs. Without this counter the slower of the two would win and the user would read a stale result
 * as the answer to their last action. Every writer takes a ticket; a result is only rendered while
 * its ticket is still the newest.
 */
let statusGeneration = 0;
/** What *Yes* does while the status line shows a question. */
let onConfirm: (() => void) | null = null;

function beginStatus(): number {
  statusGeneration += 1;
  // A newer action replaces an open question.
  onConfirm = null;
  byId("confirm").hidden = true;
  return statusGeneration;
}

function say(message: string, kind: StatusKind = ""): void {
  status.textContent = message;
  if (kind === "") delete status.dataset.kind;
  else status.dataset.kind = kind;
}

function sayIfCurrent(generation: number, message: string, kind: StatusKind = ""): void {
  if (generation === statusGeneration) say(message, kind);
}

function refuse(message: string): void {
  beginStatus();
  say(message, "error");
}

/** Shows a question in the status line. Nothing happens until the user answers it. */
function ask(question: string, yes: string, proceed: () => void): void {
  beginStatus();
  say(question, "warn");
  onConfirm = proceed;
  const button = byId<HTMLButtonElement>("confirm-yes");
  button.textContent = yes;
  byId("confirm").hidden = false;
  button.focus();
}

function failure(error: unknown): string {
  return `Could not save: ${error instanceof Error ? error.message : String(error)}`;
}

async function store(change: (config: ExtensionConfig) => ExtensionConfig): Promise<void> {
  config = await updateConfig(chrome.storage.local, change);
  migrated = false;
  render();
}

/** Stores one change that needs no host permission and reports it. `done` runs only after a success. */
async function commit(
  change: (config: ExtensionConfig) => ExtensionConfig,
  done?: () => void | Promise<void>,
): Promise<void> {
  const generation = beginStatus();
  try {
    await store(change);
    await done?.();
    sayIfCurrent(generation, "Saved.", "ok");
  } catch (error) {
    sayIfCurrent(generation, failure(error), "error");
  }
}

function fill(settings: Partial<ExtensionSettings>): void {
  for (const field of FIELDS) {
    const value = settings[field];
    if (value !== undefined) byId<HTMLInputElement | HTMLSelectElement>(field).value = value;
  }
  for (const field of CHECKBOXES) {
    const value = settings[field];
    if (value !== undefined) input(field).checked = value;
  }
}

/** The values on screen, in the shape the settings object uses. Each save picks its own fields. */
function readForm(): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const field of FIELDS) raw[field] = byId<HTMLInputElement | HTMLSelectElement>(field).value;
  // `.checked`, not `.value`: the checkbox's value string is always "on" and says nothing about
  // whether it is ticked. `normalizeSettings` then keeps the result strictly boolean (#70).
  for (const field of CHECKBOXES) raw[field] = input(field).checked;
  return raw;
}

async function readStored(): Promise<void> {
  const entries = await chrome.storage.local.get([CONFIG_KEY, SETTINGS_KEY]);
  config = configFrom(entries);
  migrated = entries[CONFIG_KEY] === undefined && config.catchAllProfileId !== null;
  clickedSites = await readClickedSites();
}

async function load(): Promise<void> {
  let problem: string | null = null;
  try {
    await readStored();
  } catch (error) {
    problem = `Could not read the stored settings: ${String(error)}`;
  }
  const { language, identity, localStore, mountAlongsideHost } = config.global;
  fill({ language, identity, store: localStore, mountAlongsideHost });
  render();
  editProfile(null);
  // Last: it fills the credential hint, which tells an observer that the page is ready.
  editConnection(null);
  // A hub granted in an earlier session must not trigger a prompt on the first Save.
  for (const entry of config.connections) void observePermission(entry.endpoint);
  if (problem !== null) say(problem, "error");
}

/** Shows what another tab or a toolbar click changed. The forms keep what is being typed. */
async function refresh(): Promise<void> {
  try {
    await readStored();
    render();
  } catch {
    // The page keeps the last lists; a save reads again and reports its own failure.
  }
}

// --- general -------------------------------------------------------------------------------------

function saveGeneral(): void {
  const { language, identity, store: chosen, mountAlongsideHost } = normalizeSettings(readForm());
  // The select does not offer the hub: a hub is chosen per profile.
  const localStore = chosen === "http" ? "chromeStorage" : chosen;
  void commit((current) => ({ ...current, global: { language, identity, localStore, mountAlongsideHost } }));
}

// --- connections ---------------------------------------------------------------------------------

function hostOf(endpoint: string): string | null {
  const key = endpointKey(endpoint);
  return key === null ? null : new URL(key).origin;
}

/** Opens a connection in the form, or an empty form for a new one. */
function editConnection(connection: HubConnection | null): void {
  editedConnection = connection;
  credentialHost = connection === null ? null : hostOf(connection.endpoint);
  const { endpoint, auth, token, deviceName, allowInsecureEndpoint } = connection ?? DEFAULT_SETTINGS;
  fill({ endpoint, auth, token, deviceName, allowInsecureEndpoint });
  select("hubOrigins").value = connection?.hubOrigins ?? "apply";
  byId("connection-form-title").textContent =
    connection === null ? "Add a connection" : `Edit ${connection.endpoint}`;
  byId("connection-cancel").hidden = connection === null;
  describeCredential();
  if (connection !== null) void observePermission(connection.endpoint);
}

/**
 * Empties the credential fields when the address now names another host, and says whether it did.
 *
 * Token and cleartext opt-in were given for the old host, so they are asked for again. A token typed
 * since the connection was opened is not the stored one and stays.
 */
function dropOldCredential(): boolean {
  const host = hostOf(input("endpoint").value);
  if (editedConnection === null || host === null || host === credentialHost) return false;
  credentialHost = host;
  if (host === hostOf(editedConnection.endpoint)) return false;

  const token = input("token");
  const optIn = input("allowInsecureEndpoint");
  const stale = token.value !== "" && token.value === editedConnection.token;
  if (stale) token.value = "";
  const dropped = stale || optIn.checked;
  optIn.checked = false;
  describeCredential();
  return dropped;
}

const ASK_CREDENTIAL = "This address is another host. Enter its credential again, then save.";

/**
 * "Test connection" (#105): probe the URL and credential that are on screen *now*.
 *
 * It reads the form rather than storage on purpose: someone trying to fix a broken hub has just
 * edited the field, and testing the last-saved value would report on a URL they no longer intend to
 * use. Nothing is stored, so a dormant hub stays dormant — the only side effects are the button's
 * disabled state and the message in `#status`.
 */
async function testConnection_(): Promise<void> {
  const generation = beginStatus();
  testConnection.disabled = true;
  say("Testing…");
  try {
    const settings = normalizeSettings(readForm());
    // The same check the save path uses (ADR-0.12-S2): testing is not a way around it, and the
    // explicit opt-in from the form is honoured in both paths. Nothing is sent — there is no request
    // whose credential could travel in cleartext.
    const refusal = insecureEndpointRefusal({
      endpoint: settings.endpoint,
      auth: settings.auth,
      allowInsecure: settings.allowInsecureEndpoint,
    });
    if (refusal !== null) {
      sayIfCurrent(generation, refusal, "error");
      return;
    }
    const result = await probeConnection({
      endpoint: settings.endpoint,
      credential: { auth: settings.auth, token: settings.token },
    });
    // The message is built by the probe, from the response and the URL — never from the credential.
    // `credential-unverified` is a warning, not a failure: the hub answered, only the credential
    // check was inconclusive.
    const kind: StatusKind = result.ok ? "ok" : result.status === "credential-unverified" ? "warn" : "error";
    sayIfCurrent(generation, result.message, kind);
  } catch (error) {
    // `probeConnection` reports every expected failure as a result. Reaching here is a defect in that
    // contract, and saying so is still better than a button that appears to do nothing.
    sayIfCurrent(generation, `Could not test the connection: ${String(error)}`, "error");
  } finally {
    testConnection.disabled = false;
  }
}

/**
 * Saves the connection form, asking for the hub origin inside the click that triggered the submit.
 *
 * This function is synchronous until `saveInGesture` hands the pattern to `chrome.permissions
 * .request`; only the persistence and the status updates are asynchronous. That split is the point
 * (AC-B19): Chrome grants a permission request only while the user gesture is live, so an `await`
 * before the request would turn a normal Save into a silent no-prompt refusal.
 */
function save_(): void {
  const generation = beginStatus();
  if (dropOldCredential()) {
    say(ASK_CREDENTIAL, "warn");
    return;
  }
  const settings = normalizeSettings(readForm());
  // Stored exactly as typed, trailing slash included (#110). Only the blanks around a paste go.
  const endpoint = settings.endpoint.trim();
  // The token is stored the way the layer and the probe use it — `configuredCredential` trims it
  // and maps a whitespace-only paste to "none" (#110).
  const token = configuredCredential(settings.token) ?? "";
  const draft: ConnectionDraft = {
    endpoint,
    auth: settings.auth,
    token,
    // Derived from the token rather than typed, so the user cannot state a wrong one.
    tokenExpiresAt: expiryOfToken(token),
    deviceName: settings.deviceName,
    allowInsecureEndpoint: settings.allowInsecureEndpoint,
    hubOrigins: select("hubOrigins").value === "apply" ? "apply" : "confirm",
  };
  const existing = editedConnection !== null;
  const id = editedConnection?.id ?? crypto.randomUUID();

  // ADR-0.12-S2 (AC-B60): a credential must not go over plain HTTP to anything but this machine.
  // Refused here — before `saveInGesture` asks Chrome for the origin and before `persist` — so a
  // refused endpoint is neither granted a permission nor written. No silent downgrade to https;
  // the cleartext-to-LAN case is allowed only through the explicit `allowInsecureEndpoint` opt-in
  // from the connection form, which is labelled as insecure and off by default.
  const refusal = insecureSaveRefusal({
    endpoint,
    auth: settings.auth,
    allowInsecure: settings.allowInsecureEndpoint,
  });
  if (refusal !== null) {
    say(refusal.message, "error");
    return;
  }
  // The same check runs again on the fresh config. Here it saves a permission prompt for nothing. An
  // address without a usable host is left to `decideSave`, which has the message for it.
  if (hubOriginPattern(endpoint) !== null) {
    try {
      putConnection(config, id, existing, draft);
    } catch (error) {
      say(failure(error), "error");
      return;
    }
  }

  save.disabled = true;
  const persist = async (): Promise<void> => {
    let previous: string | null = null;
    await store((current) => {
      previous = current.connections.find((entry) => entry.id === id)?.endpoint ?? null;
      return putConnection(current, id, existing, draft);
    });
    if (previous !== null) await releaseGrant(config, previous);
  };

  /** Runs the save for an already-resolved permission state. Synchronous through the request seam. */
  const finish = (permission: PermissionState): void => {
    void saveInGesture(
      { store: "http", endpoint, permission },
      {
        request: async (pattern) => {
          // `requestPattern` is called before the first `await`, so the request still runs inside
          // the submit's user gesture. A `true` answer is authoritative for the session cache,
          // even if a `contains` probe around it was stale.
          const granted = await requestPattern(pattern);
          if (granted) observedGrants.add(pattern);
          else observedGrants.delete(pattern);
          return granted;
        },
        onDenied: (pattern) => {
          observedGrants.delete(pattern);
          if (!deniedPatterns.includes(pattern)) deniedPatterns.push(pattern);
        },
        persist,
      },
    )
      .then((result) => {
        if (!result.ok) {
          // `permission_denied` lands here for both a session refusal and a refusal in this click;
          // neither may write settings (no `set` in the rejected branch at all).
          sayIfCurrent(generation, result.message, "error");
          return;
        }
        const saved = config.connections.find((entry) => entry.id === id) ?? null;
        if (generation !== statusGeneration) {
          // A probe started meanwhile and reports on what is on screen, so the fields stay. The form
          // still belongs to the stored connection now, or the next Save would add it twice.
          editedConnection = saved;
          credentialHost = hostOf(endpoint);
          return;
        }
        // Back to an empty form: values pasted next are for the next hub, not over this one.
        editConnection(null);
        if (!existing) offerToNewProfile(id);
        say("Saved.", "ok");
      })
      .catch((error: unknown) => {
        sayIfCurrent(generation, failure(error), "error");
      })
      .finally(() => {
        save.disabled = false;
      });
  };

  const permission = permissionFor(endpoint);
  if (permission === "denied") {
    // A grant made in `chrome://extensions` while this page is open must be usable without a
    // reload. This branch never asks for a permission, so the extra `contains` round cannot lose a
    // gesture; a still-refused origin reaches `finish("denied")` and writes nothing.
    void observePermission(endpoint).then(() => finish(permissionFor(endpoint)));
    return;
  }
  finish(permission);
}

function deleteConnection_(connection: HubConnection): void {
  const users = config.profiles.filter((profile) => profile.connectionId === connection.id);
  if (users.length > 0) {
    refuse(`This connection is used by ${users.map(profileLabel).join(" and ")}. Change those profiles first.`);
    return;
  }
  ask(`Delete the connection to ${connection.endpoint}?`, "Delete", () => {
    void commit(
      (current) => {
        const next = deleteConnection(current, connection.id);
        if (next === null) throw new Error("a profile uses this connection now.");
        return next;
      },
      async () => {
        if (editedConnection?.id === connection.id) editConnection(null);
        await releaseGrant(config, connection.endpoint);
      },
    );
  });
}

/**
 * Says what the selected credential actually is, and how long it lasts.
 *
 * Two things a user cannot otherwise find out, both of which end in lost notes: a token that is
 * already expired, and a token whose expiry could not be read. The first is a warning; the second is
 * stated plainly rather than hidden, because "unknown" and "never expires" must not look alike.
 */
function describeCredential(): void {
  const settings = normalizeSettings(readForm());
  // The expiry is read from the token on screen, so a fresh paste is described before it is saved.
  settings.tokenExpiresAt = expiryOfToken(configuredCredential(settings.token) ?? "");
  const hint = byId("credential-hint");
  const label = byId("credential-label");
  const state = byId("token-state");
  // The device name only means something for a signed token; shown for a shared secret it would
  // suggest a per-device credential that does not exist.
  byId("device-field").hidden = settings.auth !== "token";
  if (settings.auth === "secret") {
    label.textContent = "Shared secret";
    hint.textContent =
      "Sent as x-bluepencil-auth. Stored in this browser only. The hub needs --auth-secret with the same value.";
    state.hidden = true;
    return;
  }
  if (settings.auth === "none") {
    label.textContent = "Credential";
    hint.textContent =
      "None. Anyone who can reach the hub URL can read and write your notes, so it must stay on loopback.";
    state.hidden = true;
    return;
  }
  label.textContent = "Signed token";
  hint.textContent =
    "Sent as Authorization: Bearer. Mint one on the hub's admin page or with `bluepencil token --device <name>`; it expires, and the hub can revoke it on its own without touching your other devices.";
  if (settings.token.length === 0) {
    state.hidden = false;
    state.textContent = "No token stored yet — notes will not reach the hub until you paste one.";
    return;
  }
  if (settings.tokenExpiresAt === "") {
    state.hidden = false;
    // Not a warning about the token being bad: the extension cannot read an expiry out of a token it
    // does not understand, and pretending otherwise would be worse than saying so.
    state.textContent =
      "The expiry of this token could not be read. It may already be expired — the hub decides, not the extension.";
    return;
  }
  state.hidden = false;
  state.textContent = describeExpiry(settings.tokenExpiresAt);
}

/** One sentence for a known expiry, used by the form and by the list of connections. */
function describeExpiry(tokenExpiresAt: string): string {
  const remaining = Date.parse(tokenExpiresAt) - Date.now();
  if (remaining <= 0) {
    return "This token has expired. Mint a new one — notes are not reaching the hub until you do.";
  }
  const hours = Math.floor(remaining / 3_600_000);
  const minutes = Math.floor((remaining % 3_600_000) / 60_000);
  return hours > 0 ? `Expires in about ${hours} h ${minutes} min.` : `Expires in about ${minutes} min.`;
}

// --- profiles ------------------------------------------------------------------------------------

function sitesOf(profile: Profile | null): string[] {
  return (profile?.origins ?? []).filter((entry) => entry.state === "on").map((entry) => entry.origin);
}

/** Opens a profile in the form, or an empty form for a new one. */
function editProfile(profile: Profile | null, site?: string): void {
  editedProfile = profile;
  const { environment, sessionLabel, sessionStrategy } = profile ?? DEFAULT_SETTINGS;
  const appName = profile === null ? "" : (profile.appNameOverride ?? profile.appName);
  fill({ appName, environment, sessionLabel, sessionStrategy });
  fillSelect(select("connectionId"), connectionChoices(), profile?.connectionId ?? "");
  byId<HTMLTextAreaElement>("origins").value = (site === undefined ? sitesOf(profile) : [site]).join("\n");
  // The hub decides these two for its own apps.
  const fromHub = profile?.source === "hub";
  select("environment").disabled = fromHub;
  select("connectionId").disabled = fromHub;
  byId("profile-form-title").textContent = profile === null ? "Add a profile" : `Edit ${profileLabel(profile)}`;
  byId("profile-cancel").hidden = profile === null;
}

/** An untouched new profile uses the hub that was just added; the choice stays visible in the form. */
function offerToNewProfile(connectionId: string): void {
  const untouched =
    editedProfile === null &&
    input("appName").value === "" &&
    byId<HTMLTextAreaElement>("origins").value.trim() === "" &&
    select("connectionId").value === "";
  if (untouched) select("connectionId").value = connectionId;
}

function saveProfile(): void {
  const typed: string[] = [];
  for (const entry of byId<HTMLTextAreaElement>("origins").value.split(/[\s,]+/)) {
    if (entry === "") continue;
    const site = parseSiteOrigin(entry);
    if (site === null) {
      const meant = normaliseOrigin(entry);
      refuse(
        `${entry} is not a site address. ` +
          (meant === null
            ? "Enter scheme, host and port, for example http://localhost:3000."
            : `Enter only scheme, host and port: ${meant}`),
      );
      return;
    }
    if (!typed.includes(site)) typed.push(site);
  }
  const before = sitesOf(editedProfile);
  const { appName, environment, sessionLabel, sessionStrategy } = normalizeSettings(readForm());
  const draft: ProfileDraft = {
    id: editedProfile?.id ?? crypto.randomUUID(),
    existing: editedProfile !== null,
    fields: {
      appName: appName.trim(),
      environment,
      sessionLabel,
      sessionStrategy,
      connectionId: select("connectionId").value || null,
    },
    added: typed.filter((site) => !before.includes(site)),
    removed: before.filter((site) => !typed.includes(site)),
  };
  const { id, added } = draft;
  assignAfterAsking(added, id, (current) => putProfile(current, draft), () => editProfile(null));
}

/** Runs a change that gives sites to a profile. If another profile has one, that is shown first. */
function assignAfterAsking(
  sites: string[],
  profileId: string,
  change: (config: ExtensionConfig) => ExtensionConfig,
  done?: () => void,
): void {
  const move = describeMove(config, sites, profileId);
  const run = (): void => {
    void commit(
      (current) => {
        requireSameMove(current, sites, profileId, move);
        return change(current);
      },
      async () => {
        done?.();
        await forgetClickedSites(sites);
      },
    );
  };
  if (move === "") run();
  else ask(`${move} Move it to this profile?`, "Move", run);
}

function deleteProfile(profile: Profile): void {
  ask(`Delete the profile ${profileLabel(profile)}? Its notes stay where they are.`, "Delete", () => {
    void commit(
      (current) => removeProfile(current, profile.id),
      () => {
        if (editedProfile?.id === profile.id) editProfile(null);
      },
    );
  });
}

function saveCatchAll(): void {
  const id = select("catchAllProfileId").value || null;
  void commit((current) => {
    if (id !== null && !current.profiles.some((entry) => entry.id === id && entry.source === "local")) {
      throw new Error("the chosen profile no longer exists.");
    }
    return { ...current, catchAllProfileId: id };
  });
}

// --- sites ---------------------------------------------------------------------------------------

/** The list the worker keeps until the browser closes. Without it the page still works. */
async function readClickedSites(): Promise<string[]> {
  try {
    const stored = (await chrome.storage.session.get([PENDING_KEY]))[PENDING_KEY];
    return Array.isArray(stored) ? stored.map(parseSiteOrigin).filter((site) => site !== null) : [];
  } catch {
    return [];
  }
}

/** The user has decided about these sites. Read again first: the worker writes the same list. */
async function forgetClickedSites(sites: readonly string[]): Promise<void> {
  const left = (await readClickedSites()).filter((site) => !sites.includes(site));
  try {
    if (sites.length > 0) await chrome.storage.session.set({ [PENDING_KEY]: left });
  } catch {
    // Only the reminder stays in storage; `render()` hides a site that has a profile or is off.
  }
  clickedSites = left;
  render();
}

function assignSite(site: string, profileId: string): void {
  assignAfterAsking([site], profileId, (current) => giveSite(current, site, profileId));
}

function giveSite(current: ExtensionConfig, site: string, profileId: string): ExtensionConfig {
  if (!current.profiles.some((entry) => entry.id === profileId)) {
    throw new Error("the chosen profile no longer exists.");
  }
  return assignOrigin(current, site, profileId);
}

function switchSiteOff(site: string, done?: () => void): void {
  void commit(
    (current) => switchOff(current, site),
    async () => {
      done?.();
      await forgetClickedSites([site]);
    },
  );
}

// --- rendering -----------------------------------------------------------------------------------
//
// Names and addresses are user or hub text: `textContent` and `value` only.

interface Choice {
  value: string;
  label: string;
}

/** A chosen value that is gone stays visible as such, instead of turning into the first choice. */
function fillSelect(node: HTMLSelectElement, choices: readonly Choice[], value: string): void {
  const known = choices.some((choice) => choice.value === value);
  const all = known ? choices : [...choices, { value, label: "(no longer exists)" }];
  node.replaceChildren(
    ...all.map((choice) => {
      const option = document.createElement("option");
      option.value = choice.value;
      option.textContent = choice.label;
      return option;
    }),
  );
  node.value = value;
}

function connectionChoices(): Choice[] {
  return [
    { value: "", label: "none — notes stay in this browser" },
    ...config.connections.map((entry) => ({ value: entry.id, label: entry.endpoint })),
  ];
}

/** `about` names the row for a screen reader: every row has the same buttons. */
function rowButton(text: string, about: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "quiet";
  button.textContent = text;
  button.setAttribute("aria-label", `${text}: ${about}`);
  button.addEventListener("click", onClick);
  return button;
}

function row(title: string, details: readonly string[], controls: readonly HTMLElement[]): HTMLLIElement {
  const item = document.createElement("li");
  const name = document.createElement("strong");
  name.textContent = title;
  item.append(name);
  for (const detail of details) {
    const line = document.createElement("span");
    line.className = "hint";
    line.textContent = detail;
    item.append(line);
  }
  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(...controls);
  item.append(actions);
  return item;
}

/** Fills a list and shows the text for an empty one (the element with the id `<id>-empty`). */
function fillList(id: string, rows: readonly HTMLLIElement[]): void {
  byId(id).replaceChildren(...rows);
  byId(`${id}-empty`).hidden = rows.length > 0;
}

function connectionRow(connection: HubConnection): HTMLLIElement {
  const users = config.profiles.filter((profile) => profile.connectionId === connection.id);
  const use =
    users.length > 0
      ? `Used by ${users.map(profileLabel).join(", ")}.`
      : connection.dormant
        ? "Not used: you had switched this hub off. It is not contacted until a profile uses it or you save it."
        : "No profile uses this connection yet.";
  const details = [use];
  if (connection.auth === "token" && connection.tokenExpiresAt !== "") {
    details.push(describeExpiry(connection.tokenExpiresAt));
  }
  if (connection.auth !== "none" && connection.token === "") details.push("The credential is missing.");
  return row(connection.endpoint, details, [
    rowButton("Edit", connection.endpoint, () => {
      editConnection(connection);
      input("endpoint").focus();
    }),
    rowButton("Delete", connection.endpoint, () => deleteConnection_(connection)),
  ]);
}

function profileRow(profile: Profile): HTMLLIElement {
  const label = profileLabel(profile);
  const connection = config.connections.find((entry) => entry.id === profile.connectionId);
  const sites = sitesOf(profile);
  const details = [
    connection !== undefined
      ? `Notes go to ${connection.endpoint}.`
      : profile.connectionId === null
        ? "Notes stay in this browser."
        : "The connection no longer exists, so notes stay in this browser.",
    sites.length > 0 ? `Sites: ${sites.join(", ")}` : "No sites.",
  ];
  if (profile.id === config.catchAllProfileId) details.push("Also used for every page without its own profile.");
  const controls = [
    rowButton("Edit", label, () => {
      editProfile(profile);
      input("appName").focus();
    }),
  ];
  // A hub's app would come back with the next app list.
  if (profile.source === "local") controls.push(rowButton("Delete", label, () => deleteProfile(profile)));
  return row(label, details, controls);
}

/** One undecided site: a choice of profile, a button that applies it, and *Switch off*. */
function siteRow(
  site: string,
  detail: string,
  choices: readonly Choice[],
  chosen: string,
  action: string,
  apply: (profileId: string) => void,
): HTMLLIElement {
  const choice = document.createElement("select");
  choice.setAttribute("aria-label", `Profile for ${site}`);
  fillSelect(choice, choices, chosen);
  return row(site, [detail], [
    choice,
    rowButton(action, site, () => apply(choice.value)),
    rowButton("Switch off", site, () => switchSiteOff(site)),
  ]);
}

const choiceOf = (profile: Profile): Choice => ({ value: profile.id, label: profileLabel(profile) });

function renderSites(): void {
  const listed = (state: "on" | "pending"): string[] =>
    config.profiles.flatMap((profile) =>
      profile.origins.filter((entry) => entry.state === state).map((entry) => entry.origin),
    );
  const isConflict = (site: string): boolean => {
    const resolution = resolveOrigin(config, site);
    return resolution.kind === "local" && resolution.reason === "conflict";
  };
  const conflicts = [...new Set(listed("on"))].filter(isConflict);
  const undecided = [
    ...new Set([...clickedSites.filter((site) => badgeFor(config, site) !== null), ...listed("pending")]),
  ].filter((site) => !config.offOrigins.includes(site) && !conflicts.includes(site));

  fillList(
    "pending-list",
    undecided.map((site) => {
      const waiting = config.profiles.find((profile) =>
        profile.origins.some((entry) => entry.origin === site && entry.state === "pending"),
      );
      return siteRow(
        site,
        waiting === undefined ? "No profile has this site." : `Waits for confirmation in ${profileLabel(waiting)}.`,
        [{ value: "", label: "New profile…" }, ...config.profiles.map(choiceOf)],
        waiting?.id ?? "",
        "Assign to profile",
        (profileId) => {
          if (profileId !== "") {
            assignSite(site, profileId);
            return;
          }
          editProfile(null, site);
          input("appName").focus();
        },
      );
    }),
  );
  fillList(
    "conflict-list",
    conflicts.map((site) => {
      const claimants = profilesUsing(config, site);
      return siteRow(
        site,
        "Two profiles claim this site, so its notes stay in this browser.",
        claimants.map(choiceOf),
        claimants[0]?.id ?? "",
        "Use this profile",
        // Picking one side is the decision, so there is no second question.
        (profileId) =>
          void commit(
            (current) => giveSite(current, site, profileId),
            () => forgetClickedSites([site]),
          ),
      );
    }),
  );
  fillList(
    "off-list",
    config.offOrigins.map((site) =>
      row(site, [], [rowButton("Switch on", site, () => void commit((current) => switchOn(current, site)))]),
    ),
  );

  const open = undecided.length + conflicts.length;
  byId("sites-notice").hidden = open === 0;
  byId("sites-notice-link").textContent =
    open === 1 ? "One site waits for your decision." : `${open} sites wait for your decision.`;
}

/** Rebuilds lists and choices from `config`. The forms keep their values. */
function render(): void {
  fillList("connection-list", config.connections.map(connectionRow));
  fillList("profile-list", config.profiles.map(profileRow));
  fillSelect(select("connectionId"), connectionChoices(), select("connectionId").value);

  const catchAll = select("catchAllProfileId");
  // A choice that was made but not saved yet survives.
  const unsaved = catchAll.options.length > 0 && catchAll.value !== catchAll.dataset.stored;
  const stored = config.catchAllProfileId ?? "";
  fillSelect(
    catchAll,
    [
      { value: "", label: "none — those pages stay local" },
      ...config.profiles.filter((profile) => profile.source === "local").map(choiceOf),
    ],
    unsaved ? catchAll.value : stored,
  );
  catchAll.dataset.stored = stored;
  byId("catch-all-migrated").hidden = !migrated;
  renderSites();
}

/** What `extension/build.mjs` writes to `dist/build-info.js` as a build-time global. */
interface BuildInfo {
  version: string;
  gitSha: string | null;
  elementSha256: string;
}

const VERSION_FIELDS = ["version-bluepencil", "version-build", "version-commit", "version-element"] as const;

/** Writes plain text (never HTML) and, when given, the full value as a hover title. */
function setVersionField(id: string, text: string, title?: string): void {
  const node = document.getElementById(id);
  if (node === null) return;
  node.textContent = text;
  if (title === undefined) node.removeAttribute("title");
  else node.setAttribute("title", title);
}

/**
 * Shows the exact build this page belongs to (FR-4.9).
 *
 * The values come from `globalThis.BLUEPENCIL_BUILD_INFO`, written by the build to `build-info.js`
 * and loaded as a classic script before this module. No same-origin `fetch`, no network API, no
 * inline script and no `eval` — nothing the Webstore compliance scan or the extension CSP would
 * have to allow. A missing or malformed global is stated as "unavailable" rather than left blank or
 * thrown: the settings form has to keep working either way, so this never throws.
 */
function showVersion(): void {
  const info = (globalThis as unknown as Record<string, unknown>)["BLUEPENCIL_BUILD_INFO"];
  if (typeof info !== "object" || info === null) {
    for (const id of VERSION_FIELDS) setVersionField(id, "unavailable");
    return;
  }
  const record = info as Partial<Record<keyof BuildInfo, unknown>>;
  if (typeof record.version !== "string" || typeof record.elementSha256 !== "string") {
    for (const id of VERSION_FIELDS) setVersionField(id, "unavailable");
    return;
  }
  const version = record.version;
  const elementSha256 = record.elementSha256;
  const gitSha = typeof record.gitSha === "string" ? record.gitSha : "unknown";
  setVersionField("version-bluepencil", `bluepencil ${version}`);
  setVersionField("version-build", version);
  // The full SHA, with itself as the title: a truncated hash cannot be matched against a commit,
  // and the title keeps the row narrow without hiding the value.
  setVersionField("version-commit", gitSha, gitSha === "unknown" ? undefined : gitSha);
  setVersionField("version-element", elementSha256, elementSha256);
}

/** Shows the shortcut Chrome really assigned (K16). Never throws: the form works without it. */
async function showShortcut(): Promise<void> {
  let commands: AssignedCommand[] | null = null;
  try {
    commands = await chrome.commands.getAll();
  } catch {
    // Said on the page instead of guessed; see `describeShortcut(null)`.
  }
  byId("shortcut").textContent = describeShortcut(commands);
}

function onSubmit(id: string, run: () => void): void {
  byId(id).addEventListener("submit", (event) => {
    event.preventDefault();
    run();
  });
}

function onClick(id: string, run: () => void): void {
  byId(id).addEventListener("click", run);
}

/**
 * Binds the page's elements and starts its independent jobs.
 *
 * Guarded by the presence of `#connection-form` — the same shape as `review.ts`'s `autoStart()` — so
 * importing this module from the unit suite does not touch the DOM and does not throw. In the real
 * options page the element is always there.
 */
function wirePage(): void {
  status = byId("status");
  save = byId<HTMLButtonElement>("save");
  testConnection = byId<HTMLButtonElement>("test-connection");

  onSubmit("general-form", saveGeneral);
  // `save_` is synchronous through the permission request, so the browser still counts the submit as
  // the gesture that authorises asking Chrome for the origin.
  onSubmit("connection-form", save_);
  onSubmit("profile-form", saveProfile);
  onSubmit("catch-all-form", saveCatchAll);
  onSubmit("off-form", () => {
    const site = parseSiteOrigin(input("off-site").value.trim());
    if (site === null) {
      refuse("Enter scheme, host and port of the site, for example http://localhost:3000.");
      return;
    }
    switchSiteOff(site, () => {
      input("off-site").value = "";
    });
  });

  onClick("confirm-yes", () => onConfirm?.());
  onClick("confirm-no", () => {
    beginStatus();
    say("Nothing was changed.");
  });
  onClick("connection-cancel", () => editConnection(null));
  onClick("profile-cancel", () => editProfile(null));
  onClick("test-connection", () => void testConnection_());
  onClick("session-label-today", () => {
    input("sessionLabel").value = todayLabel();
  });

  input("endpoint").addEventListener("change", () => {
    if (dropOldCredential()) {
      beginStatus();
      say(ASK_CREDENTIAL, "warn");
    }
    // An origin granted earlier needs no prompt on the next Save. A fast Save can still precede this
    // probe; `saveInGesture` then asks (and a granted origin is answered without prompting).
    void observePermission(input("endpoint").value);
  });
  input("token").addEventListener("change", describeCredential);
  select("auth").addEventListener("change", describeCredential);

  void load();
  // Independent of the settings load: a missing build-info global must never block the form.
  void showVersion();
  void showShortcut();
  // The user assigns a key on Chrome's page, or clicks the icon on a site, and comes back here.
  window.addEventListener("focus", () => {
    void showShortcut();
    void refresh();
  });
}

if (document.getElementById("connection-form") !== null) wirePage();

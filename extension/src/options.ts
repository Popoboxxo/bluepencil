/**
 * Options page logic (#34, FR-6.37).
 *
 * The page edits one stored config: hub connections, the profiles that use them, and what happens to
 * single sites. It is the only writer of that config. Validation and every rule about sites and
 * connections live in `profiles.ts` and `settings.ts`, the modules the service worker also uses, so
 * the page cannot save a value the worker would later reject.
 *
 * Two copies of this page can be open. Each save therefore starts from a fresh read (`updateConfig`)
 * and applies only the fields changed since the form was filled (`changedFields`), so an older copy
 * cannot undo what a newer one decided.
 */
import { applyConnectionBlock, parseConnectionBlock, previewOrigins, type ConnectionBlock } from "./connection-block";
import { insecureEndpointRefusal, probeConnection, redactEndpoint } from "./connection";
import { configuredCredential, type CredentialMode } from "./credential";
import { HUB_APPS_PREFIX, parseHubAppList, readConfigEntries, refreshConnection, refreshHubApps, registerHubApp, type RefreshOutcome, type StorageArea } from "./hub-apps";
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
  declineOrigin,
  deleteConnection,
  effectiveConfig,
  endpointKey,
  hasDroppedHubEntries,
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

declare const chrome: {
  storage: { local: StorageArea & { remove(keys: string[]): Promise<void> }; session: StorageArea };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
    request(permissions: { origins: string[] }): Promise<boolean>;
    remove(permissions: { origins: string[] }): Promise<boolean>;
  };
  commands: {
    getAll(): Promise<AssignedCommand[]>;
  };
};

/** The name of the browser-wide lock around one read and write of the config. */
const CONFIG_LOCK = "bluepencil:config";

/**
 * The save in progress in this copy of the page. Two quick clicks would otherwise both read before
 * either has written.
 */
let lastUpdate: Promise<unknown> = Promise.resolve();

/**
 * Applies one change to what is stored now, not to what this page showed when it was opened.
 *
 * The lock covers other open copies of the page; a browser without it still has the queue of this one.
 * A change that throws stores nothing. A connection some profile uses is never stored as dormant.
 *
 * The change sees the hub's apps as this page shows them, so it can refer to them. They are stored with
 * it, and the cached list is applied to them again on every read.
 */
export function updateConfig(
  area: StorageArea,
  change: (config: ExtensionConfig) => ExtensionConfig,
): Promise<ExtensionConfig> {
  const run = async (): Promise<ExtensionConfig> => {
    const entries = await readConfigEntries(area);
    const changed = change(effectiveConfig(entries));
    // Merged again: switching a hub to "use them immediately" turns its waiting addresses on.
    const next = wakeReferenced(effectiveConfig({ ...entries, [CONFIG_KEY]: changed }));
    await area.set({ [CONFIG_KEY]: next });
    return next;
  };
  const locks = navigator.locks as LockManager | undefined;
  const update = lastUpdate.then(() => (locks === undefined ? run() : locks.request(CONFIG_LOCK, run)));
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

/**
 * Runs a write that Chrome has just granted a hub origin for. If it fails, the grant goes back, unless a
 * connection that is stored now uses it.
 */
async function writeOrRelease(write: () => Promise<void>, endpoint: () => string): Promise<void> {
  try {
    await write();
  } catch (error) {
    await refresh();
    await releaseGrant(config, endpoint());
    throw error;
  }
}

// --- config edits --------------------------------------------------------------------------------
//
// Pure. An error thrown here is the sentence the user reads, and nothing is stored.

type ConnectionDraft = Omit<HubConnection, "id" | "dormant">;

interface ConnectionEdit {
  id: string;
  existing: boolean;
  /** The form when it was filled, and when it was submitted. */
  shown: ConnectionDraft;
  form: ConnectionDraft;
}

/** The fields the user changed. Everything else keeps the value that is stored by now. */
function changedFields<T extends object>(shown: T, form: T): Partial<T> {
  const changed = Object.entries(form).filter(([name, value]) => value !== shown[name as keyof T]);
  return Object.fromEntries(changed) as Partial<T>;
}

/** The scheme, host and port a credential would be sent to; `null` for something that is no address. */
function hostOf(endpoint: string): string | null {
  return hubOriginPattern(endpoint) === null ? null : new URL(endpoint.trim()).origin;
}

/** One edit on top of the connection as stored now. A credential stays with the host it was given for. */
function mergeConnection(stored: HubConnection, { shown, form }: ConnectionEdit): HubConnection {
  const changes = changedFields(shown, form);
  // The mode describes the token, so a new token brings its own.
  if (changes.token !== undefined) changes.auth = form.auth;
  if (hostOf(form.endpoint) !== hostOf(shown.endpoint)) {
    // Entered again for the new host, even where the value happens to be the old one.
    const { auth, token, allowInsecureEndpoint } = form;
    Object.assign(changes, { auth, token, allowInsecureEndpoint });
  } else if (
    hostOf(stored.endpoint) !== hostOf(shown.endpoint) &&
    (["endpoint", "auth", "token", "allowInsecureEndpoint"] as const).some((field) => field in changes)
  ) {
    throw new Error("this connection was moved to another host in another tab. Open it again to change it.");
  }
  const merged = { ...stored, ...changes };
  // Derived from the token rather than typed, so the user cannot state a wrong one.
  return { ...merged, tokenExpiresAt: expiryOfToken(merged.token) };
}

/** Adds (`existing: false`) or changes one connection, and wakes it: the user saved it. */
function putConnection(config: ExtensionConfig, edit: ConnectionEdit): ExtensionConfig {
  const { id, existing } = edit;
  const stored = config.connections.find((entry) => entry.id === id);
  const draft = stored === undefined ? edit.form : mergeConnection(stored, edit);
  const key = endpointKey(draft.endpoint);
  if (key === null) {
    throw new Error("the hub URL must not contain a user name, a password, a query (?) or a fragment (#).");
  }
  // ADR-0.12-S2 (AC-B60), judged on what would be stored: another tab may have revoked the opt-in.
  const refusal = insecureSaveRefusal({
    endpoint: draft.endpoint,
    auth: draft.auth,
    allowInsecure: draft.allowInsecureEndpoint,
  });
  if (refusal !== null) throw new Error(refusal.message);
  const twin = config.connections.find((entry) => entry.id !== id && endpointKey(entry.endpoint) === key);
  if (twin !== undefined) {
    const address = redactEndpoint(twin.endpoint);
    throw new Error(`there is already a connection to ${address}. Edit that one, or use it in a profile.`);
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

type ProfileFields = Pick<
  Profile,
  "appName" | "environment" | "sessionLabel" | "sessionStrategy" | "connectionId"
>;

interface ProfileDraft {
  id: string;
  existing: boolean;
  fields: ProfileFields;
  /** The part of `fields` the user changed. */
  changes: Partial<ProfileFields>;
  /** Only what the user changed in this form, so a decision made in another tab survives. */
  added: string[];
  removed: string[];
}

function putProfile(config: ExtensionConfig, draft: ProfileDraft): ExtensionConfig {
  const { id, existing, fields, changes, added, removed } = draft;
  const current = config.profiles.find((entry) => entry.id === id);
  if (existing && current === undefined) throw new Error("this profile was deleted in another tab.");

  let next: Profile;
  if (current?.source === "hub") {
    // The hub owns name, environment and connection; a different name is kept as a local override.
    const { appNameOverride: previous, ...rest } = current;
    const name = changes.appName ?? previous ?? "";
    next = {
      ...rest,
      sessionLabel: changes.sessionLabel ?? current.sessionLabel,
      sessionStrategy: changes.sessionStrategy ?? current.sessionStrategy,
      ...(name === "" || name === current.appName ? {} : { appNameOverride: name }),
      origins: current.origins.map((entry) =>
        removed.includes(entry.origin) ? { ...entry, state: "declined" as const } : entry,
      ),
    };
  } else {
    const { appName, environment, sessionLabel, sessionStrategy, connectionId } = { ...fields, ...current, ...changes };
    if (connectionId !== null && !config.connections.some((entry) => entry.id === connectionId)) {
      throw new Error("the chosen connection no longer exists. Choose another one.");
    }
    next = {
      id,
      appName,
      environment,
      sessionLabel,
      sessionStrategy,
      connectionId,
      source: "local",
      origins: (current?.origins ?? []).filter((entry) => !removed.includes(entry.origin)),
    };
  }
  const foreign = added.find((site) => !canHoldSite(next, site));
  if (foreign !== undefined) throw notListed(foreign);
  const profiles =
    current === undefined
      ? [...config.profiles, next]
      : config.profiles.map((entry) => (entry.id === id ? next : entry));
  return added.reduce((result, site) => assignOrigin(result, site, id), { ...config, profiles });
}

/** A site the hub does not list would be gone from its profile with the next read (`mergeHubApps`). */
function canHoldSite(profile: Profile, site: string): boolean {
  return profile.source === "local" || profile.origins.some((entry) => entry.origin === site);
}

function notListed(site: string): Error {
  return new Error(`the hub decides which sites its app has, and ${site} is not one. Use a profile of your own.`);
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
/** What the general form showed after it was filled; a save applies the difference. */
let shownGeneral: GeneralFields;
/** The connection in the form, as it was when it was opened; `null` for a new one. */
let editedConnection: HubConnection | null = null;
/** What the connection form showed after it was filled. */
let shownConnection: ConnectionDraft;
/** Counts how often the connection form was filled, so a slow save knows whether it is still its own. */
let connectionFormGeneration = 0;
/** The hub host the credential in the form was entered for. */
let credentialHost: string | null = null;
/** The profile in the form, as it was when it was opened; `null` for a new one. */
let editedProfile: Profile | null = null;
/** What the fields of the profile form showed after it was filled. */
let shownProfile: ProfileFields;

type GeneralFields = ExtensionConfig["global"];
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
  const entries = await readConfigEntries(chrome.storage.local);
  config = effectiveConfig(entries);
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
  showGeneral();
  render();
  editProfile(null);
  // Last: it fills the credential hint, which tells an observer that the page is ready.
  editConnection(null);
  // A hub granted in an earlier session must not trigger a prompt on the first Save.
  for (const entry of config.connections) void observePermission(entry.endpoint);
  if (problem !== null) say(problem, "error");
  refreshAppLists().catch(() => {
    // The last lists stay in use, and `problem` says that the storage cannot be read.
  });
}

/** What the last request for the app list of a connection brought, by connection id. */
const appListState = new Map<string, RefreshOutcome>();

/**
 * Asks the hubs for their app lists and shows each answer as it comes. The page does not wait for it.
 * Rejects only when the storage cannot be read.
 */
async function refreshAppLists(): Promise<RefreshOutcome[]> {
  // First with the lists a toolbar click fetched: the hub may list a removed address again by now.
  await forgetDropped();
  const shown: Promise<void>[] = [];
  const outcomes = await refreshHubApps(
    {
      area: chrome.storage.local,
      fetch,
      contains: containsPattern,
      now: () => Date.now(),
    },
    {
      force: true,
      onOutcome: ({ id }, outcome) => {
        appListState.set(id, outcome);
        shown.push(outcome.kind === "updated" ? forgetDropped().then(refresh) : Promise.resolve(render()));
      },
    },
  );
  await Promise.all(shown);
  return outcomes;
}

/**
 * Removes what the hubs no longer list from the stored config, so that an address which comes back is a
 * new one and waits for confirmation again. Writes only if there is something to remove.
 */
async function forgetDropped(): Promise<void> {
  try {
    if (!hasDroppedHubEntries(await readConfigEntries(chrome.storage.local))) return;
    config = await updateConfig(chrome.storage.local, (current) => current);
  } catch {
    // Every reader applies the lists again; the next refresh tries to store it again.
  }
}

/** The *Refresh* button. */
async function refreshOnRequest(): Promise<void> {
  const generation = beginStatus();
  const button = byId<HTMLButtonElement>("refresh-apps");
  button.disabled = true;
  say("Asking the hubs for their app lists…");
  try {
    const outcomes = await refreshAppLists();
    if (outcomes.length === 0) {
      sayIfCurrent(generation, "There is no connection to ask.");
    } else if (outcomes.some(({ kind }) => kind === "failed")) {
      sayIfCurrent(generation, "Not every hub gave its app list. The list of connections says why.", "warn");
    } else {
      sayIfCurrent(generation, "The app lists are up to date.", "ok");
    }
  } catch (error) {
    sayIfCurrent(generation, `Could not refresh: ${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    button.disabled = false;
  }
}

/** What the page knows about a hub's app list, or `null` before the first answer. */
function describeAppList(connection: HubConnection, apps: number): string | null {
  const outcome = appListState.get(connection.id);
  switch (outcome?.kind) {
    case "updated":
      return `App list: ${apps} ${apps === 1 ? "app" : "apps"}.`;
    case "no_list":
      return "This hub has no app list.";
    case "failed":
      return `The app list could not be fetched: ${outcome.reason}. The last one stays in use.`;
    default:
      return null;
  }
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

function showGeneral(): void {
  const { language, identity, localStore, mountAlongsideHost } = config.global;
  fill({ language, identity, store: localStore, mountAlongsideHost });
  shownGeneral = readGeneral();
}

function readGeneral(): GeneralFields {
  const { language, identity, store: chosen, mountAlongsideHost } = normalizeSettings(readForm());
  // The select does not offer the hub: a hub is chosen per profile.
  const localStore = chosen === "http" ? "chromeStorage" : chosen;
  return { language, identity, localStore, mountAlongsideHost };
}

function saveGeneral(): void {
  const changes = changedFields(shownGeneral, readGeneral());
  void commit((current) => ({ ...current, global: { ...current.global, ...changes } }), showGeneral);
}

// --- connections ---------------------------------------------------------------------------------

/** The connection form as it would be stored. */
function readConnection(): ConnectionDraft {
  const settings = normalizeSettings(readForm());
  // The token is stored the way the layer and the probe use it — `configuredCredential` trims it
  // and maps a whitespace-only paste to "none" (#110).
  const token = configuredCredential(settings.token) ?? "";
  return {
    // Stored exactly as typed, trailing slash included (#110). Only the blanks around a paste go.
    endpoint: settings.endpoint.trim(),
    auth: settings.auth,
    token,
    tokenExpiresAt: expiryOfToken(token),
    deviceName: settings.deviceName,
    allowInsecureEndpoint: settings.allowInsecureEndpoint,
    hubOrigins: select("hubOrigins").value === "apply" ? "apply" : "confirm",
  };
}

/** Opens a connection in the form, or an empty form for a new one. */
function editConnection(connection: HubConnection | null): void {
  connectionFormGeneration += 1;
  editedConnection = connection;
  credentialHost = connection === null ? null : hostOf(connection.endpoint);
  const { endpoint, auth, token, deviceName, allowInsecureEndpoint } = connection ?? DEFAULT_SETTINGS;
  fill({ endpoint, auth, token, deviceName, allowInsecureEndpoint });
  select("hubOrigins").value = connection?.hubOrigins ?? "apply";
  shownConnection = readConnection();
  byId("connection-form-title").textContent =
    connection === null ? "Add a connection" : `Edit ${redactEndpoint(connection.endpoint)}`;
  byId("connection-cancel").hidden = connection === null;
  describeCredential();
  if (connection !== null) void observePermission(connection.endpoint);
}

/**
 * Empties the credential fields when the address now names another host, and says whether it did.
 *
 * Token and cleartext opt-in were given for the old host, so they are asked for again. A token typed
 * since the form was filled or saved stays. `shownConnection` counts as well as `editedConnection`:
 * after a save that left the form open, another tab may have stored a different token or host.
 */
function dropOldCredential(): boolean {
  const host = hostOf(input("endpoint").value);
  if (editedConnection === null || host === null || host === credentialHost) return false;
  credentialHost = host;
  if (host === hostOf(shownConnection.endpoint)) return false;

  const token = input("token");
  const optIn = input("allowInsecureEndpoint");
  const given = configuredCredential(token.value) ?? "";
  const stale = given !== "" && (given === shownConnection.token || given === editedConnection.token);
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
  // A click can come without the `change` event that normally does this.
  if (dropOldCredential()) {
    say(ASK_CREDENTIAL, "warn");
    return;
  }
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
  const formGeneration = connectionFormGeneration;
  const existing = editedConnection !== null;
  const id = editedConnection?.id ?? crypto.randomUUID();
  const form = readConnection();
  const edit: ConnectionEdit = { id, existing, shown: shownConnection, form };

  // ADR-0.12-S2 (AC-B60): `putConnection` refuses a credential over plain HTTP to anything but this
  // machine, unless the labelled opt-in is ticked. It runs here — before `saveInGesture` asks Chrome
  // for the origin — so a refused endpoint is neither granted a permission nor written, and again on
  // the fresh config. An address without a usable host is left to `decideSave`, which has the message.
  let { endpoint } = form;
  if (hubOriginPattern(endpoint) !== null) {
    try {
      const planned = putConnection(config, edit).connections.find((entry) => entry.id === id);
      endpoint = planned?.endpoint ?? endpoint;
    } catch (error) {
      say(failure(error), "error");
      return;
    }
  }

  save.disabled = true;
  const write = async (): Promise<void> => {
    // It was about the address or credential before this save.
    appListState.delete(id);
    let previous: string | null = null;
    await store((current) => {
      previous = current.connections.find((entry) => entry.id === id)?.endpoint ?? null;
      return putConnection(current, edit);
    });
    if (previous !== null) await releaseGrant(config, previous);
    // Another tab may have moved the connection away from the address this one asked for.
    await releaseGrant(config, endpoint);
  };

  void saveWithGrant(endpoint, () => writeOrRelease(write, () => endpoint))
    .then((result) => {
      if (!result.ok) {
        // `permission_denied` lands here for both a session refusal and a refusal in this click;
        // neither may write settings (no `set` in the rejected branch at all).
        sayIfCurrent(generation, result.message, "error");
        return;
      }
      // While Chrome asked, the user may have opened another connection in the form.
      const sameForm = formGeneration === connectionFormGeneration;
      if (generation !== statusGeneration) {
        // A probe started meanwhile and reports on what is on screen, so the fields stay. The form
        // still belongs to the stored connection now, or the next Save would add it twice.
        if (sameForm) {
          editedConnection = config.connections.find((entry) => entry.id === id) ?? null;
          shownConnection = form;
          credentialHost = hostOf(form.endpoint);
        }
        return;
      }
      // Back to an empty form: values pasted next are for the next hub, not over this one.
      if (sameForm) editConnection(null);
      if (!existing) offerToNewProfile(id);
      say("Saved.", "ok");
    })
    .catch((error: unknown) => {
      sayIfCurrent(generation, failure(error), "error");
    })
    .finally(() => {
      save.disabled = false;
    });
}

/**
 * Persists something that names a hub, once Chrome has granted that hub's origin.
 *
 * Synchronous through the request seam: called from a submit handler, the request still runs inside
 * the user gesture.
 */
function saveWithGrant(endpoint: string, persist: () => Promise<void>): Promise<SaveDecision> {
  const finish = (permission: PermissionState): Promise<SaveDecision> =>
    saveInGesture(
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
    );

  const permission = permissionFor(endpoint);
  // A grant made in `chrome://extensions` while this page is open must be usable without a
  // reload. This branch never asks for a permission, so the extra `contains` round cannot lose a
  // gesture; a still-refused origin reaches `finish("denied")` and writes nothing.
  return permission === "denied"
    ? observePermission(endpoint).then(() => finish(permissionFor(endpoint)))
    : finish(permission);
}

// --- paste connection ----------------------------------------------------------------------------

/** What a pasted block meets in the config: its connection, and each site it lists. */
interface PasteTarget {
  /** The connection with the block's endpoint, `null` when Save adds a new one. */
  connectionId: string | null;
  sites: PasteSite[];
  /** The profile that serves the sites no profile lists, `null` without one. */
  catchAll: string | null;
}

interface PasteSite {
  appId: string;
  origin: string;
  takenBy: string | null;
  /** The user declined this site for this app before. */
  declined: boolean;
  off: boolean;
}

/** The block in the preview. `null` while the field is empty or holds no valid block. */
let pasted: { text: string; block: ConnectionBlock; needsCredential: boolean; target: PasteTarget } | null = null;

function pasteTarget(current: ExtensionConfig, block: ConnectionBlock): PasteTarget {
  const connectionId =
    current.connections.find((entry) => endpointKey(entry.endpoint) === block.endpoint)?.id ?? null;
  const catchAll = current.profiles.find((profile) => profile.id === current.catchAllProfileId);
  return {
    connectionId,
    catchAll: catchAll === undefined ? null : profileLabel(catchAll),
    sites: previewOrigins(current, block).map((entry) => ({
      ...entry,
      declined: current.profiles.some(
        (profile) =>
          connectionId !== null &&
          profile.source === "hub" &&
          profile.connectionId === connectionId &&
          profile.hubAppId === entry.appId &&
          profile.origins.some((known) => known.origin === entry.origin && known.state === "declined"),
      ),
      off: current.offOrigins.includes(entry.origin),
    })),
  };
}

const pasteText = (): HTMLTextAreaElement => byId<HTMLTextAreaElement>("paste-block");
const siteBoxes = (): HTMLInputElement[] => [
  ...byId("paste-sites").querySelectorAll<HTMLInputElement>("input[type=checkbox]"),
];

/** Shows what is in the field and returns why it cannot be used. Stores nothing. */
function readPaste(): string | null {
  const text = pasteText().value;
  input("paste-credential").value = "";
  input("paste-replace").checked = false;
  pasted = null;
  const result = text.trim() === "" ? null : parseConnectionBlock(text);
  if (result?.ok === true) {
    const { block, ignored, needsCredential } = result;
    pasted = { text, block, needsCredential, target: pasteTarget(config, block) };
    showPaste(ignored);
  }
  byId("paste-preview").hidden = pasted === null;
  byId("paste-save").hidden = pasted === null;
  byId("paste-actions").hidden = text === "";
  return result?.ok === false ? `This block cannot be used: ${result.error}.` : null;
}

function previewPaste(): void {
  beginStatus();
  const problem = readPaste();
  say(problem ?? "", problem === null ? "" : "error");
}

function cancelPaste(): void {
  pasteText().value = "";
  previewPaste();
}

function showPaste(ignored: readonly string[]): void {
  if (pasted === null) return;
  const { block, needsCredential } = pasted;
  const facts = [
    `Hub: ${block.endpoint}`,
    `Environment: ${block.environment}`,
    `Authentication: ${describePastedCredential(block, needsCredential)}`,
  ];
  if (block.deviceName !== "") facts.push(`Device name: ${block.deviceName}`);
  if (ignored.length > 0) {
    // The names are pasted text of any length.
    const names = ignored.slice(0, 10).map((name) => (name.length > 60 ? `${name.slice(0, 60)}…` : name));
    const more = ignored.length > names.length ? ` and ${ignored.length - names.length} more` : "";
    facts.push(`Ignored fields: ${names.join(", ")}${more}`);
  }
  byId("paste-facts").replaceChildren(
    ...facts.map((fact) => {
      const item = document.createElement("li");
      item.textContent = fact;
      return item;
    }),
  );
  showPasteTarget([]);
}

/** Never shows the credential, not even its length. */
function describePastedCredential(block: ConnectionBlock, needsCredential: boolean): string {
  if (block.auth === "none") return "none";
  const kind = block.auth === "secret" ? "shared secret" : "signed token";
  if (needsCredential) return `${kind}, not in the block`;
  const expiry = expiryOfToken(block.token);
  return `${kind} ••••••••${expiry === "" ? "" : `. ${describeExpiry(expiry)}`}`;
}

/** The part of the preview that depends on the stored config. Sites in `unticked` start without a tick. */
function showPasteTarget(unticked: readonly string[]): void {
  if (pasted === null) return;
  const { block, target } = pasted;
  byId("paste-replace-field").hidden = target.connectionId === null;
  byId("paste-replace-label").textContent =
    block.auth === "none"
      ? "Remove the stored credential of this hub (the block uses no authentication)"
      : "Replace the stored credential of this hub with the one from the block";
  byId("paste-no-apps").hidden = block.apps.length > 0;
  byId("paste-sites-field").hidden = target.sites.length === 0;
  byId("paste-sites").replaceChildren(
    ...target.sites.map((entry) => {
      const item = document.createElement("li");
      const label = document.createElement("label");
      label.className = "row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = entry.origin;
      box.disabled = entry.takenBy !== null;
      // Ticked like an address the hub's own app list would switch on, unless the user decided otherwise.
      box.checked = entry.takenBy === null && !entry.declined && !entry.off && !unticked.includes(entry.origin);
      const name = document.createElement("span");
      const app = block.apps.find((listed) => listed.id === entry.appId)?.name ?? entry.appId;
      const note =
        entry.takenBy !== null
          ? `, used by ${entry.takenBy}`
          : entry.off
            ? ", switched off: it stays local until you switch it on"
            : box.checked && target.catchAll !== null
              ? `, if ticked, its notes move from ${target.catchAll} to this hub`
              : "";
      name.textContent = `${entry.origin} (${app})${note}`;
      label.append(box, name);
      item.append(label);
      return item;
    }),
  );
  showPasteCredential();
}

/** A placeholder has to be filled in only where the credential would be stored. */
function pasteStoresCredential(): boolean {
  return pasted !== null && (pasted.target.connectionId === null || input("paste-replace").checked);
}

function showPasteCredential(): void {
  byId("paste-credential-field").hidden = !(pasted?.needsCredential === true && pasteStoresCredential());
}

/** What the preview was based on has changed: show it again, keeping the user's choices. */
async function renewPaste(text: string): Promise<void> {
  await refresh();
  if (pasted === null || pasted.text !== text) return;
  const unticked = siteBoxes().filter((box) => !box.disabled && !box.checked).map((box) => box.value);
  pasted.target = pasteTarget(config, pasted.block);
  showPasteTarget(unticked);
}

/**
 * Saves the pasted block. Synchronous through the permission request, like `save_`.
 *
 * What is stored is what the preview shows: a changed text or a changed config leads to a new preview.
 */
function savePaste(): void {
  if (pasted === null || pasted.text !== pasteText().value) {
    previewPaste();
    return;
  }
  const generation = beginStatus();
  const { text, block, needsCredential, target } = pasted;
  const storesCredential = pasteStoresCredential();
  const typed = needsCredential && storesCredential ? input("paste-credential").value.trim() : "";
  // The block's own rule: `<…>` is a placeholder, not a credential.
  if (needsCredential && storesCredential && (typed === "" || /^<[^<>]*>$/.test(typed))) {
    say("Enter the credential of this hub, then save.", "error");
    input("paste-credential").focus();
    return;
  }
  const choice = {
    ticked: siteBoxes().filter((box) => box.checked).map((box) => box.value),
    token: typed,
    replaceCredential: input("paste-replace").checked,
  };

  /** SEC-18 is judged on the connection as it would be stored: only its own opt-in counts. */
  const apply = (current: ExtensionConfig): { next: ExtensionConfig; connection: HubConnection } => {
    const next = applyConnectionBlock(current, block, choice);
    const connection = next.connections.find((entry) => endpointKey(entry.endpoint) === block.endpoint);
    if (connection === undefined) throw new Error("the block has no usable hub.");
    const refusal = insecureSaveRefusal({
      endpoint: connection.endpoint,
      auth: connection.auth,
      allowInsecure: connection.allowInsecureEndpoint,
    });
    if (refusal !== null) {
      throw new Error(
        `${refusal.message} A pasted block cannot allow it: to accept the risk, save this connection by hand below.`,
      );
    }
    return { next, connection };
  };

  let connection: HubConnection;
  try {
    ({ connection } = apply(config));
  } catch (error) {
    say(failure(error), "error");
    return;
  }

  let changed = false;
  const write = async (): Promise<void> => {
    appListState.delete(connection.id);
    await store((current) => {
      if (JSON.stringify(pasteTarget(current, block)) !== JSON.stringify(target)) {
        changed = true;
        throw new Error("the connections or sites have changed in the meantime. Check the preview and save again.");
      }
      const applied = apply(current);
      connection = applied.connection;
      return applied.next;
    });
    await forgetClickedSites(choice.ticked);
  };
  const buttons = [byId<HTMLButtonElement>("paste-save"), byId<HTMLButtonElement>("paste-cancel")];
  for (const button of buttons) button.disabled = true;
  void saveWithGrant(connection.endpoint, () => writeOrRelease(write, () => connection.endpoint))
    .then((result) => {
      if (!result.ok) {
        sayIfCurrent(generation, result.message, "error");
        return;
      }
      // While Chrome asked, the user may have pasted another block. That one stays.
      if (pasteText().value === text) {
        pasteText().value = "";
        readPaste();
      }
      if (generation !== statusGeneration) return;
      const { id } = connection;
      const unused = !config.profiles.some((profile) => profile.connectionId === id);
      if (unused) offerToNewProfile(id, block.environment);
      // Keep the hub that was just pasted on screen in the connection form: "Test connection" reads
      // the form, so without this it would test an empty URL right after a successful paste.
      editConnection(connection);
      say(
        target.connectionId !== null && !choice.replaceCredential
          ? "Saved. The stored credential was kept."
          : unused
            ? "Saved. Now add a profile with the address of your app."
            : "Saved.",
        "ok",
      );
    })
    .catch(async (error: unknown) => {
      sayIfCurrent(generation, failure(error), "error");
      if (changed) await renewPaste(text);
    })
    .finally(() => {
      for (const button of buttons) button.disabled = false;
    });
}

/** Deletes a hub with the profiles its app list made. The user's own profiles have to let go of it first. */
function deleteConnection_(connection: HubConnection): void {
  const users = config.profiles.filter((profile) => profile.connectionId === connection.id);
  const own = users.filter((profile) => profile.source === "local");
  if (own.length > 0) {
    refuse(`This connection is used by ${own.map(profileLabel).join(" and ")}. Change those profiles first.`);
    return;
  }
  const apps =
    users.length === 0
      ? ""
      : ` The apps it lists go with it: ${users.map(profileLabel).join(", ")}. Notes on the hub stay there.`;
  ask(`Delete the connection to ${redactEndpoint(connection.endpoint)}?${apps}`, "Delete", () => {
    void commit(
      (current) => {
        const stored = current.connections.filter((entry) => entry.id === connection.id);
        if (stored.length > 0 && !stored.some((entry) => entry.endpoint === connection.endpoint)) {
          throw new Error("this connection has another address now. Check it and delete it again.");
        }
        const next = deleteConnection(current, connection.id);
        if (next === null) throw new Error("a profile uses this connection now.");
        return next;
      },
      async () => {
        appListState.delete(connection.id);
        if (editedConnection?.id === connection.id) editConnection(null);
        if (editedProfile?.source === "hub" && editedProfile.connectionId === connection.id) editProfile(null);
        await forgetAppList(connection.id);
        await releaseGrant(config, connection.endpoint);
      },
    );
  });
}

async function forgetAppList(connectionId: string): Promise<void> {
  try {
    await chrome.storage.local.remove([HUB_APPS_PREFIX + connectionId]);
  } catch {
    // Nothing reads the list of a connection that does not exist.
  }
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
  shownProfile = readProfile();
  byId<HTMLTextAreaElement>("origins").value = (site === undefined ? sitesOf(profile) : [site]).join("\n");
  // The hub decides these two for its own apps.
  const fromHub = profile?.source === "hub";
  select("environment").disabled = fromHub;
  select("connectionId").disabled = fromHub;
  byId("profile-form-title").textContent = profile === null ? "Add a profile" : `Edit ${profileLabel(profile)}`;
  byId("profile-cancel").hidden = profile === null;
}

function readProfile(): ProfileFields {
  const { appName, environment, sessionLabel, sessionStrategy } = normalizeSettings(readForm());
  return {
    appName: appName.trim(),
    environment,
    sessionLabel,
    sessionStrategy,
    connectionId: select("connectionId").value || null,
  };
}

/**
 * An untouched new profile uses the hub that was just added; the choice stays visible in the form. A
 * pasted hub also brings its environment.
 */
function offerToNewProfile(connectionId: string, environment?: string): void {
  const untouched =
    editedProfile === null &&
    input("appName").value === "" &&
    byId<HTMLTextAreaElement>("origins").value.trim() === "" &&
    select("connectionId").value === "";
  if (!untouched) return;
  select("connectionId").value = connectionId;
  if (environment === undefined) return;
  select("environment").value = environment;
  input("appName").focus();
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
  const fields = readProfile();
  const draft: ProfileDraft = {
    id: editedProfile?.id ?? crypto.randomUUID(),
    existing: editedProfile !== null,
    fields,
    changes: changedFields(shownProfile, fields),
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
  const choice = select("catchAllProfileId");
  const id = choice.value || null;
  const untouched = choice.value === choice.dataset.stored;
  void commit((current) => {
    if (untouched) return current;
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
  const target = current.profiles.find((entry) => entry.id === profileId);
  if (target === undefined) throw new Error("the chosen profile no longer exists.");
  // The hub may have dropped the site since the list was drawn. Its present owner must not lose it then.
  if (!canHoldSite(target, site)) throw notListed(site);
  return assignOrigin(current, site, profileId);
}

/** The address stays unused for these apps, also after a refresh. Other profiles can still have it. */
function declineSite(site: string, waiting: readonly Profile[]): void {
  void commit((current) => waiting.reduce((next, { id }) => declineOrigin(next, site, id), current));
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
    ...config.connections.map((entry) => ({ value: entry.id, label: redactEndpoint(entry.endpoint) })),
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
  const appList = describeAppList(connection, users.filter((profile) => profile.source === "hub").length);
  if (appList !== null) details.push(appList);
  const address = redactEndpoint(connection.endpoint);
  return row(address, details, [
    rowButton("Edit", address, () => {
      editConnection(connection);
      input("endpoint").focus();
    }),
    rowButton("Delete", address, () => deleteConnection_(connection)),
  ]);
}

function profileRow(profile: Profile): HTMLLIElement {
  const label = profileLabel(profile);
  const connection = config.connections.find((entry) => entry.id === profile.connectionId);
  const sites = sitesOf(profile);
  const details = [
    connection !== undefined
      ? `Notes go to ${redactEndpoint(connection.endpoint)}.`
      : profile.connectionId === null
        ? "Notes stay in this browser."
        : "The connection no longer exists, so notes stay in this browser.",
    sites.length > 0 ? `Sites: ${sites.join(", ")}` : "No sites.",
  ];
  const inState = (state: "pending" | "declined"): string =>
    profile.origins.filter((entry) => entry.state === state).map((entry) => entry.origin).join(", ");
  if (inState("pending") !== "") details.push(`Waiting for confirmation: ${inState("pending")}`);
  if (inState("declined") !== "") details.push(`Declined: ${inState("declined")}`);
  if (profile.source === "hub" && profile.appNameOverride !== undefined) {
    details.push(`The hub calls it ${profile.appName}.`);
  }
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
  first: readonly HTMLElement[] = [],
): HTMLLIElement {
  const choice = document.createElement("select");
  choice.setAttribute("aria-label", `Profile for ${site}`);
  fillSelect(choice, choices, chosen);
  return row(site, [detail], [
    ...first,
    choice,
    rowButton(action, site, () => apply(choice.value)),
    rowButton("Switch off", site, () => switchSiteOff(site)),
  ]);
}

const choiceOf = (profile: Profile): Choice => ({ value: profile.id, label: profileLabel(profile) });

const hubChoiceOf = (profile: Profile): Choice => ({ value: profile.id, label: labelWithHub(profile) });

/** With the hub: two hubs can list an app of the same name. */
function labelWithHub(profile: Profile): string {
  const connection = config.connections.find((entry) => entry.id === profile.connectionId);
  return connection === undefined ? profileLabel(profile) : `${profileLabel(profile)}, ${redactEndpoint(connection.endpoint)}`;
}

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
      const waiting = config.profiles.filter((profile) =>
        profile.origins.some((entry) => entry.origin === site && entry.state === "pending"),
      );
      const only = waiting.length === 1 ? waiting[0] : undefined;
      return siteRow(
        site,
        waiting.length === 0
          ? "No profile has this site."
          : `Not used until you confirm it. Listed by ${waiting.map(labelWithHub).join(" and ")}.`,
        [
          { value: "", label: "New profile…" },
          ...config.profiles
            .filter((profile) => canHoldSite(profile, site))
            .map((profile) => (waiting.includes(profile) && only === undefined ? hubChoiceOf(profile) : choiceOf(profile))),
        ],
        waiting[0]?.id ?? "",
        "Assign to profile",
        (profileId) => {
          if (profileId !== "") {
            assignSite(site, profileId);
            return;
          }
          editProfile(null, site);
          input("appName").focus();
        },
        [
          ...(only === undefined ? [] : [rowButton("Confirm", site, () => assignSite(site, only.id))]),
          ...(waiting.length === 0 ? [] : [rowButton("Decline", site, () => declineSite(site, waiting))]),
        ],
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
        claimants.map(hubChoiceOf),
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

/**
 * Explains which profile and hub a page address would use, from the stored config.
 * Pure so the same sentence can be tested without a DOM.
 */
export function describePageRouting(config: ExtensionConfig, raw: string): string {
  const value = raw.trim();
  if (value === "") return "Enter a full page address first (scheme, host and port).";
  let origin: string | null = null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("scheme");
    origin = url.origin;
  } catch {
    origin = null;
  }
  if (origin === null) return "That is not a full page address: include scheme, host and port.";
  const resolution = resolveOrigin(config, origin);
  if (resolution.kind === "local") {
    return resolution.reason === "disabled"
        ? "Switched off for this site: its notes stay in this browser."
        : resolution.reason === "conflict"
          ? "Two profiles claim this site, so it stays local until you remove the conflict."
          : "No profile covers this site; its notes stay in this browser.";
  }
  const where =
    resolution.connection === null
      ? "local notes (no hub)"
      : `hub ${redactEndpoint(resolution.connection.endpoint)}`;
  return (
    `Profile "${profileLabel(resolution.profile)}" — ${where}` +
    (resolution.via === "catch-all" ? " (catch-all)" : "")
  );
}

function pageOrigin(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}


let registerCandidate: { origin: string; connection: HubConnection } | null = null;

function setRegisterState(text: string, kind: "" | "ok" | "error" | "busy" = ""): void {
  const el = byId("register-app-result");
  el.textContent = text;
  (el as HTMLElement).dataset.kind = kind;
}

function updateRegisterAction(raw: string): void {
  const row = byId("register-app-row");
  const hint = byId("register-app-hint");
  const button = byId<HTMLButtonElement>("register-app-run");
  registerCandidate = null;
  setRegisterState("");
  hint.textContent = "";
  hint.hidden = true;
  row.hidden = true;
  const origin = pageOrigin(raw);
  if (origin === null) return;
  const resolution = resolveOrigin(config, origin);
  if (resolution.kind !== "local" || resolution.reason === "disabled" || resolution.reason === "conflict") return;
  // Default (always): tell the user what to do.
  const adminHint = `This site is not registered for a hub app. Default: ask a hub admin to add this origin under Hub Admin → Apps: ${origin}`;
  hint.textContent = adminHint;
  hint.hidden = false;
  // Optional: offer self-registration only when a concrete hub connection exists and uses a token.
  const conn = config.connections.length === 1
    ? config.connections[0]
    : (config.catchAllProfileId ? (config.connections.find((c) => c.id === (config.profiles.find(p => p.id === config.catchAllProfileId)?.connectionId)) ?? null) : null);
  if (!conn) {
    hint.textContent = adminHint + " (To self-register, configure exactly one hub connection with a token that has the \"apps\" capability.)";
    return;
  }
  if (conn.auth !== "token" || configuredCredential(conn.token) === null) {
    hint.textContent = adminHint + " (Self-register needs this connection to use a signed token with the \"apps\" capability.)";
    return;
  }
  registerCandidate = { origin, connection: conn };
  row.hidden = false;
  button.disabled = false;
  button.textContent = `Register ${origin} on ${redactEndpoint(conn.endpoint)}`;
}

async function runRegisterApp(): Promise<void> {
  if (registerCandidate === null) return;
  const { origin, connection } = registerCandidate;
  const button = byId<HTMLButtonElement>("register-app-run");
  button.disabled = true;
  setRegisterState("Registering…", "busy");
  const name = origin.replace(/^https?:\/\//, "");
  const outcome = await registerHubApp(connection, name, [origin], { fetch: fetch.bind(globalThis), contains: containsPattern });
  if (!outcome.ok) {
    setRegisterState(outcome.reason, "error");
    button.disabled = false;
    return;
  }
  // Refresh the hub's app list so the new app is known locally, then re-check routing.
  setRegisterState("Registered. Refreshing app list…", "busy");
  try {
    const refreshed = await refreshConnection(connection, { area: chrome.storage.local as unknown as StorageArea, fetch: fetch.bind(globalThis), contains: containsPattern, now: () => Date.now() }, { force: true });
    appListState.set(connection.id, refreshed);
  } catch {
    // registration already succeeded; list refresh is best-effort
  }
  await refresh();
  setRegisterState(`Registered ${origin} as app "${outcome.app.name}". Add/assign it to a profile if needed, then reload the page.`, "ok");
  button.disabled = false;
}

/** Shows the routing answer for the address typed in the options page. */
function checkProfileForUrl(): void {
  const raw = input("profile-check-url").value;
  byId("profile-check-result").textContent = describePageRouting(config, raw);
  updateRegisterAction(raw);
}

/**
 * Fills the setup checklist from the saved configuration. Read-only: it changes nothing and
 * makes no network request (only `chrome.permissions.contains` for local grant state).
 */
async function runSetupCheck(): Promise<void> {
  const list = byId("setup-checklist");
  list.textContent = "";
  const add = (ok: boolean | null, text: string): void => {
    const item = document.createElement("li");
    item.dataset.kind = ok === true ? "ok" : ok === false ? "error" : "info";
    item.textContent = `${ok === true ? "✓" : ok === false ? "✗" : "•"} ${text}`;
    list.append(item);
  };
  if (config.connections.length === 0) {
    add(false, "No connection yet — add your hub under Connections.");
  } else {
    for (const connection of config.connections) {
      const pattern = hubOriginPattern(connection.endpoint);
      const granted = pattern !== null && (await containsPattern(pattern));
      const problems: string[] = [];
      if (connection.auth !== "none" && connection.token === "") problems.push("credential missing");
      if (pattern === null) problems.push("hub address is not a valid URL");
      else if (!granted) problems.push("host permission not granted yet — save the connection or check chrome://extensions");
      add(
        problems.length === 0,
        `Connection ${redactEndpoint(connection.endpoint)}: ${problems.length === 0 ? "ready" : problems.join("; ")}`,
      );
    }
  }
  const hubProfiles = config.profiles.filter((profile) => profile.connectionId !== null);
  let appLists: Record<string, unknown> = {};
  try {
    appLists = config.connections.length === 0
      ? {}
      : await chrome.storage.local.get(config.connections.map((entry) => HUB_APPS_PREFIX + entry.id));
  } catch {
    // Best effort: the checklist still works without cached app lists.
  }
  const appListOf = (connectionId: string | null) => {
    if (connectionId === null) return null;
    const cached = appLists[HUB_APPS_PREFIX + connectionId] as { list?: unknown } | undefined;
    return cached !== null && typeof cached === "object" ? parseHubAppList(cached.list) : null;
  };
  if (hubProfiles.length === 0) {
    add(false, "No profile sends notes to a hub yet — add a profile and choose your connection.");
  } else {
    for (const profile of hubProfiles) {
      const connection = config.connections.find((entry) => entry.id === profile.connectionId);
      const where = connection === undefined ? "missing connection" : redactEndpoint(connection.endpoint);
      const sites = profile.origins.filter((entry) => entry.state === "on").map((entry) => entry.origin);
      if (sites.length === 0) add(false, `Profile "${profileLabel(profile)}" → ${where}: no site assigned yet.`);
      else add(true, `Profile "${profileLabel(profile)}" → ${where}: ${sites.join(", ")}`);
      const pending = profile.origins.filter((entry) => entry.state === "pending").map((entry) => entry.origin);
      if (pending.length > 0) {
        add(false, `Profile "${profileLabel(profile)}": waiting for confirmation: ${pending.join(", ")} (see Sites).`);
      }
      // Default "extension reports the need": a hub may not know an origin until an operator adds it.
      const list = appListOf(profile.connectionId);
      if (list !== null && sites.length > 0) {
        const listed = new Set(list.apps.flatMap((app) => app.origins));
        const missing = sites.filter((origin) => !listed.has(origin));
        if (missing.length > 0) {
          add(false, `Not registered as a hub app: ${missing.join(", ")} — ask an admin to add it under Hub Admin → Apps, or register it with a token that has the "apps" capability.`);
        }
      }
    }
  }
  const catchAll = config.profiles.find((profile) => profile.id === config.catchAllProfileId);
  if (catchAll !== undefined) {
    const connection = config.connections.find((entry) => entry.id === catchAll.connectionId);
    add(
      catchAll.connectionId !== null,
      `Pages without a profile use "${profileLabel(catchAll)}"` +
        (connection === undefined ? " (local notes; no connection)" : ` → ${redactEndpoint(connection.endpoint)}`),
    );
  }
  add(null, "Existing notes stored in this browser stay local; reload the page after changing a profile.");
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
  onSubmit("paste-form", savePaste);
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
  onClick("paste-cancel", cancelPaste);
  onClick("connection-cancel", () => editConnection(null));
  onClick("profile-cancel", () => editProfile(null));
  onClick("test-connection", () => void testConnection_());
  onClick("refresh-apps", () => void refreshOnRequest());
  onClick("register-app-run", () => void runRegisterApp());
  onClick("session-label-today", () => {
    input("sessionLabel").value = todayLabel();
  });
  onClick("profile-check-run", checkProfileForUrl);
  onClick("setup-check-run", () => void runSetupCheck());
  input("profile-check-url").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      checkProfileForUrl();
    }
  });
  onClick("token-toggle", () => {
    const field = input("token");
    const show = field.type === "password";
    field.type = show ? "text" : "password";
    byId("token-toggle").textContent = show ? "Hide" : "Show";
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
  pasteText().addEventListener("input", previewPaste);
  input("paste-replace").addEventListener("change", showPasteCredential);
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

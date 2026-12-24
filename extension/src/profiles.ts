/**
 * Profiles — which page address uses which app name, hub and credential (FR-6.37, FR-6.38).
 *
 * Mount, relay, review and options page all read the same stored config through this module, so
 * they cannot disagree about a site. `resolveOrigin` is the binding rule: a page gets a hub only if
 * it matches a profile with a connection, or through the catch-all. A conflict or a dangling or
 * ambiguous connection reference ends in local mode, never in another hub. Invalid entries are
 * dropped on reading, `offOrigins` included: such a site is not switched off and can fall to the
 * catch-all.
 *
 * Pure: no `chrome.*`, no DOM, and no function changes its input.
 */
import { normaliseOrigin, parseOriginInput } from "../../src/core/origin";
import { HUB_APPS_PREFIX, parseHubAppList, type HubAppList } from "./hub-apps";
import { DEFAULT_SETTINGS, normalizeSettings, type ExtensionSettings } from "./settings";

/** Written by the options page only. */
export const CONFIG_KEY = "bluepencil:config:v2";

/** The flat settings of 0.19 and older; read while no v2 config exists, never written here. */
const V1_SETTINGS_KEY = "bluepencil:settings";

/** The keys `configFrom` reads. */
export const CONFIG_KEYS = [CONFIG_KEY, V1_SETTINGS_KEY] as const;

export interface ExtensionConfig {
  version: 2;
  global: {
    language: ExtensionSettings["language"];
    identity: ExtensionSettings["identity"];
    /** The store of every page without a connection. */
    localStore: Exclude<ExtensionSettings["store"], "http">;
    mountAlongsideHost: boolean;
  };
  connections: HubConnection[];
  profiles: Profile[];
  /** Applies to every page no profile matches. Always a `source: "local"` profile. */
  catchAllProfileId: string | null;
  /** Sites switched off locally. No refresh or paste changes this list. */
  offOrigins: string[];
}

export interface HubConnection {
  id: string;
  endpoint: string;
  auth: ExtensionSettings["auth"];
  token: string;
  tokenExpiresAt: string;
  deviceName: string;
  allowInsecureEndpoint: boolean;
  /** Whether addresses supplied by the hub are used at once or only after confirmation. */
  hubOrigins: "apply" | "confirm";
  /** The deselected hub of a v1 installation. `true` only from `migrateSettings`. */
  dormant: boolean;
}

export interface ProfileOrigin {
  origin: string;
  state: "on" | "declined" | "pending";
}

export interface Profile {
  id: string;
  appName: string;
  /** Source `hub`: the local name, wins over `appName`. */
  appNameOverride?: string;
  /** `null` keeps the notes in the browser. */
  connectionId: string | null;
  environment: ExtensionSettings["environment"];
  sessionLabel: string;
  sessionStrategy: ExtensionSettings["sessionStrategy"];
  source: "local" | "hub";
  hubAppId?: string;
  origins: ProfileOrigin[];
}

export type Resolution =
  | {
      kind: "profile";
      profile: Profile;
      connection: HubConnection | null;
      via: "local" | "hub" | "catch-all";
    }
  | { kind: "local"; reason: "unknown" | "disabled" | "conflict" };

// --- reading -------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordsIn(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** An id that can be referenced. An entry without one is unreachable and is dropped. */
function idOf(raw: Record<string, unknown>): string | null {
  return typeof raw.id === "string" && raw.id !== "" ? raw.id : null;
}

function localStoreOf(store: ExtensionSettings["store"]): ExtensionConfig["global"]["localStore"] {
  return store === "http" ? "chromeStorage" : store;
}

function emptyConfig(): ExtensionConfig {
  return {
    version: 2,
    global: {
      language: DEFAULT_SETTINGS.language,
      identity: DEFAULT_SETTINGS.identity,
      localStore: localStoreOf(DEFAULT_SETTINGS.store),
      mountAlongsideHost: DEFAULT_SETTINGS.mountAlongsideHost,
    },
    connections: [],
    profiles: [],
    catchAllProfileId: null,
    offOrigins: [],
  };
}

/** A typed, pasted or hub-supplied site origin in canonical form; "unassigned" is refused too. */
export function parseSiteOrigin(input: unknown): string | null {
  const parsed = parseOriginInput(input);
  return parsed.ok ? parsed.origin : null;
}

/**
 * The identity of a hub: origin plus path without trailing slash, or `null` when the value is not
 * an address the relay could use (`baseOf` in `hub-fetch.ts` has the same idea of one).
 */
export function endpointKey(endpoint: string): string | null {
  try {
    const url = new URL(endpoint.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "") return null;
    if (url.search !== "" || url.hash !== "") return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function normalizeConnection(raw: Record<string, unknown>): HubConnection | null {
  const id = idOf(raw);
  const fields = normalizeSettings(raw);
  if (id === null || fields.endpoint.trim() === "") return null;
  return {
    ...connectionFields(fields),
    id,
    hubOrigins: raw.hubOrigins === "apply" ? "apply" : "confirm",
    dormant: raw.dormant === true,
  };
}

/** The fields a connection shares with the flat settings, and nothing else of the source object. */
function connectionFields(settings: Pick<ExtensionSettings, "endpoint" | "auth" | "token" | "tokenExpiresAt" | "deviceName" | "allowInsecureEndpoint">) {
  const { endpoint, auth, token, tokenExpiresAt, deviceName, allowInsecureEndpoint } = settings;
  return { endpoint, auth, token, tokenExpiresAt, deviceName, allowInsecureEndpoint };
}

/** The fields a profile shares with the flat settings. */
function profileFields(settings: Pick<ExtensionSettings, "appName" | "environment" | "sessionLabel" | "sessionStrategy">) {
  const { appName, environment, sessionLabel, sessionStrategy } = settings;
  return { appName, environment, sessionLabel, sessionStrategy };
}

/** One entry per site. Of two spellings with different states the more restrictive one counts. */
function normalizeOrigins(value: unknown): ProfileOrigin[] {
  const rank = { on: 0, pending: 1, declined: 2 } as const;
  const states = new Map<string, ProfileOrigin["state"]>();
  for (const raw of recordsIn(value)) {
    const origin = parseSiteOrigin(raw.origin);
    if (origin === null) continue;
    const state = raw.state === "on" || raw.state === "declined" ? raw.state : "pending";
    const known = states.get(origin);
    if (known === undefined || rank[state] > rank[known]) states.set(origin, state);
  }
  return [...states].map(([origin, state]) => ({ origin, state }));
}

function normalizeProfile(raw: Record<string, unknown>): Profile | null {
  const id = idOf(raw);
  if (id === null) return null;
  return {
    id,
    ...profileFields(normalizeSettings(raw)),
    connectionId: typeof raw.connectionId === "string" ? raw.connectionId : null,
    // Only a literal "local" outranks the hub and may be the catch-all.
    source: raw.source === "local" ? "local" : "hub",
    origins: normalizeOrigins(raw.origins),
    ...(typeof raw.appNameOverride === "string" ? { appNameOverride: raw.appNameOverride } : {}),
    ...(typeof raw.hubAppId === "string" ? { hubAppId: raw.hubAppId } : {}),
  };
}

/** Field-by-field validation of a stored v2 config. Anything that is not one reads as empty. */
export function normalizeConfig(value: unknown): ExtensionConfig {
  if (!isRecord(value) || value.version !== 2) return emptyConfig();
  const global = isRecord(value.global) ? value.global : {};
  const shared = normalizeSettings({ ...global, store: global.localStore });
  const profiles = recordsIn(value.profiles).map(normalizeProfile).filter((entry) => entry !== null);
  const off = Array.isArray(value.offOrigins) ? value.offOrigins.map(parseSiteOrigin) : [];
  const config: ExtensionConfig = {
    version: 2,
    global: {
      language: shared.language,
      identity: shared.identity,
      localStore: localStoreOf(shared.store),
      mountAlongsideHost: shared.mountAlongsideHost,
    },
    connections: recordsIn(value.connections).map(normalizeConnection).filter((entry) => entry !== null),
    profiles,
    catchAllProfileId: typeof value.catchAllProfileId === "string" ? value.catchAllProfileId : null,
    offOrigins: [...new Set(off.filter((origin) => origin !== null))],
  };
  return catchAllOf(config) === null ? { ...config, catchAllProfileId: null } : config;
}

/**
 * The v1 settings as a config: one catch-all profile, plus the hub if one was entered. Fixed ids
 * make every reader derive the same result until the options page stores it.
 */
export function migrateSettings(settings: ExtensionSettings): ExtensionConfig {
  const hasEndpoint = settings.endpoint.trim() !== "";
  const usesHub = settings.store === "http" && hasEndpoint;
  return {
    version: 2,
    global: {
      language: settings.language,
      identity: settings.identity,
      localStore: localStoreOf(settings.store),
      mountAlongsideHost: settings.mountAlongsideHost,
    },
    connections: hasEndpoint
      ? [{ id: "conn-v1", ...connectionFields(settings), hubOrigins: "apply", dormant: !usesHub }]
      : [],
    profiles: [
      {
        id: "profile-v1",
        ...profileFields(settings),
        connectionId: usesHub ? "conn-v1" : null,
        source: "local",
        origins: [],
      },
    ],
    catchAllProfileId: "profile-v1",
    offOrigins: [],
  };
}

/**
 * The config of a `chrome.storage.local` read. A present but unreadable v2 value is an empty config,
 * not a reason to migrate again: that would bring back a hub and token the user has replaced.
 */
export function configFrom(entries: Record<string, unknown>): ExtensionConfig {
  if (entries[CONFIG_KEY] !== undefined) return normalizeConfig(entries[CONFIG_KEY]);
  if (entries[V1_SETTINGS_KEY] !== undefined) {
    return migrateSettings(normalizeSettings(entries[V1_SETTINGS_KEY]));
  }
  return emptyConfig();
}

// --- resolving -----------------------------------------------------------------------------------

/** The only element, or `null` for none and for several: an ambiguous id names nothing. */
function only<T>(items: readonly T[]): T | null {
  return items.length === 1 ? (items[0] ?? null) : null;
}

function catchAllOf(config: ExtensionConfig): Profile | null {
  const named = only(config.profiles.filter((profile) => profile.id === config.catchAllProfileId));
  return named?.source === "local" ? named : null;
}

function claims(profile: Profile, origin: string): boolean {
  return profile.origins.some((entry) => entry.origin === origin && entry.state === "on");
}

/**
 * Which profile and hub a page address uses; the first match wins (spec, *Resolution*).
 *
 * `origin` is what the browser says about the tab or sender, never a value from the page.
 */
export function resolveOrigin(config: ExtensionConfig, origin: string | null): Resolution {
  const site = normaliseOrigin(origin);
  const catchAll = catchAllOf(config);
  if (site === null) {
    return catchAll !== null && catchAll.connectionId === null
      ? { kind: "profile", profile: catchAll, connection: null, via: "catch-all" }
      : { kind: "local", reason: "unknown" };
  }
  if (config.offOrigins.includes(site)) return { kind: "local", reason: "disabled" };

  for (const source of ["local", "hub"] as const) {
    const matches = config.profiles.filter((profile) => profile.source === source && claims(profile, site));
    if (matches.length > 1) return { kind: "local", reason: "conflict" };
    if (matches[0] !== undefined) return withConnection(config, matches[0], source);
  }
  return catchAll === null
    ? { kind: "local", reason: "unknown" }
    : withConnection(config, catchAll, "catch-all");
}

function withConnection(
  config: ExtensionConfig,
  profile: Profile,
  via: "local" | "hub" | "catch-all",
): Resolution {
  if (profile.connectionId === null) return { kind: "profile", profile, connection: null, via };
  const connection = only(config.connections.filter((entry) => entry.id === profile.connectionId));
  // No fallback: another connection or the catch-all would be somebody else's hub.
  if (connection === null) return { kind: "local", reason: "unknown" };
  return { kind: "profile", profile, connection, via };
}

/** The flat settings mount and relay work with. Without a connection they name no hub at all. */
export function settingsFor(config: ExtensionConfig, resolution: Resolution): ExtensionSettings {
  const { language, identity, localStore, mountAlongsideHost } = config.global;
  const local: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    language,
    identity,
    mountAlongsideHost,
    store: localStore,
  };
  if (resolution.kind === "local") return local;

  const { profile, connection } = resolution;
  const settings: ExtensionSettings = { ...local, ...profileFields(profile) };
  // The hub names its apps; a local name for one wins.
  if (profile.source === "hub") settings.appName = profile.appNameOverride ?? profile.appName;
  if (connection === null) return settings;
  return { ...settings, store: "http", ...connectionFields(connection) };
}

// --- hub app lists -------------------------------------------------------------------------------

/** The list cached for this connection, or `null` when it is invalid or came from another endpoint. */
function cachedList(connection: HubConnection, caches: Readonly<Record<string, unknown>>): HubAppList | null {
  const cache = Object.hasOwn(caches, connection.id) ? caches[connection.id] : undefined;
  if (!isRecord(cache) || typeof cache.endpoint !== "string") return null;
  const key = endpointKey(cache.endpoint);
  if (key === null || key !== endpointKey(connection.endpoint)) return null;
  return parseHubAppList(cache.list);
}

/** An id no profile has: a second one would make the first, maybe the catch-all, ambiguous. */
function freeProfileId(profiles: readonly Profile[], base: string): string {
  let id = base;
  for (let n = 2; profiles.some((profile) => profile.id === id); n += 1) id = `${base}-${n}`;
  return id;
}

/** Bring the hub profiles of one connection in line with its list. */
function mergeList(profiles: readonly Profile[], connection: HubConnection, list: HubAppList): Profile[] {
  const apply = connection.hubOrigins === "apply";
  const fromHub = (app: HubAppList["apps"][number], known?: Profile) => ({
    appName: app.name,
    environment: list.environment,
    // Only what the list names stays, so a removed or moved origin is gone from this profile.
    origins: app.origins.map((origin): ProfileOrigin => {
      const state = known?.origins.find((entry) => entry.origin === origin)?.state ?? "pending";
      return { origin, state: apply && state === "pending" ? "on" : state };
    }),
  });

  const isOwn = (profile: Profile) => profile.source === "hub" && profile.connectionId === connection.id;
  const merged = profiles.flatMap((profile) => {
    if (!isOwn(profile)) return [profile];
    const app = list.apps.find((entry) => entry.id === profile.hubAppId);
    return app === undefined ? [] : [{ ...profile, ...fromHub(app, profile) }];
  });
  for (const app of list.apps) {
    if (merged.some((profile) => isOwn(profile) && profile.hubAppId === app.id)) continue;
    merged.push({
      id: freeProfileId(merged, `hub:${connection.id}:${app.id}`),
      connectionId: connection.id,
      sessionLabel: DEFAULT_SETTINGS.sessionLabel,
      sessionStrategy: DEFAULT_SETTINGS.sessionStrategy,
      source: "hub",
      hubAppId: app.id,
      ...fromHub(app),
    });
  }
  return merged;
}

/**
 * The config with the cached hub lists applied (spec, *Merge rules*); `caches` is keyed by connection
 * id. A hub changes only the hub profiles of its own connection: not another hub's, not a local one,
 * not `offOrigins` and no connection field. Who wins an origin stays the decision of `resolveOrigin`.
 *
 * A dormant hub no profile references is not asked, so a list cached for it does not count either: it
 * would wake the hub.
 */
export function mergeHubApps(config: ExtensionConfig, caches: Readonly<Record<string, unknown>>): ExtensionConfig {
  let { profiles } = config;
  for (const connection of appListConnections(config)) {
    const list = cachedList(connection, caches);
    if (list !== null) profiles = mergeList(profiles, connection, list);
  }
  return { ...config, profiles };
}

/** What every reader uses: the config of a `chrome.storage.local` read with its cached hub lists. */
export function effectiveConfig(entries: Record<string, unknown>): ExtensionConfig {
  const caches = Object.entries(entries)
    .filter(([key]) => key.startsWith(HUB_APPS_PREFIX))
    .map(([key, value]) => [key.slice(HUB_APPS_PREFIX.length), value] as const);
  return mergeHubApps(configFrom(entries), Object.fromEntries(caches));
}

/**
 * Whether the stored config still has a hub app or site that the cached lists no longer name.
 *
 * Readers ignore such an entry, but its old state would count again if the hub listed the address a
 * second time. The options page stores the merged config then, so that a new listing is a new address.
 */
export function hasDroppedHubEntries(entries: Record<string, unknown>): boolean {
  const merged = effectiveConfig(entries);
  return configFrom(entries).profiles.some((stored) => {
    const current = merged.profiles.find((entry) => entry.id === stored.id);
    return (
      current === undefined ||
      stored.origins.some(({ origin }) => !current.origins.some((entry) => entry.origin === origin))
    );
  });
}

// --- editing (options page) ----------------------------------------------------------------------

/**
 * Give a site to one profile: `on` there, `declined` wherever else it is listed, and no longer
 * switched off. An unusable origin or an unknown profile changes nothing.
 */
export function assignOrigin(config: ExtensionConfig, origin: string, profileId: string): ExtensionConfig {
  const site = parseSiteOrigin(origin);
  if (site === null || only(config.profiles.filter((entry) => entry.id === profileId)) === null) return config;
  const profiles = config.profiles.map((profile): Profile => {
    const target = profile.id === profileId;
    const listed = profile.origins.some((entry) => entry.origin === site);
    if (!listed) {
      return target ? { ...profile, origins: [...profile.origins, { origin: site, state: "on" }] } : profile;
    }
    const state = target ? "on" : "declined";
    return {
      ...profile,
      origins: profile.origins.map((entry) => (entry.origin === site ? { origin: site, state } : entry)),
    };
  });
  return switchOn({ ...config, profiles }, site);
}

/** Refuse a site for one profile that lists it. Unlike `switchOff`, other profiles may still use it. */
export function declineOrigin(config: ExtensionConfig, origin: string, profileId: string): ExtensionConfig {
  const site = parseSiteOrigin(origin);
  return {
    ...config,
    profiles: config.profiles.map((profile) =>
      profile.id === profileId
        ? {
            ...profile,
            origins: profile.origins.map((entry) =>
              entry.origin === site ? { ...entry, state: "declined" as const } : entry,
            ),
          }
        : profile,
    ),
  };
}

/** Keep a site local whatever claims it. Profile entries stay, so switching on restores them. */
export function switchOff(config: ExtensionConfig, origin: string): ExtensionConfig {
  const site = parseSiteOrigin(origin);
  if (site === null || config.offOrigins.includes(site)) return config;
  return { ...config, offOrigins: [...config.offOrigins, site] };
}

export function switchOn(config: ExtensionConfig, origin: string): ExtensionConfig {
  const site = parseSiteOrigin(origin);
  return { ...config, offOrigins: config.offOrigins.filter((entry) => entry !== site) };
}

function isReferenced(config: ExtensionConfig, connectionId: string): boolean {
  return config.profiles.some((profile) => profile.connectionId === connectionId);
}

/**
 * The connections the all-notes list and the review page contact: those some profile names, each once.
 * An id that two connections share names nothing, as in `resolveOrigin`.
 */
export function referencedConnections(config: ExtensionConfig): HubConnection[] {
  return config.connections.filter(({ id }) => isReferenced(config, id) && !isShared(config, id));
}

/** The connections a profile names by an id that several have. None is contacted; the user is told. */
export function ambiguousConnections(config: ExtensionConfig): HubConnection[] {
  return config.connections.filter(({ id }) => isReferenced(config, id) && isShared(config, id));
}

function isShared(config: ExtensionConfig, connectionId: string): boolean {
  return config.connections.filter((entry) => entry.id === connectionId).length > 1;
}

/**
 * Delete a hub and the profiles made from its app list. `null` while a local profile uses it: that one
 * is the user's own, and without its hub its notes would silently stay in the browser.
 */
export function deleteConnection(config: ExtensionConfig, id: string): ExtensionConfig | null {
  const users = config.profiles.filter((profile) => profile.connectionId === id);
  if (users.some((profile) => profile.source === "local")) return null;
  return {
    ...config,
    connections: config.connections.filter((entry) => entry.id !== id),
    profiles: config.profiles.filter((profile) => !users.includes(profile)),
  };
}

/**
 * Point a connection at another address. `null` when the connection is unknown, when another one has
 * that endpoint, or when it is not a usable address.
 *
 * A move to another origin (scheme, host or port) drops the token, its expiry and the cleartext
 * opt-in: they were given for the old host and have to be entered again. A change of path keeps them.
 *
 * Origins the old hub supplied wait for confirmation again, because the new hub never named them.
 */
export function changeEndpoint(config: ExtensionConfig, id: string, endpoint: string): ExtensionConfig | null {
  const key = endpointKey(endpoint);
  if (key === null) return null;
  if (config.connections.some((entry) => entry.id !== id && endpointKey(entry.endpoint) === key)) return null;
  const current = only(config.connections.filter((entry) => entry.id === id));
  if (current === null) return null;

  const previous = endpointKey(current.endpoint);
  const moved = previous !== key;
  // An unreadable old address has no origin to share.
  const newHost = previous === null || new URL(previous).origin !== new URL(key).origin;
  const reset = newHost ? { token: "", tokenExpiresAt: "", allowInsecureEndpoint: false } : {};
  return {
    ...config,
    connections: config.connections.map((entry) => (entry.id === id ? { ...entry, ...reset, endpoint } : entry)),
    profiles: config.profiles.map((profile) =>
      moved && profile.source === "hub" && profile.connectionId === id
        ? {
            ...profile,
            origins: profile.origins.map((entry) =>
              entry.state === "on" ? { ...entry, state: "pending" as const } : entry,
            ),
          }
        : profile,
    ),
  };
}

/**
 * The connections asked for their app list: all but a dormant one that no profile references, and
 * those that share an id, because the list is cached by id.
 */
export function appListConnections(config: ExtensionConfig): HubConnection[] {
  return config.connections.filter(
    ({ id, dormant }) => (!dormant || isReferenced(config, id)) && !isShared(config, id),
  );
}

function wake(config: ExtensionConfig, wakes: (id: string) => boolean): ExtensionConfig {
  return {
    ...config,
    connections: config.connections.map((entry) =>
      entry.dormant && wakes(entry.id) ? { ...entry, dormant: false } : entry,
    ),
  };
}

/** The user saved or pasted this connection. */
export function wakeConnection(config: ExtensionConfig, id: string): ExtensionConfig {
  return wake(config, (entry) => entry === id);
}

/** For every config that is stored: a connection some profile references is not dormant. */
export function wakeReferenced(config: ExtensionConfig): ExtensionConfig {
  return wake(config, (entry) => isReferenced(config, entry));
}

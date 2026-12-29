/**
 * The app list of a hub (FR-6.41): which page origins belong to which app.
 *
 * The list is untrusted and decides which page addresses use that hub, so it is accepted as a whole
 * or not at all. How it changes the profiles is `mergeHubApps` in `profiles.ts`.
 *
 * The worker (toolbar click, shortcut) and the options page fetch it with `refreshHubApps`. Both write
 * the cache only, never the config. No `chrome.*` here: storage, `fetch` and clock are passed in.
 *
 * This module and `profiles.ts` import each other. Both use the other's names inside functions only.
 */
import { parseOriginInput } from "../../src/core/origin";
import { runHubRequest } from "./hub-fetch";
import { appListConnections, CONFIG_KEYS, configFrom, endpointKey, type HubConnection } from "./profiles";

/** Storage key prefix of the cached list; the connection id follows. */
export const HUB_APPS_PREFIX = "bluepencil:hub-apps:";

/** The limits the hub applies on writing (`APP_LIMITS` in `server/apps.ts`). */
export const HUB_APP_LIMITS = { apps: 50, origins: 20, name: 200 } as const;

/** The hub generates the ids; this only bounds what a hostile one can make us store. */
const MAX_ID = 200;

/** One attempt per connection in this time, failed ones included; the options page ignores it. */
export const HUB_APPS_INTERVAL_MS = 5 * 60_000;

/** A list that reaches every limit above is a good half of this. */
const MAX_RESPONSE_BYTES = 1024 * 1024;

/** As long as *Test connection* waits. */
const TIMEOUT_MS = 5000;

export interface HubAppList {
  revision: number;
  environment: "dev" | "staging" | "live";
  apps: { id: string; name: string; origins: string[] }[];
}

export interface HubAppsCache {
  /** The endpoint that was asked. The cache counts only while the connection still has it. */
  endpoint: string;
  attemptedAt: number;
  /** The last valid answer; a failed attempt keeps it. */
  list?: HubAppList;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The list with its known fields only, or `null` when anything in it is invalid. */
export function parseHubAppList(value: unknown): HubAppList | null {
  if (!isRecord(value)) return null;
  const { revision, environment, apps } = value;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return null;
  if (environment !== "dev" && environment !== "staging" && environment !== "live") return null;
  if (!Array.isArray(apps) || apps.length > HUB_APP_LIMITS.apps) return null;

  const ids = new Set<string>();
  const sites = new Set<string>();
  const accepted: HubAppList["apps"] = [];
  for (const entry of apps as unknown[]) {
    if (!isRecord(entry)) return null;
    const { id, name, origins } = entry;
    if (typeof id !== "string" || id === "" || id.length > MAX_ID || ids.has(id)) return null;
    if (typeof name !== "string" || name.trim() === "" || name.length > HUB_APP_LIMITS.name) return null;
    if (!Array.isArray(origins) || origins.length > HUB_APP_LIMITS.origins) return null;
    ids.add(id);
    const own: string[] = [];
    for (const origin of origins as unknown[]) {
      const parsed = parseOriginInput(origin);
      // The hub stores the canonical spelling only. The URL parser takes `*` for a host character.
      if (!parsed.ok || parsed.origin === null || parsed.origin !== origin || origin.includes("*")) return null;
      // One origin belongs to one app, also within the list.
      if (sites.has(origin)) return null;
      sites.add(origin);
      own.push(origin);
    }
    accepted.push({ id, name, origins: own });
  }
  return { revision, environment, apps: accepted };
}

// --- storage and refresh -------------------------------------------------------------------------

/** The part of a `chrome.storage` area the extension's own config needs. */
export interface StorageArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/**
 * What `effectiveConfig` needs, by key: the same area holds the notes of every site. A failing read
 * rejects as a whole, because a config without its lists would send a site to the catch-all hub.
 */
export async function readConfigEntries(area: Pick<StorageArea, "get">): Promise<Record<string, unknown>> {
  const entries = await area.get([...CONFIG_KEYS]);
  const caches = appListConnections(configFrom(entries)).map(({ id }) => HUB_APPS_PREFIX + id);
  return caches.length === 0 ? entries : { ...(await area.get(caches)), ...entries };
}

export type RefreshOutcome =
  | { kind: "updated" }
  /** The hub is older than the app list, or the address is not its API base. */
  | { kind: "no_list" }
  | { kind: "throttled" }
  | { kind: "failed"; reason: string };

export interface RefreshDeps {
  area: StorageArea;
  fetch: typeof fetch;
  /** `chrome.permissions.contains` for one match pattern. */
  contains(pattern: string): Promise<boolean>;
  now(): number;
}

function failed(reason: string): RefreshOutcome {
  return { kind: "failed", reason };
}

/** Attempts under way in this context. Two quick clicks both pass the time check before either is stored. */
const running = new Map<string, Promise<RefreshOutcome>>();

/** Fetch and cache the app list of one hub. Never rejects. The credential goes to this connection's endpoint only. */
export function refreshConnection(
  connection: HubConnection,
  deps: RefreshDeps,
  options: { force: boolean },
): Promise<RefreshOutcome> {
  // An attempt with an address or credential that was corrected meanwhile is not the same one.
  const { id, endpoint, auth, token, allowInsecureEndpoint } = connection;
  const key = JSON.stringify([id, endpoint, auth, token, allowInsecureEndpoint]);
  const joined = running.get(key);
  if (joined !== undefined) return joined;
  const attempt = attemptRefresh(connection, deps, options.force)
    .catch((error: unknown) => failed(error instanceof Error ? error.message : String(error)))
    .finally(() => running.delete(key));
  running.set(key, attempt);
  return attempt;
}

async function attemptRefresh(
  { id, endpoint, auth, token, allowInsecureEndpoint }: HubConnection,
  { area, fetch: fetchImpl, contains, now }: RefreshDeps,
  force: boolean,
): Promise<RefreshOutcome> {
  // Refuses an address with a user name, a query or a fragment.
  const base = endpointKey(endpoint);
  if (base === null) return failed("the hub address is not usable");

  const cacheKey = HUB_APPS_PREFIX + id;
  /** The stored cache if it belongs to this endpoint. */
  const readCache = async (): Promise<Record<string, unknown> | null> => {
    const cache = (await area.get([cacheKey]))[cacheKey];
    return isRecord(cache) && typeof cache.endpoint === "string" && endpointKey(cache.endpoint) === base ? cache : null;
  };
  const write = (cache: HubAppsCache): Promise<void> => area.set({ [cacheKey]: cache });

  const known = await readCache();
  const attemptedAt = now();
  if (!force && typeof known?.attemptedAt === "number") {
    const age = attemptedAt - known.attemptedAt;
    // A negative age means that the clock was set back.
    if (age >= 0 && age < HUB_APPS_INTERVAL_MS) return { kind: "throttled" };
  }
  const lastGood = parseHubAppList(known?.list);

  // The rules of every other hub request: cleartext refusal, host grant, no redirect, no cookie, time and
  // size limit. The route table does not have `/apps`, so pages cannot ask for it; this URL is built here.
  const reply = await runHubRequest(
    { method: "GET", url: `${base}/apps`, headers: { accept: "application/json" } },
    { endpoint: base, timeoutMs: TIMEOUT_MS, maxRequestBodyBytes: 0, maxResponseBodyBytes: MAX_RESPONSE_BYTES },
    {
      permissions: { contains },
      credential: () => ({ auth, token, allowInsecure: allowInsecureEndpoint }),
      // Reached only once nothing refuses the request, so a refusal does not count as an attempt. The
      // time is stored first: a failure is throttled too, and so is a worker that is stopped meanwhile.
      fetchImpl: async (url, init) => {
        await write({ endpoint: base, attemptedAt, ...(lastGood === null ? {} : { list: lastGood }) });
        return fetchImpl(url, init);
      },
    },
  );
  if (!reply.ok) return failed(reply.error.message);
  if (reply.status === 404) return { kind: "no_list" };
  if (reply.status === 401 || reply.status === 403) return failed(`the hub refused the credential (${reply.status})`);
  if (reply.status < 200 || reply.status >= 300) return failed(`the hub answered ${reply.status}`);
  const list = parseHubAppList(parseJson(reply.body));
  if (list === null) return failed("the hub did not answer with a valid app list");

  // The options page and the worker can both be at it, and the connection can be moved or deleted.
  if ((await readCache())?.attemptedAt !== attemptedAt) return failed("a newer change replaced this refresh");
  await write({ endpoint: base, attemptedAt, list });
  return { kind: "updated" };
}

function parseJson(body: string | null): unknown {
  try {
    return JSON.parse(body ?? "") as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Refresh every hub that is asked for its app list; a hub that fails does not affect the others.
 * `onOutcome` runs as soon as a hub has answered, so a silent one does not hold back the rest.
 */
export async function refreshHubApps(
  deps: RefreshDeps,
  options: { force: boolean; onOutcome?(connection: HubConnection, outcome: RefreshOutcome): void },
): Promise<RefreshOutcome[]> {
  const config = configFrom(await deps.area.get([...CONFIG_KEYS]));
  return Promise.all(
    appListConnections(config).map(async (connection) => {
      const outcome = await refreshConnection(connection, deps, options);
      options.onOutcome?.(connection, outcome);
      return outcome;
    }),
  );
}

export type RegisterAppOutcome =
  | { ok: true; app: { id: string; name: string; origins: string[] } }
  | { ok: false; status?: number; reason: string; code?: string };

function parseApiError(body: string | null): { message?: string; code?: string } {
  try {
    const v = JSON.parse(body ?? "") as { error?: { message?: string; code?: string } };
    return { message: v?.error?.message, code: v?.error?.code };
  } catch {
    return {};
  }
}

/**
 * Register one app on the hub (POST /apps). Requires a token carrying the `apps` capability.
 * Never stores credentials; uses the worker relay/auth path like other hub requests.
 */
export async function registerHubApp(
  connection: HubConnection,
  name: string,
  origins: string[],
  deps: Pick<RefreshDeps, "fetch" | "contains"> & { now?(): number },
): Promise<RegisterAppOutcome> {
  const { endpoint, auth, token, allowInsecureEndpoint } = connection;
  const base = endpointKey(endpoint);
  if (base === null) return { ok: false, reason: "the hub address is not usable" };
  const reply = await runHubRequest(
    {
      method: "POST",
      url: `${base}/apps`,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ name, origins }),
    },
    { endpoint: base, timeoutMs: TIMEOUT_MS, maxRequestBodyBytes: 16 * 1024, maxResponseBodyBytes: MAX_RESPONSE_BYTES },
    {
      permissions: { contains: deps.contains },
      credential: () => ({ auth, token, allowInsecure: allowInsecureEndpoint }),
      fetchImpl: deps.fetch,
    },
  );
  if (!reply.ok) return { ok: false, reason: reply.error.message, code: reply.error.code };
  const err = parseApiError(reply.body);
  if (reply.status === 201) {
    const parsed = parseJson(reply.body) as { app?: unknown } | undefined;
    const app = parsed && typeof parsed === "object" && parsed.app && typeof parsed.app === "object"
      ? (parsed.app as Record<string, unknown>)
      : undefined;
    if (app && typeof app.id === "string" && typeof app.name === "string" && Array.isArray(app.origins)) {
      return { ok: true, app: { id: app.id, name: app.name, origins: app.origins.filter((o: unknown): o is string => typeof o === "string") } };
    }
    return { ok: true, app: { id: "", name, origins } };
  }
  if (reply.status === 401 || reply.status === 403) {
    const msg = err.code === "insufficient_scope"
      ? "This token has no app-registration capability. Ask an admin to issue a token with the \"apps\" scope (or register the app in Admin → Apps)."
      : (err.message ?? `the hub refused the credential (${reply.status})`);
    return { ok: false, status: reply.status, reason: msg, code: err.code };
  }
  if (reply.status === 400) {
    return { ok: false, status: 400, reason: err.message ?? "the hub rejected the app registration", code: err.code };
  }
  return { ok: false, status: reply.status, reason: err.message ?? `the hub answered ${reply.status}`, code: err.code };
}


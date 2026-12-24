/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * Hub app list, extension side (FR-6.41): the list is untrusted and decides which page address gets
 * which hub, so one bad entry refuses all of it.
 */
import { describe, expect, it, vi } from "vitest";
import {
  HUB_APP_LIMITS,
  HUB_APPS_INTERVAL_MS,
  HUB_APPS_PREFIX,
  parseHubAppList,
  readConfigEntries,
  refreshConnection,
  refreshHubApps,
} from "../../extension/src/hub-apps.js";
import {
  CONFIG_KEY,
  effectiveConfig,
  normalizeConfig,
  wakeConnection,
  type HubConnection,
} from "../../extension/src/profiles.js";
import { APP_LIMITS } from "../../server/apps.js";

const app = (over: Record<string, unknown> = {}) => ({
  id: "shop",
  name: "Shop",
  origins: ["https://shop.test"],
  ...over,
});
const list = (apps: unknown, over: Record<string, unknown> = {}) => ({
  revision: 1,
  environment: "dev",
  apps,
  ...over,
});
const originsUpTo = (count: number, app = 0) =>
  Array.from({ length: count }, (_, index) => `https://s${index}.a${app}.test`);

describe("parseHubAppList", () => {
  it("keeps the known fields and nothing else", () => {
    const parsed = parseHubAppList(
      list([app({ token: "x", endpoint: "https://evil.test" })], { hubOrigins: "apply", endpoint: "https://evil.test" }),
    );
    expect(parsed).toEqual(list([app()]));
  });

  it("accepts an empty list and an app without origins", () => {
    expect(parseHubAppList(list([], { revision: 0 }))).toEqual(list([], { revision: 0 }));
    expect(parseHubAppList(list([app({ origins: [] })]))?.apps[0]?.origins).toEqual([]);
  });

  it("has the limits of the hub and accepts a list that reaches them", () => {
    expect(HUB_APP_LIMITS).toEqual(APP_LIMITS);
    const full = Array.from({ length: 50 }, (_, index) =>
      app({ id: `app-${index}`, name: "n".repeat(200), origins: originsUpTo(20, index) }),
    );
    expect(parseHubAppList(list(full))).toEqual(list(full));
    expect(parseHubAppList(list([...full, app()]))).toBeNull();
  });

  it.each([null, undefined, "x", 1, [], {}])("refuses %j, which is not a list", (value) => {
    expect(parseHubAppList(value)).toBeNull();
  });

  it.each([
    ["negative revision", list([], { revision: -1 })],
    ["fractional revision", list([], { revision: 1.5 })],
    ["revision as text", list([], { revision: "1" })],
    ["unknown environment", list([], { environment: "prod" })],
    ["missing environment", list([], { environment: undefined })],
    ["apps that are no array", list({ 0: app() })],
    ["an app that is no object", list([app(), null])],
    ["a missing id", list([app({ id: undefined })])],
    ["an empty id", list([app({ id: "" })])],
    ["an overlong id", list([app({ id: "i".repeat(201) })])],
    ["a repeated id", list([app(), app({ origins: [] })])],
    ["a blank name", list([app({ name: "  " })])],
    ["an overlong name", list([app({ name: "n".repeat(201) })])],
    ["a name that is no text", list([app({ name: 7 })])],
    ["origins that are no array", list([app({ origins: "https://shop.test" })])],
    ["too many origins", list([app({ origins: originsUpTo(21) })])],
    ["an origin twice in one app", list([app({ origins: ["https://shop.test", "https://shop.test"] })])],
    ["an origin in two apps", list([app(), app({ id: "blog" })])],
  ])("refuses the whole list for %s", (_name, value) => {
    expect(parseHubAppList(value)).toBeNull();
  });

  it.each([
    "",
    "null",
    null,
    "https://SHOP.test",
    "https://shop.test/",
    "https://shop.test:443",
    "https://shop.test/path",
    "https://user@shop.test",
    "https://*.shop.test",
    "file:///tmp",
    "blob:https://shop.test/x",
  ])("refuses the whole list for the origin %j", (origin) => {
    expect(parseHubAppList(list([app(), app({ id: "blog", origins: [origin] })]))).toBeNull();
  });

  it("names the cache keys", () => {
    expect(HUB_APPS_PREFIX).toBe("bluepencil:hub-apps:");
  });
});

// --- refresh -------------------------------------------------------------------------------------

const HUB = "https://hub.test/api";
const KEY = `${HUB_APPS_PREFIX}a`;
const NOW = 1_800_000_000_000;
const GOOD = list([app()]);

function connection(over: Partial<HubConnection> = {}): HubConnection {
  return {
    id: "a",
    endpoint: HUB,
    auth: "token",
    token: "tok-a",
    tokenExpiresAt: "",
    deviceName: "",
    allowInsecureEndpoint: false,
    hubOrigins: "apply",
    dormant: false,
    ...over,
  };
}

/** One browser: its storage, its clock, and a hub whose answer a test can replace. */
function setUp(stored: Record<string, unknown> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const events: string[] = [];
  const state = {
    stored,
    calls,
    events,
    now: NOW,
    granted: true,
    answer: (async () => Response.json(GOOD)) as (init: RequestInit) => Promise<Response>,
  };
  const deps = {
    area: {
      get: async (keys: string[]) =>
        structuredClone(Object.fromEntries(keys.filter((key) => key in stored).map((key) => [key, stored[key]]))),
      set: async (items: Record<string, unknown>) => {
        events.push("set");
        Object.assign(stored, structuredClone(items));
      },
    },
    fetch: (async (url: string, init: RequestInit) => {
      events.push("fetch");
      calls.push({ url, init });
      return state.answer(init);
    }) as unknown as typeof fetch,
    contains: async () => state.granted,
    now: () => state.now,
  };
  return { state, deps };
}
const OLD = { endpoint: HUB, attemptedAt: NOW - HUB_APPS_INTERVAL_MS, list: list([], { revision: 0 }) };

describe("refreshConnection", () => {
  it("stores the list, with the time of the attempt written before the request", async () => {
    const { state, deps } = setUp({ [KEY]: OLD });
    let atRequest: unknown;
    state.answer = async () => {
      atRequest = structuredClone(state.stored[KEY]);
      return Response.json({ ...GOOD, endpoint: "https://evil.test", hubOrigins: "apply" });
    };
    expect(await refreshConnection(connection(), deps, { force: false })).toEqual({ kind: "updated" });
    expect(state.events).toEqual(["set", "fetch", "set"]);
    expect(atRequest).toEqual({ ...OLD, attemptedAt: NOW });
    expect(state.stored).toEqual({ [KEY]: { endpoint: HUB, attemptedAt: NOW, list: GOOD } });
  });

  it.each([
    ["token", "Authorization", "Bearer tok-a"],
    ["secret", "x-bluepencil-auth", "tok-a"],
  ] as const)("sends the %s of this connection to its own endpoint and no page address", async (auth, header, value) => {
    const { state, deps } = setUp();
    await refreshConnection(connection({ auth, endpoint: `${HUB}/` }), deps, { force: false });
    expect(state.calls).toHaveLength(1);
    const { url, init } = state.calls[0]!;
    expect(url).toBe(`${HUB}/apps`);
    expect(init).toMatchObject({
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    expect(init.headers).toEqual({ accept: "application/json", [header]: value });
    expect(init.body).toBeUndefined();
  });

  it.each<[string, () => Promise<Response>]>([
    ["a refused credential", async () => new Response("{}", { status: 401 })],
    ["a hub error", async () => new Response("{}", { status: 500 })],
    ["a redirect", async () => new Response(null, { status: 302, headers: { location: "https://evil.test/" } })],
    ["a network error", async () => Promise.reject(new TypeError("tok-a"))],
    ["an answer that is no JSON", async () => new Response("<html>")],
    ["an invalid list", async () => Response.json(list([app(), app()]))],
    ["an oversized answer", async () => new Response(`${JSON.stringify(GOOD)}${" ".repeat(1024 * 1024)}`)],
  ])("keeps the last good list after %s (AC7)", async (_name, answer) => {
    const { state, deps } = setUp({ [KEY]: OLD });
    state.answer = answer;
    const outcome = await refreshConnection(connection(), deps, { force: false });
    expect(outcome.kind).toBe("failed");
    expect(JSON.stringify(outcome)).not.toContain("tok-a");
    expect(state.stored[KEY]).toEqual({ ...OLD, attemptedAt: NOW });
    expect(state.calls).toHaveLength(1);
  });

  it("gives up on a hub that does not answer, and keeps the list (AC19)", async () => {
    vi.useFakeTimers();
    try {
      const { state, deps } = setUp({ [KEY]: OLD });
      state.answer = (init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      const outcome = refreshConnection(connection(), deps, { force: false });
      await vi.advanceTimersByTimeAsync(5000);
      expect(await outcome).toMatchObject({ kind: "failed" });
      expect(state.stored[KEY]).toEqual({ ...OLD, attemptedAt: NOW });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops reading a list that never ends, and keeps the last one", async () => {
    const { state, deps } = setUp({ [`${HUB_APPS_PREFIX}a`]: OLD });
    let sent = 0;
    state.answer = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            sent += 65536;
            controller.enqueue(new Uint8Array(65536).fill(32));
          },
        }),
      );
    expect(await refreshConnection(connection(), deps, { force: false })).toMatchObject({ kind: "failed" });
    expect(sent).toBeLessThan(2 * 1024 * 1024);
    expect(state.stored[`${HUB_APPS_PREFIX}a`]).toMatchObject({ list: OLD.list });
  });

  it("reports a hub without an app list and keeps what is cached", async () => {
    const { state, deps } = setUp({ [KEY]: OLD });
    state.answer = async () => new Response("{}", { status: 404 });
    expect(await refreshConnection(connection(), deps, { force: false })).toEqual({ kind: "no_list" });
    expect(state.stored[KEY]).toEqual({ ...OLD, attemptedAt: NOW });
  });

  it.each([
    ["a query", `${HUB}?x=1`],
    ["a fragment", `${HUB}#x`],
    ["a user name", "https://user:pw@hub.test/api"],
    ["another scheme", "file:///etc"],
    ["cleartext outside this machine", "http://hub.lan/api"],
  ])("sends nothing to an endpoint with %s, and does not count it as an attempt", async (_name, endpoint) => {
    const { state, deps } = setUp();
    expect(await refreshConnection(connection({ endpoint }), deps, { force: true })).toMatchObject({ kind: "failed" });
    expect(state.calls).toEqual([]);
    expect(state.stored).toEqual({});
  });

  it("sends nothing without the host grant, and asks as soon as there is one", async () => {
    const { state, deps } = setUp();
    state.granted = false;
    expect(await refreshConnection(connection(), deps, { force: true })).toMatchObject({ kind: "failed" });
    expect(state.calls).toEqual([]);
    state.granted = true;
    expect(await refreshConnection(connection(), deps, { force: false })).toEqual({ kind: "updated" });
  });

  it("sends nothing when the time of the attempt cannot be stored", async () => {
    const { state, deps } = setUp();
    deps.area.set = async () => Promise.reject(new Error("quota"));
    expect(await refreshConnection(connection(), deps, { force: false })).toMatchObject({ kind: "failed" });
    expect(state.calls).toEqual([]);
  });

  it("asks at most every five minutes, failures included, unless forced (AC20)", async () => {
    const { state, deps } = setUp();
    state.answer = async () => new Response("{}", { status: 500 });
    const refresh = (force = false) => refreshConnection(connection(), deps, { force });
    expect((await refresh()).kind).toBe("failed");
    state.now = NOW + HUB_APPS_INTERVAL_MS - 1;
    expect(await refresh()).toEqual({ kind: "throttled" });
    expect(state.calls).toHaveLength(1);
    expect((await refresh(true)).kind).toBe("failed");
    state.now += HUB_APPS_INTERVAL_MS;
    expect((await refresh()).kind).toBe("failed");
    expect(state.calls).toHaveLength(3);
  });

  it("is not blocked by an attempt that lies in the future or was made at another endpoint", async () => {
    for (const cache of [
      { ...OLD, attemptedAt: NOW + 1000 },
      { ...OLD, attemptedAt: NOW, endpoint: "https://old.test/api" },
    ]) {
      const { state, deps } = setUp({ [KEY]: cache });
      state.answer = async () => new Response("{}", { status: 500 });
      await refreshConnection(connection(), deps, { force: false });
      expect(state.calls).toHaveLength(1);
      // A list of the old endpoint must not be filed under the new one.
      expect("list" in (state.stored[KEY] as object)).toBe(cache.endpoint === HUB);
    }
  });

  it("sends one request for two calls at the same time (RF5)", async () => {
    const { state, deps } = setUp();
    const both = [1, 2].map(() => refreshConnection(connection(), deps, { force: true }));
    expect(await Promise.all(both)).toEqual([{ kind: "updated" }, { kind: "updated" }]);
    expect(state.calls).toHaveLength(1);
  });

  it("does not let a late answer replace what was stored meanwhile", async () => {
    const { state, deps } = setUp();
    const moved = { endpoint: "https://new.test/api", attemptedAt: NOW + 1, list: GOOD };
    state.answer = async () => {
      state.stored[KEY] = moved;
      return Response.json(list([]));
    };
    expect(await refreshConnection(connection(), deps, { force: true })).toMatchObject({ kind: "failed" });
    expect(state.stored[KEY]).toEqual(moved);
  });
});

describe("refreshHubApps", () => {
  const configOf = (...connections: HubConnection[]) => normalizeConfig({ version: 2, connections });

  it("asks every connection with its own credential, also one without a profile (AC21)", async () => {
    const b = connection({ id: "b", endpoint: "https://b.test", token: "tok-b" });
    const { state, deps } = setUp({ [CONFIG_KEY]: configOf(connection(), b) });
    await refreshHubApps(deps, { force: false });
    expect(state.calls.map(({ url, init }) => [url, (init.headers as Record<string, string>).Authorization])).toEqual([
      [`${HUB}/apps`, "Bearer tok-a"],
      ["https://b.test/apps", "Bearer tok-b"],
    ]);
  });

  it("leaves the migrated dormant hub alone until it is woken (AC22)", async () => {
    const v1 = { store: "chromeStorage", endpoint: HUB, auth: "token", token: "tok-a" };
    const { state, deps } = setUp({ "bluepencil:settings": v1 });
    await refreshHubApps(deps, { force: true });
    expect(state.calls).toEqual([]);
    expect(Object.keys(state.stored)).toEqual(["bluepencil:settings"]);

    const config = effectiveConfig(state.stored);
    state.stored[CONFIG_KEY] = config;
    await refreshHubApps(deps, { force: true });
    expect(state.calls).toEqual([]);

    state.stored[CONFIG_KEY] = wakeConnection(config, "conn-v1");
    await refreshHubApps(deps, { force: true });
    expect(state.calls).toHaveLength(1);
  });

  it("reports each hub as soon as it has answered", async () => {
    const silent = connection({ id: "b", endpoint: "https://b.test" });
    const { state, deps } = setUp({ [CONFIG_KEY]: configOf(silent, connection()) });
    state.answer = async (init) =>
      state.calls.at(-1)?.url === `${HUB}/apps`
        ? Response.json(GOOD)
        : new Promise((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          });
    const seen: [string, string][] = [];
    void refreshHubApps(deps, { force: true, onOutcome: ({ id }, { kind }) => void seen.push([id, kind]) });
    await vi.waitFor(() => expect(seen).toEqual([["a", "updated"]]));
  });

  it("asks no connection whose id another one has", async () => {
    const { state, deps } = setUp({ [CONFIG_KEY]: configOf(connection(), connection({ endpoint: "https://b.test" })) });
    await refreshHubApps(deps, { force: true });
    expect(state.calls).toEqual([]);
  });

  it("feeds the config every reader uses, and never writes the config", async () => {
    const config = configOf(connection());
    const { state, deps } = setUp({ [CONFIG_KEY]: config });
    await refreshHubApps(deps, { force: false });
    expect(state.stored[CONFIG_KEY]).toEqual(config);
    const read = effectiveConfig(await readConfigEntries(deps.area));
    expect(read.profiles).toMatchObject([
      { source: "hub", connectionId: "a", hubAppId: "shop", origins: [{ origin: "https://shop.test", state: "on" }] },
    ]);
  });
});

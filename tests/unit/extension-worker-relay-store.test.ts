/**
 * @vitest-environment node — headless suite: no DOM access.
 *
 * The hub relay at the level of the real worker listener: `sw.ts` is imported against a stubbed
 * `chrome`, and the registered `onMessage` listener receives what the bridge would send.
 *
 * The relay attaches the stored credential, so it may only act while the user has the hub store
 * selected. Endpoint, token and host grant all survive a switch back to a local store.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const ENDPOINT = "https://hub.example/api/v1/bluepencil";

type Listener = (
  message: unknown,
  sender: { tab?: { id?: number }; origin?: string },
  sendResponse: (reply: unknown) => void,
) => boolean;

async function relayWith(store: string): Promise<{ reply: unknown; fetched: unknown[][] }> {
  let listener: Listener | undefined;
  const fetched: unknown[][] = [];
  const settings = { store, endpoint: ENDPOINT, auth: "secret", token: "stored-secret" };

  vi.resetModules();
  vi.stubGlobal("self", {});
  vi.stubGlobal("chrome", {
    runtime: { id: "own", onMessage: { addListener: (cb: Listener) => (listener = cb) } },
    action: { onClicked: { addListener: () => undefined } },
    commands: { onCommand: { addListener: () => undefined } },
    storage: { local: { get: async () => ({ "bluepencil:settings": settings }) } },
    permissions: { contains: async () => true },
  });
  vi.stubGlobal("fetch", async (...args: unknown[]) => {
    fetched.push(args);
    return new Response("[]", { status: 200 });
  });

  await import("../../extension/src/sw");

  const reply = await new Promise((resolve) => {
    listener?.(
      {
        type: "bluepencil:fetch",
        request: { method: "GET", url: `${ENDPOINT}/notes`, headers: {} },
      },
      { tab: { id: 7 }, origin: "https://page.example" },
      resolve,
    );
  });
  return { reply, fetched };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("worker hub relay follows the selected store", () => {
  it("performs the request with the credential while the hub store is selected", async () => {
    const { reply, fetched } = await relayWith("http");

    expect(reply).toMatchObject({ ok: true });
    expect(fetched).toHaveLength(1);
    expect(JSON.stringify(fetched[0])).toContain("stored-secret");
  });

  it.each(["chromeStorage", "localStorage", "memory"])(
    "refuses without any request when the store is %s",
    async (store) => {
      const { reply, fetched } = await relayWith(store);

      expect(fetched).toEqual([]);
      expect(reply).toMatchObject({ ok: false });
    },
  );
});

describe("worker hub relay follows the profile of the sending site", () => {
  const HUB_A = "https://hub-a.example/api";
  const HUB_B = "https://hub-b.example/api";
  const connection = (id: string, endpoint: string, token: string) => ({ id, endpoint, auth: "token", token });
  const profile = (id: string, connectionId: string | null, ...origins: string[]) => ({
    id, connectionId, source: "local", origins: origins.map((origin) => ({ origin, state: "on" })),
  });
  const CONFIG = {
    version: 2,
    connections: [connection("a", HUB_A, "tok-a"), connection("b", HUB_B, "tok-b")],
    profiles: [
      profile("a", "a", "https://a.example", "https://both.example"),
      profile("b", "b", "https://b.example", "https://both.example"),
      profile("local", null, "https://local.example"),
      profile("rest", "b"),
    ],
    catchAllProfileId: "rest" as string | null,
    offOrigins: ["https://off.example"],
  };

  /** One worker; every call is a request from the page `origin` to the hub at `endpoint`. */
  async function worker(stored: () => unknown, caches: () => Record<string, unknown> = () => ({})) {
    let listener: Listener | undefined;
    const fetched: { url: string; headers: string }[] = [];
    vi.resetModules();
    vi.stubGlobal("self", {});
    vi.stubGlobal("chrome", {
      runtime: { id: "own", onMessage: { addListener: (cb: Listener) => (listener = cb) } },
      action: { onClicked: { addListener: () => undefined } },
      commands: { onCommand: { addListener: () => undefined } },
      storage: { local: { get: async () => ({ ...caches(), "bluepencil:config:v2": stored() }) } },
      permissions: { contains: async () => true },
    });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      fetched.push({ url, headers: JSON.stringify(init.headers) });
      return new Response("[]", { status: 200 });
    });
    await import("../../extension/src/sw");
    const ask = (origin: string, endpoint: string) =>
      new Promise((resolve) => {
        listener?.(
          { type: "bluepencil:fetch", request: { method: "GET", url: `${endpoint}/notes`, headers: {} } },
          { tab: { id: 7 }, origin },
          resolve,
        );
      });
    return { ask, fetched };
  }

  it("sends each app to its own hub with its own credential", async () => {
    const { ask, fetched } = await worker(() => CONFIG);
    const replies = await Promise.all([ask("https://a.example", HUB_A), ask("https://b.example", HUB_B)]);

    expect(replies).toMatchObject([{ ok: true }, { ok: true }]);
    const toA = fetched.filter((call) => call.url.startsWith(`${HUB_A}/`));
    const toB = fetched.filter((call) => call.url.startsWith(`${HUB_B}/`));
    expect([toA.length, toB.length, fetched.length]).toEqual([1, 1, 2]);
    expect(toA[0]?.headers).toContain("tok-a");
    expect(toA[0]?.headers).not.toContain("tok-b");
    expect(toB[0]?.headers).toContain("tok-b");
    expect(toB[0]?.headers).not.toContain("tok-a");
  });

  it("lets an unassigned site use the catch-all, for its own notes only", async () => {
    const { ask, fetched } = await worker(() => CONFIG);
    expect(await ask("https://new.example", HUB_B)).toMatchObject({ ok: true });
    expect(fetched[0]?.url).toBe(`${HUB_B}/notes?origin=${encodeURIComponent("https://new.example")}`);
    expect(fetched[0]?.headers).toContain("tok-b");
  });

  it.each([
    ["an unassigned site without a catch-all", "https://new.example", { ...CONFIG, catchAllProfileId: null }],
    ["a switched-off site", "https://off.example", CONFIG],
    ["a site two profiles claim", "https://both.example", CONFIG],
    ["a site of a local profile", "https://local.example", CONFIG],
    ["any site when the config is unreadable", "https://a.example", "garbage"],
  ])("refuses %s without any request", async (_name, origin, config) => {
    const { ask, fetched } = await worker(() => config);
    for (const endpoint of [HUB_A, HUB_B]) {
      expect(await ask(origin, endpoint)).toMatchObject({ ok: false, error: { code: "disallowed_target" } });
    }
    expect(fetched).toEqual([]);
  });

  it("refuses a request aimed at the hub of another profile", async () => {
    const { ask, fetched } = await worker(() => CONFIG);
    expect(await ask("https://a.example", HUB_B)).toMatchObject({
      ok: false,
      error: { code: "disallowed_target" },
    });
    expect(fetched).toEqual([]);
  });

  it("refuses when storage cannot be read", async () => {
    const { ask, fetched } = await worker(() => {
      throw new Error("storage is unavailable");
    });
    expect(await ask("https://a.example", HUB_A)).toMatchObject({
      ok: false,
      error: { code: "disallowed_target" },
    });
    expect(fetched).toEqual([]);
  });

  describe("with a cleartext hub", () => {
    const LAN = "http://hub.lan/api";
    // As an update from 0.19 leaves it: stored before the save-time check, asleep, later chosen for a profile.
    const lanConfig = (more: Record<string, unknown> = {}, endpoint = LAN) => ({
      version: 2,
      connections: [{ ...connection("conn-v1", endpoint, "tok-lan"), dormant: true, ...more }],
      profiles: [profile("a", "conn-v1", "https://a.example")],
    });

    it.each(["token", "secret"])("sends no %s to a migrated dormant hub without the opt-in", async (auth) => {
      const { ask, fetched } = await worker(() => lanConfig({ auth }));
      const reply = await ask("https://a.example", LAN);
      expect(reply).toMatchObject({ ok: false, error: { code: "insecure_endpoint" } });
      expect(JSON.stringify(reply)).not.toContain("tok-lan");
      expect(fetched).toEqual([]);
    });

    it.each<[string, unknown]>([
      ["the opt-in", lanConfig({ allowInsecureEndpoint: true })],
      ["no credential", lanConfig({ auth: "none" })],
    ])("asks it with %s", async (_name, config) => {
      const { ask, fetched } = await worker(() => config);
      expect(await ask("https://a.example", LAN)).toMatchObject({ ok: true });
      expect(fetched).toHaveLength(1);
    });

    it("asks a hub on this machine", async () => {
      const own = "http://127.0.0.1:8787/api";
      const { ask, fetched } = await worker(() => lanConfig({}, own));
      expect(await ask("https://a.example", own)).toMatchObject({ ok: true });
      expect(fetched[0]?.headers).toContain("tok-lan");
    });
  });

  it("refuses a running page whose site a refreshed list gave to another hub (AC20)", async () => {
    const site = "https://moving.example";
    const cache = (endpoint: string, origins: string[]) => ({
      endpoint,
      attemptedAt: 0,
      list: { revision: 1, environment: "dev", apps: [{ id: "shop", name: "Shop", origins }] },
    });
    const at = (a: string[], b: string[]) => ({
      "bluepencil:hub-apps:a": cache(HUB_A, a),
      "bluepencil:hub-apps:b": cache(HUB_B, b),
    });
    let caches = at([site], []);
    const connections = CONFIG.connections.map((entry) => ({ ...entry, hubOrigins: "apply" }));
    const stored = { ...CONFIG, connections, catchAllProfileId: null };
    const { ask, fetched } = await worker(() => stored, () => caches);
    expect(await ask(site, HUB_A)).toMatchObject({ ok: true });
    expect(fetched[0]?.headers).toContain("tok-a");

    for (const next of [at([], [site]), at([site], [site]), at([], [])]) {
      caches = next;
      expect(await ask(site, HUB_A)).toMatchObject({ ok: false, error: { code: "disallowed_target" } });
    }
    expect(fetched).toHaveLength(1);

    caches = at([], [site]);
    expect(await ask(site, HUB_B)).toMatchObject({ ok: true });
    expect(fetched[1]?.url.startsWith(`${HUB_B}/`)).toBe(true);
    expect(fetched[1]?.headers).toContain("tok-b");
  });

  it("resolves again on every message, so a site switched off loses its hub at once", async () => {
    let config: unknown = CONFIG;
    const { ask, fetched } = await worker(() => config);
    expect(await ask("https://a.example", HUB_A)).toMatchObject({ ok: true });
    config = { ...CONFIG, offOrigins: ["https://a.example"] };
    expect(await ask("https://a.example", HUB_A)).toMatchObject({ ok: false });
    expect(fetched).toHaveLength(1);
  });
});

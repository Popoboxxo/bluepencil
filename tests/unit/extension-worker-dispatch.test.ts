/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * The worker's one dispatch hook (B.5, SEC-15).
 *
 * Two kinds of evidence:
 *
 * - **Behaviour (AC-B22/AC-B23).** A mount/toggle from tab A calls exactly one hook, with A — even
 *   when the message names B and B is the tab in front. There is no active-tab lookup in the path.
 * - **Source (AC-B24).** `chrome.tabs.query` appears in `sw.ts` exactly once, inside
 *   `chrome.commands.onCommand`; the toolbar handler addresses the tab the gesture hands it. Both
 *   gesture handlers mount through the same `mountOnTab` sequence, and the
 *   worker has exactly one `chrome.runtime.onMessage` listener calling the dispatcher once.
 *
 * The built-worker half of AC-B24 is `smoke:ext`; this unit file deliberately reads `extension/src`
 * so it stays green without a prior `build:ext`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { WorkerOutcome } from "../../extension/src/bridge-messages";
import { dispatchTabMessage, type DispatchHooks } from "../../extension/src/tab-binding";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");

const SW_SOURCE = source("extension/src/sw.ts");
const TAB_BINDING_SOURCE = source("extension/src/tab-binding.ts");

const OWN = "own-extension-id";
const URL_A = "https://a.example/x";

function occurrences(haystack: string, needle: string): number[] {
  const found: number[] = [];
  let from = 0;
  for (;;) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) return found;
    found.push(index);
    from = index + needle.length;
  }
}

interface Recorded {
  mounts: { tabId: number; tabUrl: string; options: { force?: boolean } }[];
  toggles: { tabId: number; enabled: boolean }[];
}

function recorder(): { hooks: DispatchHooks; recorded: Recorded } {
  const recorded: Recorded = { mounts: [], toggles: [] };
  const hooks: DispatchHooks = {
    async mount(tabId, tabUrl, options): Promise<WorkerOutcome> {
      recorded.mounts.push({ tabId, tabUrl, options });
      return { kind: "mount", ok: true, tabUrl };
    },
    async toggle(tabId, enabled): Promise<WorkerOutcome> {
      recorded.toggles.push({ tabId, enabled });
      return { kind: "toggle", ok: true, enabled };
    },
  };
  return { hooks, recorded };
}

describe("the worker has exactly one dispatch hook (AC-B24)", () => {
  it("registers one runtime.onMessage listener", () => {
    expect(occurrences(SW_SOURCE, "chrome.runtime.onMessage.addListener")).toHaveLength(1);
  });

  it("routes the two control kinds through dispatchTabMessage exactly once", () => {
    expect(occurrences(SW_SOURCE, "dispatchTabMessage(")).toHaveLength(1);
    expect(SW_SOURCE).toMatch(/import \{[^}]*\bdispatchTabMessage\b[^}]*\} from "\.\/tab-binding"/);
    expect(SW_SOURCE).toContain("ownExtensionId: chrome.runtime.id");
  });

  it("has no tabs.query in the message listener", () => {
    const listener = SW_SOURCE.indexOf("chrome.runtime.onMessage.addListener");
    const action = SW_SOURCE.indexOf("chrome.action.onClicked.addListener");
    expect(listener).toBeGreaterThan(-1);
    expect(action).toBeGreaterThan(listener);
    expect(SW_SOURCE.slice(listener, action)).not.toContain("chrome.tabs.query");
  });

  it("keeps chrome.tabs.query only inside the keyboard-command gesture handler", () => {
    const action = SW_SOURCE.indexOf("chrome.action.onClicked.addListener");
    const command = SW_SOURCE.indexOf("chrome.commands.onCommand.addListener");
    expect(action).toBeGreaterThan(-1);
    expect(command).toBeGreaterThan(action);

    const queries = occurrences(SW_SOURCE, "chrome.tabs.query");
    // The toolbar handler does not need the lookup: the click already carries the tab. The command
    // handler is the one that has to ask which tab is active.
    expect(queries).toHaveLength(1);
    expect(queries[0]).toBeGreaterThan(command);
  });

  it("mounts from both gesture handlers through the one mount sequence", () => {
    const action = SW_SOURCE.indexOf("chrome.action.onClicked.addListener");
    const command = SW_SOURCE.indexOf("chrome.commands.onCommand.addListener");
    const declarations = SW_SOURCE.indexOf("declare const chrome");

    expect(SW_SOURCE.slice(action, command)).toContain("mountOnTab(tab.id");
    expect(SW_SOURCE.slice(command, declarations)).toContain("mountOnTab(tab.id");
    // Both gestures end in the same owner of the injection sequence, never a second copy of it.
    expect(SW_SOURCE).toContain("const result = await mountOnTab(tabId, tabUrl, options)");
  });

  it("arms the hub relay from the two gestures only, before the mount", () => {
    const action = SW_SOURCE.indexOf("chrome.action.onClicked.addListener");
    const calls = occurrences(SW_SOURCE, "await armRelay(");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBeGreaterThan(action);
    for (const call of calls) {
      const mount = SW_SOURCE.indexOf("await mountOnTab(tab.id", call);
      expect(mount).toBeGreaterThan(call);
      expect(SW_SOURCE.slice(call, mount)).not.toContain("addListener");
    }
  });

  it("keeps the dispatch module free of browser APIs", () => {
    // The prose names the API it deliberately does not use; the code must not.
    const code = TAB_BINDING_SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toContain("chrome.");
    expect(code).not.toContain("tabs.query");
  });
});

describe("both gestures mount the profile of the tab's own address", () => {
  const ENDPOINT = "https://hub-a.example/api";
  const CONFIG = {
    version: 2,
    connections: [{ id: "a", endpoint: ENDPOINT, auth: "token", token: "tok-a" }],
    profiles: [
      { id: "a", connectionId: "a", source: "local", origins: [{ origin: "https://a.example", state: "on" }] },
    ],
    catchAllProfileId: null,
    offOrigins: [],
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The real worker against a stubbed `chrome`; answers the endpoint handed to the page. */
  async function endpointAfter(gesture: "click" | "command"): Promise<unknown> {
    const tab = { id: 7, url: URL_A };
    let click: ((tab: { id: number; url: string }) => Promise<void>) | undefined;
    let command: ((name: string) => void) | undefined;
    const handedOver: { settings: { endpoint: string } }[] = [];
    vi.resetModules();
    vi.stubGlobal("self", {});
    vi.stubGlobal("chrome", {
      runtime: { id: OWN, onMessage: { addListener: () => undefined } },
      action: { onClicked: { addListener: (cb: typeof click) => (click = cb) } },
      commands: { onCommand: { addListener: (cb: typeof command) => (command = cb) } },
      tabs: { query: async () => [tab] },
      storage: { local: { get: async () => ({ "bluepencil:config:v2": CONFIG }) } },
      scripting: {
        executeScript: async (injection: { args?: unknown[] }) => {
          const [first] = injection.args ?? [];
          if (typeof first === "object" && first !== null) handedOver.push(first as (typeof handedOver)[number]);
          return [];
        },
      },
    });
    await import("../../extension/src/sw");
    if (gesture === "click") await click?.(tab);
    else command?.("toggle-bluepencil");
    await vi.waitFor(() => expect(handedOver).toHaveLength(1));
    return handedOver[0]?.settings.endpoint;
  }

  it.each(["click", "command"] as const)("hands the page that hub on a %s", async (gesture) => {
    expect(await endpointAfter(gesture)).toBe(ENDPOINT);
  });
});

describe("toolbar badge and pending origins (FR-6.38)", () => {
  const SITE = "https://a.example";
  const PENDING = "bluepencil:pending-origins";
  const ASSIGNED = {
    profiles: [{ id: "a", connectionId: null, source: "local", origins: [{ origin: SITE, state: "on" }] }],
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  type Listener = (message: unknown, sender: unknown, reply: (r: unknown) => void) => boolean;
  type Click = (tab: { id: number; url: string }) => Promise<void>;

  async function worker(config: Record<string, unknown> = {}, options: { session?: boolean } = {}) {
    const tab = { id: 7, url: URL_A };
    const events: string[] = [];
    const session: Record<string, unknown> = {};
    const badge = { text: "", title: "" };
    let click: Click | undefined;
    let command: ((name: string) => void) | undefined;
    let listener: Listener | undefined;
    const stored = { version: 2, connections: [], profiles: [], offOrigins: [], ...config };
    const sessionArea = {
      // The snapshot is taken at once and delivered late, as a real read can be.
      get: async () => {
        const snapshot = { ...session };
        await new Promise((resolve) => setTimeout(resolve, 1));
        return snapshot;
      },
      set: async (entries: Record<string, unknown>) => void Object.assign(session, entries),
    };
    vi.resetModules();
    vi.stubGlobal("self", {});
    vi.stubGlobal("chrome", {
      runtime: { id: OWN, onMessage: { addListener: (cb: Listener) => (listener = cb) } },
      action: {
        onClicked: { addListener: (cb: Click) => (click = cb) },
        setBadgeBackgroundColor: async () => undefined,
        setBadgeText: async ({ text }: { text: string }) => {
          badge.text = text;
          events.splice(events.length, 0, `badge:${text}`);
        },
        setTitle: async ({ title }: { title: string }) => {
          badge.title = title;
        },
      },
      commands: { onCommand: { addListener: (cb: typeof command) => (command = cb) } },
      tabs: { query: async () => [tab] },
      storage: {
        local: { get: async () => ({ "bluepencil:config:v2": stored }) },
        ...(options.session === false ? {} : { session: sessionArea }),
      },
      scripting: {
        executeScript: async (injection: { files?: string[] }) => {
          events.splice(events.length, 0, ...(injection.files ?? []));
          return [];
        },
      },
    });
    await import("../../extension/src/sw");
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));
    return {
      events,
      session,
      badge,
      async send(message: unknown): Promise<void> {
        listener?.(message, { id: OWN, origin: SITE, url: URL_A, tab }, () => undefined);
        await settle();
      },
      async click(url: string = tab.url): Promise<void> {
        await click?.({ ...tab, url });
      },
      async command(): Promise<void> {
        command?.("toggle-bluepencil");
        await settle();
      },
    };
  }

  it.each(["click", "command"] as const)("records and badges an unassigned site on a %s", async (gesture) => {
    const w = await worker();
    await w[gesture]();
    expect(w.session[PENDING]).toEqual([SITE]);
    expect(w.badge.text).toBe("?");
    expect(w.badge.title).toContain("not assigned, local");
    expect(w.events).toContain("bootstrap.js");
  });

  it("records nothing for a matched site", async () => {
    const w = await worker(ASSIGNED);
    await w.click();
    expect(w.session).toEqual({});
    expect(w.badge.text).toBe("");
  });

  it.each(["bluepencil:mount", "bluepencil:toggle"])("records nothing on a page's %s (AC9)", async (type) => {
    const w = await worker();
    await w.send({ type, enabled: true });
    expect(w.session).toEqual({});
  });

  it("sets the assignment state on a successful mount report", async () => {
    const w = await worker();
    await w.send({ type: "bluepencil:mounted", ok: true });
    expect(w.badge.text).toBe("?");
    expect(w.session).toEqual({});
  });

  it("keeps the host-embed badge until a success clears it on an assigned site", async () => {
    const w = await worker(ASSIGNED);
    await w.send({ type: "bluepencil:host-embed", host: "element" });
    expect(w.badge.text).toBe("host");
    await w.send({ type: "bluepencil:mounted", ok: false });
    expect(w.badge.text).toBe("host");
    await w.send({ type: "bluepencil:mounted", ok: true });
    expect(w.badge).toEqual({ text: "", title: "" });
  });

  it("badges before the mount, so a host-embed report has the last word", async () => {
    const w = await worker();
    await w.click();
    expect(w.events.indexOf("badge:?")).toBeGreaterThan(-1);
    expect(w.events.indexOf("badge:?")).toBeLessThan(w.events.indexOf("bridge.js"));
  });

  it("keeps both origins when two clicks overlap", async () => {
    const w = await worker();
    await Promise.all([w.click(), w.click("https://b.example/")]);
    expect(w.session[PENDING]).toHaveLength(2);
    expect(w.session[PENDING]).toEqual(expect.arrayContaining([SITE, "https://b.example"]));
  });

  it("still badges and mounts without storage.session", async () => {
    const w = await worker({}, { session: false });
    await w.click();
    expect(w.events).toContain("bootstrap.js");
    expect(w.badge.text).toBe("?");
  });
});

describe("a gesture refreshes the hub app lists (FR-6.41)", () => {
  type Listener = (message: unknown, sender: unknown, reply: (r: unknown) => void) => boolean;
  const connection = (id: string, more = {}) => ({
    id, endpoint: `https://${id}.example/api`, auth: "token", token: `tok-${id}`, ...more,
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function worker(connections: unknown[], answer: () => Promise<Response>) {
    const tab = { id: 7, url: URL_A };
    const events: string[] = [];
    const calls: { url: string; init: string }[] = [];
    const local: Record<string, unknown> = {
      "bluepencil:config:v2": { version: 2, connections, profiles: [], offOrigins: [] },
    };
    let click: ((tab: { id: number; url: string }) => Promise<void>) | undefined;
    let command: ((name: string) => void) | undefined;
    let listener: Listener | undefined;
    vi.resetModules();
    vi.stubGlobal("self", {});
    vi.stubGlobal("chrome", {
      runtime: { id: OWN, onMessage: { addListener: (cb: Listener) => (listener = cb) } },
      action: { onClicked: { addListener: (cb: typeof click) => (click = cb) } },
      commands: { onCommand: { addListener: (cb: typeof command) => (command = cb) } },
      tabs: { query: async () => [tab] },
      permissions: { contains: async () => true },
      storage: {
        local: {
          get: async (keys: string[]) =>
            Object.fromEntries(keys.filter((key) => key in local).map((key) => [key, local[key]])),
          set: async (items: Record<string, unknown>) => void Object.assign(local, items),
        },
      },
      scripting: {
        executeScript: async (injection: { files?: string[] }) => {
          events.push(...(injection.files ?? []));
          return [];
        },
      },
    });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      events.push("fetch");
      calls.push({ url, init: JSON.stringify(init) });
      return answer();
    });
    await import("../../extension/src/sw");
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));
    return {
      events,
      calls,
      local,
      async click(): Promise<void> {
        await click?.(tab);
        await settle();
      },
      async command(): Promise<void> {
        command?.("toggle-bluepencil");
        await settle();
      },
      async send(message: unknown): Promise<void> {
        listener?.(message, { id: OWN, origin: "https://a.example", url: URL_A, tab }, () => undefined);
        await settle();
      },
    };
  }
  const empty = async () => Response.json({ revision: 0, environment: "dev", apps: [] });

  it.each(["click", "command"] as const)("asks every hub but the dormant one on a %s", async (gesture) => {
    const w = await worker([connection("a"), connection("b"), connection("old", { dormant: true })], empty);
    await w[gesture]();
    expect(w.calls.map(({ url }) => url)).toEqual(["https://a.example/api/apps", "https://b.example/api/apps"]);
    expect(w.calls[0]?.init).toContain("tok-a");
    expect(w.calls[0]?.init).not.toContain("tok-b");
    expect(JSON.stringify(w.calls)).not.toContain(URL_A);
    expect(Object.keys(w.local).sort()).toEqual([
      "bluepencil:config:v2",
      "bluepencil:hub-apps:a",
      "bluepencil:hub-apps:b",
    ]);
    // The mount goes first and does not wait for a hub.
    expect(w.events.indexOf("bootstrap.js")).toBeLessThan(w.events.indexOf("fetch"));
  });

  it("asks once for several clicks, and still asks a hub whose list was empty later (AC20, AC21)", async () => {
    const w = await worker([connection("a")], empty);
    await Promise.all([w.click(), w.click()]);
    await w.click();
    expect(w.calls).toHaveLength(1);
    const cache = w.local["bluepencil:hub-apps:a"] as { attemptedAt: number };
    w.local["bluepencil:hub-apps:a"] = { ...cache, attemptedAt: cache.attemptedAt - 5 * 60_000 };
    await w.click();
    expect(w.calls.map(({ url }) => url)).toEqual(Array(2).fill("https://a.example/api/apps"));
  });

  it("finishes the mount although the hub never answers (AC19)", async () => {
    const w = await worker([connection("a")], () => new Promise(() => undefined));
    await w.click();
    expect(w.events).toContain("fetch");
    expect(w.events).toContain("bootstrap.js");
  });

  it.each(["bluepencil:mount", "bluepencil:toggle", "bluepencil:mounted"])(
    "asks no hub on a page's %s (AC20)",
    async (type) => {
      const w = await worker([connection("a")], empty);
      await w.send({ type, ok: true, enabled: true });
      expect(w.calls).toEqual([]);
    },
  );
});

describe("dispatchTabMessage — one hook on the sender's tab (AC-B22)", () => {
  it("calls exactly one hook with the sender's tab id and URL", async () => {
    const { hooks, recorded } = recorder();
    const reply = await dispatchTabMessage(
      {
        message: { type: "bluepencil:mount" },
        sender: { id: OWN, tab: { id: 7, url: URL_A } },
        ownExtensionId: OWN,
      },
      hooks,
    );

    expect(recorded.mounts).toEqual([{ tabId: 7, tabUrl: URL_A, options: {} }]);
    expect(recorded.toggles).toEqual([]);
    expect(reply).toEqual({ ok: true, tabUrl: URL_A });
  });
});

describe("dispatchTabMessage — a background tab never reaches the tab in front (AC-B23)", () => {
  it("acts on tab A although tab B is active", async () => {
    const globals = globalThis as { chrome?: unknown };
    const queries: unknown[] = [];
    globals.chrome = {
      tabs: {
        query: (info: unknown) => {
          queries.push(info);
          return Promise.resolve([{ id: 99 }]);
        },
      },
    };
    try {
      const { hooks, recorded } = recorder();
      const reply = await dispatchTabMessage(
        {
          // A page-side request-mount names no tab; the sender is what decides.
          message: { type: "bluepencil:mount", tabId: 99 },
          sender: { tab: { id: 7, url: URL_A } },
          ownExtensionId: OWN,
        },
        hooks,
      );

      const targets = [...recorded.mounts, ...recorded.toggles];
      expect(targets).toHaveLength(1);
      expect(recorded.mounts.map((call) => call.tabId)).toEqual([7]);
      expect(queries).toEqual([]);
      expect(reply).toEqual({ ok: true, tabUrl: URL_A });
    } finally {
      delete globals.chrome;
    }
  });
});

describe("dispatchTabMessage — the extension-page half of AC-B48", () => {
  it("answers a toggle without tabId with no_tab", async () => {
    const { hooks, recorded } = recorder();
    const reply = await dispatchTabMessage(
      {
        message: { type: "bluepencil:toggle" },
        sender: { id: OWN },
        ownExtensionId: OWN,
      },
      hooks,
    );

    expect(reply).toMatchObject({ ok: false, code: "no_tab" });
    expect(recorded.mounts).toEqual([]);
    expect(recorded.toggles).toEqual([]);
  });
});

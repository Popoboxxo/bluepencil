/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * The mount sequence — what a click actually injects, and what happens when a page refuses (B.5).
 *
 * The worker used to own this sequence, and it owned it in the way that hides failures: the bridge
 * and the bootstrap injections swallowed their errors (`.catch(() => {})`), the config injection did
 * not, and the whole thing ran outside any `try/catch`. The result was a mount on `chrome://settings`
 * that left an unhandled rejection in the worker and told the user nothing (CQ-06).
 *
 * Two observations pin the contract here:
 *
 *  - **Order and shape (AC-B21).** `mountOnTab` with recorded `MountDeps` must inject
 *    `bridge.js` (isolated world) → `bootstrap.js` (MAIN) → the config function (MAIN), each call
 *    carrying exactly one target, and the config carrying `force === true` only when the caller
 *    asked for it. No `registerContentScripts` is part of the sequence.
 *  - **No throw (AC-B25).** A refusing page must produce `{ ok: false, error }` at *each* of the
 *    three steps, from both call sites (toolbar click and keyboard command), with nothing left
 *    unhandled.
 *
 * The source-level block pins the ownership rewiring (AC-B54): `readSettings` is defined once, in
 * `mount.ts`, and the import graph is `sw → mount → settings` — never back.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  mainWorldHandoff,
  mountOnTab,
  readConfig,
  readSettings,
  runMountStep,
  type MountDeps,
  type MountInjection,
} from "../../extension/src/mount";
import { planMount, type MountStep, type PageConfig } from "../../extension/src/mount-plan";
import { DEFAULT_SETTINGS, type ExtensionSettings } from "../../extension/src/settings";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");

const SW_SOURCE = source("extension/src/sw.ts");
const MOUNT_SOURCE = source("extension/src/mount.ts");
const MOUNT_PLAN_SOURCE = source("extension/src/mount-plan.ts");

const SETTINGS: ExtensionSettings = {
  ...DEFAULT_SETTINGS,
  environment: "staging",
  appName: "ReqogniLoom",
  endpoint: "https://hub.example/api",
};

/**
 * A `MountDeps` recorder.
 *
 * `failOn` counts the `executeScript` calls and rejects the n-th one — which is how a `chrome://`
 * tab behaves: the page refuses the injection, whatever the payload. The rejection is raised *after*
 * recording, because the interesting question is which step was attempted, not whether a failed call
 * is remembered.
 */
interface Recorder {
  injections: MountInjection[];
  configs: PageConfig[];
  deps: Partial<MountDeps>;
}

function recorder(options: { failOn?: number } = {}): Recorder {
  const injections: MountInjection[] = [];
  const configs: PageConfig[] = [];
  let call = 0;
  return {
    injections,
    configs,
    deps: {
      readSettings: async () => SETTINGS,
      executeScript: async (injection) => {
        call += 1;
        injections.push(injection);
        if (options.failOn === call) {
          throw new Error("Cannot access a chrome:// URL");
        }
        return [];
      },
      handoff: (config) => {
        configs.push(config);
      },
    },
  };
}

/** What a recorded injection asks for: a file name, or `"config"` for the function injection. */
function stepName(injection: MountInjection): string {
  return "files" in injection ? (injection.files[0] ?? "") : "config";
}

describe("planMount — the sequence is the contract (AC-B21)", () => {
  it("returns exactly bridge, bootstrap, config, in that order", () => {
    const plan = planMount({ settings: SETTINGS, tabUrl: "https://a.example/x", force: false });
    expect(plan.steps.map((step) => step.kind)).toEqual(["bridge", "bootstrap", "config"]);
  });

  it("hands out a fresh array, so one mount cannot edit the next one's plan", () => {
    const first = planMount({ settings: SETTINGS, tabUrl: "", force: false });
    first.steps.pop();
    const second = planMount({ settings: SETTINGS, tabUrl: "", force: false });
    expect(second.steps).toHaveLength(3);
  });

  it("carries the tab URL, the settings and the force flag into the page config", () => {
    const plan = planMount({ settings: SETTINGS, tabUrl: "https://a.example/x", force: true });
    expect(plan.config.tabUrl).toBe("https://a.example/x");
    expect(plan.config.force).toBe(true);
    expect(plan.config.settings.environment).toBe("staging");
    expect(plan.config.settings.appName).toBe("ReqogniLoom");
  });

  it("treats anything but a literal true as no force", () => {
    // #70's step-aside is the safe default; a truthy string must not turn it off.
    const notBoolean = "true" as unknown as boolean;
    expect(planMount({ settings: SETTINGS, tabUrl: "", force: notBoolean }).config.force).toBe(false);
    expect(planMount({ settings: SETTINGS, tabUrl: "", force: true }).config.force).toBe(true);
  });
});

describe("mountOnTab — the executed mount (AC-B21)", () => {
  it("injects bridge → bootstrap → config, each with exactly one target", async () => {
    const recorded = recorder();
    const result = await mountOnTab(
      7,
      "https://a.example/x",
      { force: true },
      recorded.deps,
    );

    expect(result).toEqual({ ok: true, tabUrl: "https://a.example/x" });
    expect(recorded.injections.map(stepName)).toEqual(["bridge.js", "bootstrap.js", "config"]);
    // One target per call, and nothing else in it: a second target would be a second tab.
    for (const injection of recorded.injections) {
      expect(injection.target).toEqual({ tabId: 7 });
      expect(Object.keys(injection.target)).toEqual(["tabId"]);
    }
  });

  it("injects the bridge in the isolated world and the bootstrap in the page's MAIN world", async () => {
    const recorded = recorder();
    await mountOnTab(7, "", {}, recorded.deps);

    const [bridge, bootstrap, config] = recorded.injections;
    expect(bridge).toEqual({ target: { tabId: 7 }, files: ["bridge.js"], injectImmediately: true });
    expect(bootstrap).toEqual({
      target: { tabId: 7 },
      files: ["bootstrap.js"],
      world: "MAIN",
      injectImmediately: true,
    });
    // The config is the one function injection: the settings travel as arguments, never as a string
    // of code, which MV3's no-remote-code rule and the page's CSP both require.
    expect(config).toMatchObject({ target: { tabId: 7 }, world: "MAIN", injectImmediately: true });
    expect(config !== undefined && "func" in config ? config.func : undefined).toBe(
      mainWorldHandoff,
    );
  });

  it("puts the same config into the injection arguments and the handoff seam", async () => {
    const recorded = recorder();
    await mountOnTab(7, "https://a.example/x", { force: true }, recorded.deps);

    const config = recorded.configs[0];
    expect(config).toBeDefined();
    expect(config?.force).toBe(true);
    expect(config?.tabUrl).toBe("https://a.example/x");

    const injection = recorded.injections[2];
    const args = injection !== undefined && "args" in injection ? injection.args : [];
    expect(args).toEqual([config]);
    expect((args[0] as PageConfig).force).toBe(true);
  });

  it("defaults to no force when the caller does not set it", async () => {
    const recorded = recorder();
    await mountOnTab(7, "", {}, recorded.deps);
    expect(recorded.configs[0]?.force).toBe(false);
  });

  it("runs exactly one step per plan entry (runMountStep is one injection, not a loop)", async () => {
    const recorded = recorder();
    const config = planMount({ settings: SETTINGS, tabUrl: "", force: false }).config;
    const steps: MountStep[] = [{ kind: "bridge" }, { kind: "bootstrap" }, { kind: "config" }];
    for (const step of steps) {
      expect(await runMountStep(step, 4, config, recorded.deps as MountDeps)).toEqual({
        ok: true,
      });
    }
    expect(recorded.injections).toHaveLength(3);
    expect(recorded.configs).toHaveLength(1);
  });
});

describe("mountOnTab never throws — every injection is covered (AC-B25)", () => {
  const callers = [
    { label: "toolbar click", tabId: 11, tabUrl: "https://a.example/x" },
    { label: "keyboard command", tabId: 12, tabUrl: "" },
  ];
  const steps = [
    { index: 1, label: "bridge" },
    { index: 2, label: "bootstrap" },
    { index: 3, label: "config" },
  ];

  for (const step of steps) {
    for (const caller of callers) {
      it(`answers {ok:false,error} when the ${step.label} injection is refused (${caller.label})`, async () => {
        const recorded = recorder({ failOn: step.index });
        const unhandled: unknown[] = [];
        const onRejection = (reason: unknown): void => {
          unhandled.push(reason);
        };
        process.on("unhandledRejection", onRejection);
        try {
          const result = await mountOnTab(caller.tabId, caller.tabUrl, {}, recorded.deps);

          expect(result.ok).toBe(false);
          expect(result.error).toContain("chrome://");
          // The failing call was attempted and nothing after it ran; a config step that throws never
          // hands anything over, so a half-written page config is impossible.
          expect(recorded.injections).toHaveLength(step.index);
          expect(recorded.configs).toHaveLength(0);

          // Give the microtask/macrotask queue a turn: a stray floating rejection would land here.
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(unhandled).toEqual([]);
        } finally {
          process.off("unhandledRejection", onRejection);
        }
      });
    }
  }

  it("maps a failing settings read to a mount error instead of a rejection", async () => {
    const result = await mountOnTab(5, "", {}, {
      readSettings: async () => {
        throw new Error("storage is unavailable");
      },
      executeScript: async () => [],
      handoff: () => undefined,
    });
    expect(result).toEqual({ ok: false, error: "storage is unavailable" });
  });
});

describe("readSettings — the one reader, moved here from sw.ts", () => {
  const globals = globalThis as { chrome?: unknown };

  afterEach(() => {
    delete globals.chrome;
  });

  it("falls back to the documented defaults when nothing is stored", async () => {
    globals.chrome = { storage: { local: { get: async () => ({}) } } };
    expect(await readSettings("https://a.example")).toEqual(DEFAULT_SETTINGS);
  });

  it("normalizes a stored blob instead of replacing the defaults wholesale", async () => {
    globals.chrome = {
      storage: {
        local: {
          get: async () => ({
            "bluepencil:settings": { environment: "prod", endpoint: 42, mountAlongsideHost: "true" },
          }),
        },
      },
    };
    const settings = await readSettings("https://a.example");
    expect(settings.environment).toBe("live");
    expect(settings.endpoint).toBe(DEFAULT_SETTINGS.endpoint);
    expect(settings.mountAlongsideHost).toBe(false);
  });

  it("falls back to defaults when storage itself fails", async () => {
    globals.chrome = {
      storage: {
        local: {
          get: async () => {
            throw new Error("storage is unavailable");
          },
        },
      },
    };
    expect(await readSettings("https://a.example")).toEqual(DEFAULT_SETTINGS);
    expect(await readConfig()).toMatchObject({ connections: [], profiles: [], catchAllProfileId: null });
  });

  it("asks storage for the two settings keys only, not for the notes", async () => {
    const asked: unknown[] = [];
    globals.chrome = {
      storage: { local: { get: async (keys: unknown) => (asked.push(keys), {}) } },
    };
    await readConfig();
    expect(asked).toEqual([["bluepencil:config:v2", "bluepencil:settings"]]);
  });

  it("applies the cached app list of a stored hub, reading that key only", async () => {
    const endpoint = "https://hub.example/api";
    const key = "bluepencil:hub-apps:a";
    const stored: Record<string, unknown> = {
      "bluepencil:config:v2": { version: 2, connections: [{ id: "a", endpoint }] },
      [key]: {
        endpoint,
        attemptedAt: 0,
        list: {
          revision: 1,
          environment: "live",
          apps: [{ id: "shop", name: "Shop", origins: ["https://a.example"] }],
        },
      },
    };
    const asked: string[][] = [];
    globals.chrome = {
      storage: {
        local: {
          get: async (keys: string[]) => {
            asked.push(keys);
            return Object.fromEntries(keys.filter((name) => name in stored).map((name) => [name, stored[name]]));
          },
        },
      },
    };
    // Hub-supplied addresses count at once only where the connection says so.
    expect((await readSettings("https://a.example")).endpoint).toBe("");
    stored["bluepencil:config:v2"] = { version: 2, connections: [{ id: "a", endpoint, hubOrigins: "apply" }] };
    asked.length = 0;
    expect(await readSettings("https://a.example")).toMatchObject({ endpoint, appName: "Shop", environment: "live" });
    expect(asked).toEqual([["bluepencil:config:v2", "bluepencil:settings"], [key]]);
  });
});

describe("mountOnTab — the page gets the values of its own profile", () => {
  const globals = globalThis as { chrome?: unknown };
  const HUB_A = "https://hub-a.example/api";
  const HUB_B = "https://hub-b.example/api";
  const connection = (id: string, endpoint: string, token: string) => ({
    id, endpoint, auth: "token", token, deviceName: `device-${id}`, hubOrigins: "apply",
  });
  const profile = (id: string, connectionId: string | null, ...origins: string[]) => ({
    id, connectionId, appName: `App ${id}`, environment: "staging", source: "local",
    origins: origins.map((origin) => ({ origin, state: "on" })),
  });
  const CONFIG = {
    version: 2,
    global: { localStore: "localStorage" },
    connections: [connection("a", HUB_A, "tok-a"), connection("b", HUB_B, "tok-b")],
    profiles: [
      profile("a", "a", "https://a.example", "https://both.example"),
      profile("b", "b", "https://b.example", "https://both.example"),
      profile("rest", "b"),
    ],
    catchAllProfileId: "rest" as string | null,
    offOrigins: ["https://off.example"],
  };

  afterEach(() => {
    delete globals.chrome;
  });

  async function pageConfigFor(tabUrl: string, config: unknown = CONFIG): Promise<PageConfig> {
    globals.chrome = {
      storage: { local: { get: async () => ({ "bluepencil:config:v2": config }) } },
    };
    const { deps, configs } = recorder();
    const result = await mountOnTab(7, tabUrl, {}, { executeScript: deps.executeScript, handoff: deps.handoff });
    expect(result.ok).toBe(true);
    return configs[0] as PageConfig;
  }

  it.each([
    ["the first app", "https://a.example/shop?x=1", HUB_A, "App a"],
    ["the second app", "https://b.example/", HUB_B, "App b"],
    ["an unassigned site through the catch-all", "https://new.example/", HUB_B, "App rest"],
    ["an address longer than an origin may be", `https://a.example/?q=${"x".repeat(600)}`, HUB_A, "App a"],
  ])("mounts %s with its hub", async (_name, tabUrl, endpoint, appName) => {
    const { settings } = await pageConfigFor(tabUrl);
    expect(settings).toMatchObject({ store: "http", endpoint, appName, environment: "staging" });
  });

  it.each([
    ["an empty tab URL", ""],
    ["a page without a web origin", "file:///home/x.html"],
    ["a switched-off site", "https://off.example/"],
    ["a site two profiles claim", "https://both.example/"],
  ])("mounts %s locally, even with a hub catch-all", async (_name, tabUrl) => {
    const { settings } = await pageConfigFor(tabUrl);
    expect(settings).toMatchObject({ store: "localStorage", endpoint: "", appName: "" });
  });

  it("mounts an unassigned site locally without a catch-all", async () => {
    const { settings } = await pageConfigFor("https://new.example/", { ...CONFIG, catchAllProfileId: null });
    expect(settings).toMatchObject({ store: "localStorage", endpoint: "" });
  });

  it("tells the page no credential and nothing about other profiles", async () => {
    const config = await pageConfigFor("https://a.example/");
    const text = JSON.stringify(config);
    for (const foreign of ["tok-a", "tok-b", "device-", HUB_B, "App b", "b.example", "off.example"]) {
      expect(text).not.toContain(foreign);
    }
    for (const field of ["token", "profiles", "connections", "offOrigins"]) {
      expect(config.settings).not.toHaveProperty(field);
    }
  });
});

describe("mainWorldHandoff — the hub only reaches the document it was resolved for", () => {
  const g = globalThis as Record<string, unknown>;
  const HUB_SETTINGS: ExtensionSettings = { ...SETTINGS, store: "http" };

  afterEach(() => {
    vi.unstubAllGlobals();
    delete g.__bluepencilConfig__;
  });

  function handOver(tabUrl: string, pageOrigin: string, settings = HUB_SETTINGS, force = false) {
    const wake = vi.fn();
    vi.stubGlobal("origin", pageOrigin);
    vi.stubGlobal("__bluepencilTryMount", wake);
    const { config } = planMount({ settings, tabUrl, force });
    mainWorldHandoff(config);
    return { wake, config, seen: g.__bluepencilConfig__ as { settings: PageConfig["settings"]; tabUrl: string } };
  }

  it.each([
    ["a normal page", "https://a.example/x?y=1", "https://a.example"],
    ["a default port and upper-case host", "https://A.example:443/x", "https://a.example"],
    ["a blob: document", "blob:https://a.example/1234", "https://a.example"],
  ])("hands the settings over unchanged to %s", (_name, tabUrl, origin) => {
    const { seen, config, wake } = handOver(tabUrl, origin);
    expect(seen).toEqual({ settings: config.settings, tabUrl });
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another site's document", "https://other.example"],
    ["a CSP-sandboxed document", "null"],
  ])("withholds the hub from %s, but still wakes the layer", (_name, origin) => {
    const { seen, wake } = handOver("https://a.example/x", origin, HUB_SETTINGS, true);
    expect(seen.settings).toMatchObject({ store: "localStorage", endpoint: "", appName: "" });
    expect(seen.tabUrl).toBe("");
    expect(JSON.stringify(seen)).not.toContain("hub.example");
    expect(wake).toHaveBeenCalledWith({ force: true });
  });

  it("leaves a local mount alone whatever the page's origin says", () => {
    const local: ExtensionSettings = { ...SETTINGS, store: "chromeStorage", endpoint: "" };
    const { seen, config } = handOver("", "null", local);
    expect(seen.settings).toEqual(config.settings);
  });
});

describe("ownership — one reader, one sequence, no import back-edge (AC-B54)", () => {
  const definitions = (text: string): number =>
    (text.match(/function readSettings\s*\(/g) ?? []).length;

  it("defines readSettings exactly once, exported, in mount.ts", () => {
    expect(definitions(MOUNT_SOURCE)).toBe(1);
    expect(MOUNT_SOURCE).toContain("export async function readSettings");
    expect(definitions(SW_SOURCE)).toBe(0);
  });

  it("leaves no second settings reader or settings key in the worker", () => {
    expect(SW_SOURCE).not.toContain("SETTINGS_KEY");
    expect(SW_SOURCE).toMatch(/import \{[^}]*\breadSettings\b[^}]*\} from "\.\/mount"/);
  });

  it("keeps the graph acyclic: the mount modules never import the worker", () => {
    expect(MOUNT_SOURCE).not.toMatch(/from "\.\/sw"/);
    expect(MOUNT_PLAN_SOURCE).not.toMatch(/from "\.\/sw"/);
    expect(SW_SOURCE).toMatch(/from "\.\/mount"/);
  });

  it("keeps the mount seam the smoke and E2E suites drive", () => {
    expect(SW_SOURCE).toContain("self.__bluepencilModule = { mountOnTab }");
  });

  it("keeps persistent content-script registration out of the mount sequence", () => {
    expect(MOUNT_SOURCE).not.toMatch(/registerContentScripts\s*\(/);
    expect(MOUNT_PLAN_SOURCE).not.toMatch(/registerContentScripts\s*\(/);
  });

  it("deletes the persistent registration from the worker (AC-B54, AC-B56)", () => {
    // The boundary commit: no dynamic MAIN-world registration survives, because the manifest no
    // longer carries a host grant that could justify one.
    expect(SW_SOURCE).not.toContain("registerContentScripts");
    expect(SW_SOURCE).not.toContain("ensureBootstrapRegistered");
    expect(SW_SOURCE).not.toContain("unregisterContentScripts");
  });
});

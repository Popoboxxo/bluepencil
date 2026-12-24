/**
 * The options page: its sources (AC-B48, SEC-15) and its behaviour in jsdom (FR-6.37, FR-6.38).
 *
 * The page used to offer *Turn on here* / *Turn off here*: two buttons that asked the worker to
 * switch a tab on, with no gesture behind them. A settings tab is not the page under review, and a
 * page-side toggle must not be able to reach another tab. The controls are gone; the remaining way
 * to mount is the toolbar button and the keyboard shortcut, and the options page says so and links
 * to the review page for stored notes.
 *
 * The first blocks read `options.html` and `options.ts` as sources, which is the observation the spec
 * asks for: the absence of the two controls is a property of the page, not of a rendered DOM. The
 * blocks below them drive the real page against a stubbed `chrome`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { grantToRemove, updateConfig } from "../../extension/src/options";
import { PENDING_KEY } from "../../extension/src/pending";
import {
  appListConnections,
  CONFIG_KEY,
  configFrom,
  type ExtensionConfig,
  type HubConnection,
  type Profile,
} from "../../extension/src/profiles";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");

const OPTIONS_HTML = source("extension/options.html");
const OPTIONS_SOURCE = source("extension/src/options.ts");
const CREDENTIAL_COPY_SOURCE = source("extension/src/credential-copy.ts");

describe("options page — the page toggle controls are gone (AC-B48)", () => {
  it("has no turn-on or turn-off element", () => {
    expect(OPTIONS_HTML).not.toContain("turn-on");
    expect(OPTIONS_HTML).not.toContain("turn-off");
  });

  it("leaves no dead selector for them in the options script", () => {
    expect(OPTIONS_SOURCE).not.toContain("turn-on");
    expect(OPTIONS_SOURCE).not.toContain("turn-off");
    expect(OPTIONS_SOURCE).not.toContain("wireToggle");
  });

  it("names the toolbar button and the keyboard shortcut as the remaining way to mount", () => {
    expect(OPTIONS_HTML).toMatch(/toolbar button/i);
    // Which key it is comes from Chrome at runtime (K16) — see extension-shortcut.test.ts.
    expect(OPTIONS_HTML).toMatch(/id="shortcut">[^<]*keyboard shortcut/);
  });

  it("links to the review page for stored notes", () => {
    expect(OPTIONS_HTML).toContain('href="review.html"');
    expect(OPTIONS_HTML).toContain("Open the review page");
  });
});

describe("options page — the cleartext exception is an explicit opt-in (SEC-18)", () => {
  it("offers a checkbox in the hub section and calls it insecure", () => {
    // The override exists, but it must be a conscious tick: an escape hatch nobody can find is not
    // what this feature is, and a quietly-worded one is the failure SEC-18 exists to prevent.
    expect(OPTIONS_HTML).toContain('id="allowInsecureEndpoint"');
    expect(OPTIONS_HTML).toMatch(/Allow cleartext HTTP to this hub \(insecure\)/);
    expect(OPTIONS_HTML).toMatch(/unencrypted/);
    expect(OPTIONS_HTML).toMatch(/SSH tunnel/);
  });

  it("wires the checkbox into the page's boolean field list", () => {
    // `CHECKBOXES` is what reads `.checked` instead of `.value`; a checkbox outside that list would
    // render but never be saved.
    expect(OPTIONS_SOURCE).toMatch(/const CHECKBOXES = \[[^\]]*"allowInsecureEndpoint"[^\]]*\]/u);
    // Both decision paths consume the persisted setting, not the raw DOM.
    expect(OPTIONS_SOURCE).toMatch(/allowInsecure: settings\.allowInsecureEndpoint/u);
  });
});

describe("options page — the credential comes from its one module (AC-B53)", () => {
  it("imports `configuredCredential` from ./credential", () => {
    expect(OPTIONS_SOURCE).toMatch(
      /import \{[^}]*\bconfiguredCredential\b[^}]*\} from "\.\/credential"/,
    );
    expect(CREDENTIAL_COPY_SOURCE).toMatch(
      /import \{[^}]*\bconfiguredCredential\b[^}]*\} from "\.\/credential"/,
    );
  });

  it("never imports from ./handoff, whose re-export is gone", () => {
    // The re-export was deleted in the boundary commit; an import through it would no longer
    // typecheck, and this source assertion says so before the compiler has to.
    expect(OPTIONS_SOURCE).not.toMatch(/from "\.\/handoff"/);
    expect(CREDENTIAL_COPY_SOURCE).not.toMatch(/from "\.\/handoff"/);
  });
});

describe("options page — the fields stay inside their frame", () => {
  it("hides an element with the attribute whatever its class sets", () => {
    // `label` and `.hint` are `display: block`, which beats the browser's own rule for `hidden`.
    expect(OPTIONS_HTML).toMatch(/\[hidden\] \{ display: none !important; \}/);
  });

  it("sizes the full-width fields including padding and border", () => {
    expect(OPTIONS_HTML).toMatch(
      /select, input\[type=text\], input\[type=password\] \{[^}]*box-sizing: border-box;[^}]*width: 100%;/,
    );
  });
});

// --- the page at work ----------------------------------------------------------------------------

const SHOP = "https://shop.test";
const BLOG = "https://blog.test";
const HUB_A = "https://hub-a.test/api";
const HUB_B = "https://hub-b.test/api";

function connection(id: string, endpoint: string, more: Partial<HubConnection> = {}): HubConnection {
  return {
    id,
    endpoint,
    auth: "token",
    token: `token-of-${id}`,
    tokenExpiresAt: "",
    deviceName: "",
    allowInsecureEndpoint: false,
    hubOrigins: "apply",
    dormant: false,
    ...more,
  };
}

function profile(id: string, sites: string[] = [], more: Partial<Profile> = {}): Profile {
  return {
    id,
    appName: id,
    connectionId: null,
    environment: "dev",
    sessionLabel: "",
    sessionStrategy: "given",
    source: "local",
    origins: sites.map((origin) => ({ origin, state: "on" as const })),
    ...more,
  };
}

function configOf(more: Partial<ExtensionConfig> = {}): ExtensionConfig {
  return { ...configFrom({}), ...more };
}

/** One browser profile: storage and grants outlive the pages opened on it. */
function browser(local: Record<string, unknown> = {}, clicked: string[] = []) {
  const session: Record<string, unknown> = { [PENDING_KEY]: clicked };
  const area = (items: Record<string, unknown>) => ({
    get: async (keys: string[]) =>
      structuredClone(Object.fromEntries(keys.filter((key) => key in items).map((key) => [key, items[key]]))),
    set: async (next: Record<string, unknown>) => {
      Object.assign(items, structuredClone(next));
    },
  });
  const state = {
    local,
    session,
    grant: true,
    requested: [] as string[],
    removed: [] as string[],
    area: area(local),
    config: () => configFrom(local),
  };
  vi.stubGlobal("chrome", {
    storage: { local: state.area, session: area(session) },
    permissions: {
      contains: async () => false,
      request: async ({ origins }: { origins: string[] }) => {
        state.requested.push(...origins);
        return state.grant;
      },
      remove: async ({ origins }: { origins: string[] }) => {
        state.removed.push(...origins);
        return true;
      },
    },
    commands: { getAll: async () => [] },
  });
  return state;
}

const withConfig = (more: Partial<ExtensionConfig>, clicked: string[] = []) =>
  browser({ [CONFIG_KEY]: configOf(more) }, clicked);

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Opens the page; the nodes it returns belong to this copy of the page only. */
async function openPage(): Promise<ChildNode[]> {
  document.body.innerHTML = OPTIONS_HTML.slice(OPTIONS_HTML.indexOf("<body>"));
  for (const script of document.querySelectorAll("script")) script.remove();
  vi.resetModules();
  await import("../../extension/src/options");
  await settle();
  return [...document.body.childNodes];
}

const el = <T extends HTMLElement = HTMLInputElement>(id: string): T => {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`#${id} is missing`);
  return node as T;
};
const text = (id: string): string => el(id).textContent ?? "";
const statusText = (): string => text("status");

function type(id: string, value: string): void {
  el(id).value = value;
  el(id).dispatchEvent(new Event("change", { bubbles: true }));
}

function submitNow(form: string): void {
  el(form).dispatchEvent(new Event("submit", { cancelable: true }));
}

async function submit(form: string): Promise<void> {
  submitNow(form);
  await settle();
}

/** Clicks a row's button by its accessible name, for example `Edit: https://hub-a.test/api`. */
async function press(name: string, list?: string): Promise<void> {
  const scope: ParentNode = list === undefined ? document : el(list);
  const found = [...scope.querySelectorAll("button")].filter((node) => node.getAttribute("aria-label") === name);
  expect(found, name).toHaveLength(1);
  found[0]?.click();
  await settle();
}

async function confirmQuestion(): Promise<void> {
  expect(el("confirm").hidden, "a question must be open").toBe(false);
  el("confirm-yes").click();
  await settle();
}

const claims = (config: ExtensionConfig, id: string) =>
  config.profiles.find((entry) => entry.id === id)?.origins ?? [];

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("updateConfig", () => {
  it("changes what is stored now and keeps two quick changes", async () => {
    const state = withConfig({});
    const off = (site: string) => (config: ExtensionConfig) => ({
      ...config,
      offOrigins: [...config.offOrigins, site],
    });
    await Promise.all([updateConfig(state.area, off(SHOP)), updateConfig(state.area, off(BLOG))]);
    expect(state.config().offOrigins).toEqual([SHOP, BLOG]);
  });

  it("stores nothing when the change throws, and still runs the next one", async () => {
    const state = withConfig({});
    const before = structuredClone(state.local);
    await expect(
      updateConfig(state.area, () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    expect(state.local).toEqual(before);
    await updateConfig(state.area, (config) => ({ ...config, offOrigins: [SHOP] }));
    expect(state.config().offOrigins).toEqual([SHOP]);
  });

  it("wakes a connection that a profile uses", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A, { dormant: true })] });
    const stored = await updateConfig(state.area, (config) => ({
      ...config,
      profiles: [profile("shop", [], { connectionId: "a" })],
    }));
    expect(stored.connections[0]?.dormant).toBe(false);
  });
});

describe("grantToRemove", () => {
  it("keeps a grant another connection needs, whatever its port", () => {
    const after = configOf({ connections: [connection("b", "http://127.0.0.1:9000/api")] });
    expect(grantToRemove(after, "http://127.0.0.1:8787/api")).toBeNull();
    expect(grantToRemove(after, HUB_A)).toBe("https://hub-a.test/*");
    expect(grantToRemove(after, "not a url")).toBeNull();
  });
});

describe("options page — connections", () => {
  async function addHub(endpoint: string, token = "pasted-value"): Promise<void> {
    type("endpoint", endpoint);
    type("auth", "token");
    type("token", token);
    await submit("connection-form");
  }

  it("asks for the hub inside the click and adds a second hub next to the first", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    type("endpoint", ` ${HUB_B} `);
    type("auth", "token");
    type("token", " pasted-value ");
    submitNow("connection-form");
    expect(state.requested, "before any await").toEqual(["https://hub-b.test/*"]);
    await settle();

    expect(statusText()).toBe("Saved.");
    expect(state.config().connections).toEqual([
      connection("a", HUB_A),
      connection(expect.any(String) as unknown as string, HUB_B, { token: "pasted-value" }),
    ]);
    expect(appListConnections(state.config())).toHaveLength(2);
    // Empty again, so the next paste does not overwrite this hub.
    expect(el("endpoint").value).toBe("");
    expect(el("token").value).toBe("");
  });

  it("writes nothing after a refused permission", async () => {
    const state = withConfig({});
    const before = structuredClone(state.local);
    state.grant = false;
    await openPage();
    await addHub(HUB_A);
    expect(state.local).toEqual(before);
    expect(statusText()).toContain("chrome://extensions");
    expect(el("endpoint").value, "the entry stays for another try").toBe(HUB_A);
  });

  it.each([
    ["a second connection to the same hub", "HTTPS://Hub-A.test/api/", "already a connection"],
    ["a user name in the address", "https://me@hub-b.test/api", "user name"],
    ["an unusable address", "hub-b", "HTTP or HTTPS"],
  ])("refuses %s without asking Chrome", async (_name, endpoint, message) => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await addHub(endpoint);
    expect(statusText()).toContain(message);
    expect(state.requested).toEqual([]);
    expect(state.config().connections).toHaveLength(1);
  });

  it("judges cleartext per connection", async () => {
    const lan = "http://hub.lan/api";
    const state = withConfig({ connections: [connection("a", lan, { allowInsecureEndpoint: true })] });
    await openPage();
    await addHub("http://other.lan/api");
    expect(statusText()).toContain("HTTPS");
    expect(state.config().connections).toHaveLength(1);
    await press(`Edit: ${lan}`);
    await submit("connection-form");
    expect(statusText()).toBe("Saved.");
  });

  it("asks for the credential again when the address moves to another host", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A, { allowInsecureEndpoint: true })] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    expect(el("token").value).toBe("token-of-a");
    type("endpoint", HUB_B);
    expect(el("token").value).toBe("");
    expect(el("allowInsecureEndpoint").checked).toBe(false);
    expect(statusText()).toContain("Enter its credential again");

    type("token", "fresh-value");
    await submit("connection-form");
    expect(state.config().connections).toEqual([connection("a", HUB_B, { token: "fresh-value" })]);
    expect(state.removed, "the old host's grant is returned").toEqual(["https://hub-a.test/*"]);
  });

  it("does not send the old credential to a new host when no change event came", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    const before = structuredClone(state.local);
    await openPage();
    await press(`Edit: ${HUB_A}`);
    el("endpoint").value = HUB_B;
    await submit("connection-form");
    expect(statusText()).toContain("Enter its credential again");
    expect(state.requested).toEqual([]);
    expect(state.local).toEqual(before);
  });

  it("keeps the credential for another path, and a new token typed before the address", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    type("endpoint", "https://hub-a.test/other");
    expect(el("token").value).toBe("token-of-a");
    type("token", "fresh-value");
    type("endpoint", HUB_B);
    await submit("connection-form");
    expect(state.config().connections[0]).toMatchObject({ endpoint: HUB_B, token: "fresh-value" });
  });

  it("deletes only an unused connection, and returns its grant", async () => {
    const state = withConfig({
      connections: [connection("a", HUB_A), connection("b", HUB_B)],
      profiles: [profile("shop", [SHOP], { connectionId: "a" })],
    });
    await openPage();
    await press(`Delete: ${HUB_A}`);
    expect(statusText()).toContain("used by shop (dev)");
    expect(el("confirm").hidden).toBe(true);

    await press(`Delete: ${HUB_B}`);
    expect(state.config().connections).toHaveLength(2);
    await confirmQuestion();
    expect(state.config().connections.map((entry) => entry.id)).toEqual(["a"]);
    expect(state.removed).toEqual(["https://hub-b.test/*"]);
  });

  it("wakes a dormant hub when its form is saved unchanged, not before (AC22)", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
    const dormant = connection("a", HUB_A, { dormant: true });
    const state = withConfig({ connections: [dormant] });
    await openPage();
    await submit("general-form");
    await press(`Edit: ${HUB_A}`);
    el("test-connection").click();
    await settle();
    expect(state.config().connections).toEqual([dormant]);

    await submit("connection-form");
    expect(state.config().connections).toEqual([{ ...dormant, dormant: false }]);
  });
});

describe("options page — first save after an update (AC10)", () => {
  it("writes the migrated config and leaves the old settings alone", async () => {
    const old = { store: "http", endpoint: HUB_A, auth: "secret", token: "old-value", appName: "Old", language: "de" };
    const state = browser({ "bluepencil:settings": old });
    await openPage();
    expect(el("catch-all-migrated").hidden).toBe(false);
    expect(state.local[CONFIG_KEY], "opening writes nothing").toBeUndefined();
    const before = state.config();
    await submit("general-form");
    expect(state.local[CONFIG_KEY]).toEqual(before);
    expect(state.local["bluepencil:settings"]).toEqual(old);
    expect(el("catch-all-migrated").hidden, "explained once").toBe(true);
  });
});

describe("options page — profiles", () => {
  it("adds a profile with its sites and keeps connections and tokens", async () => {
    const connections = [connection("a", HUB_A, { dormant: true })];
    const state = withConfig({ connections, profiles: [profile("blog", [BLOG])] }, [SHOP]);
    await openPage();
    type("appName", "Shop");
    type("environment", "staging");
    type("connectionId", "a");
    type("origins", "HTTPS://Shop.test:443/\nhttp://localhost:3000");
    await submit("profile-form");

    const stored = state.config();
    expect(stored.connections).toEqual([{ ...connections[0], dormant: false }]);
    expect(stored.profiles).toEqual([
      profile("blog", [BLOG]),
      profile(expect.any(String) as unknown as string, [SHOP, "http://localhost:3000"], {
        appName: "Shop",
        environment: "staging",
        connectionId: "a",
      }),
    ]);
    expect(state.session[PENDING_KEY], "an assigned site needs no reminder").toEqual([]);
  });

  it("names the usable form of an address with a path and saves nothing", async () => {
    const state = withConfig({});
    await openPage();
    type("origins", "https://shop.test/cart");
    await submit("profile-form");
    expect(statusText()).toContain(SHOP);
    expect(state.config().profiles).toEqual([]);
  });

  it("shows the profile that has a site before taking it", async () => {
    const state = withConfig({ profiles: [profile("shop", [SHOP]), profile("blog", [BLOG])] });
    await openPage();
    await press("Edit: blog (dev)");
    type("origins", `${BLOG}\n${SHOP}`);
    await submit("profile-form");
    expect(statusText()).toContain(`${SHOP} is used by shop (dev)`);
    expect(claims(state.config(), "blog")).toHaveLength(1);

    await confirmQuestion();
    expect(claims(state.config(), "blog")).toContainEqual({ origin: SHOP, state: "on" });
    expect(claims(state.config(), "shop")).toEqual([{ origin: SHOP, state: "declined" }]);
  });

  it("does not undo a newer decision from another tab (RF1)", async () => {
    const state = withConfig({ profiles: [profile("shop", [SHOP])] });
    const older = await openPage();
    await press("Edit: shop (dev)");
    await openPage();
    type("off-site", SHOP);
    await submit("off-form");
    expect(state.config().offOrigins).toEqual([SHOP]);

    document.body.replaceChildren(...older);
    type("sessionLabel", "round-2");
    await submit("profile-form");
    expect(state.config().profiles[0]).toMatchObject({ sessionLabel: "round-2" });
    expect(state.config().offOrigins).toEqual([SHOP]);
  });

  it("refuses a connection that was deleted in another tab", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    type("connectionId", "a");
    state.local[CONFIG_KEY] = configOf();
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(el("connectionId").value, "not silently turned into a local profile").toBe("a");
    await submit("profile-form");
    expect(statusText()).toContain("no longer exists");
    expect(state.config().profiles).toEqual([]);
  });

  it("offers only local profiles for pages without one", async () => {
    const state = withConfig({ profiles: [profile("mine"), profile("theirs", [], { source: "hub" })] });
    await openPage();
    const offered = [...el<HTMLSelectElement>("catchAllProfileId").options].map((option) => option.value);
    expect(offered).toEqual(["", "mine"]);
    type("catchAllProfileId", "mine");
    await submit("catch-all-form");
    expect(state.config().catchAllProfileId).toBe("mine");

    await press("Delete: mine (dev)");
    await confirmQuestion();
    expect(state.config()).toMatchObject({ catchAllProfileId: null, profiles: [{ id: "theirs" }] });
  });

  it("keeps a new name of a hub profile as an override and its removed site as declined", async () => {
    const theirs = profile("app", [SHOP, BLOG], { source: "hub", connectionId: "a", hubAppId: "app" });
    const state = withConfig({ connections: [connection("a", HUB_A)], profiles: [theirs] });
    await openPage();
    await press("Edit: app (dev)");
    type("appName", "Mine");
    type("origins", SHOP);
    await submit("profile-form");
    expect(state.config().profiles).toEqual([
      {
        ...theirs,
        appNameOverride: "Mine",
        origins: [
          { origin: SHOP, state: "on" },
          { origin: BLOG, state: "declined" },
        ],
      },
    ]);
  });
});

describe("options page — sites", () => {
  /** The select in a site's row. */
  const choice = (site: string): HTMLSelectElement => {
    const node = document.querySelector<HTMLSelectElement>(`select[aria-label="Profile for ${site}"]`);
    if (node === null) throw new Error(`no row for ${site}`);
    return node;
  };

  it("assigns a clicked site and takes it off the list", async () => {
    const state = withConfig({ profiles: [profile("shop")] }, [SHOP, BLOG]);
    await openPage();
    expect(text("sites-notice")).toContain("2 sites");
    choice(SHOP).value = "shop";
    await press(`Assign to profile: ${SHOP}`);
    expect(claims(state.config(), "shop")).toEqual([{ origin: SHOP, state: "on" }]);
    expect(state.session[PENDING_KEY]).toEqual([BLOG]);
    expect(text("pending-list")).not.toContain(SHOP);
  });

  it("opens a new profile for the site when none is chosen", async () => {
    withConfig({}, [SHOP]);
    await openPage();
    await press(`Assign to profile: ${SHOP}`);
    expect(el("origins").value).toBe(SHOP);
    expect(document.activeElement?.id).toBe("appName");
  });

  it("switches a site off and on again", async () => {
    const state = withConfig({ profiles: [profile("shop")] }, [SHOP]);
    await openPage();
    await press(`Switch off: ${SHOP}`);
    expect(state.config().offOrigins).toEqual([SHOP]);
    expect(state.session[PENDING_KEY]).toEqual([]);
    await press(`Switch on: ${SHOP}`);
    expect(state.config().offOrigins).toEqual([]);
  });

  it("lets the user pick one side of a conflict", async () => {
    const state = withConfig({ profiles: [profile("one", [SHOP]), profile("two", [SHOP])] }, [SHOP]);
    await openPage();
    expect(text("pending-list"), "listed once, as a conflict").toBe("");
    choice(SHOP).value = "two";
    await press(`Use this profile: ${SHOP}`);
    expect(claims(state.config(), "one")).toEqual([{ origin: SHOP, state: "declined" }]);
    expect(claims(state.config(), "two")).toEqual([{ origin: SHOP, state: "on" }]);
    expect(text("conflict-list")).toBe("");
  });

  it("asks before a waiting hub address takes a site another profile has", async () => {
    const waiting = profile("app", [], {
      source: "hub",
      connectionId: "a",
      origins: [{ origin: SHOP, state: "pending" }],
    });
    const state = withConfig({ connections: [connection("a", HUB_A)], profiles: [profile("shop", [SHOP]), waiting] });
    await openPage();
    expect(choice(SHOP).value).toBe("app");
    await press(`Assign to profile: ${SHOP}`);
    expect(statusText()).toContain("used by shop (dev)");
    el("confirm-no").click();
    await settle();
    expect(claims(state.config(), "shop")).toEqual([{ origin: SHOP, state: "on" }]);

    await press(`Assign to profile: ${SHOP}`);
    await confirmQuestion();
    expect(claims(state.config(), "app")).toEqual([{ origin: SHOP, state: "on" }]);
    expect(claims(state.config(), "shop")).toEqual([{ origin: SHOP, state: "declined" }]);
  });

  it("renders names as text and never shows a token", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    withConfig({ connections: [connection("a", HUB_A)], profiles: [profile("x", [], { appName: hostile })] });
    await openPage();
    expect(text("profile-list")).toContain(hostile);
    expect(el("profile-list").querySelector("img")).toBeNull();
    expect(document.body.textContent).not.toContain("token-of-a");
  });
});

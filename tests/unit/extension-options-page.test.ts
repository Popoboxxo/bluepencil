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

import { describePageRouting, grantToRemove, updateConfig } from "../../extension/src/options";
import { PENDING_KEY } from "../../extension/src/pending";
import {
  appListConnections,
  CONFIG_KEY,
  configFrom,
  effectiveConfig,
  resolveOrigin,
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
    remove: async (keys: string[]) => {
      for (const key of keys) delete items[key];
    },
  });
  const state = {
    local,
    session,
    grant: true as boolean | Promise<boolean>,
    /** What `permissions.contains` answers: whether the hub hosts were granted before. */
    granted: false,
    requested: [] as string[],
    removed: [] as string[],
    area: area(local),
    config: () => configFrom(local),
  };
  vi.stubGlobal("chrome", {
    storage: { local: state.area, session: area(session) },
    permissions: {
      contains: async () => state.granted,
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

/** Leaves the permission prompt open until `answer` is called. */
function openPrompt(state: ReturnType<typeof browser>): () => Promise<void> {
  let grant: (value: boolean) => void = () => undefined;
  state.grant = new Promise<boolean>((resolve) => {
    grant = resolve;
  });
  return async () => {
    grant(true);
    await settle();
  };
}

/** What another copy of the page stored after this one was opened. */
function elsewhere(state: ReturnType<typeof browser>, change: (config: ExtensionConfig) => ExtensionConfig): void {
  state.local[CONFIG_KEY] = change(state.config());
}
const patch = (more: Partial<HubConnection>) => (config: ExtensionConfig) => ({
  ...config,
  connections: config.connections.map((entry) => ({ ...entry, ...more })),
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("the hub app list on the options page (FR-6.41)", () => {
  const listOf = (...origins: string[]) => ({
    revision: 1,
    environment: "live",
    apps: [{ id: "shop", name: "Shop", origins }],
  });
  const cacheKey = (id: string) => `bluepencil:hub-apps:${id}`;

  function answering(answer: () => Promise<Response>): string[] {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return answer();
    });
    return asked;
  }

  it("is fetched when the page opens, whatever the last attempt was, and shown", async () => {
    const asked = answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    state.granted = true;
    state.local[cacheKey("a")] = { endpoint: HUB_A, attemptedAt: Date.now() };
    const before = structuredClone(state.local[CONFIG_KEY]);
    await openPage();
    expect(asked).toEqual([`${HUB_A}/apps`]);
    expect(text("profile-list")).toContain("Shop (live)");
    expect(text("profile-list")).toContain(SHOP);
    expect(state.local[CONFIG_KEY], "a refresh writes no config").toEqual(before);
  });

  it("is not fetched without the host grant or from the dormant hub, also after a General save (AC22)", async () => {
    const asked = answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    state.granted = true;
    state.local[CONFIG_KEY] = configOf({ connections: [connection("a", HUB_A, { dormant: true })] });
    await openPage();
    await submit("general-form");
    await openPage();
    expect(asked).toEqual([]);
    expect(Object.keys(state.local)).toEqual([CONFIG_KEY]);
  });

  it("does not delay the page when the hub never answers", async () => {
    answering(() => new Promise(() => undefined));
    const state = withConfig({ connections: [connection("silent", HUB_A)], profiles: [profile("mine", [BLOG])] });
    state.granted = true;
    await openPage();
    expect(text("profile-list")).toContain("mine (dev)");
  });

  it("gives an edit the same profiles the page shows", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] }, [BLOG]);
    state.granted = true;
    await openPage();
    const choices = (site: string): (string | null)[] =>
      [...(document.querySelector<HTMLSelectElement>(`select[aria-label="Profile for ${site}"]`)?.options ?? [])].map(
        (option) => option.textContent,
      );
    expect(choices(SHOP)).toContain("Shop (live)");
    expect(choices(BLOG), "the hub does not list this site").not.toContain("Shop (live)");

    await press(`Assign to profile: ${SHOP}`);
    expect(statusText()).toBe("Saved.");
    expect(effectiveConfig(state.local).profiles).toMatchObject([
      { source: "hub", origins: [{ origin: SHOP, state: "on" }] },
    ]);
  });

  it("refuses a site the hub does not list for its app, instead of losing it on the next read", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    state.granted = true;
    await openPage();
    await press("Edit: Shop (live)");
    el("origins").value = `${SHOP}\n${BLOG}`;
    await submit("profile-form");
    expect(statusText()).toContain(`${BLOG} is not one`);
    expect(state.config().profiles).toEqual([]);
  });

  /** Answers per hub; a hub that is not named fails. */
  function hubs(answers: Record<string, () => Response | Promise<Response>>): string[] {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      const answer = answers[url.replace(/\/apps$/, "")];
      if (answer === undefined) throw new TypeError("connection refused");
      return answer();
    });
    return asked;
  }

  async function pressRefresh(): Promise<void> {
    el("refresh-apps").click();
    await settle();
  }

  it("asks again on Refresh, inside the five minutes, and shows what came back", async () => {
    let sites = [SHOP];
    const asked = answering(async () => Response.json(listOf(...sites)));
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    state.granted = true;
    await openPage();
    expect(statusText(), "opening the page reports in the list, not in the status line").toBe("");
    sites = [SHOP, BLOG];
    await pressRefresh();
    expect(asked).toEqual([`${HUB_A}/apps`, `${HUB_A}/apps`]);
    expect(text("profile-list")).toContain(BLOG);
    expect(text("connection-list")).toContain("App list: 1 app.");
    expect(statusText()).toBe("The app lists are up to date.");
  });

  it("names a hub without an app list and one that fails, and keeps what is known", async () => {
    hubs({ [HUB_A]: () => new Response("{}", { status: 404 }) });
    const state = withConfig({ connections: [connection("a", HUB_A), connection("b", HUB_B)] });
    state.granted = true;
    state.local[cacheKey("b")] = { endpoint: HUB_B, attemptedAt: 0, list: listOf(SHOP) };
    await openPage();
    await pressRefresh();
    const rows = [...el("connection-list").children].map((node) => node.textContent);
    expect(rows[0]).toContain("This hub has no app list.");
    expect(rows[1]).toContain("The app list could not be fetched");
    expect(statusText()).toContain("Not every hub");
    expect(text("profile-list")).toContain(SHOP);
  });

  it("says so when there is no hub to ask, and never asks a dormant one (AC22)", async () => {
    const asked = hubs({});
    const state = withConfig({ connections: [connection("a", HUB_A, { dormant: true })] });
    state.granted = true;
    await openPage();
    await pressRefresh();
    expect(asked).toEqual([]);
    expect(statusText()).toContain("no connection to ask");
  });

  it("shows one hub's answer while another one is silent", async () => {
    hubs({ [HUB_A]: () => new Promise(() => undefined), [HUB_B]: () => Response.json(listOf(SHOP)) });
    const state = withConfig({ connections: [connection("a", HUB_A), connection("b", HUB_B)] });
    state.granted = true;
    await openPage();
    expect(text("profile-list")).toContain("Shop (live)");
  });

  it("does not use a new address before it is confirmed (AC6)", async () => {
    answering(async () => Response.json({ ...listOf(SHOP), hubOrigins: "apply" }));
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    state.granted = true;
    await openPage();
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toEqual({ kind: "local", reason: "unknown" });
    expect(text("pending-list")).toContain(HUB_A);
    expect(text("pending-list")).toContain("Shop (live)");

    await press(`Confirm: ${SHOP}`);
    expect(statusText()).toBe("Saved.");
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toMatchObject({ via: "hub", connection: { id: "a" } });
    expect(state.config().connections[0]?.hubOrigins, "the hub cannot change the mode").toBe("confirm");
  });

  it("refuses to move a site to a hub that dropped it while the question was open", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({
      connections: [connection("a", HUB_A, { hubOrigins: "confirm" })],
      profiles: [profile("mine", [SHOP])],
    });
    state.granted = true;
    await openPage();
    await press(`Confirm: ${SHOP}`);
    // The worker writes the cache only.
    state.local[cacheKey("a")] = { endpoint: HUB_A, attemptedAt: 1, list: listOf() };
    await confirmQuestion();
    expect(statusText()).toContain(`${SHOP} is not one`);
    expect(claims(state.config(), "mine")).toEqual([{ origin: SHOP, state: "on" }]);
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toMatchObject({ profile: { id: "mine" } });
  });

  it("refuses to settle a conflict for a hub that dropped the site meanwhile", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A), connection("b", HUB_B)] });
    state.granted = true;
    await openPage();
    const select = document.querySelector<HTMLSelectElement>(`select[aria-label="Profile for ${SHOP}"]`);
    if (select !== null) select.selectedIndex = 1;
    state.local[cacheKey("b")] = { endpoint: HUB_B, attemptedAt: 1, list: listOf() };
    await press(`Use this profile: ${SHOP}`);
    expect(statusText()).toContain(`${SHOP} is not one`);
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toMatchObject({ connection: { id: "a" } });
  });

  it("asks which hub gets a site that two of them wait for", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const ask = { hubOrigins: "confirm" as const };
    const state = withConfig({ connections: [connection("a", HUB_A, ask), connection("b", HUB_B, ask)] });
    state.granted = true;
    await openPage();
    const row = el("pending-list");
    expect(row.children).toHaveLength(1);
    expect(row.textContent).toContain(HUB_A);
    expect(row.textContent).toContain(HUB_B);
    expect([...row.querySelectorAll("button")].map((node) => node.textContent)).not.toContain("Confirm");
  });

  it("does not offer a declined address again", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    state.granted = true;
    await openPage();
    await press(`Decline: ${SHOP}`);
    expect(text("pending-list")).toBe("");
    expect(text("profile-list")).toContain(`Declined: ${SHOP}`);
    await pressRefresh();
    await openPage();
    expect(text("pending-list")).toBe("");
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toEqual({ kind: "local", reason: "unknown" });
  });

  it("keeps a local name through a refresh and still shows the hub's own", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    state.granted = true;
    await openPage();
    await press("Edit: Shop (live)");
    type("appName", "Mine");
    await submit("profile-form");
    await pressRefresh();
    await openPage();
    expect(text("profile-list")).toContain("Mine (live)");
    expect(text("profile-list")).toContain("The hub calls it Shop.");
  });

  it("lets the user pick between two hubs that claim one site (AC3)", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A), connection("b", HUB_B)] });
    state.granted = true;
    await openPage();
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toEqual({ kind: "local", reason: "conflict" });
    const select = document.querySelector<HTMLSelectElement>(`select[aria-label="Profile for ${SHOP}"]`);
    expect([...(select?.options ?? [])].map((option) => option.textContent), "both apps have the same name").toEqual([
      `Shop (live), ${HUB_A}`,
      `Shop (live), ${HUB_B}`,
    ]);
    if (select !== null) select.selectedIndex = 1;
    await press(`Use this profile: ${SHOP}`);
    await pressRefresh();
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toMatchObject({ connection: { id: "b" } });
  });

  it("uses waiting addresses at once when the user switches to applying them", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    state.granted = true;
    await openPage();
    await press(`Edit: ${HUB_A}`);
    type("hubOrigins", "apply");
    await submit("connection-form");
    expect(text("pending-list")).toBe("");
    expect(text("profile-list")).toContain(`Sites: ${SHOP}`);
  });

  it("asks again about an address the hub removed and listed again (AC6)", async () => {
    let sites = [SHOP, BLOG];
    answering(async () => Response.json(listOf(...sites)));
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    state.granted = true;
    await openPage();
    await press(`Confirm: ${SHOP}`);
    await press(`Confirm: ${BLOG}`);

    sites = [BLOG];
    await pressRefresh();
    sites = [SHOP, BLOG];
    await pressRefresh();
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toEqual({ kind: "local", reason: "unknown" });
    expect(text("pending-list")).toContain(SHOP);
    expect(resolveOrigin(effectiveConfig(state.local), BLOG)).toMatchObject({ connection: { id: "a" } });
  });

  it("forgets on opening what a toolbar click found removed, before it asks the hub again", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    state.granted = true;
    await openPage();
    await press(`Confirm: ${SHOP}`);
    // The worker writes the cache only.
    state.local[cacheKey("a")] = { endpoint: HUB_A, attemptedAt: 1, list: listOf() };
    await openPage();
    expect(resolveOrigin(effectiveConfig(state.local), SHOP)).toEqual({ kind: "local", reason: "unknown" });
    expect(text("pending-list")).toContain(SHOP);
  });

  it("deletes a hub with its apps and its cached list, after asking", async () => {
    answering(async () => Response.json(listOf(SHOP)));
    const state = withConfig({
      connections: [connection("a", HUB_A), connection("b", HUB_B)],
      profiles: [profile("mine", [BLOG], { connectionId: "b" })],
    });
    state.granted = true;
    await openPage();
    await press(`Delete: ${HUB_A}`);
    expect(statusText()).toContain("Shop (live)");
    expect(state.local[cacheKey("a")]).toBeDefined();
    await confirmQuestion();
    expect(state.config().connections.map((entry) => entry.id)).toEqual(["b"]);
    expect(state.config().profiles.map((entry) => entry.connectionId)).toEqual(["b", "b"]);
    expect(Object.keys(state.local).sort()).toEqual([CONFIG_KEY, cacheKey("b")].sort());
    expect(state.removed).toEqual(["https://hub-a.test/*"]);

    await press(`Delete: ${HUB_B}`);
    expect(statusText(), "only the user's own profile is in the way").toContain("used by mine (dev). Change");
    expect(el("confirm").hidden).toBe(true);
  });

  it("shows hub names as text everywhere", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    answering(async () =>
      Response.json({ ...listOf(SHOP), apps: [{ id: "x", name: hostile, origins: [SHOP, BLOG] }] }),
    );
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    state.granted = true;
    await openPage();
    await press(`Confirm: ${SHOP}`);
    await press(`Delete: ${HUB_A}`);
    for (const id of ["profile-list", "pending-list", "connection-list", "status"]) {
      expect(text(id), id).toContain(hostile);
    }
    expect(document.querySelector("img[onerror]")).toBeNull();
  });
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

  it("takes turns with another copy of the page where the browser has locks", async () => {
    const queues = new Map<string, Promise<unknown>>();
    vi.stubGlobal("navigator", {
      locks: {
        request: (name: string, run: () => Promise<unknown>) => {
          const turn = (queues.get(name) ?? Promise.resolve()).then(run);
          queues.set(name, turn);
          return turn;
        },
      },
    });
    const state = withConfig({});
    const off = (site: string) => (config: ExtensionConfig) => ({
      ...config,
      offOrigins: [...config.offOrigins, site],
    });
    vi.resetModules();
    const other = await import("../../extension/src/options");
    expect(other.updateConfig).not.toBe(updateConfig);
    await Promise.all([updateConfig(state.area, off(SHOP)), other.updateConfig(state.area, off(BLOG))]);
    expect(state.config().offOrigins).toEqual([SHOP, BLOG]);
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
    ["a query, which would hide a cleartext address", "http://hub.lan/api?x=1", "query"],
    ["a fragment, which would hide a cleartext address", "http://hub.lan/api#x", "fragment"],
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

  it("gives the grant back when the connection cannot be stored", async () => {
    const state = withConfig({ connections: [connection("b", HUB_B)] });
    await openPage();
    state.area.set = async () => {
      throw new Error("storage is full");
    };
    type("endpoint", HUB_A);
    await submit("connection-form");
    expect(state.requested).toEqual(["https://hub-a.test/*"]);
    expect(statusText()).toContain("storage is full");
    expect(state.removed).toEqual(["https://hub-a.test/*"]);

    await press(`Edit: ${HUB_B}`);
    type("deviceName", "laptop");
    await submit("connection-form");
    expect(state.removed, "a stored connection keeps its grant").toEqual(["https://hub-a.test/*"]);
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

describe("options page — a form that changed hands while Chrome asked", () => {
  const two = () => withConfig({ connections: [connection("a", HUB_A), connection("b", HUB_B)] });

  it.each([
    ["nothing else happens", false],
    ["another form is saved", true],
  ])("keeps the form on the hub opened meanwhile when %s", async (_name, saveGeneral) => {
    const state = two();
    const answer = openPrompt(state);
    await openPage();
    await press(`Edit: ${HUB_A}`);
    submitNow("connection-form");
    await press(`Edit: ${HUB_B}`);
    if (saveGeneral) await submit("general-form");
    await answer();
    expect(el("endpoint").value).toBe(HUB_B);
    expect(text("connection-form-title")).toBe(`Edit ${HUB_B}`);

    type("endpoint", `${HUB_B}/v2`);
    await submit("connection-form");
    expect(state.config().connections).toEqual([connection("a", HUB_A), connection("b", `${HUB_B}/v2`)]);
  });

  it("does not tie an emptied form to the hub that was just added", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    const answer = openPrompt(state);
    await openPage();
    type("endpoint", HUB_B);
    submitNow("connection-form");
    await press(`Edit: ${HUB_A}`);
    el("connection-cancel").click();
    await submit("general-form");
    await answer();
    type("endpoint", "https://hub-c.test/api");
    await submit("connection-form");
    expect(state.config().connections.map((entry) => entry.endpoint)).toEqual([
      HUB_A,
      HUB_B,
      "https://hub-c.test/api",
    ]);
  });

  it("does not add a new hub twice when its form stayed open", async () => {
    const state = withConfig({});
    const answer = openPrompt(state);
    await openPage();
    type("endpoint", HUB_A);
    submitNow("connection-form");
    await submit("general-form");
    await answer();
    type("deviceName", "laptop");
    await submit("connection-form");
    expect(state.config().connections).toHaveLength(1);
    expect(state.config().connections[0]).toMatchObject({ endpoint: HUB_A, deviceName: "laptop" });
  });
});

describe("options page — a copy that was opened before another one saved", () => {
  const LAN = "http://hub.lan/api";
  it("changes only the edited general setting", async () => {
    const state = withConfig({});
    await openPage();
    elsewhere(state, (config) => ({
      ...config,
      global: { ...config.global, language: "de" },
      offOrigins: [SHOP],
      connections: [connection("a", HUB_A)],
    }));
    el("mountAlongsideHost").checked = true;
    await submit("general-form");
    expect(state.config().global).toMatchObject({ language: "de", mountAlongsideHost: true });
    expect(state.config()).toMatchObject({ offOrigins: [SHOP], connections: [{ id: "a" }] });
    expect(el("language").value, "shows what is stored now").toBe("de");
  });

  it("leaves token and cleartext opt-in alone when only the device name changed", async () => {
    const state = withConfig({ connections: [connection("a", LAN, { allowInsecureEndpoint: true })] });
    await openPage();
    await press(`Edit: ${LAN}`);
    elsewhere(state, (config) => ({
      ...patch({ endpoint: HUB_A, token: "newer-value", allowInsecureEndpoint: false })(config),
      offOrigins: [SHOP],
    }));
    type("deviceName", "laptop");
    await submit("connection-form");
    expect(statusText()).toBe("Saved.");
    expect(state.config().connections).toEqual([
      connection("a", HUB_A, { token: "newer-value", deviceName: "laptop" }),
    ]);
    expect(state.config().offOrigins).toEqual([SHOP]);
    expect(state.removed, "the old address is not needed").toEqual(["http://hub.lan/*"]);
  });

  it("does not store a credential for a cleartext hub whose opt-in was revoked", async () => {
    const state = withConfig({ connections: [connection("a", LAN, { allowInsecureEndpoint: true, auth: "none" })] });
    await openPage();
    await press(`Edit: ${LAN}`);
    elsewhere(state, patch({ allowInsecureEndpoint: false }));
    const before = structuredClone(state.local);
    type("auth", "token");
    await submit("connection-form");
    expect(statusText()).toContain("over plain HTTP");
    expect(state.local).toEqual(before);
  });

  it("does not give a credential typed for the old host to the new one", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    elsewhere(state, patch({ endpoint: HUB_B, token: "newer-value" }));
    const before = structuredClone(state.local);
    type("token", "for-hub-a");
    await submit("connection-form");
    expect(statusText()).toContain("moved to another host in another tab");
    expect(state.local).toEqual(before);
  });

  it("stores the same token for a new host when the user entered it again", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    type("endpoint", HUB_B);
    type("token", "token-of-a");
    await submit("connection-form");
    expect(state.config().connections).toEqual([connection("a", HUB_B)]);
  });

  it("stores a new token together with the mode it was entered for", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    elsewhere(state, patch({ auth: "secret", token: "newer-value" }));
    type("token", "fresh-value");
    await submit("connection-form");
    expect(state.config().connections).toEqual([connection("a", HUB_A, { token: "fresh-value" })]);
  });

  it("gives a new host what was entered for it, not what another tab stored for the old one", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    elsewhere(state, patch({ auth: "secret", token: "newer-value", allowInsecureEndpoint: true }));
    type("endpoint", HUB_B);
    // The same value as before: to the form alone nothing has changed.
    type("token", "token-of-a");
    await submit("connection-form");
    expect(state.config().connections).toEqual([connection("a", HUB_B)]);
  });

  it("stores the expiry of the token it stores", async () => {
    const jwt = (exp: number) => `x.${btoa(JSON.stringify({ exp }))}.x`;
    const newer = { token: jwt(4_000_000_000), tokenExpiresAt: new Date(4_000_000_000_000).toISOString() };
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    elsewhere(state, patch(newer));
    type("deviceName", "laptop");
    await submit("connection-form");
    expect(state.config().connections[0], "the other tab's token").toMatchObject(newer);

    elsewhere(state, patch({ token: "token-of-a", tokenExpiresAt: "" }));
    await openPage();
    await press(`Edit: ${HUB_A}`);
    elsewhere(state, patch(newer));
    // Neither this token nor the one it replaces in the form has a readable expiry.
    type("token", "fresh-value");
    await submit("connection-form");
    expect(state.config().connections[0]).toMatchObject({ token: "fresh-value", tokenExpiresAt: "" });
  });

  describe("and a form that stayed open after its own save", () => {
    /** Saves a new token while something else takes over the status line, so the form is not emptied. */
    async function saveAndStay(state: ReturnType<typeof browser>): Promise<void> {
      const answer = openPrompt(state);
      await openPage();
      await press(`Edit: ${HUB_A}`);
      type("token", " fresh-value ");
      submitNow("connection-form");
      el("test-connection").click();
      await settle();
      await answer();
      expect(el("token").value, "the form still shows the saved hub").toBe(" fresh-value ");
    }

    it("does not store its own token again over a newer one", async () => {
      vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
      const state = withConfig({ connections: [connection("a", HUB_A)] });
      await saveAndStay(state);
      expect(state.config().connections[0]).toMatchObject({ token: "fresh-value" });
      elsewhere(state, patch({ token: "newer-value" }));
      type("deviceName", "laptop");
      await submit("connection-form");
      expect(state.config().connections[0]).toMatchObject({ token: "newer-value", deviceName: "laptop" });
    });

    it.each<[string, Partial<HubConnection>]>([
      ["the token", {}],
      ["token and host", { endpoint: "https://hub-c.test/api" }],
    ])("drops its token for a new host when another tab changed %s", async (_name, more) => {
      vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
      const state = withConfig({ connections: [connection("a", HUB_A)] });
      const answer = openPrompt(state);
      await openPage();
      await press(`Edit: ${HUB_A}`);
      type("deviceName", "laptop");
      submitNow("connection-form");
      el("test-connection").click();
      elsewhere(state, patch({ token: "newer-value", ...more }));
      await answer();
      expect(el("token").value).toBe("token-of-a");

      type("endpoint", more.endpoint ?? HUB_B);
      expect(el("token").value, "given for the old host").toBe("");
      expect(statusText()).toContain("Enter its credential again");
    });

    it("drops the token it saved, blanks included, for a new host", async () => {
      vi.stubGlobal("fetch", async () => new Response("{}", { status: 200 }));
      const state = withConfig({ connections: [connection("a", HUB_A)] });
      await saveAndStay(state);
      type("endpoint", HUB_B);
      expect(el("token").value).toBe("");
    });
  });

  it("does not bring back a deleted connection", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    elsewhere(state, (config) => ({ ...config, connections: [] }));
    await submit("connection-form");
    expect(statusText()).toContain("deleted in another tab");
    expect(state.config().connections).toEqual([]);
  });

  it("deletes only the hub it named, not one that got its id or its address since", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Delete: ${HUB_A}`);
    elsewhere(state, patch({ endpoint: HUB_B }));
    await confirmQuestion();
    expect(statusText()).toContain("has another address now");
    expect(state.config().connections).toMatchObject([{ id: "a", endpoint: HUB_B }]);
    expect(state.removed).toEqual([]);
  });

  it("does not delete a connection a profile has started to use", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Delete: ${HUB_A}`);
    elsewhere(state, (config) => ({ ...config, profiles: [profile("shop", [], { connectionId: "a" })] }));
    await confirmQuestion();
    expect(statusText()).toContain("a profile uses this connection now");
    expect(state.config().connections).toHaveLength(1);
    expect(state.removed).toEqual([]);
  });

  it("keeps the connection of a profile when only its session label changed", async () => {
    const state = withConfig({
      connections: [connection("a", HUB_A), connection("b", HUB_B)],
      profiles: [profile("shop", [SHOP], { connectionId: "a" })],
    });
    await openPage();
    await press("Edit: shop (dev)");
    elsewhere(state, (config) => ({
      ...config,
      profiles: [profile("shop", [SHOP], { connectionId: "b", appName: "Renamed", environment: "staging" })],
    }));
    type("sessionLabel", "round-2");
    await submit("profile-form");
    expect(state.config().profiles).toEqual([
      profile("shop", [SHOP], {
        connectionId: "b",
        appName: "Renamed",
        environment: "staging",
        sessionLabel: "round-2",
      }),
    ]);
  });

  it("keeps the newer local name of a hub profile", async () => {
    const theirs = profile("app", [SHOP], { source: "hub", hubAppId: "app" });
    const state = withConfig({ profiles: [theirs] });
    await openPage();
    await press("Edit: app (dev)");
    elsewhere(state, (config) => ({ ...config, profiles: [{ ...theirs, appNameOverride: "Mine" }] }));
    type("sessionLabel", "round-2");
    await submit("profile-form");
    expect(state.config().profiles).toEqual([{ ...theirs, appNameOverride: "Mine", sessionLabel: "round-2" }]);
  });

  it("keeps the newer profile for other pages when this choice was not touched", async () => {
    const state = withConfig({ profiles: [profile("one"), profile("two")], catchAllProfileId: "one" });
    await openPage();
    elsewhere(state, (config) => ({ ...config, catchAllProfileId: "two" }));
    await submit("catch-all-form");
    expect(state.config().catchAllProfileId).toBe("two");
    expect(el("catchAllProfileId").value).toBe("two");
  });

  it("asks again when the site belongs to another profile by now", async () => {
    const state = withConfig({ profiles: [profile("shop", [SHOP]), profile("blog"), profile("docs")] });
    await openPage();
    await press("Edit: blog (dev)");
    type("origins", SHOP);
    await submit("profile-form");
    expect(statusText()).toContain("used by shop (dev)");
    elsewhere(state, (config) => ({ ...config, profiles: [profile("shop"), profile("blog"), profile("docs", [SHOP])] }));
    const before = structuredClone(state.local);
    await confirmQuestion();
    expect(statusText()).toContain("used by docs (dev). That changed in the meantime");
    expect(state.local).toEqual(before);
  });

  it("switches a site off in what is stored now", async () => {
    const state = withConfig({});
    await openPage();
    elsewhere(state, (config) => ({ ...config, offOrigins: [BLOG], connections: [connection("a", HUB_A)] }));
    type("off-site", SHOP);
    await submit("off-form");
    expect(state.config()).toMatchObject({ offOrigins: [BLOG, SHOP], connections: [{ id: "a" }] });
  });
});

describe("options page — grants and stored addresses", () => {
  it("keeps the grant while another hub on the same host needs it", async () => {
    const local = "http://127.0.0.1:8787/api";
    const other = "http://127.0.0.1:9000/api";
    const state = withConfig({ connections: [connection("a", local), connection("b", other)] });
    await openPage();
    await press(`Delete: ${local}`);
    await confirmQuestion();
    expect(state.config().connections.map((entry) => entry.id)).toEqual(["b"]);
    expect(state.removed).toEqual([]);
    await press(`Delete: ${other}`);
    await confirmQuestion();
    expect(state.removed).toEqual(["http://127.0.0.1/*"]);
  });

  it.each([HUB_B, "https://me@hub-b.test/api"])("does not test %s with the old host's token", async (endpoint) => {
    const fetched = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    await press(`Edit: ${HUB_A}`);
    el("endpoint").value = endpoint;
    el("test-connection").click();
    await settle();
    expect(statusText()).toContain("Enter its credential again");
    expect(fetched).not.toHaveBeenCalled();
    expect(el("token").value).toBe("");
    expect(el("test-connection").disabled).toBe(false);
  });

  it("does not show the user name and password of a migrated address", async () => {
    const endpoint = "https://alice:pass-phrase@hub-a.test/api";
    browser({ "bluepencil:settings": { store: "http", endpoint, auth: "none", appName: "Old" } });
    await openPage();
    const shown = "https://***@hub-a.test/api";
    expect(text("connection-list")).toContain(shown);
    expect(text("profile-list")).toContain(shown);
    await press(`Edit: ${shown}`);
    expect(text("connection-form-title")).toBe(`Edit ${shown}`);
    expect(document.body.innerHTML).not.toContain("alice");
    expect(document.body.innerHTML).not.toContain("pass-phrase");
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

describe("options page — paste connection (FR-6.39, AC15)", () => {
  const FAKE = "pasted-value";
  const block = (more: Record<string, unknown> = {}): string =>
    JSON.stringify({
      bluepencilConnection: 1,
      endpoint: HUB_A,
      environment: "staging",
      auth: "token",
      token: FAKE,
      deviceName: "laptop",
      apps: [],
      ...more,
    });
  const app = (id: string, ...origins: string[]) => ({ id, name: `App ${id}`, origins });

  function paste(value: string): void {
    el("paste-block").value = value;
    el("paste-block").dispatchEvent(new Event("input", { bubbles: true }));
  }
  const site = (origin: string): HTMLInputElement => {
    const found = [...el("paste-sites").querySelectorAll("input")].filter((node) => node.value === origin);
    expect(found, origin).toHaveLength(1);
    return found[0] as HTMLInputElement;
  };

  it("shows everything the block says and stores nothing before Save", async () => {
    const state = withConfig({});
    const before = structuredClone(state.local);
    await openPage();
    expect(el("paste-preview").hidden).toBe(true);
    paste(block({ apps: [app("shop", SHOP, BLOG)], allowInsecureEndpoint: true }));
    await settle();

    const shown = text("paste-preview");
    for (const part of [HUB_A, "staging", "laptop", "App shop", SHOP, BLOG, "allowInsecureEndpoint"]) {
      expect(shown).toContain(part);
    }
    expect(shown, "the token is masked").not.toContain(FAKE);
    expect(el("paste-credential-field").hidden).toBe(true);
    expect(el("paste-replace-field").hidden).toBe(true);
    expect(state.requested).toEqual([]);
    expect(state.local).toEqual(before);
  });

  it("asks for the hub inside the click, then stores the connection and the chosen sites", async () => {
    const state = withConfig({ profiles: [profile("mine", [BLOG])] });
    await openPage();
    paste(block({ apps: [app("shop", SHOP, BLOG, "https://third.test")] }));
    expect(site(SHOP).checked).toBe(true);
    expect(site(BLOG)).toMatchObject({ checked: false, disabled: true });
    expect(text("paste-sites")).toContain("used by mine");
    site("https://third.test").checked = false;
    submitNow("paste-form");
    expect(state.requested, "before any await").toEqual(["https://hub-a.test/*"]);
    await settle();

    expect(statusText()).toBe("Saved.");
    const [stored] = state.config().connections;
    expect(stored).toEqual(connection(stored?.id ?? "", HUB_A, { token: FAKE, deviceName: "laptop" }));
    expect(state.config().profiles[1]).toMatchObject({
      appName: "App shop",
      environment: "staging",
      source: "hub",
      connectionId: stored?.id,
      origins: [
        { origin: SHOP, state: "on" },
        { origin: BLOG, state: "declined" },
        { origin: "https://third.test", state: "declined" },
      ],
    });
    expect(state.config()).toMatchObject({ catchAllProfileId: null, offOrigins: [] });
    expect(el("paste-block").value).toBe("");
    expect(el("paste-preview").hidden).toBe(true);
    expect(document.body.innerHTML).not.toContain(FAKE);
  });

  it("takes a saved site off the waiting list", async () => {
    const state = withConfig({}, [SHOP, BLOG]);
    await openPage();
    paste(block({ apps: [app("shop", SHOP)] }));
    await submit("paste-form");
    expect(state.session[PENDING_KEY]).toEqual([BLOG]);
  });

  it("offers a local profile when the block lists no apps", async () => {
    const state = withConfig({});
    await openPage();
    paste(block());
    expect(el("paste-no-apps").hidden).toBe(false);
    await submit("paste-form");
    const id = state.config().connections[0]?.id;
    expect(statusText()).toContain("profile");
    expect(el("connectionId").value).toBe(id);
    expect(el("environment").value).toBe("staging");
    expect(document.activeElement?.id).toBe("appName");

    type("appName", "Shop");
    type("origins", SHOP);
    await submit("profile-form");
    expect(state.config().profiles[0]).toMatchObject({ connectionId: id, environment: "staging", source: "local" });
  });

  it("loads a pasted hub into the connection form so Test connection can check it", async () => {
    withConfig({});
    await openPage();
    paste(block());
    await submit("paste-form");
    expect(el("endpoint").value).toBe(HUB_A);
    expect(text("connection-form-title")).toContain(HUB_A);

    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return url.endsWith("/config")
        ? Response.json({ name: "hub", version: "1.0.0", auth: "token", readOnly: false, environment: "staging", federates: false })
        : Response.json({ notes: [] });
    });
    el("test-connection").click();
    await settle();
    expect(asked[0]).toBe(`${HUB_A}/config`);
    expect(statusText()).not.toContain("Enter the full hub URL");
    expect(statusText()).toContain("Connected");
  });

  it("leaves a profile that is being typed alone", async () => {
    withConfig({});
    await openPage();
    type("appName", "Half typed");
    paste(block());
    await submit("paste-form");
    expect(el("appName").value).toBe("Half typed");
    expect(el("environment").value).toBe("dev");
    expect(el("connectionId").value).toBe("");
  });

  it("empties the field on Cancel and stores nothing", async () => {
    const state = withConfig({});
    const before = structuredClone(state.local);
    await openPage();
    paste(block({ token: "<TOKEN>" }));
    el("paste-credential").value = "typed-value";
    el("paste-cancel").click();
    expect(el("paste-block").value).toBe("");
    expect(el("paste-credential").value).toBe("");
    expect(el("paste-preview").hidden).toBe(true);
    await submit("paste-form");
    expect(state.local).toEqual(before);
    expect(state.requested).toEqual([]);
  });

  it("refuses an invalid block as a whole without repeating it", async () => {
    const state = withConfig({});
    await openPage();
    paste(block({ endpoint: `https://me:${FAKE}@hub.test` }));
    expect(statusText()).toContain("unusable endpoint");
    expect(statusText()).not.toContain(FAKE);
    expect(el("paste-preview").hidden).toBe(true);
    await submit("paste-form");
    expect(state.requested).toEqual([]);
    expect(state.config().connections).toEqual([]);

    paste(block());
    expect(statusText()).toBe("");
    expect(el("paste-preview").hidden).toBe(false);
  });

  it("does not save a text whose preview was never shown", async () => {
    const state = withConfig({});
    await openPage();
    paste(block());
    el("paste-block").value = block({ endpoint: HUB_B });
    await submit("paste-form");
    expect(state.requested).toEqual([]);
    expect(state.config().connections).toEqual([]);
    expect(text("paste-preview")).toContain(HUB_B);
  });

  it("asks for the credential a placeholder stands for", async () => {
    const state = withConfig({});
    await openPage();
    paste(block({ auth: "secret", token: "<SHARED_SECRET>" }));
    expect(el("paste-credential-field").hidden).toBe(false);
    for (const [typed, message] of [
      ["", "Enter the credential"],
      ["<SHARED_SECRET>", "Enter the credential"],
      ["bad\u2028value", "invalid token"],
    ] as const) {
      el("paste-credential").value = typed;
      await submit("paste-form");
      expect(statusText()).toContain(message);
    }
    expect(state.requested).toEqual([]);
    expect(state.config().connections).toEqual([]);

    el("paste-credential").value = " typed-value ";
    await submit("paste-form");
    expect(state.config().connections[0]).toMatchObject({ auth: "secret", token: "typed-value" });
    expect(el("paste-credential").value).toBe("");
  });

  it("refuses a credential over plain HTTP, whatever the block says", async () => {
    const state = withConfig({});
    await openPage();
    paste(block({ endpoint: "http://hub.lan/api", allowInsecureEndpoint: true }));
    await submit("paste-form");
    expect(statusText()).toContain("over plain HTTP");
    expect(state.requested).toEqual([]);
    expect(state.config().connections).toEqual([]);
  });

  it("writes nothing after a refused permission and keeps the block for another try", async () => {
    const state = withConfig({});
    const before = structuredClone(state.local);
    state.grant = false;
    await openPage();
    paste(block());
    await submit("paste-form");
    expect(state.local).toEqual(before);
    expect(statusText()).toContain("chrome://extensions");
    expect(el("paste-block").value).toBe(block());
  });

  it("gives the grant back when the pasted hub cannot be stored", async () => {
    const state = withConfig({});
    await openPage();
    paste(block());
    state.area.set = async () => {
      throw new Error("storage is full");
    };
    await submit("paste-form");
    expect(statusText()).toContain("storage is full");
    expect(state.removed).toEqual(["https://hub-a.test/*"]);
  });

  it("cannot change whether the hub's addresses need a confirmation (AC6)", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A, { hubOrigins: "confirm" })] });
    await openPage();
    paste(block({ hubOrigins: "apply", apps: [app("one", SHOP)] }));
    await submit("paste-form");
    expect(state.config().connections[0]?.hubOrigins).toBe("confirm");
  });

  it("warns that a ticked site leaves the catch-all profile", async () => {
    withConfig({ profiles: [profile("mine")], catchAllProfileId: "mine", offOrigins: [BLOG] });
    await openPage();
    paste(block({ apps: [app("shop", SHOP, BLOG)] }));
    const rows = [...el("paste-sites").querySelectorAll("li")].map((row) => row.textContent ?? "");
    expect(rows[0]).toContain("notes move from mine (dev) to this hub");
    expect(rows[1]).not.toContain("notes move");
  });

  it("says that replacing with no authentication removes the credential", async () => {
    withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    paste(block({ auth: "none", token: "" }));
    expect(text("paste-replace-field")).toContain("Remove the stored credential");
    paste(block());
    expect(text("paste-replace-field")).toContain("Replace the stored credential");
  });

  it("replaces the credential of a known hub only when asked, and wakes it", async () => {
    const known = connection("a", HUB_A, { dormant: true, hubOrigins: "confirm" });
    const state = withConfig({ connections: [known] });
    await openPage();
    paste(block({ endpoint: `${HUB_A}/` }));
    expect(el("paste-replace-field").hidden).toBe(false);
    expect(el("paste-replace").checked).toBe(false);
    await submit("paste-form");
    expect(state.config().connections).toEqual([{ ...known, dormant: false }]);
    expect(statusText()).toContain("stored credential was kept");

    paste(block());
    el("paste-replace").checked = true;
    await submit("paste-form");
    expect(state.config().connections).toEqual([
      { ...known, dormant: false, token: FAKE, deviceName: "laptop" },
    ]);
  });

  it("needs a typed credential for a known hub only to replace it", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)] });
    await openPage();
    paste(block({ token: "<TOKEN>" }));
    expect(el("paste-credential-field").hidden).toBe(true);
    el("paste-replace").click();
    expect(el("paste-credential-field").hidden).toBe(false);
    await submit("paste-form");
    expect(statusText()).toContain("Enter the credential");
    el("paste-replace").click();
    await submit("paste-form");
    expect(state.config().connections).toEqual([connection("a", HUB_A)]);
    expect(statusText()).toContain("Saved.");
  });

  it("does not tick a site the user declined or switched off before", async () => {
    const theirs = profile("hub-shop", [], {
      source: "hub",
      connectionId: "a",
      hubAppId: "shop",
      origins: [{ origin: SHOP, state: "declined" }],
    });
    withConfig({ connections: [connection("a", HUB_A)], profiles: [theirs], offOrigins: [BLOG] });
    await openPage();
    paste(block({ apps: [app("shop", SHOP, BLOG)] }));
    expect(site(SHOP).checked).toBe(false);
    expect(site(BLOG).checked).toBe(false);
    expect(text("paste-sites")).toContain("switched off");
  });

  it.each<[string, (config: ExtensionConfig) => ExtensionConfig]>([
    ["a profile took a site", (config) => ({ ...config, profiles: [profile("theirs", [SHOP])] })],
    ["the hub was added", (config) => ({ ...config, connections: [connection("a", HUB_A)] })],
    ["a site was switched off", (config) => ({ ...config, offOrigins: [SHOP] })],
  ])("shows the preview again when %s in another tab", async (_name, change) => {
    const state = withConfig({});
    await openPage();
    paste(block({ apps: [app("shop", SHOP, BLOG)] }));
    site(BLOG).checked = false;
    elsewhere(state, change);
    const before = structuredClone(state.local);
    await submit("paste-form");
    expect(statusText()).toContain("changed in the meantime. Check the preview");
    expect(state.local).toEqual(before);
    expect(site(BLOG).checked, "the choice stays").toBe(false);

    await submit("paste-form");
    expect(statusText()).toContain("Saved.");
    expect(state.config().connections).toHaveLength(1);
  });

  it("keeps what another tab stored", async () => {
    const state = withConfig({});
    await openPage();
    paste(block());
    elsewhere(state, (config) => ({ ...config, offOrigins: [SHOP], connections: [connection("b", HUB_B)] }));
    await submit("paste-form");
    expect(state.config().offOrigins).toEqual([SHOP]);
    expect(state.config().connections.map((entry) => entry.endpoint)).toEqual([HUB_B, HUB_A]);
  });

  it("does not empty a block pasted while Chrome asked about the first one", async () => {
    const state = withConfig({});
    const answer = openPrompt(state);
    await openPage();
    paste(block());
    submitNow("paste-form");
    paste(block({ endpoint: HUB_B }));
    await answer();
    expect(state.config().connections.map((entry) => entry.endpoint)).toEqual([HUB_A]);
    expect(el("paste-block").value).toBe(block({ endpoint: HUB_B }));
    expect(text("paste-preview")).toContain(HUB_B);
  });

  it("leaves a question opened while Chrome asked", async () => {
    const state = withConfig({ connections: [connection("b", HUB_B)] });
    const answer = openPrompt(state);
    await openPage();
    paste(block());
    submitNow("paste-form");
    expect(el("paste-cancel").disabled, "the save cannot be cancelled any more").toBe(true);
    await press(`Delete: ${HUB_B}`);
    await answer();
    expect(el("paste-block").value).toBe("");
    expect(el("paste-cancel").disabled).toBe(false);
    await confirmQuestion();
    expect(state.config().connections.map((entry) => entry.endpoint)).toEqual([HUB_A]);
  });

  it("shows names as text, and only the page's own field can import", async () => {
    withConfig({});
    await openPage();
    const hostile = "<img src=x onerror=alert(1)>";
    paste(block({ [hostile]: 1, apps: [{ id: "x", name: hostile, origins: [SHOP] }] }));
    expect(text("paste-preview")).toContain(hostile);
    expect(el("paste-preview").querySelector("img")).toBeNull();
    expect(OPTIONS_SOURCE).not.toMatch(/navigator\.clipboard|onMessage|addEventListener\("message"/);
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

describe("options page — routing preview", () => {
  it("explains the matching profile and the hub it sends notes to", () => {
    const config = configOf({
      connections: [connection("a", HUB_A)],
      profiles: [profile("shop", ["https://shop.test"], { connectionId: "a" })],
    });
    const text = describePageRouting(config, "https://shop.test/cart?x=1");
    expect(text).toContain('Profile "shop (dev)"');
    expect(text).toContain("hub https://hub-a.test/api");
  });

  it("says when a site stays local, is switched off, or has a conflict", () => {
    const config = configOf({
      connections: [connection("a", HUB_A)],
      profiles: [profile("one", ["https://shop.test"], { connectionId: "a" }), profile("two", ["https://shop.test"], { connectionId: "a" })],
      offOrigins: ["https://off.test"],
    });
    expect(describePageRouting(config, "https://shop.test")).toContain("Two profiles claim this site");
    expect(describePageRouting(config, "https://off.test")).toContain("Switched off");
    expect(describePageRouting(config, "https://else.test")).toContain("No profile covers this site");
  });

  it("reports a missing scheme as not a full page address", () => {
    expect(describePageRouting(configOf(), "")).toContain("full page address first");
    expect(describePageRouting(configOf(), "shop.test")).toContain("include scheme, host and port");
  });
});

describe("options page — setup checklist", () => {
  it("lists a ready connection and profile after checking, and warns about missing pieces", async () => {
    const state = withConfig({
      connections: [connection("a", HUB_A)],
      profiles: [profile("shop", [SHOP], { connectionId: "a" })],
    });
    state.granted = true;
    await openPage();
    el("setup-check-run").click();
    await settle();
    const checklist = text("setup-checklist");
    expect(checklist).toContain("Connection https://hub-a.test/api: ready");
    expect(checklist).toContain('Profile "shop (dev)" → https://hub-a.test/api: https://shop.test');
    expect(checklist).toContain("stay local");
  });

  it("names a missing host permission", async () => {
    const state = withConfig({ connections: [connection("a", HUB_A)], profiles: [] });
    state.granted = false;
    await openPage();
    el("setup-check-run").click();
    await settle();
    expect(text("setup-checklist")).toContain("host permission not granted");
  });
});

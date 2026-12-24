/**
 * The all-notes list of the review page (FR-6.35): where the notes come from, grouping, filters, both
 * languages, and that nothing in a note becomes markup.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { runNotesList, type NotesListDeps } from "../../extension/src/notes-list";
import { NOTES_LIST_STRINGS } from "../../extension/src/notes-list-i18n";
import { aggregateOriginStores } from "../../extension/src/review";

const A = "https://a.example";
const B = "https://b.example";
const HUB_SETTINGS = { store: "http", endpoint: "https://hub.example/api", language: "en", token: "stored-secret" };
const HOSTILE = '<img src=x onerror="globalThis.__pwned = true">';

function note(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    body: `body ${id}`,
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "text",
    status: "open",
    origin: null,
    anchor: { selector: "#x", route: "/shop" },
    ...extra,
  };
}

const HUB_NOTES = [
  note("n-a1", { origin: A, sessionRef: "round-1" }),
  note("n-a2", { origin: A, status: "done", anchor: { selector: "#x", route: "/cart" } }),
  note("n-b1", { origin: B, sessionRef: "round-1", status: "needs_decision" }),
  note("n-none"),
];

let root: HTMLElement;

async function show(
  settings: Record<string, unknown> = HUB_SETTINGS,
  options: { hub?: unknown; stored?: Record<string, unknown>; languages?: string[] } = {},
): Promise<ReturnType<typeof vi.fn>> {
  const askHub = vi.fn(async () => options.hub ?? { ok: true, notes: HUB_NOTES });
  const deps: NotesListDeps = { askHub, readStores: aggregateOriginStores, languages: options.languages ?? ["en-US"] };
  await runNotesList(
    document,
    { get: async () => ({ "bluepencil:settings": settings, ...options.stored }) },
    root,
    deps,
  );
  return askHub;
}

const ids = (scope: ParentNode = root): string[] =>
  [...scope.querySelectorAll<HTMLElement>("[data-note-id]")].map((item) => item.dataset.noteId ?? "");
const groups = (): Record<string, string[]> =>
  Object.fromEntries(
    [...root.querySelectorAll("section")].map((section) => [
      section.querySelector("h2, h3")?.textContent ?? "",
      ids(section),
    ]),
  );
const text = (): string => root.textContent ?? "";

function choose(name: string, label: string): void {
  const select = root.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
  const option = [...(select?.options ?? [])].find((candidate) => candidate.textContent === label);
  if (select === null || option === undefined) throw new Error(`no option ${label} in ${name}`);
  select.value = option.value;
  select.dispatchEvent(new Event("change"));
}

const blob = (notes: unknown[]) => JSON.stringify({ version: 1, notes });

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement("div");
  document.body.append(root);
});

describe("notes list — hub", () => {
  it("asks a hub that only its cached app list gives a profile", async () => {
    const endpoint = "https://fresh.example/api";
    const askHub = await show(undefined, {
      stored: {
        "bluepencil:config:v2": { version: 2, connections: [{ id: "fresh", endpoint }] },
        "bluepencil:hub-apps:fresh": {
          endpoint,
          attemptedAt: 0,
          list: { revision: 1, environment: "dev", apps: [{ id: "shop", name: "Shop", origins: [] }] },
        },
      },
    });
    expect(askHub.mock.calls).toEqual([["fresh"]]);
  });

  it("shows the notes of all sites, those without a site as their own group", async () => {
    await show();
    expect(groups()).toEqual({
      "Without a site (1)": ["n-none"],
      [`${A} (2)`]: ["n-a1", "n-a2"],
      [`${B} (1)`]: ["n-b1"],
    });
    expect(text()).not.toContain("stored-secret");
  });

  it("groups by page, session label and status", async () => {
    await show();
    choose("group", "Page");
    expect(Object.keys(groups())).toEqual(["/shop (1)", `${A}/cart (1)`, `${A}/shop (1)`, `${B}/shop (1)`]);
    choose("group", "Session label");
    expect(groups()).toEqual({ "Without a label (2)": ["n-none", "n-a2"], "round-1 (2)": ["n-b1", "n-a1"] });
    choose("group", "Status");
    expect(groups()).toEqual({
      "Decision needed (1)": ["n-b1"],
      "Done (1)": ["n-a2"],
      "Open (2)": ["n-a1", "n-none"],
    });
  });

  it("filters by site, label and status, and combines the filters", async () => {
    await show();
    choose("site", A);
    expect(ids()).toEqual(["n-a1", "n-a2"]);
    choose("status", "Done");
    expect(ids()).toEqual(["n-a2"]);
    choose("label", "round-1");
    expect(ids()).toEqual([]);
    expect(text()).toContain("No note matches the filters.");
    choose("status", "All");
    expect(ids()).toEqual(["n-a1"]);
    choose("label", "All");
    choose("site", "Without a site");
    expect(ids()).toEqual(["n-none"]);
  });

  it("does not confuse a label with the names of the choices", async () => {
    await show(HUB_SETTINGS, {
      hub: { ok: true, notes: [note("n-1", { sessionRef: "all" }), note("n-2", { sessionRef: "none" }), note("n-3")] },
    });
    choose("label", "none");
    expect(ids()).toEqual(["n-2"]);
    choose("label", "Without a label");
    expect(ids()).toEqual(["n-3"]);
  });

  it("counts entries it cannot read instead of dropping the list", async () => {
    await show(HUB_SETTINGS, { hub: { ok: true, notes: [note("n-1"), { id: 5 }, null] } });
    expect(ids()).toEqual(["n-1"]);
    expect(text()).toContain("2 entries could not be read.");
  });

  it("says why the hub did not answer and still shows the notes in this browser", async () => {
    await show(HUB_SETTINGS, {
      hub: { ok: false, error: { code: "unauthorised", message: "the hub refused the credential (401)" } },
      stored: { [`bluepencil:v2:${A}`]: blob([note("n-local", { origin: A })]) },
    });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("the hub refused the credential (401)");
    expect(ids()).toEqual(["n-local"]);

    const deps: NotesListDeps = {
      askHub: async () => {
        throw new Error("no worker");
      },
      readStores: aggregateOriginStores,
      languages: ["en"],
    };
    await runNotesList(document, { get: async () => ({ "bluepencil:settings": HUB_SETTINGS }) }, root, deps);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("no worker");
  });
});

describe("notes list — several hubs", () => {
  const connection = (id: string, dormant = false) => ({
    id,
    endpoint: `https://${id}.example/api/`,
    token: "stored-secret",
    dormant,
  });
  const profile = (id: string, connectionId: string) => ({ id, connectionId, source: "local", origins: [] });
  const config = (global: Record<string, unknown> = {}) => ({
    "bluepencil:config:v2": {
      version: 2,
      global: { language: "en", ...global },
      connections: [connection("one"), connection("two"), connection("idle"), connection("asleep", true)],
      profiles: [profile("1", "one"), profile("2", "two"), profile("3", "one")],
    },
  });

  async function several(replies: Record<string, unknown>, global?: Record<string, unknown>) {
    const askHub = vi.fn(async (id: string) => replies[id]);
    const deps: NotesListDeps = { askHub, readStores: aggregateOriginStores, languages: ["en"] };
    await runNotesList(document, { get: async () => config(global) }, root, deps);
    return askHub;
  }

  const both = { one: { ok: true, notes: [note("n-same")] }, two: { ok: true, notes: [note("n-same")] } };

  it("asks each used hub once and shows the same id of two hubs twice, each named", async () => {
    const askHub = await several(both);
    expect(askHub.mock.calls).toEqual([["one"], ["two"]]);
    expect(ids()).toEqual(["n-same", "n-same"]);
    expect(text()).toContain("https://one.example/api");
    expect(text()).toContain("https://two.example/api");
    expect(text()).not.toContain("stored-secret");
  });

  it("names a failing hub and still shows the other's notes", async () => {
    await several({ ...both, one: { ok: false, error: { code: "network", message: "timed out" } } });
    const alerts = [...root.querySelectorAll('[role="alert"]')].map((line) => line.textContent);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("https://one.example/api");
    expect(alerts[0]).toContain("timed out");
    expect(ids()).toEqual(["n-same"]);
  });

  const stored = (connections: unknown[]) => ({
    "bluepencil:config:v2": { version: 2, global: { language: "en" }, connections, profiles: [profile("1", "one")] },
  });

  it("says that hubs sharing one id are not asked", async () => {
    const twin = { ...connection("one"), endpoint: "https://twin.example/api" };
    const askHub = await show({}, { stored: stored([connection("one"), twin, connection("idle"), connection("idle")]) });
    expect(askHub).not.toHaveBeenCalled();
    const alerts = [...root.querySelectorAll('[role="alert"]')].map((line) => line.textContent);
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toContain("https://one.example/api");
    expect(alerts[1]).toContain("https://twin.example/api");
    expect(alerts[0]).toContain("same id");
  });

  it("does not show the user name and password of a stored address", async () => {
    const endpoint = "https://alice:pass-phrase@one.example/api";
    await show({}, {
      stored: stored([{ ...connection("one"), endpoint }]),
      hub: { ok: false, error: { code: "disallowed_target", message: "not usable" } },
    });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("***@one.example");
    expect(text()).not.toContain("alice");
    expect(text()).not.toContain("pass-phrase");
  });

  it("takes language and the not-reachable hint from the config", async () => {
    await several(both, { language: "de", localStore: "memory" });
    expect(text()).toContain("Neu laden");
    expect(text()).toContain("lassen sich hier nicht auflisten");
    await several(both, { localStore: "chromeStorage" });
    expect(text()).not.toContain("cannot be listed here");
  });
});

describe("notes list — this browser", () => {
  const stored = {
    [`bluepencil:v2:${A}`]: blob([note("n-1", { origin: A }), note("n-odd", { origin: B })]),
    "bluepencil:default:v1": blob([note("n-1"), note("n-old")]),
  };

  it("lists every stored site once and does not ask the hub", async () => {
    const askHub = await show({ store: "chromeStorage", language: "en" }, { stored });
    expect(askHub).not.toHaveBeenCalled();
    // The storage key decides the site; a legacy note that was copied to a site is not listed twice.
    expect(groups()).toEqual({ "Without a site (1)": ["n-old"], [`${A} (2)`]: ["n-1", "n-odd"] });
  });

  it("names the origin of each note when hub and browser notes are mixed", async () => {
    await show(HUB_SETTINGS, { stored });
    const place = (id: string) => root.querySelector(`[data-note-id="${id}"]`)?.textContent ?? "";
    expect(place("n-a1")).toContain("Hub");
    expect(place("n-old")).toContain("This browser");
  });

  it.each(["localStorage", "memory"])("says that notes of the %s store cannot be listed", async (store) => {
    await show({ store, language: "en" });
    expect(text()).toContain("cannot be listed here");
  });

  it("says so when there is nothing", async () => {
    await show({ store: "chromeStorage", language: "en" });
    expect(text()).toContain("There are no notes yet.");
  });
});

describe("notes list — rendering", () => {
  it("writes every note field as text", async () => {
    await show(HUB_SETTINGS, {
      hub: {
        ok: true,
        notes: [
          note("n-x", {
            body: HOSTILE,
            sessionRef: HOSTILE,
            author: HOSTILE,
            anchor: { selector: "#x", route: HOSTILE },
            messages: [
              { id: "m1", ts: "2026-01-01T00:00:00.000Z", author: HOSTILE, authorType: "agent", kind: "reply", text: HOSTILE },
            ],
          }),
        ],
      },
    });
    for (const by of ["Page", "Session label"]) {
      choose("group", by);
      expect(root.querySelectorAll("img, script, a, iframe")).toHaveLength(0);
      expect(text().split(HOSTILE).length).toBeGreaterThan(4);
    }
    expect((globalThis as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("offers nothing that changes a note", async () => {
    await show();
    expect([...root.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Reload"]);
    expect(root.querySelectorAll("input, textarea, form, [contenteditable]")).toHaveLength(0);
  });

  it("reloads on request and keeps the choice", async () => {
    const askHub = await show();
    choose("site", A);
    root.querySelector<HTMLButtonElement>("button")?.click();
    await vi.waitFor(() => expect(askHub).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(ids()).toEqual(["n-a1", "n-a2"]));
  });

  it("speaks German when the setting or the browser says so", async () => {
    await show({ ...HUB_SETTINGS, language: "de" });
    expect(Object.keys(groups())[0]).toBe("Ohne Website (1)");
    await show({ ...HUB_SETTINGS, language: "auto" }, { languages: ["de-AT", "en"] });
    expect(text()).toContain("Status");
    expect(text()).toContain("Neu laden");
    await show({ ...HUB_SETTINGS, language: "auto" }, { languages: ["fr", "en"] });
    expect(text()).toContain("Reload");
  });

  it("has the same keys in both languages", () => {
    expect(Object.keys(NOTES_LIST_STRINGS.de).sort()).toEqual(Object.keys(NOTES_LIST_STRINGS.en).sort());
  });

  it("contains no HTML sink and no network API", () => {
    const source = readFileSync(join(process.cwd(), "extension/src/notes-list.ts"), "utf8");
    expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    expect(source).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
  });
});

/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * Unit tests for the MCP tool layer (FR-16, defect list B2/F5/F6/F7/F9/F10/F12b).
 *
 * Everything here runs without a process: the session uses the file adapter's own engine over an
 * in-memory medium, which is exactly what the server wires up over `node:fs` — so the environment
 * guard, the import fidelity and the persisted-write check are tested on the real code path
 * (`createStorePersistence` + `callTool`), only the medium is a string.
 */
import { describe, expect, it } from "vitest";
import { createStorePersistence, callTool, compareNoteSets, getPrompt, validateStoredNoteSet, TOOL_DEFINITIONS, type McpPersistence, type ToolContext } from "../../src/mcp/tools";
import { handleRpcExchange } from "../../src/mcp/protocol";
import { createStoreBackend } from "../../src/mcp/backend";
import { createStore, type Store } from "../../src/core/store";
import { serializeNoteSet } from "../../src/adapters/memory";
import { createBundle, bundleToJson } from "../../src/data/bundle";
import { canonicalNote } from "../../src/data/canonical";
import {
  createNote,
  type DebugContext,
  type Environment,
  type Message,
  type Note,
  type NoteIntent,
  type NotePriority,
  type NoteSeverity,
  type NoteStatus,
  type NoteType,
} from "../../src/core/model";

const CREATED = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-02T00:00:00.000Z";
const NOW = "2026-02-01T00:00:00.000Z";

function message(id: string, ts: string, text: string, kind: Message["kind"] = "note"): Message {
  return { id, ts, author: "human", authorType: "human", kind, text };
}

function makeNote(input: {
  id: string;
  body: string;
  environment: Environment;
  createdAt?: string;
  updatedAt?: string;
  type?: NoteType;
  severity?: NoteSeverity;
  priority?: NotePriority;
  intent?: NoteIntent;
  status?: NoteStatus;
  sessionRef?: string;
  ticketRef?: string;
  origin?: string | null;
  debug?: DebugContext;
  messages?: Message[];
}): Note {
  const createdAt = input.createdAt ?? CREATED;
  const note = createNote({
    id: input.id,
    type: input.type ?? "text",
    severity: input.severity,
    priority: input.priority,
    body: input.body,
    anchor: { hook: input.id },
    intent: input.intent ?? "implement",
    status: input.status ?? "open",
    context: null,
    messages: input.messages ?? [],
    author: "human",
    authorType: "human",
    source: "ui:human",
    environment: input.environment,
    now: createdAt,
    ...(input.origin !== undefined ? { origin: input.origin } : {}),
    ...(input.sessionRef !== undefined ? { sessionRef: input.sessionRef } : {}),
    ...(input.ticketRef !== undefined ? { ticketRef: input.ticketRef } : {}),
    ...(input.debug !== undefined ? { debug: input.debug } : {}),
  });
  return { ...note, updatedAt: input.updatedAt ?? createdAt };
}

interface TestSession {
  file: { text: string | null };
  store: Store;
  persistence: McpPersistence;
  context: ToolContext;
}

/** Opens a session exactly like the server does — only the medium is a string instead of a file. */
async function openSession(
  options: { environment?: Environment; allowWrite?: boolean; seed?: Note[]; text?: string | null; readOnly?: boolean } = {},
): Promise<TestSession> {
  const file = { text: options.text ?? (options.seed ? serializeNoteSet(options.seed) : null) };
  const { adapter, persistence } = createStorePersistence({
    read: async () => file.text,
    write: async (text: string) => {
      if (options.readOnly === true) {
        throw Object.assign(new Error("EACCES: permission denied, open 'store.json'"), { code: "EACCES" });
      }
      file.text = text;
    },
  });
  const store = createStore({ environment: options.environment ?? "dev", adapter });
  await store.reload();
  const allowWrite = options.allowWrite !== false;
  const environment = options.environment ?? "dev";
  const backend = createStoreBackend(store, {
    allowWrite,
    environment,
    appName: "test-app",
    persistence,
    clientName: "vitest",
    sessionId: "s-test",
    now: () => NOW,
  });
  return {
    file,
    store,
    persistence,
    context: {
      backend,
      allowWrite,
      environment,
      appName: "test-app",
      clientName: "vitest",
      sessionId: "s-test",
      now: () => NOW,
      persistence,
    },
  };
}

/** Calls a tool and hands back the readable parts of the response. */
async function call(
  context: ToolContext,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; text: string; value: <T = Record<string, unknown>>() => T }> {
  const response = await callTool(context, name, args);
  const text = response.content.map((entry) => entry.text).join("\n");
  return {
    isError: response.isError === true,
    text,
    value: <T,>() => JSON.parse(text) as T,
  };
}

/** The persisted note set, parsed through the adapter's own codec. */
function persistedNotes(session: TestSession): Note[] {
  const raw = session.file.text === null ? [] : (JSON.parse(session.file.text) as { notes?: Note[] }).notes ?? [];
  return raw;
}

function bundleText(notes: Note[], environment: Environment): string {
  return bundleToJson(
    createBundle(notes, {
      environment,
      exportedBy: "vitest",
      app: { name: "test-app" },
      now: NOW,
    }),
  );
}

describe("environment binding (B2, FR-16.3/NFR-18)", () => {
  const live = makeNote({ id: "n-live", body: "live note", environment: "live" });
  const dev = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });

  it("lists only the notes of the bound environment", async () => {
    const session = await openSession({ environment: "dev", seed: [live, dev] });
    const result = await call(session.context, "list_notes", { include_done: true });
    const value = result.value<{ count: number; notes: Array<{ id: string }> }>();
    expect(result.isError).toBe(false);
    expect(value.count).toBe(1);
    expect(value.notes.map((note) => note.id)).toEqual(["n-dev"]);
  });

  it("refuses to read a note of another environment by id", async () => {
    const session = await openSession({ environment: "dev", seed: [live, dev] });
    const refused = await call(session.context, "get_note", { id: "n-live" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("FR-16.3");
    expect(refused.text).toContain('"live"');
    expect(refused.text).toContain('"dev"');

    const allowed = await call(session.context, "get_note", { id: "n-dev" });
    expect(allowed.isError).toBe(false);
  });

  it("refuses every write tool on a note of another environment", async () => {
    const session = await openSession({ environment: "dev", seed: [live, dev] });

    for (const [name, args] of [
      ["reply", { id: "n-live", text: "hello" }],
      ["set_status", { id: "n-live", status: "done" }],
      ["set_intent", { id: "n-live", intent: "feedback" }],
    ] as const) {
      const refused = await call(session.context, name, args);
      expect(refused.isError, `${name} must be refused`).toBe(true);
      expect(refused.text).toContain("FR-16.3");
    }

    // The live note is byte-for-byte the one that was seeded.
    expect(persistedNotes(session).find((note) => note.id === "n-live")).toEqual(live);
  });

  it("keeps the other environment out of the exports too", async () => {
    const session = await openSession({ environment: "dev", seed: [live, dev] });
    const exported = await call(session.context, "export_bundle", { format: "json" });
    expect(exported.text).toContain("n-dev");
    expect(exported.text).not.toContain("n-live");
  });
});

describe("argument validation (F12b)", () => {
  it("names the allowed merge modes instead of falling back to upsert", async () => {
    const session = await openSession({ seed: [makeNote({ id: "n-dev", body: "dev note", environment: "dev" })] });
    const result = await call(session.context, "import_bundle", { mode: "nonsense", bundle: "{}" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("mode must be one of merge, upsert, replace-session");
  });

  it("names the allowed conflict policies", async () => {
    const session = await openSession({ seed: [makeNote({ id: "n-dev", body: "dev note", environment: "dev" })] });
    const result = await call(session.context, "import_bundle", {
      on_conflict: "whatever",
      bundle: bundleText([], "dev"),
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("on_conflict must be one of fail, keep-incoming, keep-existing");
  });

  it("validates the list filters", async () => {
    const session = await openSession({ seed: [makeNote({ id: "n-dev", body: "dev note", environment: "dev" })] });
    const result = await call(session.context, "list_notes", { status: "nonsense" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("status must be one of open, done, needs_decision");
  });

  it("reads the create_note severity against the allowed values (FR-3.6)", async () => {
    const session = await openSession();
    const accepted = await call(session.context, "create_note", {
      type: "bug",
      body: "overlaps the label",
      hook: "save",
      severity: "blocker",
    });
    expect(accepted.isError).toBe(false);
    expect(accepted.value<{ created: Note }>().created.severity).toBe("blocker");
    expect(persistedNotes(session)[0]?.severity).toBe("blocker");

    const refused = await call(session.context, "create_note", {
      type: "bug",
      body: "x",
      hook: "save",
      severity: "nope",
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("severity must be one of blocker, major, minor");
  });
});

describe("feature type and priority (FR-3.2/FR-3.7, FR-16.1)", () => {
  it("creates a feature note with its priority and persists both fields", async () => {
    const session = await openSession();
    const result = await call(session.context, "create_note", {
      type: "feature",
      body: "dark mode for the panel",
      hook: "settings",
      priority: "high",
    });
    expect(result.isError).toBe(false);
    const created = result.value<{ created: Note }>().created;
    expect(created.type).toBe("feature");
    expect(created.priority).toBe("high");

    const loaded = await call(session.context, "get_note", { id: created.id });
    expect(loaded.value<Note>().priority).toBe("high");

    const stored = persistedNotes(session)[0];
    expect(stored?.type).toBe("feature");
    expect(stored?.priority).toBe("high");
  });

  it("takes priority on a text note and lets the model drop it", async () => {
    const session = await openSession();
    const result = await call(session.context, "create_note", {
      type: "text",
      body: "wording is off",
      hook: "headline",
      priority: "high",
    });
    expect(result.isError).toBe(false);
    const created = result.value<{ created: Note }>().created;
    expect(created.type).toBe("text");
    expect(created.priority).toBeUndefined();
    expect("priority" in created).toBe(false);
    expect("priority" in (persistedNotes(session)[0] as Note)).toBe(false);
  });

  it("refuses an unknown priority before anything is written", async () => {
    const session = await openSession();
    const result = await call(session.context, "create_note", {
      type: "feature",
      body: "x",
      hook: "settings",
      priority: "urgent",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("priority must be one of high, medium, low");
    expect(session.file.text).toBeNull();
  });

  it("filters list_notes by priority and excludes an ungraded feature", async () => {
    const high = makeNote({ id: "n-high", body: "high", environment: "dev", type: "feature", priority: "high" });
    const low = makeNote({ id: "n-low", body: "low", environment: "dev", type: "feature", priority: "low" });
    const ungraded = makeNote({ id: "n-ungraded", body: "no priority", environment: "dev", type: "feature" });
    const plain = makeNote({ id: "n-plain", body: "text", environment: "dev" });
    const session = await openSession({ seed: [high, low, ungraded, plain] });

    const filtered = await call(session.context, "list_notes", { priority: "high", include_done: true });
    expect(filtered.isError).toBe(false);
    const ids = filtered.value<{ notes: Array<{ id: string }> }>().notes.map((note) => note.id);
    expect(ids).toEqual(["n-high"]);
    expect(ids).not.toContain("n-ungraded");

    const invalid = await call(session.context, "list_notes", { priority: "urgent" });
    expect(invalid.isError).toBe(true);
    expect(invalid.text).toContain("priority must be one of high, medium, low");
  });

  it("detects a priority that was persisted differently (F7)", () => {
    const expected = makeNote({ id: "n-f", body: "x", environment: "dev", type: "feature", priority: "high" });
    const persisted = makeNote({ id: "n-f", body: "x", environment: "dev", type: "feature", priority: "low" });
    expect(compareNoteSets([expected], [persisted])).toEqual([
      "note n-f was persisted differently (priority)",
    ]);
  });
});

describe("origin (FR-16.1/AC-A12)", () => {
  type CallResult = Awaited<ReturnType<typeof call>>;

  function ids(result: CallResult): string[] {
    return result.value<{ notes: Array<{ id: string }> }>().notes.map((note) => note.id);
  }

  const onA = makeNote({ id: "n-a", body: "taken on a", environment: "dev", origin: "https://a.example" });
  const onB = makeNote({ id: "n-b", body: "taken on b", environment: "dev", origin: "https://b.example" });
  const unassigned = makeNote({ id: "n-none", body: "no origin", environment: "dev" });

  it("advertises origin on create_note and list_notes", () => {
    for (const name of ["create_note", "list_notes"]) {
      const tool = TOOL_DEFINITIONS.find((candidate) => candidate.name === name);
      const schema = tool?.inputSchema as { properties?: Record<string, unknown> } | undefined;
      expect(schema?.properties?.origin, name).toBeDefined();
    }
  });

  it("leaves the list unchanged when no origin is given", async () => {
    const session = await openSession({ seed: [onA, onB, unassigned] });
    const listed = await call(session.context, "list_notes", { include_done: true });
    expect(listed.isError).toBe(false);
    expect(new Set(ids(listed))).toEqual(new Set(["n-a", "n-b", "n-none"]));
  });

  it("filters list_notes by exactly that origin", async () => {
    const session = await openSession({ seed: [onA, onB, unassigned] });
    const listed = await call(session.context, "list_notes", {
      origin: "https://a.example",
      include_done: true,
    });
    expect(listed.isError).toBe(false);
    expect(ids(listed)).toEqual(["n-a"]);
  });

  it("normalises the list filter instead of comparing the literal input", async () => {
    const session = await openSession({ seed: [onA, onB, unassigned] });
    const listed = await call(session.context, "list_notes", {
      origin: "https://A.example:443/",
      include_done: true,
    });
    expect(listed.isError).toBe(false);
    expect(ids(listed)).toEqual(["n-a"]);
  });

  it("selects exactly the unassigned notes with origin null", async () => {
    const session = await openSession({ seed: [onA, onB, unassigned] });
    for (const origin of [null, "null", ""]) {
      const listed = await call(session.context, "list_notes", { origin, include_done: true });
      expect(listed.isError, JSON.stringify(origin)).toBe(false);
      // Not ignored, not widened: both assigned notes are excluded.
      expect(ids(listed), JSON.stringify(origin)).toEqual(["n-none"]);
    }
  });

  it("refuses a list origin that is not a canonical origin (invalid_origin)", async () => {
    const session = await openSession({ seed: [onA, onB, unassigned] });
    for (const origin of ["file:///x", "42", 42, "   ", "data:text/html,x", "https://a.example/app?x=1"]) {
      const listed = await call(session.context, "list_notes", { origin });
      expect(listed.isError, JSON.stringify(origin)).toBe(true);
      expect(listed.text, JSON.stringify(origin)).toContain("invalid_origin");
    }
  });

  it("creates a note with the canonical origin and persists it", async () => {
    const session = await openSession();
    const created = await call(session.context, "create_note", {
      body: "taken on a",
      hook: "cta",
      origin: "https://A.example:443/",
    });
    expect(created.isError).toBe(false);
    const note = created.value<{ created: Note }>().created;
    expect(note.origin).toBe("https://a.example");
    expect(persistedNotes(session)[0]?.origin).toBe("https://a.example");
  });

  it("stores null when create_note carries no origin", async () => {
    const session = await openSession();
    const created = await call(session.context, "create_note", { body: "nowhere", hook: "cta" });
    expect(created.isError).toBe(false);
    const note = created.value<{ created: Note }>().created;
    expect(note.origin).toBeNull();
    expect(persistedNotes(session)[0]?.origin).toBeNull();
  });

  it.each(["https://a.example/shop", "https://a.example?x=1", "https://a.example#top", "https://user:pw@a.example"])(
    "refuses %s as a create origin, names the rule and does not repeat the value",
    async (origin) => {
      const session = await openSession();
      const refused = await call(session.context, "create_note", { body: "x", hook: "cta", origin });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("invalid_origin");
      expect(refused.text).toMatch(/scheme, host and port/);
      expect(refused.text).not.toContain("user:pw");
      expect(session.file.text).toBeNull();
    },
  );

  it("inherits the origin of the note named by origin_from", async () => {
    const session = await openSession({ seed: [onA, unassigned] });
    const follow = await call(session.context, "create_note", { body: "follow-up", hook: "cta", origin_from: "n-a" });
    expect(follow.isError, follow.text).toBe(false);
    expect(follow.value<{ created: Note }>().created).toMatchObject({
      origin: "https://a.example",
      anchor: { origin: "https://a.example" },
    });
  });

  it("refuses origin_from when that note has no origin, unless origin is given", async () => {
    const session = await openSession({ seed: [unassigned] });
    const before = session.file.text;
    const args = { body: "x", hook: "cta", origin_from: "n-none" };
    const refused = await call(session.context, "create_note", args);
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/n-none has no origin/);
    expect(session.file.text).toBe(before);

    const explicit = await call(session.context, "create_note", { ...args, origin: null });
    expect(explicit.value<{ created: Note }>().created.origin).toBeNull();
  });

  it.each([
    ["only the anchor", null],
    ["both fields", "https://b.example"],
  ])("import_bundle never replaces an origin that %s of a stored note carries", async (_name, origin) => {
    const stored: Note = { ...onB, origin, anchor: { ...onB.anchor, origin: "https://b.example" } };
    const session = await openSession({ seed: [stored] });
    const incoming: Note = { ...onB, origin: null, body: "rewritten" };
    const imported = await call(session.context, "import_bundle", {
      bundle: createBundle([incoming], { environment: "dev", app: { name: "t" }, exportedBy: "t" }),
      dry_run: false,
      mode: "upsert",
      on_conflict: "keep-incoming",
      origin: "https://a.example",
    });
    expect(imported.isError, imported.text).toBe(false);
    expect(persistedNotes(session)[0]).toMatchObject({
      body: "rewritten",
      origin: "https://b.example",
      anchor: { origin: "https://b.example" },
    });
  });

  it("lets an explicit origin win over origin_from", async () => {
    const session = await openSession({ seed: [onA] });
    const created = await call(session.context, "create_note", {
      body: "x",
      hook: "cta",
      origin: "https://b.example",
      origin_from: "n-a",
    });
    expect(created.value<{ created: Note }>().created.origin).toBe("https://b.example");
  });

  it("refuses an unknown or foreign-environment origin_from before anything is written", async () => {
    const live = makeNote({ id: "n-live", body: "x", environment: "live", origin: "https://a.example" });
    const session = await openSession({ seed: [live] });
    const before = session.file.text;
    for (const origin_from of ["n-unknown", "n-live", 42]) {
      const refused = await call(session.context, "create_note", { body: "x", hook: "cta", origin_from });
      expect(refused.isError, String(origin_from)).toBe(true);
    }
    expect(session.file.text).toBe(before);
  });

  it("gives imported notes without an origin the origin argument and keeps the others", async () => {
    const session = await openSession();
    const bundle = createBundle([onB, unassigned], { environment: "dev", app: { name: "t" }, exportedBy: "t" });
    const imported = await call(session.context, "import_bundle", {
      bundle,
      dry_run: false,
      origin: "https://a.example",
    });
    expect(imported.isError, imported.text).toBe(false);
    const origins = Object.fromEntries(persistedNotes(session).map((note) => [note.id, note.origin]));
    expect(origins).toEqual({ "n-b": "https://b.example", "n-none": "https://a.example" });

    const refused = await call(session.context, "import_bundle", { bundle, origin: "https://a.example/x" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("invalid_origin");
  });

  it("tells agents to set the origin", () => {
    const create = TOOL_DEFINITIONS.find((candidate) => candidate.name === "create_note");
    expect(create?.description).toMatch(/origin/);
    const prompt = getPrompt("work-off-open-notes").content[0]?.text ?? "";
    expect(prompt).toContain("origin");
  });

  it("notices a persisted note that lost its origin", () => {
    expect(compareNoteSets([onA], [{ ...onA, origin: null }])).toEqual([
      expect.stringContaining("origin"),
    ]);
  });

  it("refuses an invalid create origin before anything is written", async () => {
    const session = await openSession();
    const refused = await call(session.context, "create_note", {
      body: "x",
      hook: "cta",
      origin: "file:///x",
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("invalid_origin");
    expect(session.file.text).toBeNull();
  });
});

describe("import fidelity and conflicts (F5/F6/F10)", () => {
  const existingNote = makeNote({
    id: "n-existing",
    body: "old body",
    environment: "dev",
    createdAt: CREATED,
    updatedAt: CREATED,
    messages: [message("m-1", CREATED, "first")],
  });
  const untouched = makeNote({ id: "n-untouched", body: "leave me alone", environment: "dev", updatedAt: "2026-01-03T00:00:00.000Z" });
  // The incoming version differs in more than the body: the whole note has to be applied (F5).
  const incomingNote: Note = {
    ...makeNote({
      id: "n-existing",
      body: "new body",
      environment: "dev",
      createdAt: CREATED,
      updatedAt: LATER,
      messages: [message("m-2", LATER, "second")],
    }),
    type: "design",
    author: "reviewer",
    authorType: "agent",
    source: "cli:import",
    anchor: { hook: "hook-new", route: "/pricing" },
    context: {
      tag: "button",
      classes: ["primary"],
      styles: { color: "red" },
      box: { w: 10, h: 10, x: 0, y: 0 },
      scheme: "dark",
      viewport: { w: 800, h: 600 },
    },
  };
  const added = makeNote({
    id: "n-added",
    body: "added by the bundle",
    environment: "dev",
    createdAt: "2026-01-05T00:00:00.000Z",
    updatedAt: "2026-01-06T00:00:00.000Z",
    sessionRef: "s-round-1",
    ticketRef: "TICKET-42",
    debug: { commit: "abc123", file: "src/app.ts:12" },
  });

  function bundle(): string {
    return bundleText([incomingNote, added], "dev");
  }

  it("refuses a conflicting import and persists nothing (F10/CLI parity)", async () => {
    const session = await openSession({ seed: [existingNote, untouched] });
    const before = session.file.text;
    const result = await call(session.context, "import_bundle", {
      bundle: bundle(),
      mode: "upsert",
      dry_run: false,
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("conflict");
    expect(session.file.text).toBe(before);
  });

  it("applies the full merged note and preserves identity, timestamps and the thread (F5/F6)", async () => {
    const session = await openSession({ seed: [existingNote, untouched] });
    const result = await call(session.context, "import_bundle", {
      bundle: bundle(),
      mode: "upsert",
      dry_run: false,
      on_conflict: "keep-incoming",
    });
    expect(result.isError).toBe(false);

    const notes = persistedNotes(session);
    const merged = notes.find((note) => note.id === "n-existing");
    expect(merged).toBeDefined();
    expect(merged?.body).toBe("new body");
    expect(merged?.createdAt).toBe(CREATED);
    expect(merged?.updatedAt).toBe(LATER);
    // The whole note is applied, not just status/intent/body (F5): type, author, source, anchor and
    // captured context travel with the incoming version.
    expect(merged?.type).toBe("design");
    expect(merged?.author).toBe("reviewer");
    expect(merged?.source).toBe("cli:import");
    expect(merged?.anchor).toEqual({ hook: "hook-new", route: "/pricing" });
    expect(merged?.context?.tag).toBe("button");
    // The thread is concatenated, never replaced (FR-3.3).
    expect(merged?.messages.map((entry) => entry.id)).toEqual(["m-1", "m-2"]);

    const incomingAdded = notes.find((note) => note.id === "n-added");
    // Everything the bundle carried survives the import exactly.
    expect(incomingAdded?.createdAt).toBe(added.createdAt);
    expect(incomingAdded?.updatedAt).toBe(added.updatedAt);
    expect(incomingAdded?.sessionRef).toBe("s-round-1");
    expect(incomingAdded?.ticketRef).toBe("TICKET-42");
    expect(incomingAdded?.debug).toEqual({ commit: "abc123", file: "src/app.ts:12" });

    // A note the import did not change keeps every field, timestamps included.
    const kept = notes.find((note) => note.id === "n-untouched");
    expect(canonicalNote(kept!)).toEqual(canonicalNote(untouched));
  });

  it("refuses a merge-mode divergence without a policy and reports it as resolved with one (F10)", async () => {
    const session = await openSession({ seed: [existingNote, untouched] });
    const before = session.file.text;
    const refused = await call(session.context, "import_bundle", { bundle: bundle(), mode: "merge", dry_run: false });
    expect(refused.isError).toBe(true);
    expect(session.file.text).toBe(before);

    const resolved = await call(session.context, "import_bundle", {
      bundle: bundle(),
      mode: "merge",
      dry_run: false,
      on_conflict: "keep-existing",
    });
    expect(resolved.isError).toBe(false);
    const report = resolved.value<{ conflicts_resolved: number; resolution: string; written: boolean }>();
    expect(report.conflicts_resolved).toBe(1);
    expect(report.resolution).toBe("keep-existing");
    // keep-existing keeps the old content and adds nothing that is not in the bundle.
    expect(persistedNotes(session).find((note) => note.id === "n-existing")?.body).toBe("old body");
  });

  it("writes nothing at all when the import changes nothing (F6)", async () => {
    const session = await openSession({ seed: [existingNote, untouched] });
    const before = session.file.text;
    const result = await call(session.context, "import_bundle", {
      bundle: bundleText([existingNote], "dev"),
      dry_run: false,
    });
    expect(result.isError).toBe(false);
    expect(session.file.text).toBe(before);
  });
});

describe("a write is only success once it is on disk (F7)", () => {
  it("reports create_note as an error when the medium cannot be written", async () => {
    const seed = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });
    const session = await openSession({ seed: [seed], readOnly: true });
    const before = session.file.text;

    const result = await call(session.context, "create_note", { body: "new note", hook: "h1" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("did not persist");
    expect(result.text).toContain("EACCES");
    expect(session.file.text).toBe(before);
  });

  it("reports set_status as an error when the medium cannot be written", async () => {
    const seed = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });
    const session = await openSession({ seed: [seed], readOnly: true });

    const result = await call(session.context, "set_status", { id: "n-dev", status: "done" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("did not persist");
    expect(persistedNotes(session)[0]?.status).toBe("open");
  });

  it("reports a reply as an error when the medium cannot be written", async () => {
    const seed = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });
    const session = await openSession({ seed: [seed], readOnly: true });

    const result = await call(session.context, "reply", { id: "n-dev", text: "done, changed x" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("did not persist");
    expect(persistedNotes(session)[0]?.messages).toEqual([]);
  });

  it("confirms an ordinary write", async () => {
    const seed = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });
    const session = await openSession({ seed: [seed] });

    const result = await call(session.context, "set_status", { id: "n-dev", status: "done" });
    expect(result.isError).toBe(false);
    expect(persistedNotes(session)[0]?.status).toBe("done");
  });
});

describe("store validation before serving (F9)", () => {
  it("accepts a missing file as the documented empty start", () => {
    expect(validateStoredNoteSet(null)).toBeNull();
  });

  it("accepts a valid note set and a bundle-shaped store", () => {
    const note = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });
    expect(validateStoredNoteSet(serializeNoteSet([note]))).toBeNull();
    expect(validateStoredNoteSet(bundleText([note], "dev"))).toBeNull();
  });

  it("rejects broken JSON, a foreign shape and an invalid note", () => {
    expect(validateStoredNoteSet("{oops")).toContain("not valid JSON");
    expect(validateStoredNoteSet('{"foo":1}')).toContain("must be a JSON array or { notes: [] }");
    const broken = { ...makeNote({ id: "n-dev", body: "dev note", environment: "dev" }) } as Record<string, unknown>;
    delete broken.environment;
    expect(validateStoredNoteSet(JSON.stringify({ version: 1, notes: [broken] }))).toContain("environment must be one of");
  });
});

describe("compareNoteSets", () => {
  const note = makeNote({ id: "n-1", body: "body", environment: "dev" });

  it("is silent for identical sets", () => {
    expect(compareNoteSets([note], [note])).toEqual([]);
  });

  it("reports a missing, a diverging and an unexpected note", () => {
    expect(compareNoteSets([note], [])).toEqual(["note n-1 is missing from the persisted set"]);
    const changed = { ...note, updatedAt: LATER };
    expect(compareNoteSets([note], [changed])).toEqual([
      "note n-1 was persisted differently (updatedAt)",
    ]);
    expect(compareNoteSets([], [note])).toEqual(["note n-1 is still in the persisted set"]);
  });

  it("reports a severity-only divergence as the compared field (FR-3.6)", () => {
    const expected = makeNote({ id: "n-1", body: "boom", environment: "dev", type: "bug", severity: "blocker" });
    const persisted = makeNote({ id: "n-1", body: "boom", environment: "dev", type: "bug", severity: "major" });
    expect(compareNoteSets([expected], [persisted])).toEqual([
      "note n-1 was persisted differently (severity)",
    ]);
  });
});

describe("protocol rules stay enforced before the first write (PROTOCOL §6)", () => {
  it("refuses kind=decision, an unknown kind and set_done on a feedback note without writing", async () => {
    const implementable = makeNote({ id: "n-work", body: "work", environment: "dev" });
    const feedback = makeNote({ id: "n-opinion", body: "opinion", environment: "dev", intent: "feedback" });
    const session = await openSession({ seed: [implementable, feedback] });
    const before = session.file.text;

    for (const [args, expected] of [
      [{ id: "n-work", text: "x", kind: "decision" }, "PROTOCOL §6.1"],
      [{ id: "n-work", text: "x", kind: "nonsense" }, "kind must be one of"],
      [{ id: "n-opinion", text: "x", set_done: true }, "PROTOCOL §4.5/§6.2"],
    ] as const) {
      const refused = await call(session.context, "reply", args);
      expect(refused.isError, JSON.stringify(args)).toBe(true);
      expect(refused.text).toContain(expected);
    }
    expect(session.file.text).toBe(before);
  });

  it("refuses done on a pending decision and never appends the message", async () => {
    const pending = makeNote({ id: "n-pending", body: "?", environment: "dev", status: "needs_decision" });
    const session = await openSession({ seed: [pending] });

    const refusal = await call(session.context, "set_status", { id: "n-pending", status: "done" });
    expect(refusal.isError).toBe(true);
    expect(refusal.text).toContain("PROTOCOL §6.3");

    const reply = await call(session.context, "reply", { id: "n-pending", text: "worked", set_done: true });
    expect(reply.isError).toBe(true);
    expect(persistedNotes(session)[0]?.messages).toEqual([]);
  });

  it("completes an implementable note: reply + done in one call", async () => {
    const session = await openSession({ seed: [makeNote({ id: "n-work", body: "work", environment: "dev" })] });
    const result = await call(session.context, "reply", { id: "n-work", text: "done, changed x", set_done: true });
    expect(result.isError).toBe(false);
    const stored = persistedNotes(session)[0];
    expect(stored?.status).toBe("done");
    expect(stored?.messages.map((entry) => entry.kind)).toEqual(["reply"]);
    expect(stored?.messages[0]?.authorType).toBe("agent");
  });

  it("asks for a decision and blocks implementation (kind=decision_request)", async () => {
    const session = await openSession({ seed: [makeNote({ id: "n-work", body: "work", environment: "dev" })] });
    const result = await call(session.context, "reply", { id: "n-work", text: "A or B?", kind: "decision_request" });
    expect(result.isError).toBe(false);
    const stored = persistedNotes(session)[0];
    expect(stored?.status).toBe("needs_decision");
    expect(stored?.messages[0]?.kind).toBe("decision_request");
  });
});

describe("tool surface projection (F1)", () => {
  /** The `tools/list` answer of a session, reduced to what a client sees. */
  async function listedTools(context: ToolContext): Promise<
    Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>
  > {
    const listed = await handleRpcExchange(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      context,
    );
    return (listed?.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> }).tools;
  }

  it("advertises nine tools without instance/limit in a single-store session", async () => {
    const session = await openSession();
    const tools = await listedTools(session.context);

    expect(tools).toHaveLength(9);
    expect(tools.map((tool) => tool.name)).not.toContain("list_instances");
    for (const tool of tools) {
      expect(tool.inputSchema.properties ?? {}, tool.name).not.toHaveProperty("instance");
    }
    const listNotes = tools.find((tool) => tool.name === "list_notes");
    expect(listNotes?.inputSchema.properties ?? {}).not.toHaveProperty("limit");
  });
});

describe("dispatch table (AC-L02)", () => {
  it("answers an unknown name exactly as before and has a handler for every advertised tool", async () => {
    const session = await openSession();

    const unknown = await call(session.context, "no_such_tool");
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toBe('error: unknown tool "no_such_tool"');

    // `TOOL_HANDLERS` is the dispatch: a name without an entry falls back to the pre-table refusal
    // text. No advertised name may land there — `tools/list` must never offer a tool that cannot
    // run. Empty arguments keep every call on its validation/dry-run path, so nothing is written.
    const before = session.file.text;
    for (const definition of TOOL_DEFINITIONS) {
      const answered = await call(session.context, definition.name);
      expect(answered.text, definition.name).not.toContain("is not implemented");
    }
    expect(session.file.text).toBe(before);
  });
});

describe("read-only sessions (FR-16.2)", () => {
  it("refuses every write tool and does not touch the medium", async () => {
    const note = makeNote({ id: "n-dev", body: "dev note", environment: "dev" });
    const session = await openSession({ seed: [note], allowWrite: false });
    const before = session.file.text;

    for (const [name, args] of [
      ["create_note", { body: "x", hook: "h" }],
      ["reply", { id: "n-dev", text: "x" }],
      ["set_status", { id: "n-dev", status: "done" }],
      ["set_intent", { id: "n-dev", intent: "feedback" }],
      ["import_bundle", { bundle: bundleText([], "dev") }],
    ] as const) {
      const refused = await call(session.context, name, args);
      expect(refused.isError, name).toBe(true);
      expect(refused.text).toContain("Read-only session");
    }
    expect(session.file.text).toBe(before);
  });
});

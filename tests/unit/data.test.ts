/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * Unit tests for the headless data layer (FR-15.1/15.3): schema validation, canonical
 * serialisation, hashing, bundle I/O, inspection and migrations.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUNDLE_KIND,
  BluepencilValidationError,
  SCHEMA_VERSION,
  createNote,
} from "../../src/core/model";
import type {
  Environment,
  Message,
  Note,
  NoteDraft,
  NoteIntent,
  NoteOrigin,
  NoteSeverity,
  NoteStatus,
  NoteType,
} from "../../src/core/model";
import {
  assertBundle,
  assertNote,
  bundleToJson,
  canonicalBundle,
  canonicalNote,
  compareForReview,
  createBundle,
  hashBundle,
  inspectBundle,
  migrateBundle,
  migrateNote,
  parseBundle,
  serializeCanonical,
  validateBundle,
  validateNote,
} from "../../src/data/index";
import { deriveSessions } from "../../src/data/sessions";

const T = "2026-09-14T18:20:00.000Z";
const LATER = "2026-09-14T19:00:00.000Z";

/**
 * A real 0.11 bundle: no note carries `origin`, because the field did not exist then.
 * `bundle-0.11.hash` pins the FNV-1a 64 digest of `serializeCanonical(migrateBundle(...))`
 * after the 0.12 upgrade. Regenerate by temporarily printing `hashBundle(migrated)` here
 * (or in any script that imports `src/data`) and pasting the 16 hex digits into the file.
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const FIXTURE_011 = join(FIXTURES, "bundle-0.11.json");
const HASH_011 = join(FIXTURES, "bundle-0.11.hash");

/** Fixture accessor that keeps `noUncheckedIndexedAccess` happy without casts. */
function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`fixture has no entry at ${index}`);
  return value;
}

function msg(id: string, ts: string, text?: string): Message {
  return { id, ts, author: "daniel", authorType: "human", kind: "note", text: text ?? `text of ${id}` };
}

interface NoteInput {
  id: string;
  route?: string;
  status?: NoteStatus;
  intent?: NoteIntent;
  type?: NoteType;
  severity?: NoteSeverity;
  body?: string;
  environment?: Environment;
  sessionRef?: string;
  messages?: Message[];
  origin?: NoteOrigin;
  now?: string;
}

function makeNote(input: NoteInput): Note {
  const draft: NoteDraft = {
    id: input.id,
    type: input.type ?? "text",
    body: input.body ?? `body of ${input.id}`,
    anchor: { hook: `hook-${input.id}`, ...(input.route !== undefined ? { route: input.route } : {}) },
    now: input.now ?? T,
    status: input.status,
    intent: input.intent,
    severity: input.severity,
    environment: input.environment,
    sessionRef: input.sessionRef,
    messages: input.messages,
    ...(input.origin !== undefined ? { origin: input.origin } : {}),
  };
  return createNote(draft);
}

function without(source: object, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...(source as Record<string, unknown>) };
  delete copy[key];
  return copy;
}

const BUNDLE_OPTIONS = {
  now: T,
  exportedBy: "daniel@dev",
  app: { name: "demo", buildRef: "abc1234" },
};

const validNote = makeNote({ id: "n-1", route: "/a" });

describe("validateNote", () => {
  it("accepts a note created by the model", () => {
    expect(validateNote(validNote)).toEqual([]);
    expect(validateNote(makeNote({ id: "n-design", type: "design" }))).toEqual([]);
  });

  it("rejects non-objects", () => {
    expect(validateNote(null)).toEqual(["note must be an object"]);
    expect(validateNote("note")).toEqual(["note must be an object"]);
    expect(validateNote([])).toEqual(["note must be an object"]);
  });

  it("rejects wrong enum values", () => {
    expect(validateNote({ ...validNote, type: "sketch" }).join("|")).toContain(
      "note.type must be one of text, design, bug, feature",
    );
    expect(validateNote({ ...validNote, intent: "maybe" }).join("|")).toContain("note.intent must be one of implement, feedback");
    expect(validateNote({ ...validNote, status: "review" }).join("|")).toContain(
      "note.status must be one of open, done, needs_decision",
    );
    expect(validateNote({ ...validNote, authorType: "robot" }).join("|")).toContain("note.authorType");
    expect(validateNote({ ...validNote, environment: "prod" }).join("|")).toContain(
      "note.environment must be one of dev, staging, live",
    );
  });

  it("rejects a missing or empty body", () => {
    expect(validateNote(without(validNote, "body")).join("|")).toContain("note.body must be a non-empty string");
    expect(validateNote({ ...validNote, body: "   " }).join("|")).toContain("note.body");
    expect(validateNote({ ...validNote, body: 42 }).join("|")).toContain("note.body");
  });

  it("rejects a missing anchor or an anchor without a target", () => {
    expect(validateNote(without(validNote, "anchor")).join("|")).toContain("note.anchor must be an object");
    expect(validateNote({ ...validNote, anchor: {} }).join("|")).toContain("needs at least one of hook, selector or quote");
    expect(validateNote({ ...validNote, anchor: { route: "/a" } }).join("|")).toContain("needs at least one of");
    expect(validateNote({ ...validNote, anchor: { hook: "h", orphaned: "yes" } }).join("|")).toContain(
      "note.anchor.orphaned must be a boolean",
    );
    expect(validateNote({ ...validNote, anchor: { quote: "text", selector: 7 } }).join("|")).toContain(
      "note.anchor.selector must be a string",
    );
  });

  it("rejects non-ISO timestamps", () => {
    expect(validateNote({ ...validNote, createdAt: "14.09.2026" }).join("|")).toContain(
      "note.createdAt must be an ISO 8601 timestamp",
    );
    expect(validateNote({ ...validNote, updatedAt: "2026-09-14" }).join("|")).toContain(
      "note.updatedAt must be an ISO 8601 timestamp",
    );
  });

  it("rejects a missing, invalid or future schemaVersion", () => {
    expect(validateNote(without(validNote, "schemaVersion")).join("|")).toContain(
      "note.schemaVersion must be a positive integer",
    );
    expect(validateNote({ ...validNote, schemaVersion: 0 }).join("|")).toContain("must be a positive integer");
    expect(validateNote({ ...validNote, schemaVersion: 1.5 }).join("|")).toContain("must be a positive integer");
    expect(validateNote({ ...validNote, schemaVersion: SCHEMA_VERSION + 1 }).join("|")).toContain(
      "newer than the supported schema version",
    );
  });

  it("rejects malformed threads", () => {
    expect(validateNote({ ...validNote, messages: [{ ...msg("m-1", T), kind: "comment" }] }).join("|")).toContain(
      "note.messages[0].kind must be one of",
    );
    expect(validateNote({ ...validNote, messages: [{ ...msg("m-1", T), ts: "yesterday" }] }).join("|")).toContain(
      "note.messages[0].ts must be an ISO 8601 timestamp",
    );
    expect(validateNote({ ...validNote, messages: [{ ...msg("m-1", T), text: "" }] }).join("|")).toContain(
      "note.messages[0].text must be a non-empty string",
    );
    expect(validateNote({ ...validNote, messages: "none" }).join("|")).toContain("note.messages must be an array");
  });

  it("accepts a captured context and rejects a malformed one", () => {
    const context = {
      tag: "div",
      classes: ["card"],
      styles: { color: "red" },
      box: { w: 10, h: 20, x: 0, y: 0 },
      scheme: "dark",
      viewport: { w: 1280, h: 800 },
    };
    expect(validateNote({ ...validNote, context })).toEqual([]);
    expect(validateNote({ ...validNote, context: "big" }).join("|")).toContain("note.context must be null or an object");
    expect(validateNote({ ...validNote, context: { ...context, scheme: "auto" } }).join("|")).toContain(
      "note.context.scheme must be one of light, dark",
    );
    expect(validateNote({ ...validNote, context: { ...context, styles: { color: 1 } } }).join("|")).toContain(
      "note.context.styles.color must be a string",
    );
    expect(validateNote({ ...validNote, context: { ...context, box: { w: 1 } } }).join("|")).toContain(
      "note.context.box.h must be a number",
    );
  });

  it("assertNote throws with every issue and returns valid notes unchanged", () => {
    const broken = { ...validNote, body: "", status: "review" };
    const issues = validateNote(broken);
    expect(issues).toHaveLength(2);

    let caught: unknown;
    try {
      assertNote(broken);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BluepencilValidationError);
    expect((caught as BluepencilValidationError).issues).toEqual(issues);
    expect(assertNote(validNote)).toBe(validNote);
  });
});

describe("note origin (FR-2.2, AC-A03, AC-A06)", () => {
  const canonical = "https://a.example";

  it("createNote writes origin and defaults it to null", () => {
    const draft: NoteDraft = { type: "text", body: "body", anchor: { hook: "h" }, now: T };
    const plain = createNote(draft);
    expect(plain.origin).toBeNull();
    // AC-A03: the canonical JSON always carries the field, `null` included.
    expect(serializeCanonical(plain)).toContain('"origin": null');
    expect(createNote({ ...draft, origin: canonical }).origin).toBe(canonical);
    // FR-2.2: createNote normalises — an uppercase host/default port becomes canonical.
    expect(createNote({ ...draft, origin: "https://A.example:443" }).origin).toBe(canonical);
    // An unusable origin degrades to unassigned instead of failing the create.
    expect(createNote({ ...draft, origin: "file:///x" }).origin).toBeNull();
  });

  it("accepts an absent, undefined, null or canonical origin", () => {
    expect(validateNote(validNote)).toEqual([]);
    expect(validateNote(without(validNote, "origin"))).toEqual([]);
    expect(validateNote({ ...validNote, origin: undefined })).toEqual([]);
    expect(validateNote({ ...validNote, origin: null })).toEqual([]);
    expect(validateNote({ ...validNote, origin: canonical })).toEqual([]);
  });

  it("rejects a non-canonical origin string and leaves schemaVersion alone", () => {
    const broken = { ...validNote, origin: "https://Example.com" };
    expect(validateNote(broken)).toEqual(["note.origin must be a canonical origin or null"]);
    expect(broken.schemaVersion).toBe(1);
  });

  it("rejects opaque, non-canonical and wrong-typed origins", () => {
    for (const origin of ["file:///x", "data:text/html,x", "https://a.example:443", "", 42, true, {}]) {
      expect(validateNote({ ...validNote, origin }), String(origin)).toContain(
        "note.origin must be a canonical origin or null",
      );
    }
  });
});

describe("validateBundle", () => {
  const notes = [
    makeNote({ id: "n-1", route: "/a" }),
    makeNote({ id: "n-2", route: "/b", status: "done", type: "design" }),
  ];
  const bundle = createBundle(notes, BUNDLE_OPTIONS);

  it("accepts a bundle created by createBundle", () => {
    expect(validateBundle(bundle)).toEqual([]);
  });

  it("rejects a wrong kind and a wrong export header", () => {
    expect(validateBundle({ ...bundle, kind: "bluepencil" }).join("|")).toContain(
      'bundle.kind must be "bluepencil.bundle"',
    );
    expect(validateBundle(without(bundle, "exportedAt")).join("|")).toContain("bundle.exportedAt must be an ISO 8601 timestamp");
    expect(validateBundle({ ...bundle, exportedBy: "" }).join("|")).toContain("bundle.exportedBy must be a non-empty string");
    expect(validateBundle({ ...bundle, environment: "prod" }).join("|")).toContain("bundle.environment must be one of");
    expect(validateBundle({ ...bundle, schemaVersion: SCHEMA_VERSION + 1 }).join("|")).toContain(
      "newer than the supported schema version",
    );
    expect(validateBundle(null)).toEqual(["bundle must be an object"]);
  });

  it("reports the path of a broken note", () => {
    const broken = { ...bundle, notes: [{ ...at(notes, 0), body: "" }] };
    expect(validateBundle(broken).join("|")).toContain("bundle.notes[0].body must be a non-empty string");
  });

  it("rejects duplicate ids, malformed sessions and a malformed app", () => {
    expect(validateBundle({ ...bundle, notes: [at(notes, 0), at(notes, 0)] }).join("|")).toContain(
      "bundle.notes[1].id \"n-1\" is not unique",
    );
    const session = { ref: "s-1", label: "one", createdAt: T };
    expect(validateBundle({ ...bundle, sessions: [session, session] }).join("|")).toContain(
      "bundle.sessions[1].ref \"s-1\" is not unique",
    );
    expect(validateBundle({ ...bundle, sessions: {} }).join("|")).toContain("bundle.sessions must be an array");
    expect(validateBundle({ ...bundle, sessions: [{ ref: "s", label: "l", createdAt: "nope" }] }).join("|")).toContain(
      "bundle.sessions[0].createdAt must be an ISO 8601 timestamp",
    );
    expect(validateBundle({ ...bundle, app: { name: "" } }).join("|")).toContain("bundle.app.name must be a non-empty string");
    expect(validateBundle({ ...bundle, app: null }).join("|")).toContain("bundle.app must be an object");
    expect(validateBundle({ ...bundle, notes: "none" }).join("|")).toContain("bundle.notes must be an array");
  });

  it("assertBundle throws with the issues", () => {
    let caught: unknown;
    try {
      assertBundle({ ...bundle, kind: "nope" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BluepencilValidationError);
    expect((caught as BluepencilValidationError).issues.join("|")).toContain("bundle.kind");
    expect(assertBundle(bundle)).toBe(bundle);
  });
});

describe("canonical form (NFR-17)", () => {
  it("is byte-identical for the same set whatever the input order", () => {
    const first = createBundle([makeNote({ id: "n-2", route: "/b" }), makeNote({ id: "n-1", route: "/a" })], BUNDLE_OPTIONS);
    const second = createBundle([makeNote({ id: "n-1", route: "/a" }), makeNote({ id: "n-2", route: "/b" })], BUNDLE_OPTIONS);
    expect(serializeCanonical(first)).toBe(serializeCanonical(second));
    expect(canonicalBundle(first)).toEqual(canonicalBundle(second));
  });

  it("sorts messages by ts then id and keeps optional keys out when empty", () => {
    const note = canonicalNote(
      makeNote({ id: "n-1", messages: [msg("m-b", LATER), msg("m-a", T), msg("m-c", T)] }),
    );
    expect(note.messages.map((message) => message.id)).toEqual(["m-a", "m-c", "m-b"]);
    expect(Object.keys(note)).not.toContain("sessionRef");
    expect(Object.keys(note)).not.toContain("ticketRef");
    expect(Object.keys(note)).not.toContain("debug");
    const withRef = canonicalNote(makeNote({ id: "n-2", sessionRef: "s-1" }));
    expect(Object.keys(withRef)).toContain("sessionRef");
  });

  it("orders notes by route, status priority, createdAt and id", () => {
    const bundle = createBundle(
      [
        makeNote({ id: "n-open", route: "/a", status: "open" }),
        makeNote({ id: "n-done", route: "/a", status: "done", now: LATER }),
        makeNote({ id: "n-decide", route: "/a", status: "needs_decision" }),
        makeNote({ id: "n-feedback", route: "/a", intent: "feedback" }),
        makeNote({ id: "n-b", route: "/b", status: "open" }),
      ],
      BUNDLE_OPTIONS,
    );
    expect(bundle.notes.map((note) => note.id)).toEqual([
      "n-decide",
      "n-feedback",
      "n-open",
      "n-done",
      "n-b",
    ]);
  });

  it("produces a one-hunk diff for a one-note change", () => {
    const before = createBundle(
      [makeNote({ id: "n-1", route: "/a", body: "alpha" }), makeNote({ id: "n-2", route: "/b" })],
      BUNDLE_OPTIONS,
    );
    const after = createBundle(
      [makeNote({ id: "n-1", route: "/a", body: "alpha!" }), makeNote({ id: "n-2", route: "/b" })],
      BUNDLE_OPTIONS,
    );
    const beforeLines = serializeCanonical(before).split("\n");
    const afterLines = serializeCanonical(after).split("\n");
    expect(afterLines).toHaveLength(beforeLines.length);
    const changed: number[] = [];
    beforeLines.forEach((line, index) => {
      if (line !== afterLines[index]) changed.push(index);
    });
    expect(changed).toHaveLength(1);
    expect(hashBundle(after)).not.toBe(hashBundle(before));
  });

  it("serialises with two-space indentation and a trailing newline", () => {
    const text = serializeCanonical(createBundle([makeNote({ id: "n-1" })], BUNDLE_OPTIONS));
    expect(text.endsWith("\n")).toBe(true);
    expect(text).toContain('\n  "kind": "bluepencil.bundle",');
    expect(text).toContain('\n      "id": "n-1",');
    expect(text).toContain('\n      "schemaVersion": 1,');
    expect(JSON.parse(text)).toMatchObject({ kind: BUNDLE_KIND, schemaVersion: SCHEMA_VERSION });
  });

  it("hashes deterministically with FNV-1a 64-bit", () => {
    const bundle = createBundle([makeNote({ id: "n-1", route: "/a" })], BUNDLE_OPTIONS);
    const hash = hashBundle(bundle);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    // Golden value: FNV-1a 64 over the canonical text, cross-checked against the published
    // test vectors ('' -> cbf29ce484222325, 'a' -> af63dc4c8601ec8c, 'foobar' -> 85944171f73967e8).
    // 0.12.0: the canonical form now always carries `origin` (RVW-02), so the value moved.
    expect(hash).toBe("a8cb0e1d20d917f8");
    expect(hashBundle(bundle)).toBe(hash);
    expect(hashBundle(canonicalBundle(bundle))).toBe(hash);
    expect(hashBundle(createBundle([makeNote({ id: "n-1", route: "/a", body: "changed" })], BUNDLE_OPTIONS))).not.toBe(hash);
  });
});

/* FR-2.2 / NFR-17 (AC-A04, AC-A05, AC-A15, AC-A17): `origin` is part of the canonical key
   order and the bundle sorts origin-first. The 0.11 fixture is the regression anchor: a bundle
   that never knew the field must still load, gain `origin: null` and hash to a pinned value. */

describe("canonical origin position and order (AC-A04, AC-A05, AC-A17)", () => {
  const ORIGIN_A = "https://a.example";
  const ORIGIN_B = "https://b.example";

  it("places origin after updatedAt and before sessionRef (AC-A04)", () => {
    const withSession = Object.keys(canonicalNote(makeNote({ id: "n-1", sessionRef: "s-1" })));
    expect(withSession.indexOf("origin")).toBe(withSession.indexOf("updatedAt") + 1);
    expect(withSession.indexOf("sessionRef")).toBe(withSession.indexOf("origin") + 1);

    const withoutSession = Object.keys(canonicalNote(makeNote({ id: "n-2" })));
    expect(withoutSession.indexOf("origin")).toBe(withoutSession.indexOf("updatedAt") + 1);
    expect(withoutSession.indexOf("type")).toBe(withoutSession.indexOf("origin") + 1);
  });

  it("sorts origin ascending with unassigned first, then route and the review composition (AC-A05)", () => {
    const bundle = createBundle(
      [
        makeNote({ id: "n-b", route: "/x", origin: ORIGIN_B }),
        makeNote({ id: "n-unassigned", route: "/x", origin: null }),
        makeNote({ id: "n-a", route: "/x", origin: ORIGIN_A }),
      ],
      BUNDLE_OPTIONS,
    );
    expect(bundle.notes.map((note) => note.id)).toEqual(["n-unassigned", "n-a", "n-b"]);

    // Same set, different input order: the canonical bytes must not move (NFR-17).
    const reordered = createBundle([...bundle.notes].reverse(), BUNDLE_OPTIONS);
    expect(serializeCanonical(reordered)).toBe(serializeCanonical(bundle));
    expect(hashBundle(reordered)).toBe(hashBundle(bundle));
  });

  it("applies route before priority inside the same origin (AC-A05)", () => {
    const bundle = createBundle(
      [
        makeNote({ id: "n-b-route", route: "/b", status: "needs_decision", origin: ORIGIN_A }),
        makeNote({ id: "n-a-done", route: "/a", status: "done", origin: ORIGIN_A }),
      ],
      BUNDLE_OPTIONS,
    );
    expect(bundle.notes.map((note) => note.id)).toEqual(["n-a-done", "n-b-route"]);
  });

  it("matches the shared review priority composition for one origin and route (AC-A17)", () => {
    const bundle = canonicalBundle(
      createBundle(
        [
          makeNote({ id: "n-done", route: "/a", status: "done" }),
          makeNote({ id: "n-open", route: "/a", status: "open" }),
          makeNote({ id: "n-feedback", route: "/a", intent: "feedback" }),
          makeNote({ id: "n-decide", route: "/a", status: "needs_decision" }),
        ],
        BUNDLE_OPTIONS,
      ),
    );
    const canonicalIds = bundle.notes.map((note) => note.id);
    expect(canonicalIds).toEqual(["n-decide", "n-feedback", "n-open", "n-done"]);
    expect(canonicalIds).toEqual([...bundle.notes].sort(compareForReview).map((note) => note.id));

    const tie = canonicalBundle(
      createBundle(
        [makeNote({ id: "b", route: "/a" }), makeNote({ id: "a", route: "/a" })],
        BUNDLE_OPTIONS,
      ),
    );
    expect(tie.notes.map((note) => note.id)).toEqual(["a", "b"]);
  });

  it("loads the 0.11 fixture, emits origin null and keeps the pinned hash (AC-A05)", () => {
    const source = readFileSync(FIXTURE_011, "utf8");
    const migrated = migrateBundle(JSON.parse(source) as unknown);
    const pinned = readFileSync(HASH_011, "utf8").trim();

    expect(migrated.notes).toHaveLength(4);
    // The source predates the field; the upgrade fills it in.
    expect(source).not.toContain('"origin"');
    expect(serializeCanonical(migrated)).toContain('"origin": null');

    expect(hashBundle(migrated)).toBe(pinned);
    // Idempotent: a second migration and a JSON round trip stay on the same bytes.
    expect(hashBundle(migrateBundle(migrated))).toBe(pinned);
    expect(hashBundle(parseBundle(bundleToJson(migrated)))).toBe(pinned);
    // The upgraded canonical text is not the 0.11 text — `origin: null` is the reason.
    expect(serializeCanonical(migrated)).not.toBe(source);
  });
});

describe("bundle summary origins (AC-A15)", () => {
  const ORIGIN_A = "https://a.example";
  const ORIGIN_B = "https://b.example";

  it("reports distinct sorted origins, unassigned count and the note total", () => {
    const bundle = createBundle(
      [
        makeNote({ id: "n-a1", origin: ORIGIN_A }),
        makeNote({ id: "n-b1", origin: ORIGIN_B }),
        makeNote({ id: "n-u1", origin: null }),
        makeNote({ id: "n-a2", origin: ORIGIN_A }),
      ],
      BUNDLE_OPTIONS,
    );
    const summary = inspectBundle(bundle);
    expect(summary.origins).toEqual([ORIGIN_A, ORIGIN_B]);
    expect(summary.unassigned).toBe(1);
    expect(summary.notes).toBe(4);
  });

  it("reports empty origins and every note unassigned for a 0.11-shaped bundle", () => {
    const summary = inspectBundle(createBundle([makeNote({ id: "n-1" })], BUNDLE_OPTIONS));
    expect(summary.origins).toEqual([]);
    expect(summary.unassigned).toBe(1);
  });
});

describe("bundle I/O (FR-14.2/14.5/14.9)", () => {
  const notes = [
    makeNote({ id: "n-1", route: "/a", sessionRef: "s-1", messages: [msg("m-1", T)] }),
    makeNote({ id: "n-2", route: "/a", status: "done" }),
    makeNote({ id: "n-3", route: "/b", type: "design", intent: "feedback" }),
  ];
  const bundle = createBundle(notes, BUNDLE_OPTIONS);

  it("fills kind, schema, header, environment, app and sessions", () => {
    expect(bundle.kind).toBe(BUNDLE_KIND);
    expect(bundle.schemaVersion).toBe(SCHEMA_VERSION);
    expect(bundle.exportedAt).toBe(T);
    expect(bundle.exportedBy).toBe("daniel@dev");
    expect(bundle.environment).toBe("dev");
    expect(bundle.app).toEqual({ name: "demo", buildRef: "abc1234" });
    expect(bundle.sessions).toEqual([{ ref: "s-1", label: "s-1", createdAt: T }]);
    expect(bundle.notes).toHaveLength(3);
  });

  it("uses the injected clock and refuses mixed environments", () => {
    expect(createBundle([], { now: LATER }).exportedAt).toBe(LATER);
    expect(() =>
      createBundle([makeNote({ id: "n-1", environment: "dev" }), makeNote({ id: "n-2", environment: "live" })]),
    ).toThrowError(/span multiple environments/);
    const promoted = createBundle([makeNote({ id: "n-1", environment: "dev" })], { environment: "live", app: { name: "demo" } });
    expect(promoted.environment).toBe("live");
    expect(at(promoted.notes, 0).environment).toBe("live");
  });

  it("round-trips a bundle through JSON without loss (FR-14.5)", () => {
    const text = bundleToJson(bundle);
    const parsed = parseBundle(text);
    expect(parsed).toEqual(bundle);
    expect(bundleToJson(parsed)).toBe(text);
    expect(hashBundle(parsed)).toBe(hashBundle(bundle));
    expect(validateBundle(parsed)).toEqual([]);
  });

  it("round-trips a bug-category note through JSON without loss (issue #71)", () => {
    const bugBundle = createBundle(
      [makeNote({ id: "n-bug", type: "bug", body: "button overlaps the label" })],
      BUNDLE_OPTIONS,
    );
    const parsed = parseBundle(bundleToJson(bugBundle));
    expect(at(parsed.notes, 0).type).toBe("bug");
    expect(parsed).toEqual(bugBundle);
    expect(validateBundle(parsed)).toEqual([]);
  });

  it("offers a compact form and rejects malformed input", () => {
    const compact = bundleToJson(bundle, { pretty: false });
    expect(compact.split("\n").filter((line) => line !== "")).toHaveLength(1);
    expect(parseBundle(compact)).toEqual(bundle);
    expect(() => parseBundle("")).toThrowError(/non-empty string/);
    expect(() => parseBundle("{oops")).toThrowError(/not valid JSON/);
    expect(() => parseBundle("[]")).toThrowError(/bundle must be an object/);
    expect(() => parseBundle(JSON.stringify({ ...bundle, environment: "prod" }))).toThrowError(/bundle.environment/);
  });

  it("summarises a bundle without writing anything (FR-14.9)", () => {
    const before = JSON.stringify(bundle);
    const summary = inspectBundle(bundle);
    expect(summary.notes).toBe(3);
    expect(summary.byStatus).toEqual({ open: 2, done: 1, needs_decision: 0 });
    expect(summary.byIntent).toEqual({ implement: 2, feedback: 1 });
    expect(summary.byType).toEqual({ text: 2, design: 1, bug: 0, feature: 0 });
    expect(summary.routes).toEqual(["/a", "/b"]);
    expect(summary.origins).toEqual([]);
    expect(summary.unassigned).toBe(3);
    expect(summary.environments).toEqual(["dev"]);
    expect(summary.sessions).toEqual([{ ref: "s-1", label: "s-1", createdAt: T }]);
    expect(summary.app).toEqual({ name: "demo", buildRef: "abc1234" });
    expect(JSON.stringify(bundle)).toBe(before);
    expect(inspectBundle(createBundle([], { app: { name: "empty" } })).byStatus).toEqual({
      open: 0,
      done: 0,
      needs_decision: 0,
    });
  });
});

describe("migrations (FR-3.5)", () => {
  it("upgrades a v0-ish note document and fills missing fields", () => {
    const legacy = {
      id: "n-legacy",
      body: "old note",
      type: "text",
      anchor: { selector: "#legacy" },
      createdAt: "2026-09-14T18:20:00Z",
    };
    const snapshot = JSON.parse(JSON.stringify(legacy)) as unknown;
    const note = migrateNote(legacy);

    expect(note.id).toBe("n-legacy");
    expect(note.schemaVersion).toBe(SCHEMA_VERSION);
    expect(note.type).toBe("text");
    expect(note.intent).toBe("implement");
    expect(note.status).toBe("open");
    expect(note.author).toBe("anonymous");
    expect(note.authorType).toBe("human");
    expect(note.context).toBeNull();
    expect(note.messages).toEqual([]);
    expect(note.source).toBe("cli:import");
    expect(note.environment).toBe("dev");
    expect(note.updatedAt).toBe(note.createdAt);
    expect(validateNote(note)).toEqual([]);
    expect(legacy).toEqual(snapshot);
  });

  it("migrates a 0.11 note without origin to origin null, additively and idempotently (AC-A07)", () => {
    const legacy = without(validNote, "origin");
    const note = migrateNote(legacy);

    expect(note.origin).toBeNull();
    // additive: no schema bump, the document stays at the current version
    expect(note.schemaVersion).toBe(SCHEMA_VERSION);
    expect(validateNote(note)).toEqual([]);
    // idempotent: a second pass over the migrated document changes nothing
    expect(migrateNote(JSON.parse(JSON.stringify(note)) as unknown)).toEqual(note);
  });

  it("degrades an unusable origin in a migrated bundle to null without throwing (AC-A07)", () => {
    const bundle = migrateBundle({
      environment: "dev",
      notes: [{ ...without(validNote, "origin"), id: "n-42", origin: 42 }],
    });

    expect(at(bundle.notes, 0).origin).toBeNull();
    expect(bundle.schemaVersion).toBe(SCHEMA_VERSION);
    expect(validateBundle(bundle)).toEqual([]);
  });

  it("repairs legacy vocabulary and normalises timestamps", () => {
    const note = migrateNote({
      id: "n-2",
      body: "x",
      type: "typography",
      status: "review",
      intent: "comment",
      authorType: "ai",
      environment: "production",
      anchor: { hook: "h" },
      createdAt: "2026-09-14T18:20:00+02:00",
      updatedAt: 1757874000000,
      messages: [{ id: "m-1", ts: "2026-09-14 18:20", kind: "chat", authorType: "bot", text: "hello" }],
    });
    expect(note.type).toBe("text");
    expect(note.status).toBe("open");
    expect(note.intent).toBe("implement");
    expect(note.authorType).toBe("human");
    expect(note.environment).toBe("dev");
    expect(note.createdAt).toBe("2026-09-14T16:20:00.000Z");
    expect(at(note.messages, 0).kind).toBe("note");
    expect(at(note.messages, 0).authorType).toBe("human");
    expect(Number.isNaN(Date.parse(at(note.messages, 0).ts))).toBe(false);
    expect(validateNote(note)).toEqual([]);
  });

  it("falls back to text for a type outside the enum instead of aborting (issue #71)", () => {
    const note = migrateNote({
      id: "n-unknown-type",
      body: "x",
      type: "sketch",
      anchor: { hook: "h" },
      createdAt: T,
    });
    expect(note.type).toBe("text");
    expect(validateNote(note)).toEqual([]);
  });

  it("reports what it cannot repair instead of guessing", () => {
    expect(() => migrateNote({ id: "n-3", body: "x" })).toThrowError(/anchor/);
    expect(() => migrateNote({ id: "n-3", body: "", anchor: { hook: "h" } })).toThrowError(/body/);
    expect(() => migrateNote("nope")).toThrowError(BluepencilValidationError);
  });

  it("refuses documents from a newer schema", () => {
    expect(() => migrateNote({ ...validNote, schemaVersion: SCHEMA_VERSION + 1 })).toThrowError(
      /newer than the supported schema version/,
    );
    expect(() => migrateBundle({ notes: [], schemaVersion: SCHEMA_VERSION + 1 })).toThrowError(
      /newer than the supported schema version/,
    );
    expect(() => migrateNote({ ...validNote, schemaVersion: 0 })).toThrowError(/positive integer/);
  });

  it("upgrades a legacy bundle and lets its notes inherit the environment", () => {
    const legacy = {
      environment: "live",
      notes: [
        {
          id: "n-1",
          body: "live note",
          type: "text",
          anchor: { hook: "h1" },
          sessionRef: "s-live",
          createdAt: "2026-09-14T18:20:00Z",
        },
      ],
      sessions: [{ ref: "s-live", label: "Live review" }],
    };
    const snapshot = JSON.parse(JSON.stringify(legacy)) as unknown;
    const bundle = migrateBundle(legacy);

    expect(bundle.kind).toBe(BUNDLE_KIND);
    expect(bundle.schemaVersion).toBe(SCHEMA_VERSION);
    expect(bundle.environment).toBe("live");
    expect(at(bundle.notes, 0).environment).toBe("live");
    expect(at(bundle.notes, 0).source).toBe("cli:import");
    expect(bundle.exportedBy).toBe("unknown");
    expect(bundle.app).toEqual({ name: "unknown" });
    expect(at(bundle.sessions, 0).ref).toBe("s-live");
    expect(at(bundle.sessions, 0).label).toBe("Live review");
    expect(Number.isNaN(Date.parse(at(bundle.sessions, 0).createdAt))).toBe(false);
    expect(validateBundle(bundle)).toEqual([]);
    expect(legacy).toEqual(snapshot);
  });

  it("accepts a bare note array and derives sessions", () => {
    const bundle = migrateBundle([
      { id: "n-1", body: "x", type: "text", anchor: { hook: "h" }, sessionRef: "s-1", createdAt: T },
    ]);
    expect(bundle.kind).toBe(BUNDLE_KIND);
    expect(bundle.notes.map((note) => note.id)).toEqual(["n-1"]);
    expect(bundle.sessions).toEqual([{ ref: "s-1", label: "s-1", createdAt: T }]);
    expect(validateBundle(bundle)).toEqual([]);
  });

  it("leaves a current bundle unchanged and is idempotent", () => {
    const bundle = createBundle([makeNote({ id: "n-1", route: "/a", sessionRef: "s-1" })], BUNDLE_OPTIONS);
    const once = migrateBundle(JSON.parse(JSON.stringify(bundle)) as unknown);
    expect(once).toEqual(bundle);
    expect(migrateBundle(once)).toEqual(bundle);
  });

  it("keeps parseBundle strict — migration stays an explicit step", () => {
    expect(() => parseBundle(JSON.stringify({ environment: "dev", notes: [] }))).toThrowError(/bundle.kind/);
    const migrated = migrateBundle(JSON.parse(JSON.stringify({ environment: "dev", notes: [] })) as unknown);
    expect(inspectBundle(migrated).notes).toBe(0);
  });
});

/* Issue #20: the optional reveal hint of an anchor must survive validation, canonical form and
   migration — a hint that is dropped on one of those steps would silently bring the "verwaist"
   report back on the next import. */

describe("anchor reveal hint (issue #20)", () => {
  const hint = {
    container: "tabpanel",
    triggerHook: "tab-trace",
    triggerSelector: "html > body:nth-of-type(1) > button:nth-of-type(1)",
    triggerLabel: "Traceability",
  };

  function noteWithReveal(reveal: unknown): unknown {
    const note = makeNote({ id: "n-reveal" });
    return { ...note, anchor: { ...note.anchor, reveal } };
  }

  it("accepts a valid hint and keeps it canonical and through migration", () => {
    const valid = noteWithReveal(hint);

    expect(validateNote(valid)).toEqual([]);
    expect(assertNote(valid).anchor.reveal).toEqual(hint);
    expect(canonicalNote(assertNote(valid)).anchor.reveal).toEqual(hint);
    expect(migrateNote(JSON.parse(JSON.stringify(valid)) as unknown).anchor.reveal).toEqual(hint);
  });

  it("rejects a malformed hint instead of dropping it silently", () => {
    expect(validateNote(noteWithReveal({ container: "modal" })).join("|")).toContain(
      "note.anchor.reveal.container must be one of tabpanel, dialog, popover, menu, other",
    );
    expect(validateNote(noteWithReveal({})).join("|")).toContain(
      "note.anchor.reveal.container must be one of",
    );
    expect(validateNote(noteWithReveal("dialog")).join("|")).toContain(
      "note.anchor.reveal must be an object",
    );
    expect(validateNote(noteWithReveal({ container: "dialog", triggerHook: 7 })).join("|")).toContain(
      "note.anchor.reveal.triggerHook must be a string",
    );
  });

  it("leaves an anchor without a hint untouched", () => {
    const note = makeNote({ id: "n-plain" });

    expect(canonicalNote(note).anchor).toEqual(note.anchor);
    expect(migrateNote(JSON.parse(JSON.stringify(note)) as unknown).anchor).toEqual(note.anchor);
  });
});

/* FR-3.6 (issue #71): an optional bug severity. It is meaningful only for `type: "bug"`, stays
   optional (old documents load unchanged, no schemaVersion bump) and must survive validation,
   canonical serialisation, migration and the bundle round trip. */

describe("bug severity (FR-3.6, issue #71)", () => {
  it("createNote keeps severity on a bug but silently omits it on every other type", () => {
    const bug = createNote({
      id: "n-bug",
      type: "bug",
      severity: "blocker",
      body: "the save button overlaps the label",
      anchor: { hook: "save" },
      now: T,
    });
    expect(bug.severity).toBe("blocker");

    const text = makeNote({ id: "n-text", severity: "blocker" });
    expect(text.severity).toBeUndefined();
    expect(Object.keys(text)).not.toContain("severity");
  });

  it("createNote rejects an unknown severity value and accepts one that is absent", () => {
    expect(() =>
      createNote({
        id: "n-bug",
        type: "bug",
        severity: "nope" as NoteSeverity,
        body: "x",
        anchor: { hook: "h" },
        now: T,
      }),
    ).toThrowError(/severity must be one of blocker, major, minor/);

    const plain = makeNote({ id: "n-plain" });
    expect(plain.severity).toBeUndefined();
    expect(validateNote(plain)).toEqual([]);
  });

  it("validateNote accepts a bug with a known severity and rejects an unknown one", () => {
    const bug = makeNote({ id: "n-bug", type: "bug", severity: "minor" });
    expect(validateNote(bug)).toEqual([]);
    expect(validateNote({ ...bug, severity: "nope" }).join("|")).toContain(
      "note.severity must be one of blocker, major, minor",
    );
  });

  it("validateNote rejects a severity on a non-bug note", () => {
    expect(validateNote({ ...validNote, severity: "major" }).join("|")).toContain(
      'note.severity is only allowed when type is "bug"',
    );
  });

  it("assertNote throws with every severity issue and returns valid bugs unchanged", () => {
    const bug = makeNote({ id: "n-bug", type: "bug", severity: "blocker" });
    expect(assertNote(bug)).toBe(bug);

    let caught: unknown;
    try {
      assertNote({ ...bug, severity: "nope" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BluepencilValidationError);
    expect((caught as BluepencilValidationError).issues.join("|")).toContain("note.severity");
  });

  it("places severity directly after type in the canonical form (NFR-17)", () => {
    const bug = makeNote({ id: "n-bug", type: "bug", severity: "major" });
    const keys = Object.keys(canonicalNote(bug));
    expect(keys.indexOf("severity")).toBe(keys.indexOf("type") + 1);
    expect(serializeCanonical(canonicalNote(bug))).toContain('"severity": "major"');
  });

  it("omits severity entirely when unset, so existing bytes are unchanged (NFR-17)", () => {
    const plain = makeNote({ id: "n-bug", type: "bug" });
    expect(Object.keys(canonicalNote(plain))).not.toContain("severity");

    const serialized = serializeCanonical(plain);
    expect(serialized).not.toContain("severity");

    // a document that never carried a severity migrates back to the exact same bytes
    const legacy = JSON.parse(serialized) as unknown;
    expect(serializeCanonical(canonicalNote(migrateNote(legacy)))).toBe(serialized);
  });

  it("migrateNote drops an unknown severity and any severity on a non-bug, but keeps a known one on a bug", () => {
    const base = { id: "n-1", body: "x", anchor: { hook: "h" }, createdAt: T };
    expect(migrateNote({ ...base, type: "bug", severity: "catastrophic" }).severity).toBeUndefined();
    expect(migrateNote({ ...base, type: "text", severity: "major" }).severity).toBeUndefined();

    const kept = migrateNote({ ...base, type: "bug", severity: "major" });
    expect(kept.severity).toBe("major");
    expect(validateNote(kept)).toEqual([]);
  });

  it("migrateBundle degrades an unknown severity the same way and leaves a clean bundle untouched", () => {
    const migrated = migrateBundle([
      { id: "n-1", body: "x", type: "bug", severity: "catastrophic", anchor: { hook: "h" }, createdAt: T },
    ]);
    expect(at(migrated.notes, 0).severity).toBeUndefined();
    expect(validateBundle(migrated)).toEqual([]);

    const clean = createBundle([makeNote({ id: "n-1", route: "/a" })], BUNDLE_OPTIONS);
    expect(migrateBundle(JSON.parse(JSON.stringify(clean)) as unknown)).toEqual(clean);
    expect(clean.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("round-trips a graded bug through the bundle JSON without loss", () => {
    const bug = makeNote({ id: "n-bug", type: "bug", severity: "blocker" });
    const bundle = createBundle([bug], BUNDLE_OPTIONS);
    const parsed = parseBundle(bundleToJson(bundle));

    expect(at(parsed.notes, 0).severity).toBe("blocker");
    expect(parsed).toEqual(bundle);
    expect(validateBundle(parsed)).toEqual([]);
    expect(hashBundle(parsed)).toBe(hashBundle(bundle));
  });

  it("imports an old bundle without a severity unchanged", () => {
    const bundle = createBundle([makeNote({ id: "n-legacy", route: "/a" })], BUNDLE_OPTIONS);
    const text = bundleToJson(bundle);
    expect(text).not.toContain("severity");

    const parsed = parseBundle(text);
    expect(at(parsed.notes, 0).severity).toBeUndefined();
    expect(validateBundle(parsed)).toEqual([]);
  });

  it("accepts a bug whose severity was actually removed via the `without` helper (FR-3.6)", () => {
    const bug = makeNote({ id: "n-bug", type: "bug", severity: "blocker" });
    expect(bug.severity).toBe("blocker");

    const degraded = without(bug, "severity");
    expect("severity" in degraded).toBe(false);
    expect(validateNote(degraded)).toEqual([]);
  });
});

/**
 * CQ-01 (AC-H01): session derivation exists exactly once. `src/data/bundle.ts`,
 * `src/data/migrate.ts` and the CLI each carried an identical private copy; a rule change could
 * therefore reach one reader and miss the other two. `src/data/sessions.ts` is now the single
 * definition, and the cross-surface case below pins that the three call sites cannot drift.
 */
describe("session derivation — one implementation (AC-H01)", () => {
  const SOURCE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const read = (relative: string): string => readFileSync(join(SOURCE, relative), "utf8");
  const SURFACES = ["src/data/bundle.ts", "src/data/migrate.ts", "src/cli/bin.ts"];

  it("declares deriveSessions only in src/data/sessions.ts — never as a private copy", () => {
    const definitions = SURFACES.filter((file) => /function\s+deriveSessions\b/.test(read(file)));
    expect(definitions).toEqual([]);

    const module = read("src/data/sessions.ts");
    expect(module).toMatch(/export function deriveSessions\(notes: readonly Note\[\]\): Session\[\]/);
    // Exactly one implementation in the whole tree, the new module included.
    const all = [...SURFACES, "src/data/sessions.ts"].filter((file) =>
      /function\s+deriveSessions\b/.test(read(file)),
    );
    expect(all).toEqual(["src/data/sessions.ts"]);
  });

  it("is imported by bundle.ts, migrate.ts and the CLI", () => {
    expect(read("src/data/bundle.ts")).toContain('import { deriveSessions } from "./sessions"');
    expect(read("src/data/migrate.ts")).toContain('import { deriveSessions } from "./sessions"');
    expect(read("src/cli/bin.ts")).toContain('import { deriveSessions } from "../data/sessions"');
  });

  it("derives the earliest createdAt per ref and labels it with the ref", () => {
    const notes = [
      makeNote({ id: "n-late", sessionRef: "s-1", now: LATER }),
      makeNote({ id: "n-early", sessionRef: "s-1", now: T }),
      makeNote({ id: "n-other", sessionRef: "s-2", now: T }),
      makeNote({ id: "n-noref" }),
    ];
    expect(deriveSessions(notes)).toEqual([
      { ref: "s-1", label: "s-1", createdAt: T },
      { ref: "s-2", label: "s-2", createdAt: T },
    ]);
    // An empty ref is not a session; the bundle readers are lenient here on purpose.
    expect(deriveSessions([{ ...makeNote({ id: "n-empty" }), sessionRef: "" }])).toEqual([]);
    expect(deriveSessions([])).toEqual([]);
  });

  it("yields one identical header from bundle creation, migration and inspection", () => {
    const notes = [
      makeNote({ id: "n-late", sessionRef: "s-1", now: LATER }),
      makeNote({ id: "n-early", sessionRef: "s-1", now: T }),
      makeNote({ id: "n-other", sessionRef: "s-2", now: T }),
    ];
    const derived = deriveSessions(notes);
    const bundle = createBundle(notes, BUNDLE_OPTIONS);

    expect(bundle.sessions).toEqual(derived);
    expect(migrateBundle(JSON.parse(JSON.stringify(notes)) as unknown).sessions).toEqual(derived);
    expect(inspectBundle(bundle).sessions).toEqual(derived);
  });
});

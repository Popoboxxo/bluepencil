/**
 * @vitest-environment node — headless suite: no DOM access.
 *
 * `assignOriginToNotes` — the one rule for giving a site to notes that have none (FR-14.10). CLI and
 * MCP both call it, so "never overwrite an existing origin" is proven here once.
 */
import { describe, expect, it } from "vitest";

import { createNote, type Note } from "../../src/core/model";
import { assignOriginToNotes } from "../../src/data/index";
import { validateNote } from "../../src/data/schema";

const A = "https://a.example";
const B = "https://b.example";
const NOW = "2026-01-01T00:00:00.000Z";

function note(id: string, origin: string | null, anchorOrigin?: string): Note {
  return createNote({
    id,
    type: "text",
    body: id,
    origin,
    anchor: { selector: "#x", ...(anchorOrigin === undefined ? {} : { origin: anchorOrigin }) },
    now: NOW,
  });
}

function assigned(notes: Note[], request: { origin: unknown; ids?: string[] }) {
  const result = assignOriginToNotes(notes, request);
  if (!result.ok) throw new Error(result.message);
  return result;
}

describe("assignOriginToNotes", () => {
  it("fills only notes without an origin, in both fields, and leaves the input untouched", () => {
    const input = [note("n-none", null), note("n-a", A), note("n-b", B)];
    const before = JSON.stringify(input);
    const result = assigned(input, { origin: A });

    expect(result.assigned).toEqual(["n-none"]);
    expect(result.unchanged).toEqual(["n-a"]);
    expect(result.conflicts).toEqual([{ id: "n-b", origin: B }]);
    expect(result.notes.map((entry) => entry.origin)).toEqual([A, A, B]);
    expect(result.notes[0]?.anchor.origin).toBe(A);
    expect(result.notes[0]?.updatedAt).toBe(NOW);
    expect(result.notes.flatMap((entry) => validateNote(entry))).toEqual([]);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("treats an origin that only the anchor carries as the note's origin", () => {
    const result = assigned([note("n-anchor", null, B), note("n-fed", null, `dev-web/${B}`)], { origin: A });
    expect(result.assigned).toEqual([]);
    expect(result.conflicts).toEqual([
      { id: "n-anchor", origin: B },
      { id: "n-fed", origin: `dev-web/${B}` },
    ]);
    expect(result.notes[0]?.origin).toBeNull();
  });

  it("limits the assignment to the given ids and refuses an unknown one", () => {
    const input = [note("n-1", null), note("n-2", null)];
    expect(assigned(input, { origin: A, ids: ["n-2"] }).notes.map((entry) => entry.origin)).toEqual([null, A]);
    expect(assignOriginToNotes(input, { origin: A, ids: ["n-9"] })).toMatchObject({ ok: false, code: "unknown_note" });
  });

  it.each([null, "", "null", undefined, `${A}/path`, `${A}?q=1`, "https://user:pw@a.example", "file:///x", 42])(
    "refuses %s as a target without repeating it",
    (origin) => {
      const result = assignOriginToNotes([note("n-1", null)], { origin });
      expect(result).toMatchObject({ ok: false, code: "invalid_origin" });
      if (!result.ok) expect(result.message).not.toContain("user:pw");
    },
  );
});

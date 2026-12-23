/**
 * Give a site to notes that have none (FR-14.10) — DOM-free, shared by the CLI and MCP (FR-15.3).
 *
 * The rule is the one `merge.ts` applies to an import: an origin is identity. It fills an empty slot
 * and never replaces a different one. `legacy-assign.ts` is another operation: it copies notes between
 * the extension's per-origin stores, this one works on a single note set.
 */
import { cloneNote } from "../core/adapter";
import type { Note } from "../core/model";
import { INVALID_ORIGIN_MESSAGE, assignedOriginOf, parseOriginInput } from "../core/origin";

export type OriginAssignment =
  | {
      ok: true;
      /** The whole set, in its order; unchanged notes are the input objects. */
      notes: Note[];
      /** Ids that got the origin. */
      assigned: string[];
      /** Selected ids that already had it. */
      unchanged: string[];
      /** Selected notes that belong to another site; they were left alone. */
      conflicts: { id: string; origin: string }[];
    }
  | { ok: false; code: "invalid_origin" | "unknown_note"; message: string };

/**
 * Assign `origin` to the notes in `ids` (all notes when absent) that have no origin.
 *
 * `updatedAt` stays: the content did not change, and a merge does not compare it. The input is not
 * mutated.
 */
export function assignOriginToNotes(
  notes: readonly Note[],
  request: { origin: unknown; ids?: readonly string[] },
): OriginAssignment {
  const parsed = parseOriginInput(request.origin);
  if (!parsed.ok || parsed.origin === null) {
    return { ok: false, code: "invalid_origin", message: INVALID_ORIGIN_MESSAGE };
  }
  const { origin } = parsed;
  const known = new Set(notes.map((note) => note.id));
  const unknown = (request.ids ?? []).filter((id) => !known.has(id));
  if (unknown.length > 0) {
    return { ok: false, code: "unknown_note", message: `no note with id ${unknown.join(", ")}` };
  }

  const selected = request.ids === undefined ? known : new Set(request.ids);
  const assigned: string[] = [];
  const unchanged: string[] = [];
  const conflicts: { id: string; origin: string }[] = [];
  const result = notes.map((note) => {
    if (!selected.has(note.id)) return note;
    const own = assignedOriginOf(note);
    if (own === origin) {
      unchanged.push(note.id);
      return note;
    }
    if (own !== null) {
      conflicts.push({ id: note.id, origin: own });
      return note;
    }
    assigned.push(note.id);
    const copy = cloneNote(note);
    copy.origin = origin;
    copy.anchor.origin = origin;
    return copy;
  });
  return { ok: true, notes: result, assigned, unchanged, conflicts };
}

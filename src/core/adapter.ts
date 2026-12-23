/**
 * Transport contract for bluepencil note sets — docs/INTERNAL-API.md §1, FR-6.1.
 *
 * The first block is the frozen contract (`Adapter`, `AdapterName`, `AdapterLike`) and is kept
 * exactly as specified there. Everything below it is additive, DOM-free helper logic shared by
 * the store and the built-in adapters: filter, patch and copy semantics must exist exactly once
 * (FR-15.3) and the store needs them for its authoritative in-memory set while the adapters need
 * them for their own backing stores.
 *
 * Nothing in this module touches the DOM, `node:fs` or timers.
 */
import {
  BluepencilValidationError,
  isAuthorType,
  isEnvironment,
  isMessageKind,
  isNoteIntent,
  isNotePriority,
  isNoteSeverity,
  isNoteStatus,
  isNoteType,
  systemClock,
  type Anchor,
  type CapturedContext,
  type DebugContext,
  type Message,
  type Note,
  type NoteDraft,
  type NoteFilter,
  type NotePatch,
  type NotePriority,
  type NoteTiming,
} from "./model";
import { isStoredOrigin, normaliseOrigin, placeOriginOf } from "./origin";

export interface Adapter {
  readonly name: string;
  list(filter?: NoteFilter): Promise<Note[]>;
  create(draft: NoteDraft): Promise<Note>;
  update(id: string, patch: NotePatch): Promise<Note>;
  remove(id: string): Promise<void>;
  bulkRemove(filter: NoteFilter): Promise<{ removed: number }>;
  exportSession(sessionRef: string): Promise<Note[]>;
  subscribe?(cb: (notes: Note[]) => void): () => void;
}

/**
 * Built-in adapter names.
 *
 * `chromeStorage` is the extension's own store: the blob lives in `chrome.storage.local`, out of
 * the page's own storage, under one key per page origin — unlike `localStorage`, the extension
 * itself can list every origin's notes (the review page).
 */
export type AdapterName = "memory" | "localStorage" | "chromeStorage" | "file" | "http";

export type AdapterLike = Adapter | AdapterName;

/* ------------------------------------------------------------------------------------------------
 * Additive helpers (transport-level note semantics, no I/O)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Patch accepted by the write path. `NotePatch` itself has no thread field, while the HTTP
 * contract documents a message endpoint (ARCHITECTURE §5) — an append therefore travels as an
 * extra, optional `messages` array on the patch. Every field is optional, so a plain `NotePatch`
 * stays valid everywhere and an adapter that only understands `NotePatch` keeps working.
 */
export interface AdapterPatch extends NotePatch {
  /** Messages appended to the existing thread — never replacing it (FR-3.3). */
  messages?: Message[];
}

/** True for plain JSON-style objects (used when reading untrusted/adapter-returned data). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Deep copy of a note. Adapters hand out copies so that no caller can mutate the stored state
 * through a returned reference (NFR-8: the stored set is only changed by explicit operations).
 */
export function cloneNote(note: Note): Note {
  return {
    ...note,
    anchor: { ...note.anchor },
    context: cloneContext(note.context),
    messages: note.messages.map((message) => ({ ...message })),
    ...(note.debug === undefined ? {} : { debug: { ...note.debug } }),
  };
}

export function cloneNotes(notes: readonly Note[]): Note[] {
  return notes.map(cloneNote);
}

function cloneContext(context: CapturedContext | null): CapturedContext | null {
  if (!context) {
    return null;
  }
  return {
    ...context,
    classes: [...context.classes],
    styles: { ...context.styles },
    box: { ...context.box },
    viewport: { ...context.viewport },
  };
}

/**
 * Filter semantics shared by every adapter (FR-6.1, NFR-11): all given criteria are combined
 * with AND. `includeDone` only narrows the default view — an explicit `status` filter wins over
 * it, so `{ status: "done", includeDone: false }` still returns the done notes.
 */
export function matchesFilter(note: Note, filter?: NoteFilter): boolean {
  if (!filter) {
    return true;
  }
  if (filter.route !== undefined && note.anchor.route !== filter.route) {
    return false;
  }
  // FR-2.2 + issue #135: `null` selects notes with neither a note nor an anchor origin, a string
  // the exact canonical origin in either field. Combinable with route/session/status.
  if (filter.origin !== undefined && placeOriginOf(note) !== filter.origin) {
    return false;
  }
  if (filter.type !== undefined && note.type !== filter.type) {
    return false;
  }
  // FR-3.6: an exact severity match; a filter is only ever set to a known value.
  if (filter.severity !== undefined && note.severity !== filter.severity) {
    return false;
  }
  // FR-3.7: an exact priority match; only feature notes ever carry one.
  if (filter.priority !== undefined && note.priority !== filter.priority) {
    return false;
  }
  if (filter.intent !== undefined && note.intent !== filter.intent) {
    return false;
  }
  if (filter.session !== undefined && note.sessionRef !== filter.session) {
    return false;
  }
  if (filter.source !== undefined && note.source !== filter.source) {
    return false;
  }
  if (filter.environment !== undefined && note.environment !== filter.environment) {
    return false;
  }
  const statuses =
    filter.status === undefined
      ? undefined
      : Array.isArray(filter.status)
        ? filter.status
        : [filter.status];
  if (statuses && !statuses.includes(note.status)) {
    return false;
  }
  if (!statuses && filter.includeDone === false && note.status === "done") {
    return false;
  }
  if (filter.since !== undefined && !isAtOrAfter(note.updatedAt, filter.since)) {
    return false;
  }
  return true;
}

function isAtOrAfter(value: string, since: string): boolean {
  const left = Date.parse(value);
  const right = Date.parse(since);
  if (Number.isNaN(left) || Number.isNaN(right)) {
    return value >= since;
  }
  return left >= right;
}

/** Applies the shared filter semantics to a list — one predicate for UI, CLI, exports and MCP (FR-15.3). */
export function filterNotes(notes: Note[], filter?: NoteFilter): Note[] {
  return filter ? notes.filter((note) => matchesFilter(note, filter)) : [...notes];
}

/** Drops done notes: the default-view rule of the bar, the list and every export (FR-4.3/4.8). */
export function excludeDone(notes: Note[]): Note[] {
  return notes.filter((note) => note.status !== "done");
}

/**
 * Applies a patch to a note and returns the next version (FR-5.3/5.5). Only the mutable fields
 * of the model are accepted; everything else is preserved. Appended messages bump `updatedAt`
 * to the timestamp of the newest message, mirroring `appendMessage` in the model.
 */
export function applyPatch(note: Note, patch: AdapterPatch, now?: string): Note {
  const issues: string[] = [];
  if (patch.status !== undefined && !isNoteStatus(patch.status)) {
    issues.push("status must be open, done or needs_decision");
  }
  if (patch.intent !== undefined && !isNoteIntent(patch.intent)) {
    issues.push("intent must be implement or feedback");
  }
  if (
    patch.severity !== undefined &&
    patch.severity !== null &&
    !isNoteSeverity(patch.severity)
  ) {
    issues.push("severity must be blocker, major or minor");
  }
  if (
    patch.priority !== undefined &&
    patch.priority !== null &&
    !isNotePriority(patch.priority)
  ) {
    issues.push("priority must be high, medium or low");
  }
  if (patch.body !== undefined && (typeof patch.body !== "string" || patch.body.trim() === "")) {
    issues.push("body must be a non-empty string");
  }
  if (patch.ticketRef !== undefined && typeof patch.ticketRef !== "string") {
    issues.push("ticketRef must be a string");
  }
  if (patch.environment !== undefined && !isEnvironment(patch.environment)) {
    issues.push("environment must be dev, staging or live");
  }
  if (issues.length > 0) {
    throw new BluepencilValidationError(issues);
  }

  const next = cloneNote(note);
  if (patch.status !== undefined) {
    next.status = patch.status;
  }
  if (patch.intent !== undefined) {
    next.intent = patch.intent;
  }
  // FR-3.6: severity is meaningful only for a bug — a patch drops it on any other type;
  // `null` clears it explicitly.
  if (patch.severity !== undefined) {
    if (patch.severity !== null && next.type === "bug") {
      next.severity = patch.severity;
    } else {
      // Absent, not undefined: keep the key off the object entirely (repo-wide invariant).
      delete next.severity;
    }
  }
  // FR-3.7: priority follows the same rule for a feature note.
  if (patch.priority !== undefined) {
    if (patch.priority !== null && next.type === "feature") {
      next.priority = patch.priority;
    } else {
      delete next.priority;
    }
  }
  if (patch.body !== undefined) {
    next.body = patch.body;
  }
  if (patch.ticketRef !== undefined) {
    next.ticketRef = patch.ticketRef;
  }
  if (patch.environment !== undefined) {
    next.environment = patch.environment;
  }
  if (patch.anchor !== undefined) {
    next.anchor = { ...patch.anchor };
  }
  if (patch.context !== undefined) {
    next.context = cloneContext(patch.context);
  }
  if (patch.sessionRef !== undefined) {
    next.sessionRef = patch.sessionRef;
  }
  // FR-20.4: `timing: null` clears the cue, an object sets or replaces it. Omitted leaves it alone.
  if (patch.timing !== undefined) {
    next.timing = patch.timing === null ? undefined : { ...patch.timing };
  }
  if (patch.messages !== undefined && patch.messages.length > 0) {
    next.messages = [...next.messages, ...patch.messages.map((message) => ({ ...message }))];
  }
  const newest = patch.messages?.[patch.messages.length - 1];
  next.updatedAt = now ?? newest?.ts ?? systemClock.now();
  return next;
}

/**
 * Turns arbitrary data into a note, or `null` when it cannot be one. Used for values coming from
 * a storage blob or a server response: unknown fields are dropped, missing optional fields are
 * filled with model defaults, and only entries without an id are rejected (they could not be
 * addressed at all). This keeps a partially corrupt store readable instead of losing everything
 * (NFR-8).
 */
export function coerceNote(value: unknown): Note | null {
  if (!isRecord(value)) {
    return null;
  }
  const id = value.id;
  if (typeof id !== "string" || id === "") {
    return null;
  }
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : systemClock.now();
  const type = isNoteType(value.type) ? value.type : "text";
  // FR-3.7: an unknown priority degrades to absent, and a priority on a non-feature note is
  // dropped rather than kept as a dangling value — exactly like severity.
  const priority: NotePriority | undefined =
    type === "feature" && isNotePriority(value.priority) ? value.priority : undefined;
  const note: Note = {
    id,
    schemaVersion: typeof value.schemaVersion === "number" ? value.schemaVersion : 1,
    createdAt,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : createdAt,
    // FR-2.2: a stored origin is canonicalised again so a blob written by an older or buggy
    // writer cannot smuggle a non-canonical value into the in-memory set; anything unusable
    // degrades to `null` (unassigned), never to a throw.
    origin: normaliseOrigin(value.origin),
    type,
    // FR-3.6: an unknown severity degrades to absent (mirrors the unknown-type fallback to `text`),
    // and a severity on a non-bug note is dropped rather than kept as a dangling value.
    ...(type === "bug" && isNoteSeverity(value.severity) ? { severity: value.severity } : {}),
    ...(priority !== undefined ? { priority } : {}),
    intent: isNoteIntent(value.intent) ? value.intent : "implement",
    status: isNoteStatus(value.status) ? value.status : "open",
    body: typeof value.body === "string" ? value.body : "",
    author: typeof value.author === "string" ? value.author : "anonymous",
    authorType: isAuthorType(value.authorType) ? value.authorType : "human",
    anchor: coerceAnchor(value.anchor),
    context: coerceContext(value.context),
    messages: coerceMessages(value.messages),
    source: typeof value.source === "string" ? value.source : "ui:human",
    environment: isEnvironment(value.environment) ? value.environment : "dev",
    ...(typeof value.sessionRef === "string" ? { sessionRef: value.sessionRef } : {}),
    ...(typeof value.ticketRef === "string" ? { ticketRef: value.ticketRef } : {}),
    ...(isRecord(value.debug) ? { debug: coerceDebug(value.debug) } : {}),
    ...(coerceTiming(value.timing) !== undefined ? { timing: coerceTiming(value.timing)! } : {}),
  };
  return note;
}

/**
 * FR-20.4: a cue survives a reload only if `at` is a finite, non-negative number — a corrupt or
 * partial timing is dropped rather than poisoning the presenter panel with `NaN`.
 */
export function coerceTiming(value: unknown): NoteTiming | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.at !== "number" || !Number.isFinite(value.at) || value.at < 0) return undefined;
  const timing: NoteTiming = { at: value.at };
  if (typeof value.duration === "number" && Number.isFinite(value.duration) && value.duration >= 0) {
    timing.duration = value.duration;
  }
  if (typeof value.label === "string" && value.label !== "") {
    timing.label = value.label;
  }
  return timing;
}

function coerceAnchor(value: unknown): Anchor {
  if (!isRecord(value)) {
    return {};
  }
  const anchor: Anchor = {};
  if (typeof value.hook === "string") {
    anchor.hook = value.hook;
  }
  if (typeof value.selector === "string") {
    anchor.selector = value.selector;
  }
  if (typeof value.quote === "string") {
    anchor.quote = value.quote;
  }
  if (typeof value.route === "string") {
    anchor.route = value.route;
  }
  // Issue #135: keep the canonical origin on the round-trip through every adapter; a malformed
  // value degrades to absent rather than smuggling a path into the store.
  if (typeof value.origin === "string" && isStoredOrigin(value.origin)) {
    anchor.origin = value.origin;
  }
  if (value.orphaned === true) {
    anchor.orphaned = true;
  }
  if (typeof value.degraded === "string") {
    anchor.degraded = value.degraded;
  }
  return anchor;
}

function coerceContext(value: unknown): CapturedContext | null {
  if (!isRecord(value)) {
    return null;
  }
  const box = isRecord(value.box) ? value.box : {};
  const viewport = isRecord(value.viewport) ? value.viewport : {};
  return {
    tag: typeof value.tag === "string" ? value.tag : "",
    classes: Array.isArray(value.classes) ? value.classes.filter((c): c is string => typeof c === "string") : [],
    styles: isRecord(value.styles)
      ? Object.fromEntries(
          Object.entries(value.styles).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
        )
      : {},
    box: {
      w: typeof box.w === "number" ? box.w : 0,
      h: typeof box.h === "number" ? box.h : 0,
      x: typeof box.x === "number" ? box.x : 0,
      y: typeof box.y === "number" ? box.y : 0,
    },
    scheme: value.scheme === "dark" ? "dark" : "light",
    viewport: {
      w: typeof viewport.w === "number" ? viewport.w : 0,
      h: typeof viewport.h === "number" ? viewport.h : 0,
    },
    ...(typeof value.buildRef === "string" ? { buildRef: value.buildRef } : {}),
  };
}

function coerceMessages(value: unknown): Message[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const messages: Message[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const id = entry.id;
    if (typeof id !== "string" || id === "") {
      continue;
    }
    messages.push({
      id,
      ts: typeof entry.ts === "string" ? entry.ts : systemClock.now(),
      author: typeof entry.author === "string" ? entry.author : "unknown",
      authorType: isAuthorType(entry.authorType) ? entry.authorType : "human",
      kind: isMessageKind(entry.kind) ? entry.kind : "note",
      text: typeof entry.text === "string" ? entry.text : "",
    });
  }
  return messages;
}

function coerceDebug(value: Record<string, unknown>): DebugContext {
  const debug: DebugContext = {};
  for (const key of ["test", "stack", "log", "commit", "file"] as const) {
    const field = value[key];
    if (typeof field === "string") {
      debug[key] = field;
    }
  }
  return debug;
}

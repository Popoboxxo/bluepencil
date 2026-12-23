/**
 * MCP tool implementations (FR-16.1–16.7).
 *
 * These are **thin wrappers** over the headless data library and the store — no separate merge,
 * validation or canonicalisation logic (FR-15.3/16.7, F5/M2): ordering comes from
 * `core/protocol.ts`, filtering from `core/adapter.ts`, merge and validation from `src/data`.
 * The same functions back the UI and the CLI, so `bluepencil merge` and `import_bundle` behave
 * identically for the same input.
 *
 * Safety model:
 *  - **read-only by default**: every write tool returns a clear refusal unless the session was
 *    started with an explicit opt-in (FR-16.2);
 *  - a session is bound to **one store, one app and one environment** (FR-16.3/NFR-18): every list
 *    is filtered to `context.environment`, every read by id compares the note's environment with
 *    the binding and refuses a note of another environment — naming both — and every write does the
 *    same, so a `dev`-bound session can neither see nor mutate a `live` note;
 *  - agent writes carry `source=agent` plus the MCP client name and session id (FR-16.4);
 *  - **a write is only success once it is on disk**: after every mutation the store is reloaded and
 *    the backing medium is read back through {@link McpPersistence.readPersisted}, because a failing
 *    adapter degrades to memory instead of throwing (NFR-8) and would otherwise report a change it
 *    never persisted (F7);
 *  - an **import applies the full merged note** — identity, timestamps, thread, debug, all of it —
 *    through {@link McpPersistence.replaceAll}, never a partial patch (F5/F6/FR-14.3), and a
 *    conflicting import is refused unless the caller resolved it with `on_conflict`, exactly like
 *    the CLI (F10);
 *  - enumerated arguments are validated against the documented sets (F12b) — the JSON schema is a
 *    description for the client, not a validator on the server.
 */
import { canonicalBundle, canonicalNote, serializeCanonical } from "../data/canonical";
import { createBundle, inspectBundle, parseBundle, type BundleSummary } from "../data/bundle";
import { assignOriginToNotes } from "../data/origin-assign";
import { validateNote } from "../data/schema";
import { excludeDone, isRecord, type Adapter } from "../core/adapter";
import { INVALID_ORIGIN_MESSAGE, parseOriginInput, placeOriginOf, storedSiteOf } from "../core/origin";
import { createFileAdapter, type FileAdapterIo } from "../adapters/file";
import { parseNoteSet, serializeNoteSet } from "../adapters/memory";
import { summarize } from "../core/protocol";
import type { FederatedNote, InstanceStatus } from "../federation/aggregate";
import { FederationError, toMcpError } from "../federation/errors";
import { parseQualifiedId } from "../federation/ids";
import type { McpBackend, McpPersistence } from "./backend-types";
import type { ToolResponse } from "./tool-response";

export type { McpPersistence } from "./backend-types";
export type { ToolContent, ToolResponse } from "./tool-response";
import {
  BluepencilValidationError,
  ENVIRONMENTS,
  MESSAGE_KINDS,
  NOTE_INTENTS,
  NOTE_PRIORITIES,
  NOTE_SEVERITIES,
  NOTE_STATUSES,
  NOTE_TYPES,
  createMessage,
  isEnvironment,
  systemClock,
  type Anchor,
  type Environment,
  type MessageKind,
  type Note,
  type NoteFilter,
  type NoteIntent,
  type NoteOrigin,
  type NoteStatus,
} from "../core/model";

/** Merge modes the tool accepts (FR-14.3) — the schema and the validator share this list. */
const MERGE_MODES = ["merge", "upsert", "replace-session"] as const;
/** Conflict policies the tool accepts (FR-14.4) — the schema and the validator share this list. */
const CONFLICT_POLICIES = ["fail", "keep-incoming", "keep-existing"] as const;
/** Output formats of `list_notes` and `export_bundle`. */
const FORMATS = ["json", "markdown"] as const;
/**
 * Message kinds this server may append. `decision` is missing on purpose: a decision is a human
 * act (PROTOCOL §6.1), so the tool never advertises it and refuses it explicitly.
 */
const AGENT_MESSAGE_KINDS: readonly MessageKind[] = MESSAGE_KINDS.filter(
  (kind) => kind !== "decision",
);

export type ConflictPolicy = (typeof CONFLICT_POLICIES)[number];

export interface ToolContext {
  /** The transport-neutral note backend (single store in 0.8/0.10 PR 1). */
  backend: McpBackend;
  /** Explicit write opt-in for this session (FR-16.2). */
  allowWrite: boolean;
  /**
   * Environment this session is bound to (FR-16.3). Only set for `scope: "single"`; an aggregate
   * backend has no single binding.
   */
  environment?: Environment;
  appName: string;
  clientName: string;
  sessionId: string;
  now?: () => string;
  /** Host hook used only to explain a failed write (F7); the backend owns the confirmation. */
  persistence?: McpPersistence;
}

/** Host I/O of the session's store file; `read()` returns `null` while the file does not exist. */
export interface StoreFileIo {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

/**
 * What the MCP layer needs from its host beyond the frozen `Store` contract.
 *
 * `Store.create`/`update` derive `createdAt`, `updatedAt` and `schemaVersion` from the call site
 * (`createNote`, `applyPatch`) and cannot carry an existing thread, so the frozen contract cannot
 * express "this note, exactly". An import must be able to (FR-14.3/F5/F6): the incoming note
 * arrives with its identity, its timestamps, its refs, its thread and its debug payload.
 * `replaceAll` is that one missing capability and nothing more — it writes the whole set through
 * the adapter's **own** codec, so the stored file keeps exactly one format (FR-6.5/FR-15.3).
 *
 * The two read-back hooks exist because a failed write is invisible otherwise: the JSON adapter
 * degrades to memory and keeps the change there (NFR-8), so only the medium itself can tell
 * whether the change arrived (F7).
 */

/**
 * Builds the store adapter and the persistence hooks of one session (F5/F6/F7).
 *
 * The host supplies only the medium (a file, a string in a test); everything else is the adapter's
 * own read-modify-write engine, so there is no second implementation of the stored shape.
 */
export function createStorePersistence(io: StoreFileIo): {
  adapter: Adapter;
  persistence: McpPersistence;
} {
  let lastWriteError: unknown = null;

  /** Every write of this session goes through here, so a failure is remembered, never swallowed. */
  const write = async (text: string): Promise<void> => {
    try {
      await io.write(text);
      lastWriteError = null;
    } catch (error) {
      lastWriteError = error;
      throw error;
    }
  };

  const fileIo: FileAdapterIo = { read: () => io.read(), write: (text) => write(text) };

  return {
    adapter: createFileAdapter(fileIo),
    persistence: {
      async replaceAll(notes: readonly Note[]): Promise<void> {
        // Canonical form: the stored blob has the same shape an export produces (NFR-17), and every
        // field of the note survives — this is the point of the whole capability (F5/F6).
        await write(serializeNoteSet(notes.map((note) => canonicalNote(note))));
      },
      readPersisted: async (): Promise<Note[]> => parseNoteSet(await io.read()),
      lastWriteError: (): unknown => lastWriteError,
    },
  };
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Read-only tools are always available; write tools need the opt-in. */
  write: boolean;
}


const READ_ONLY_NOTE = "Read-only session: writes are disabled (FR-16.2).";

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "list_notes",
    description:
      "List the notes of this session's store, newest review order (open decisions first, then " +
      "feedback-only, then the rest). Only notes of the session's environment are returned; done " +
      "notes are hidden unless include_done is true. In a federated session, no instance means the " +
      "aggregate over every instance and each note carries its instance.",
    write: false,
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: [...NOTE_STATUSES] },
        intent: { type: "string", enum: [...NOTE_INTENTS] },
        type: { type: "string", enum: [...NOTE_TYPES] },
        priority: { type: "string", enum: [...NOTE_PRIORITIES] },
        route: { type: "string" },
        session: { type: "string" },
        origin: {
          type: ["string", "null"],
          description:
            "Only notes of this site: scheme, host and port, like http://localhost:3000. " +
            "null returns the notes without a site; omit the field to leave the filter unchanged.",
        },
        include_done: { type: "boolean", default: false },
        format: { type: "string", enum: [...FORMATS], default: "json" },
        instance: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 1000, default: 200 },
        environment: { type: "string", enum: [...ENVIRONMENTS] },
      },
    },
  },
  {
    name: "list_instances",
    description:
      "List the instances this MCP session can reach (id, app, environment, mode and health). " +
      "Never includes base URLs, tokens or other credentials.",
    write: false,
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "get_note",
    description: "Fetch exactly one note with its anchor, captured context and full thread.",
    write: false,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        instance: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "create_note",
    description:
      "Create a note in the bound store and environment (source=agent). Anchors may use a host hook " +
      "(data-bluepencil/data-testid), a CSS path or a text quote. Always set origin to the site the " +
      "note is about, or origin_from when it follows from an existing note: the browser extension " +
      "shows a page only the notes of its own site, so a note without an origin appears on none.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        body: { type: "string" },
        type: { type: "string", enum: [...NOTE_TYPES], default: "text" },
        intent: { type: "string", enum: [...NOTE_INTENTS], default: "implement" },
        severity: { type: "string", enum: [...NOTE_SEVERITIES] },
        priority: { type: "string", enum: [...NOTE_PRIORITIES] },
        hook: { type: "string" },
        selector: { type: "string" },
        quote: { type: "string" },
        route: { type: "string" },
        session: { type: "string" },
        origin: {
          type: ["string", "null"],
          description:
            "The site the note is about: scheme, host and port only, like http://localhost:3000 — a " +
            "URL with a path, query, fragment or credentials is refused. The page goes into route. " +
            "Absent or null stores a note without a site.",
        },
        origin_from: {
          type: "string",
          description:
            "Id of an existing note whose origin the new note inherits; refused when that note has none. " +
            "An explicit origin wins.",
        },
        ticket_ref: { type: "string" },
        instance: { type: "string" },
      },
      required: ["body"],
    },
  },
  {
    name: "reply",
    description:
      "Append a message to a note's thread (append-only). kind=reply reports work that was " +
      "actually done; kind=decision_request asks the human and sets status=needs_decision; " +
      "kind=feedback answers an intent=feedback note without changing anything.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        text: { type: "string" },
        kind: { type: "string", enum: [...AGENT_MESSAGE_KINDS], default: "reply" },
        set_done: { type: "boolean", default: false },
        instance: { type: "string" },
      },
      required: ["id", "text"],
    },
  },
  {
    name: "set_status",
    description:
      "Set a note's status. Refused for `done` while the note waits for a decision; refused for " +
      "`done` on intent=feedback notes (PROTOCOL §6) — the human decides those.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: [...NOTE_STATUSES] },
        instance: { type: "string" },
      },
      required: ["id", "status"],
    },
  },
  {
    name: "set_intent",
    description: "Switch a note between implement and feedback.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        intent: { type: "string", enum: [...NOTE_INTENTS] },
        instance: { type: "string" },
      },
      required: ["id", "intent"],
    },
  },
  {
    name: "export_bundle",
    description:
      "Export the current set as a portable bundle (JSON) or as the agent-facing Markdown export " +
      "whose exception sections come first.",
    write: false,
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: [...FORMATS], default: "markdown" },
        include_done: { type: "boolean", default: true },
        instance: { type: "string" },
      },
    },
  },
  {
    name: "inspect_bundle",
    description: "Summarise a bundle (sessions, counts, environments, routes) without writing anything.",
    write: false,
    inputSchema: {
      type: "object",
      properties: { bundle: { type: ["string", "object"] } },
      required: ["bundle"],
    },
  },
  {
    name: "import_bundle",
    description:
      "Import a bundle with mode merge (idempotent, default), upsert or replace-session. Conflicts " +
      "are reported and never resolved silently — the import is refused unless on_conflict says " +
      "which side wins (F10, same rule as `bluepencil merge`); an environment mismatch is refused " +
      "unless allow_env_mismatch is set. Set origin when the bundle's notes carry none.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        bundle: { type: ["string", "object"] },
        mode: { type: "string", enum: [...MERGE_MODES], default: "merge" },
        dry_run: { type: "boolean", default: true },
        on_conflict: { type: "string", enum: [...CONFLICT_POLICIES] },
        allow_env_mismatch: { type: "boolean", default: false },
        origin: {
          type: ["string", "null"],
          description:
            "Site for the bundle's notes that have none: scheme, host and port only. Notes with an " +
            "origin keep it.",
        },
        instance: { type: "string" },
      },
      required: ["bundle"],
    },
  },
];

/**
 * `name → handler`, colocated with `TOOL_DEFINITIONS`: the definition array says which names
 * exist and this table says who answers them. There is no `switch` and no built-up method name —
 * the lookup is a plain object access, so a name can never reach a handler that was not written
 * for it. An unknown (or somehow unhandled) name keeps the pre-0.12 refusal text byte for byte,
 * which is the error contract `callTool` has always had (AC-L02).
 */
type ToolHandler = (context: ToolContext, args: Record<string, unknown>) => Promise<ToolResponse>;

const TOOL_HANDLERS: Record<string, ToolHandler> = {
  list_notes: handleListNotes,
  list_instances: handleListInstances,
  get_note: handleGetNote,
  create_note: handleCreateNote,
  reply: handleReply,
  set_status: handleSetStatus,
  set_intent: handleSetIntent,
  export_bundle: handleExportBundle,
  inspect_bundle: handleInspectBundle,
  import_bundle: handleImportBundle,
};

/** Scopes a tool list can be projected for — mirrors `McpBackend.scope`. */
export type ToolScope = "single" | "aggregate";

/**
 * Removes the named properties from an input schema without touching the rest of it (F1).
 *
 * A single-store session has no second instance and no aggregate window, so advertising
 * `instance`/`limit` there would describe arguments the session silently ignores. The schema is a
 * description for the client (see the module comment), so it has to describe *this* session.
 */
function withoutProperties(
  inputSchema: Record<string, unknown>,
  names: readonly string[],
): Record<string, unknown> {
  const properties = inputSchema.properties;
  if (!isRecord(properties)) return inputSchema;
  const kept = Object.fromEntries(
    Object.entries(properties).filter(([key]) => !names.includes(key)),
  );
  return { ...inputSchema, properties: kept };
}

/**
 * The tool surface of one scope (F1).
 *
 * `single` keeps the 0.8 nine tools, with `instance` stripped everywhere and `limit` stripped from
 * `list_notes`; `list_instances` does not exist without an aggregate. `aggregate` is the complete
 * federation surface: ten tools, `instance`/`limit` included.
 */
function toolDefinitionsForScope(scope: ToolScope): ToolDefinition[] {
  if (scope === "aggregate") return [...TOOL_DEFINITIONS];
  return TOOL_DEFINITIONS.filter((tool) => tool.name !== "list_instances").map((tool) => ({
    ...tool,
    inputSchema: withoutProperties(
      tool.inputSchema,
      tool.name === "list_notes" ? ["instance", "limit"] : ["instance"],
    ),
  }));
}

/** The tool surface for the backend of this session — `tools/list` answers exactly this. */
export function toolDefinitionsFor(backend: Pick<McpBackend, "scope">): ToolDefinition[] {
  return toolDefinitionsForScope(backend.scope);
}

export function jsonResponse(value: unknown, isError = false): ToolResponse {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }], ...(isError ? { isError: true } : {}) };
}

export function errorResponse(message: string): ToolResponse {
  return { content: [{ type: "text", text: `error: ${message}` }], isError: true };
}

/* ------------------------------------------------------------------------------------------------
 * Argument handling
 * ---------------------------------------------------------------------------------------------- */

function requireWrite(context: ToolContext): ToolResponse | null {
  // A single-store session keeps the 0.8 refusal text. A federated session reports its two locks
  // through the backend as structured `mode_denied`/`read_only` errors (FR-16.13/16.14).
  if (context.backend.kind === "federation") return null;
  return context.allowWrite ? null : errorResponse(READ_ONLY_NOTE);
}

function nowIso(context: ToolContext): string {
  return (context.now ?? systemClock.now)();
}

/**
 * The environment a single-store session is bound to. `ToolContext.environment` is optional because
 * an aggregate backend has no single binding (PR 4); until then every backend is `scope: "single"`.
 */
function boundEnvironment(context: ToolContext): Environment {
  const environment = context.environment ?? context.backend.environment;
  if (environment === undefined) {
    throw new Error("bluepencil: this backend has no single environment binding");
  }
  return environment;
}

function agentAuthor(context: ToolContext): string {
  return `${context.clientName} (mcp:${context.sessionId})`;
}

function isFederated(context: ToolContext): boolean {
  return context.backend.kind === "federation";
}

/** An optional `instance` argument; an empty string is treated as absent. */
function readInstanceArgument(value: unknown): { value?: string; issue?: string } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string") return { issue: "instance must be a string" };
  return { value };
}

/** `limit` is bounded by the tool contract (1..1000; default 200 is the aggregate's). */
function readLimitArgument(value: unknown): { value?: number; issue?: string } {
  if (value === undefined || value === null) return {};
  const limit = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(limit) || limit < 1) {
    return { issue: "limit must be an integer between 1 and 1000" };
  }
  // The aggregate owns the bound; clamping keeps a too-large value useful instead of failing it.
  return { value: Math.min(Math.floor(limit), 1000) };
}

/**
 * The optional `origin` argument of `create_note` and `list_notes` (FR-16.1).
 *
 * `absent` means the caller said nothing: `create_note` then stores `null` and `list_notes` adds no
 * origin filter. Everything the caller did send goes through the same strict `parseOriginInput` the
 * hub and the CLI use — `null`, `""` and `"null"` are the unassigned bucket, an http(s) origin is
 * taken in canonical form and any other value is the named `invalid_origin` refusal. The filter is passed to
 * the shared adapter unchanged; this layer never widens or drops it (AC-A12, FR-15.3).
 */
type OriginArgument = { present: true; origin: NoteOrigin } | { present: false } | { issue: string };

function readOriginArgument(value: unknown): OriginArgument {
  if (value === undefined) return { present: false };
  const parsed = parseOriginInput(value);
  if (!parsed.ok) {
    return { issue: `${INVALID_ORIGIN_MESSAGE}; null means no site` };
  }
  return { present: true, origin: parsed.origin };
}

/**
 * A note as the tool returns it. A single-store session keeps the exact 0.8 canonical note; an
 * aggregate adds the labels the federation promised and never writes them into the note itself.
 */
function noteForRead(context: ToolContext, note: Note): Record<string, unknown> {
  const canonical = canonicalNote(note) as unknown as Record<string, unknown>;
  if (!isFederated(context)) return canonical;
  const federated = note as FederatedNote;
  return { ...canonical, instance: federated.instance, app: federated.app };
}

/** Write answers carry the qualified id and the `instance` echo (plan §7). */
function noteForWrite(context: ToolContext, note: Note): Record<string, unknown> {
  const canonical = canonicalNote(note) as unknown as Record<string, unknown>;
  if (!isFederated(context)) return canonical;
  const federated = note as FederatedNote;
  return { ...canonical, instance: federated.instance };
}

/** JSON-safe form of a federation error entry (the `message` field is not enumerable on Error). */
function errorJson(error: { code: string; message: string; instance?: string; status?: number }): Record<string, unknown> {
  return {
    code: error.code,
    message: error.message,
    ...(error.instance === undefined ? {} : { instance: error.instance }),
    ...(error.status === undefined ? {} : { status: error.status }),
  };
}

/** The fields `list_instances` may publish — deliberately never `base`, `auth` or a token. */
function publicInstance(row: InstanceStatus): Record<string, unknown> {
  return {
    id: row.id,
    ...(row.app === undefined ? {} : { app: row.app }),
    ...(row.environment === undefined ? {} : { environment: row.environment }),
    mode: row.mode ?? "read",
    ok: row.ok,
    ...(row.unverified === undefined ? {} : { unverified: row.unverified }),
    ...(row.version === undefined ? {} : { version: row.version }),
    ...(row.includeSelf === undefined ? {} : { includeSelf: row.includeSelf }),
    // The failure code is the only diagnostic a degraded peer keeps (F3): without it a row says
    // "not ok" and nothing else.
    ...(row.code === undefined ? {} : { code: row.code }),
  };
}

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return error === undefined || error === null ? "unknown error" : String(error);
}

/**
 * The isError result of a write that never reached the medium, naming the underlying error (F7).
 * Shared with the store backend so both failure paths read identically (F2).
 */
export function notPersistedResponse(cause: unknown, action: string, reason: string): ToolResponse {
  const detail =
    cause === null || cause === undefined || reason.includes(errorText(cause))
      ? ""
      : ` (underlying error: ${errorText(cause)})`;
  return errorResponse(`${action} did not persist — the store was not changed: ${reason}${detail}`);
}

/** A value, or the reason it is not one of the allowed values (F12b: schema is not validation). */
interface EnumArgument<T extends string> {
  value: T | undefined;
  issue: string | null;
}

/** Reads an enumerated argument; absent is `undefined` without an issue, anything else is checked. */
function readEnumArgument<T extends string>(
  value: unknown,
  allowed: readonly T[],
  name: string,
): EnumArgument<T> {
  if (value === undefined || value === null) {
    return { value: undefined, issue: null };
  }
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) {
    return { value: value as T, issue: null };
  }
  return {
    value: undefined,
    issue: `${name} must be one of ${allowed.join(", ")} (got ${JSON.stringify(value)})`,
  };
}

/**
 * The filter of `list_notes`. The session's environment is **always** part of it: a filter without
 * the binding is how a `dev` session ended up listing `live` notes (F8/B2, FR-16.3/NFR-18).
 */
function toFilter(context: ToolContext, args: Record<string, unknown>): { filter: NoteFilter } | { issue: string } {
  const status = readEnumArgument(args.status, NOTE_STATUSES, "status");
  if (status.issue) return { issue: status.issue };
  const intent = readEnumArgument(args.intent, NOTE_INTENTS, "intent");
  if (intent.issue) return { issue: intent.issue };
  const type = readEnumArgument(args.type, NOTE_TYPES, "type");
  if (type.issue) return { issue: type.issue };
  const priority = readEnumArgument(args.priority, NOTE_PRIORITIES, "priority");
  if (priority.issue) return { issue: priority.issue };
  const origin = readOriginArgument(args.origin);
  if ("issue" in origin) return { issue: origin.issue };

  let environment: Environment | undefined;
  if (args.environment !== undefined) {
    if (!isEnvironment(args.environment)) {
      return { issue: `environment must be one of ${ENVIRONMENTS.join(", ")}` };
    }
    if (context.backend.scope === "single") {
      const bound = boundEnvironment(context);
      if (args.environment !== bound) {
        throw new FederationError(
          "environment_mismatch",
          `this session is bound to environment "${bound}"; filtering for "${args.environment}" ` +
            `is refused (FR-16.3 — a session may only read its own environment)`,
        );
      }
      environment = bound;
    } else {
      // In federation scope `environment` is a filter, never a binding or a rewrite (FR-16.3).
      environment = args.environment;
    }
  } else if (context.backend.scope === "single") {
    environment = boundEnvironment(context);
  }

  return {
    filter: {
      ...(environment === undefined ? {} : { environment }),
      ...(status.value !== undefined ? { status: status.value } : {}),
      ...(intent.value !== undefined ? { intent: intent.value } : {}),
      ...(type.value !== undefined ? { type: type.value } : {}),
      ...(priority.value !== undefined ? { priority: priority.value } : {}),
      ...(typeof args.route === "string" ? { route: args.route } : {}),
      ...(typeof args.session === "string" ? { session: args.session } : {}),
      ...(origin.present ? { origin: origin.origin } : {}),
    },
  };
}

/* ------------------------------------------------------------------------------------------------
 * Environment binding (FR-16.3, NFR-18) — the read path is guarded exactly like the write path
 * ---------------------------------------------------------------------------------------------- */

/** A note that passed the environment guard, or the refusal to return instead. */
type NoteLookup = { note: Note } | { refusal: ToolResponse };

/**
 * Refuses a note of another environment, naming both environments and the rule. Applied to reads as
 * well as writes: `get_note` on a `live` note from a `dev`-bound session is the same violation as
 * appending to it (FR-16.3/NFR-18).
 */
function environmentRefusal(context: ToolContext, note: Note, action: string): ToolResponse | null {
  const environment = boundEnvironment(context);
  if (note.environment === environment) {
    return null;
  }
  return errorResponse(
    `note ${note.id} belongs to environment "${note.environment}" but this session is bound to ` +
      `"${environment}": ${action} is refused (FR-16.3 — a session may only read and write ` +
      `notes of its own environment)`,
  );
}

/**
 * Loads one note through the store's adapter (not through the store's optimistic memory, which can
 * lag behind a change made outside `create`/`update` — F5) and applies the environment guard.
 */
async function loadBoundNote(
  context: ToolContext,
  id: string,
  action: string,
  instance?: string,
): Promise<NoteLookup> {
  const note = await context.backend.get(id, instance);
  if (!note) {
    if (isFederated(context)) {
      throw new FederationError("not_found", `note ${id} not found`, instance === undefined ? undefined : { instance });
    }
    return { refusal: errorResponse(`note ${id} not found`) };
  }
  // The environment guard is a single-store rule; a federated read is labelled, not rewritten.
  if (!isFederated(context)) {
    const refusal = environmentRefusal(context, note, action);
    if (refusal) return { refusal };
  }
  return { note };
}

/* ------------------------------------------------------------------------------------------------
 * Persistence confirmation (F7)
 * ---------------------------------------------------------------------------------------------- */

/** Fields compared when a write is confirmed — every field of the model, nothing left out (F5/F6). */
const COMPARED_FIELDS = [
  "id",
  "schemaVersion",
  "createdAt",
  "updatedAt",
  "origin",
  "sessionRef",
  "type",
  "intent",
  "status",
  "body",
  "author",
  "authorType",
  "anchor",
  "context",
  "messages",
  "source",
  "environment",
  "ticketRef",
  "severity",
  "priority",
  "debug",
] as const;

/** Names of the fields in which two notes differ — the diagnostic text of a failed write. */
function noteDivergences(expected: Note, actual: Note): string[] {
  const left = canonicalNote(expected);
  const right = canonicalNote(actual);
  return COMPARED_FIELDS.filter(
    (field) => serializeCanonical(left[field]) !== serializeCanonical(right[field]),
  );
}

/**
 * Compares the set a write *should* have produced with the set that is actually persisted and
 * returns one issue per divergence (F5/F6/F7). Pure, so it is unit-tested without a process.
 */
export function compareNoteSets(expected: readonly Note[], persisted: readonly Note[]): string[] {
  const issues: string[] = [];
  const byId = new Map(persisted.map((note) => [note.id, note]));
  for (const note of expected) {
    const actual = byId.get(note.id);
    if (!actual) {
      issues.push(`note ${note.id} is missing from the persisted set`);
      continue;
    }
    const diverging = noteDivergences(note, actual);
    if (diverging.length > 0) {
      issues.push(`note ${note.id} was persisted differently (${diverging.join(", ")})`);
    }
  }
  const expectedIds = new Set(expected.map((note) => note.id));
  for (const note of persisted) {
    if (!expectedIds.has(note.id)) {
      issues.push(`note ${note.id} is still in the persisted set`);
    }
  }
  return issues;
}

/** The isError result of a write that never reached the medium, naming the underlying error. */
function notPersisted(context: ToolContext, action: string, reason: string): ToolResponse {
  return notPersistedResponse(context.persistence?.lastWriteError() ?? null, action, reason);
}

/**
 * Runs a mutation and turns a rejection into the "did not persist" answer (F7). A failing write
 * reaches the tool in one of two ways — the adapter rejects the mutation (file/http) or it keeps
 * the change in memory only (the `degrade` policy of the localStorage path) — and both must end in
 * the same, actionable answer instead of a bare I/O message or, worse, a reported success.
 */
async function attemptWrite<T>(
  context: ToolContext,
  action: string,
  mutate: () => Promise<T>,
): Promise<{ value: T } | { failure: ToolResponse }> {
  try {
    return { value: await mutate() };
  } catch (error) {
    // A federation refusal (mode_denied, read_only, unknown_instance, …) is not a persistence
    // failure and must keep its canonical code; the outer `callTool` maps it to `toMcpError`.
    if (error instanceof FederationError) throw error;
    return { failure: notPersisted(context, action, errorText(error)) };
  }
}

/**
 * Confirms a mutation really reached the backing medium (F7): the backend reloads the store from
 * the adapter and reads the persisted set back from the medium itself. Returns `null` when the
 * write is on disk, an isError response otherwise — a change that only lives in the adapter's
 * fallback memory is never reported as a success.
 */
async function confirmWrite(
  context: ToolContext,
  action: string,
  expected: readonly Note[],
): Promise<ToolResponse | null> {
  return context.backend.confirmWrite(expected, action);
}

/* ------------------------------------------------------------------------------------------------
 * Startup validation (F9)
 * ---------------------------------------------------------------------------------------------- */

/** The note entries of a stored blob (`{ version, notes }`) or of a bare note array. */
function storedNoteEntries(text: string): unknown[] {
  const parsed = JSON.parse(text) as unknown;
  if (Array.isArray(parsed)) {
    return parsed;
  }
  return isRecord(parsed) && Array.isArray(parsed.notes) ? parsed.notes : [];
}

/**
 * Validates a store file before the server starts serving (F9). Returns `null` when the file is a
 * valid note set — or `null` for `text === null`, the documented empty start — and the reason
 * otherwise, so that a corrupt file can never be served as "no notes": a client cannot tell those
 * two apart, and "my notes are gone" is the worst possible answer to a typo.
 *
 * The shape check reuses the adapter's own codec (FR-6.5); the field check reuses the shared note
 * schema (FR-15.3).
 */
export function validateStoredNoteSet(text: string | null): string | null {
  if (text === null) {
    return null;
  }
  try {
    parseNoteSet(text);
  } catch (error) {
    return error instanceof BluepencilValidationError ? error.issues.join("; ") : errorText(error);
  }
  const entries = storedNoteEntries(text);
  for (const [index, entry] of entries.entries()) {
    const issues = validateNote(entry);
    if (issues.length > 0) {
      return `notes[${index}]: ${issues.join("; ")}`;
    }
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * Tools
 * ---------------------------------------------------------------------------------------------- */

export async function callTool(
  context: ToolContext,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResponse> {
  const definition = TOOL_DEFINITIONS.find((tool) => tool.name === name);
  if (!definition) {
    return errorResponse(`unknown tool "${name}"`);
  }

  try {
    return await dispatchTool(context, name, args);
  } catch (error) {
    // Federation refusals are structured tool errors (`{error:{code,…}}`), never protocol errors.
    if (error instanceof FederationError) return toMcpError(error);
    throw error;
  }
}

async function dispatchTool(
  context: ToolContext,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  // F3: the environment binding is resolved where a tool actually needs it (filter, note guard,
  // create, inspect, Markdown header) — an aggregate backend has no single binding, and its tools
  // must not all fail on call.
  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    return errorResponse(`tool "${name}" is not implemented`);
  }
  return handler(context, args);
}

async function handleListNotes(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const built = toFilter(context, args);
  if ("issue" in built) {
    return errorResponse(built.issue);
  }
  const format = readEnumArgument(args.format, FORMATS, "format");
  if (format.issue) {
    return errorResponse(format.issue);
  }
  const includeDone = args.include_done === true;

  if (isFederated(context)) {
    const instanceArg = readInstanceArgument(args.instance);
    if (instanceArg.issue) return errorResponse(instanceArg.issue);
    const limitArg = readLimitArgument(args.limit);
    if (limitArg.issue) return errorResponse(limitArg.issue);

    const listed = await context.backend.list(built.filter, {
      ...(instanceArg.value === undefined ? {} : { instance: instanceArg.value }),
      ...(limitArg.value === undefined ? {} : { limit: limitArg.value }),
      ...(built.filter.environment === undefined
        ? {}
        : { environment: built.filter.environment }),
    });
    const ordered = includeDone ? listed.notes : excludeDone(listed.notes);

    // Every selected instance failed: an empty list must not look like "no notes" (T68).
    if (listed.instances.length > 0 && listed.instances.every((row) => !row.ok)) {
      return toMcpError(
        listed.errors[0] ??
          new FederationError("partial", "every selected instance failed"),
      );
    }

    const environment = built.filter.environment;
    if (format.value === "markdown") {
      const lines = ordered.map(
        (note) => `- [${(note as FederatedNote).instance}] ${summarize(note)}`,
      );
      return {
        content: [
          {
            type: "text",
            text: [
              `# ${context.appName} — ${ordered.length} note(s)` +
                (environment === undefined ? "" : ` [env: ${environment}]`),
              "",
              ...(lines.length > 0 ? lines : ["(no notes)"]),
            ].join("\n"),
          },
        ],
      };
    }
    return jsonResponse({
      instances: listed.instances,
      partial: listed.partial,
      truncated: listed.truncated,
      errors: listed.errors.map(errorJson),
      ...(environment === undefined ? {} : { environment }),
      count: ordered.length,
      notes: ordered.map((note) => noteForRead(context, note)),
    });
  }

  // Single store: the 0.8 path exactly — one binding, one envelope, one text.
  const environment = boundEnvironment(context);
  // One read path for every list: the shared filter (FR-15.3) including the session's
  // environment (FR-16.3) and the shared done-rule. The backend returns the shared review order
  // (M2/FR-16.7), so sorting a second time here would only duplicate that rule (F5).
  const { notes } = await context.backend.list(built.filter);
  const ordered = includeDone ? notes : excludeDone(notes);
  if (format.value === "markdown") {
    const lines = ordered.map((note) => `- ${summarize(note)}`);
    return {
      content: [
        {
          type: "text",
          text: [
            `# ${context.appName} — ${ordered.length} note(s) [env: ${environment}]`,
            "",
            ...(lines.length > 0 ? lines : ["(no notes)"]),
          ].join("\n"),
        },
      ],
    };
  }
  return jsonResponse({
    environment,
    app: context.appName,
    count: ordered.length,
    notes: ordered.map(canonicalNote),
  });
}

async function handleListInstances(
  context: ToolContext,
  _args: Record<string, unknown>,
): Promise<ToolResponse> {
  const rows = await context.backend.instances();
  return jsonResponse(rows.map(publicInstance));
}

async function handleGetNote(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  const lookup = await loadBoundNote(
    context,
    String(args.id ?? ""),
    "reading the note",
    instanceArg.value,
  );
  if ("refusal" in lookup) {
    return lookup.refusal;
  }
  return jsonResponse(noteForRead(context, lookup.note));
}

async function handleCreateNote(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const refusal = requireWrite(context);
  if (refusal) return refusal;
  const type = readEnumArgument(args.type, NOTE_TYPES, "type");
  if (type.issue) {
    return errorResponse(type.issue);
  }
  const intent = readEnumArgument(args.intent, NOTE_INTENTS, "intent");
  if (intent.issue) {
    return errorResponse(intent.issue);
  }
  const severity = readEnumArgument(args.severity, NOTE_SEVERITIES, "severity");
  if (severity.issue) {
    return errorResponse(severity.issue);
  }
  // FR-3.7: the value is checked here, the rule "only on a feature" is the model's — an agent
  // may pass it with any type, and the model silently omits it where it is meaningless.
  const priority = readEnumArgument(args.priority, NOTE_PRIORITIES, "priority");
  if (priority.issue) {
    return errorResponse(priority.issue);
  }
  // FR-16.1: an incoming origin is normalised at the boundary, never trusted verbatim. An
  // absent field stores `null` (createNote does that); an invalid one is refused before the
  // first write, so a bad argument cannot leave a half-created note behind.
  const given = readOriginArgument(args.origin);
  if ("issue" in given) {
    return errorResponse(given.issue);
  }
  const body = String(args.body ?? "").trim();
  if (body === "") {
    return errorResponse("body must not be empty");
  }
  const anchor: Anchor = {};
  if (typeof args.hook === "string" && args.hook) anchor.hook = args.hook;
  if (typeof args.selector === "string" && args.selector) anchor.selector = args.selector;
  if (typeof args.quote === "string" && args.quote) anchor.quote = args.quote;
  if (typeof args.route === "string" && args.route) anchor.route = args.route;
  if (!anchor.hook && !anchor.selector && !anchor.quote) {
    return errorResponse("an anchor needs at least one of hook, selector or quote");
  }
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  let origin = given.present ? given.origin : null;
  if (!given.present && args.origin_from !== undefined) {
    // The same lookup as every other read, so another environment's note is refused here as well.
    // A qualified id names its own instance, which may differ from the one the note is created in.
    const id = String(args.origin_from);
    const source = await loadBoundNote(
      context,
      id,
      "inheriting its origin",
      parseQualifiedId(id) === null ? instanceArg.value : undefined,
    );
    if ("refusal" in source) return source.refusal;
    // A federated read qualifies the anchor's copy with the instance; the new note takes the site.
    origin = placeOriginOf(source.note) ?? storedSiteOf(source.note.anchor.origin);
    if (origin === null) {
      return errorResponse(
        `note ${id} has no origin to take over; set origin, or origin: null for a note without a site`,
      );
    }
  }
  // Issue #135: the same canonical origin also travels inside the anchor, so MCP-created notes
  // answer the `?origin=` filter exactly like layer- and REST-created ones.
  if (origin !== null) anchor.origin = origin;
  const federated = isFederated(context);
  // A federated write is validated against the *target's* environment; the session must never
  // inject (or rewrite) an environment into the draft (NFR-18).
  const environment = federated ? undefined : boundEnvironment(context);
  const before = federated ? [] : (await context.backend.list({})).notes;
  const attempt = await attemptWrite(context, "create_note", () =>
    context.backend.create(
      {
        type: type.value ?? "text",
        body,
        anchor,
        intent: intent.value ?? "implement",
        ...(severity.value !== undefined ? { severity: severity.value } : {}),
        ...(priority.value !== undefined ? { priority: priority.value } : {}),
        author: agentAuthor(context),
        authorType: "agent",
        source: "agent",
        // The note is born in the target's environment, never in another one (FR-16.3).
        ...(environment === undefined ? {} : { environment }),
        origin,
        ...(typeof args.session === "string" ? { sessionRef: args.session } : {}),
        ...(typeof args.ticket_ref === "string" ? { ticketRef: args.ticket_ref } : {}),
      },
      federated ? instanceArg.value : undefined,
    ),
  );
  if ("failure" in attempt) return attempt.failure;
  const created = attempt.value;
  const failure = await confirmWrite(context, `create_note ${created.id}`, [...before, created]);
  if (failure) return failure;
  return jsonResponse({ created: noteForWrite(context, created) });
}

async function handleReply(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const refusal = requireWrite(context);
  if (refusal) return refusal;
  const id = String(args.id ?? "");
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  if (args.kind === "decision") {
    return errorResponse(
      "a decision must come from a human (PROTOCOL §6.1) — use kind=decision_request and let the human answer",
    );
  }
  const kind = readEnumArgument(args.kind, AGENT_MESSAGE_KINDS, "kind");
  if (kind.issue) {
    return errorResponse(kind.issue);
  }
  const text = String(args.text ?? "");
  if (text.trim() === "") {
    return errorResponse("text must not be empty");
  }
  const lookup = await loadBoundNote(context, id, "replying to the note", instanceArg.value);
  if ("refusal" in lookup) {
    return lookup.refusal;
  }
  const note = lookup.note;
  const messageKind: MessageKind = kind.value ?? "reply";
  // Every refusal comes before the first write: an answer that is not allowed must not append a
  // message either (PROTOCOL §4.5/§6.2/§6.3).
  if (messageKind !== "decision_request" && args.set_done === true) {
    if (note.intent === "feedback") {
      return errorResponse("intent=feedback notes are not set to done by an agent (PROTOCOL §4.5/§6.2)");
    }
    if (note.status === "needs_decision") {
      return errorResponse("refusing to mark a pending decision as done (PROTOCOL §6.3)");
    }
  }
  const before = isFederated(context) ? [] : (await context.backend.list({})).notes;
  const attempt = await attemptWrite(context, `reply to ${id}`, async () => {
    const message = createMessage({
      text,
      kind: messageKind,
      author: agentAuthor(context),
      authorType: "agent",
      now: nowIso(context),
    });
    let updated = await context.backend.addMessage(id, message, instanceArg.value);
    if (messageKind === "decision_request") {
      updated = await context.backend.update(id, { status: "needs_decision" }, instanceArg.value);
    } else if (args.set_done === true) {
      updated = await context.backend.update(id, { status: "done" }, instanceArg.value);
    }
    return updated;
  });
  if ("failure" in attempt) return attempt.failure;
  const updated = attempt.value;
  const expected = before.map((candidate) => (candidate.id === updated.id ? updated : candidate));
  const failure = await confirmWrite(context, `reply to ${id}`, expected);
  if (failure) return failure;
  return jsonResponse({ note: noteForWrite(context, updated) });
}

async function handleSetStatus(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const refusal = requireWrite(context);
  if (refusal) return refusal;
  const id = String(args.id ?? "");
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  const status = readEnumArgument(args.status, NOTE_STATUSES, "status");
  if (status.issue) {
    return errorResponse(status.issue);
  }
  const wanted: NoteStatus | undefined = status.value;
  if (wanted === undefined) {
    return errorResponse(`status must be one of ${NOTE_STATUSES.join(", ")}`);
  }
  const lookup = await loadBoundNote(context, id, "setting the status", instanceArg.value);
  if ("refusal" in lookup) {
    return lookup.refusal;
  }
  if (wanted === "done") {
    if (lookup.note.status === "needs_decision") {
      return errorResponse("refusing to mark a pending decision as done (PROTOCOL §6.3)");
    }
    if (lookup.note.intent === "feedback") {
      return errorResponse("intent=feedback notes are decided by the human (PROTOCOL §6.2)");
    }
  }
  const before = isFederated(context) ? [] : (await context.backend.list({})).notes;
  const attempt = await attemptWrite(context, `set_status on ${id}`, () =>
    context.backend.update(id, { status: wanted }, instanceArg.value),
  );
  if ("failure" in attempt) return attempt.failure;
  const updated = attempt.value;
  const expected = before.map((candidate) => (candidate.id === updated.id ? updated : candidate));
  const failure = await confirmWrite(context, `set_status on ${id}`, expected);
  if (failure) return failure;
  return jsonResponse({ note: noteForWrite(context, updated) });
}

async function handleSetIntent(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const refusal = requireWrite(context);
  if (refusal) return refusal;
  const id = String(args.id ?? "");
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  const intent = readEnumArgument(args.intent, NOTE_INTENTS, "intent");
  if (intent.issue) {
    return errorResponse(intent.issue);
  }
  const wanted: NoteIntent | undefined = intent.value;
  if (wanted === undefined) {
    return errorResponse(`intent must be one of ${NOTE_INTENTS.join(", ")}`);
  }
  const lookup = await loadBoundNote(context, id, "changing the intent", instanceArg.value);
  if ("refusal" in lookup) {
    return lookup.refusal;
  }
  const before = isFederated(context) ? [] : (await context.backend.list({})).notes;
  const attempt = await attemptWrite(context, `set_intent on ${id}`, () =>
    context.backend.update(id, { intent: wanted }, instanceArg.value),
  );
  if ("failure" in attempt) return attempt.failure;
  const updated = attempt.value;
  const expected = before.map((candidate) => (candidate.id === updated.id ? updated : candidate));
  const failure = await confirmWrite(context, `set_intent on ${id}`, expected);
  if (failure) return failure;
  return jsonResponse({ note: noteForWrite(context, updated) });
}

async function handleExportBundle(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const format = readEnumArgument(args.format, FORMATS, "format");
  if (format.issue) {
    return errorResponse(format.issue);
  }
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  // A single-store backend ignores the instance; a federator refuses the aggregate (NFR-18).
  return context.backend.exportBundle(
    isFederated(context) ? (instanceArg.value ?? "") : "self",
    {
      format: format.value === "json" ? "json" : "markdown",
      includeDone: args.include_done !== false,
    },
  );
}

async function handleInspectBundle(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const parsed = parseBundleInput(args.bundle);
  if (typeof parsed === "string") {
    return errorResponse(parsed);
  }
  // A federated session has no target environment to compare against; the summary is still
  // useful and remains purely informational.
  return jsonResponse(
    isFederated(context) ? inspectBundle(parsed) : summaryWithEnvironment(parsed, boundEnvironment(context)),
  );
}

async function handleImportBundle(
  context: ToolContext,
  args: Record<string, unknown>,
): Promise<ToolResponse> {
  const refusal = requireWrite(context);
  if (refusal) return refusal;

  // F12b: a bogus enum value must never be echoed back and treated as the default. Both values
  // are validated before the bundle is even looked at, so a bad call names the allowed set
  // instead of failing for an unrelated reason.
  const mode = readEnumArgument(args.mode, MERGE_MODES, "mode");
  if (mode.issue) {
    return errorResponse(mode.issue);
  }
  const onConflict = readEnumArgument(args.on_conflict, CONFLICT_POLICIES, "on_conflict");
  if (onConflict.issue) {
    return errorResponse(onConflict.issue);
  }
  const policy =
    onConflict.value === "keep-incoming" || onConflict.value === "keep-existing"
      ? onConflict.value
      : undefined;
  const instanceArg = readInstanceArgument(args.instance);
  if (instanceArg.issue) return errorResponse(instanceArg.issue);
  const origin = readOriginArgument(args.origin);
  if ("issue" in origin) return errorResponse(origin.issue);
  if (isFederated(context) && args.allow_env_mismatch === true) {
    // Never forwarded in federation mode, and rejected before any request (NFR-18).
    throw new FederationError(
      "invalid_argument",
      "allow_env_mismatch is not available in federation mode (NFR-18)",
    );
  }
  let bundle: unknown = args.bundle;
  if (origin.present && origin.origin !== null) {
    // Applied before the merge and not by the backend, so an older federated peer needs no support.
    const parsed = parseBundleInput(bundle);
    if (typeof parsed === "string") return errorResponse(parsed);
    const assigned = assignOriginToNotes(parsed.notes, { origin: origin.origin });
    if (!assigned.ok) return errorResponse(assigned.message);
    bundle = { ...parsed, notes: assigned.notes };
  }
  return context.backend.importBundle(
    bundle,
    {
      mode: mode.value ?? "merge",
      dryRun: args.dry_run !== false,
      ...(policy !== undefined ? { onConflict: policy } : {}),
      // In federation mode this is always false (rejected above); single-store keeps 0.8.
      allowEnvMismatch: isFederated(context) ? false : args.allow_env_mismatch === true,
    },
    isFederated(context) ? (instanceArg.value ?? "") : "self",
  );
}

function summaryWithEnvironment(
  bundle: ReturnType<typeof parseBundle>,
  environment: Environment,
): BundleSummary & { targetEnvironment: string; environmentMatches: boolean } {
  const summary = inspectBundle(bundle);
  return {
    ...summary,
    targetEnvironment: environment,
    environmentMatches: bundle.environment === environment,
  };
}

export function parseBundleInput(input: unknown): ReturnType<typeof parseBundle> | string {
  try {
    if (typeof input === "string") {
      return parseBundle(input);
    }
    if (input && typeof input === "object") {
      return parseBundle(JSON.stringify(input));
    }
    return "bundle must be a JSON string or an object";
  } catch (error) {
    if (error instanceof BluepencilValidationError) {
      return error.issues.join("; ");
    }
    return errorText(error);
  }
}

/** Resources are read without tools so a host can fetch them directly (FR-16.5). */
export async function readResource(
  context: ToolContext,
  uri: string,
): Promise<{ uri: string; mimeType: string; text: string } | null> {
  // Resources obey the same environment binding as the tools (FR-16.3): a resource must never be
  // the side door that hands a host another environment's notes.
  return context.backend.readResource(uri);
}

export function listResources(): Array<{ uri: string; name: string; mimeType: string }> {
  return [
    { uri: "bluepencil://notes", name: "Review notes (Markdown)", mimeType: "text/markdown" },
    { uri: "bluepencil://notes.json", name: "Review notes (JSON)", mimeType: "application/json" },
    { uri: "bluepencil://bundle", name: "Portable bundle", mimeType: "application/json" },
  ];
}

export function listPrompts(): Array<{ name: string; description: string }> {
  return [
    {
      name: "work-off-open-notes",
      description: "Work list of implementable notes, with the exception sections first (PROTOCOL §7).",
    },
    {
      name: "summarise-decisions",
      description: "Summarise every note that waits for a human decision, with the recommendation.",
    },
  ];
}

export function getPrompt(name: string): ToolResponse {
  switch (name) {
    case "work-off-open-notes":
      return {
        content: [
          {
            type: "text",
            text: [
              "Read the resource bluepencil://notes first.",
              "1. Read the sections '⚠ open decisions' and '💬 feedback only' before anything else — they constrain the rest.",
              "2. Implement only notes with intent=implement and status=open.",
              "3. For every note you implemented: reply in that note's thread (kind=reply: what changed, where, deviations) and set status=done.",
              "4. For intent=feedback notes: answer with kind=feedback and change nothing, leave the status alone.",
              "5. If something is unclear: kind=decision_request with lettered options and a recommendation, status=needs_decision, then stop and wait.",
              "6. Never invent a human decision and never mark a pending decision as done.",
              "7. When you create a note, set origin to the site it is about, or origin_from to the note it follows from.",
            ].join("\n"),
          },
        ],
      };
    case "summarise-decisions":
      return {
        content: [
          {
            type: "text",
            text: "Call list_notes with status=needs_decision, then list every note with its id, body, options and recommendation in one table. Do not decide for the human.",
          },
        ],
      };
    default:
      return errorResponse(`unknown prompt "${name}"`);
  }
}

export { createBundle, canonicalBundle };

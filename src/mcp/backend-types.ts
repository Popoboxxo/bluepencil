/**
 * Transport-neutral backend contract of the MCP layer.
 *
 * Extracted from `src/mcp/backend.ts` into a types-only module so `src/mcp/tools.ts` can name
 * `McpBackend` without importing the backend implementation (breaks the static type cycle between
 * tools and backend). `src/mcp/backend.ts` and `src/mcp/tools.ts` re-export the moved names.
 */
import type {
  Environment,
  Message,
  Note,
  NoteDraft,
  NoteFilter,
  NotePatch,
  Session,
} from "../core/model";
import type { MergeMode } from "../data/merge";
import type { InstanceStatus } from "../federation/aggregate";
import type { FederationError } from "../federation/errors";
import type { ToolResponse } from "./tool-response";

export type { FederationError, InstanceStatus };

export interface McpPersistence {
  /** Replaces the persisted set with exactly these notes (canonical form, NFR-17). */
  replaceAll(notes: readonly Note[]): Promise<void>;
  /** Reads the set back from the backing medium; throws when it is unreadable. */
  readPersisted(): Promise<Note[]>;
  /** The underlying I/O error of the last failed write, or `null` after a successful one (F7). */
  lastWriteError(): unknown;
}

export type BackendKind = "store" | "federation";
export type BackendScope = "single" | "aggregate";

export interface ListOptions {
  instance?: string;
  limit?: number;
  environment?: Environment;
}

/** Re-exported so callers of the backend contract do not import the federation layer directly. */
export interface BackendList {
  notes: Note[];
  instances: InstanceStatus[];
  partial: boolean;
  truncated: boolean;
  errors: FederationError[];
}

export interface ImportOptions {
  mode: MergeMode;
  dryRun: boolean;
  onConflict?: "fail" | "keep-incoming" | "keep-existing";
  /** Rejected by the federation backend (PR 4); the store backend keeps the 0.8 behaviour. */
  allowEnvMismatch?: boolean;
}

export interface McpBackend {
  readonly kind: BackendKind;
  readonly scope: BackendScope;
  readonly appName: string;
  /** Only set for `scope: "single"` — an aggregate has no single environment binding. */
  readonly environment?: Environment;
  /**
   * Identity recorded on agent writes and exports (FR-16.4). `initialize` may change it after the
   * backend was built, so it is mutable and part of the contract — a federation backend must not
   * silently lose the name (F1).
   */
  clientName: string;
  /**
   * Notes in the shared review order (FR-4.6/M2) — the tool layer relies on this and never sorts a
   * second time (F5).
   */
  list(filter: NoteFilter, options?: ListOptions): Promise<BackendList>;
  get(id: string, instance?: string): Promise<Note | undefined>;
  create(draft: NoteDraft, instance?: string): Promise<Note>;
  update(id: string, patch: NotePatch, instance?: string): Promise<Note>;
  addMessage(id: string, message: Message, instance?: string): Promise<Note>;
  remove(id: string, instance?: string): Promise<void>;
  bulkRemove(filter: NoteFilter, instance?: string): Promise<{ removed: number }>;
  sessions(instance?: string): Promise<Session[]>;
  instances(): Promise<InstanceStatus[]>;
  exportBundle(
    instance: string,
    options: { format: "json" | "markdown"; includeDone: boolean },
  ): Promise<ToolResponse>;
  importBundle(bundle: unknown, options: ImportOptions, instance: string): Promise<ToolResponse>;
  resources(): Array<{ uri: string; name: string; mimeType: string }>;
  readResource(uri: string): Promise<{ uri: string; mimeType: string; text: string } | null>;
  confirmWrite(expected: readonly Note[], action: string): Promise<ToolResponse | null>;
  close(): Promise<void>;
}

/** Options of the store backend — the 0.8 session shape, unchanged in meaning (FR-16.2/16.3). */
export interface StoreBackendOptions {
  allowWrite: boolean;
  environment: Environment;
  appName: string;
  persistence: McpPersistence;
  clientName: string;
  sessionId: string;
  now?: () => string;
}

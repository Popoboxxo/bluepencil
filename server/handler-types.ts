/**
 * Shared request/response types of the pure hub handler.
 *
 * Extracted from `server/handler.ts` so `server/admin.ts`, `server/cors.ts` and
 * `server/viewer.ts` can name the handler contract without importing the handler itself
 * (this removes the static `handler <-> viewer/admin/cors` import cycle). `server/handler.ts`
 * re-exports every name, so existing imports keep working.
 */
import type { Environment, Note } from "../src/core/model";
import type { OidcVerifier } from "./oidc";
import type { PresenceTracker } from "./presence";
import type { ViewerOptions } from "./viewer-types";

/**
 * Stable error codes of the hub. The wire format is always
 * `{ "error": { "code": "<one of these>", "message": "<one line>" } }`.
 */
export const ERROR_CODES = [
  "invalid_json",
  "invalid_payload",
  // A create/filter value that is not a canonical http(s) origin (or `null`/empty for "unassigned").
  // It is not folded into `invalid_payload`: a client has to tell "the note body is wrong" from "the
  // site origin is not usable", exactly like `environment_mismatch` names its own rule (FR-2.2).
  "invalid_origin",
  "invalid_query",
  "environment_mismatch",
  "duplicate_id",
  "confirm_required",
  "not_found",
  "method_not_allowed",
  // A request that reached a loopback-bound hub under a name that is not loopback (SEC-02). Its own
  // code rather than a plain 403: "you asked the wrong host" is neither "this hub refuses writes"
  // nor "your credential is insufficient", and a client has to be able to tell them apart.
  "host_not_allowed",
  "read_only",
  // Authentication is refused before routing, so it is answered with a code of its own rather than
  // being folded into a 403 that also means "this hub does not accept writes" (#36).
  "unauthorized",
  // A token that is expired and a token that was revoked are the same status and opposite advice: an
  // expired one should be replaced, a revoked one must not be. A client that cannot tell them apart
  // either mints tokens forever for a device that was deliberately cut off, or gives up on a token
  // that was merely old (#36, phase 2).
  "token_expired",
  "token_revoked",
  // A valid token that does not carry the scope this request needs. 403, not 401: re-authenticating
  // will not help, because the credential is good and the permission is missing.
  "insufficient_scope",
  "unsupported_media_type",
  "payload_too_large",
  // No longer produced by this handler (SEC-09 folds every 500 into `internal_error` so that a
  // response cannot fingerprint the medium). Kept in the union: it is part of the exported code
  // vocabulary a host may still answer with, and removing it would be a type-level breaking change.
  "store_write_failed",
  "internal_error",
  // The optional admin surface's own refusals (server/admin.ts): a registry that cannot be read, a
  // peer that exhausted its secret-check budget, a hub with no signing key, and a host that wired no
  // revocation.
  "registry_unreadable",
  "too_many_attempts",
  "no_signing_key",
  "revocation_unavailable",
  // The app list was replaced since the caller read it (server/admin.ts, FR-6.40).
  "stale_revision",
] as const;

export type ServerErrorCode = (typeof ERROR_CODES)[number];

/** One HTTP request, already read off the socket (the handler never touches a stream). */
export interface ServerRequest {
  method: string;
  /** Request target: path and query, e.g. `/api/v1/bluepencil/notes?route=/cart`. */
  url: string;
  /** Header names are matched case-insensitively. */
  headers?: Record<string, string | string[] | undefined>;
  /** Raw request body text; empty when the request has none. */
  body?: string;
  /**
   * Peer address, filled by the `node:http` glue. The pure handler never reads a socket; it only
   * passes this to injected policies (the admin throttle) that key their state by origin.
   */
  remote?: string;
  /**
   * Device name of a token the verifier accepted, set by `authorize()`. A verified identity, unlike
   * the `x-bluepencil-actor` header, which is the caller's own unverified statement.
   */
  authDevice?: string;
}

/** One HTTP response; `headers` are already complete, `body` is the exact bytes to send. */
export interface ServerResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface NoteStoreState {
  notes: Note[];
}

/** The credential kinds with a budget of their own (SEC-03/SEC-07, contract D §3.4). */
export type ThrottleKind = "admin" | "secret" | "token";

/** One brute-force budget: how many failed checks a peer may make inside one window. */
export interface ThrottleBudget {
  kind: ThrottleKind;
  /** Failed checks per peer per window before the answer is `429`. */
  maxFailures: number;
  /** Length of the window in milliseconds; also the `Retry-After` the 429 names. */
  windowMs: number;
}

/**
 * The one budget table for every secret comparison the hub makes (G2): the admin secret on
 * `/admin/*` **and** on `/notes*`, the client shared secret, and signed tokens. Three kinds, three
 * separate counters per peer — exhausting one never locks another (SEC-07), because a signed token
 * and a shared secret are different credentials and an attacker who burned one budget has not
 * thereby proven anything about the other.
 *
 * They are equal today on purpose: five minutes is the window the admin surface has documented
 * since FR-6.16, and there is no measurement that says the client secret deserves a different one.
 * The table is the seam that makes per-kind tuning a value change rather than a code change.
 */
export const THROTTLE_BUDGETS: Record<ThrottleKind, ThrottleBudget> = {
  admin: { kind: "admin", maxFailures: 10, windowMs: 5 * 60 * 1000 },
  secret: { kind: "secret", maxFailures: 10, windowMs: 5 * 60 * 1000 },
  token: { kind: "token", maxFailures: 10, windowMs: 5 * 60 * 1000 },
};

/**
 * The brute-force brake for *every* secret comparison, injected so the handler stays free of Node
 * APIs (SEC-03, SEC-07).
 *
 * The throttle is injected and the pure handler has no clock of its own; the glue owns the clock
 * and the storage, and the gates only ask "may this peer try again?" and report what happened. Each
 * call names the credential kind; a caller that omits it means the admin surface's own budget
 * (`server/admin.ts`), which keeps the interface backward compatible with a host that wired one
 * policy before the budgets existed.
 *
 * Keeping it a narrow interface also means a host that runs the handler in its own backend can plug
 * in its own policy (or none) without this module knowing. The registry I/O the admin surface needs
 * lives in `server/admin.ts`, not here.
 */
export interface AdminThrottle {
  /** True when this peer may attempt a check of this credential kind now. */
  allow(remote: string | undefined, kind?: ThrottleKind): boolean;
  /** Records a failed check of this credential kind for this peer. */
  failure(remote: string | undefined, kind?: ThrottleKind): void;
  /** Clears this peer's failures of this credential kind after a successful check. */
  success(remote: string | undefined, kind?: ThrottleKind): void;
}

/**
 * Which listener answered this request (spec §2.1, D3).
 *
 * `startHub()` binds two listeners from one `baseContext` and marks only the viewer one; everything
 * else — an embedded host, a pure unit test, the 0.13.0 single-listener hub — is the hub. The
 * surface is the one security switch of 0.14.0: `authorize()` and the two path refusals branch on
 * it, and nothing else does.
 */
export type HubSurface = "hub" | "viewer";

/**
 * The surface this context belongs to. Total and stateless: only the literal `"viewer"` selects the
 * viewer, so a missing (0.13.0) or unexpected value can never fall into a third, ungated state.
 */
export function surfaceOf(context: HandlerContext): HubSurface {
  return context.surface === "viewer" ? "viewer" : "hub";
}

/** Everything the pure handler needs: the set, the deployment settings and the persist hook. */
export interface HandlerContext {
  store: NoteStoreState;
  /** Base path (normalised by `normalizeBase`), e.g. `/api/v1/bluepencil`. */
  base: string;
  /** The one environment this hub serves (NFR-18). */
  environment: Environment;
  /** `--read-only`: every non-GET request is refused with 403. */
  readOnly?: boolean;
  /**
   * Shared secret every request must present in `x-bluepencil-auth` (#36, phase 1).
   *
   * A browser extension cannot hold a secret the way a server-side client can, but the extension is
   * not the thing being protected here — the *store* is. On a laptop the secret stops a stray page
   * or a second tool from writing to it; on a shared deployment it is the whole access control. That
   * is the smallest thing that works, and it composes with the signed token in phase 2: both are
   * checked here, so the stronger one can be added without touching the routes.
   *
   * Unset means no authentication, which is the correct default for a hub bound to loopback —
   * an unauthenticated local store is the same trust boundary as the file it writes to.
   */
  authSecret?: string;
  /**
   * Verifies signed per-device tokens presented as `Authorization: Bearer …` (#36, phase 2).
   *
   * Set this *instead of* `authSecret` when devices are individually revocable — the two are
   * alternatives, not layers. A hub with an issuer hands out short-lived signed tokens and
   * drops one device by recording its `jti`; a hub with only a secret has every client holding
   * the same string, so withdrawing it means rotating it everywhere at once. What the issuer returns
   * is deliberately just a verdict: the handler does not need to know the format, only whether this
   * request may proceed and under which scope, so the token format can change without touching a
   * route.
   */
  verifyToken?: TokenVerifier;
  /**
   * Verifies RS256 OIDC bearer tokens issued by an external provider (Zitadel, Keycloak, …).
   *
   * A second, deliberately separate client credential: device tokens are HMAC-signed by this hub
   * and are the agent/MCP credential; OIDC tokens are signed by the identity provider and carry
   * the human user's roles. Both may be configured on one hub, and a failed device-token check
   * falls through to OIDC rather than refusing a valid user token.
   *
   * Injected as a synchronous verdict because the pure handler performs no I/O; the glue builds
   * the verifier (and refreshes its JWKS cache) before the first request.
   */
  oidc?: OidcVerifier;
  /**
   * Scope a presented token must carry, as a function of the request.
   *
   * A function rather than a fixed value because the required scope is not a property of the
   * deployment but of the request: `GET` needs `read`, every mutation needs `write`. `write` implies
   * `read` on the token side, so a write-scoped device reads and writes with one token. `apps` is a
   * separate capability for app registration (never implied by read/write).
   */
  requiredScope?: (request: { method: string; url?: string }) => "read" | "write" | "apps";
  /**
   * Token ids that must be refused even though their signature is valid (#36, phase 2).
   *
   * This is the property the shared secret could not offer. A default of "nothing revoked" is the
   * right one: an empty list is a working deployment, not a broken one.
   */
  revokedTokens?: ReadonlySet<string>;
  /**
   * Which listener this context belongs to (spec §2.1). Set by `startHub` on the viewer listener;
   * absent — an embedded host, a unit test, the 0.13.0 single-listener hub — means the hub.
   */
  surface?: HubSurface;
  /**
   * The admin surface's own credential (`--admin-secret`); absent means this hub has no admin
   * surface at all — the routes answer 404 rather than a guarded page.
   */
  adminSecret?: string;
  /**
   * The viewer (`--viewer`): serve a website from this origin with the layer injected, plus the
   * bookmarklet artifact. Absent means the routes do not exist — the same "off unless configured"
   * rule as the admin surface, because a proxy that can be forgotten into existence is an SSRF door.
   */
  viewer?: ViewerOptions;
  /**
   * The token issuer, so the admin surface can mint per-device tokens; present only when the hub
   * runs with `--token-key`.
   */
  tokenIssuer?: {
    issue(input: {
      device: string;
      scope: readonly ("read" | "write" | "apps")[];
      ttlSeconds?: number;
    }): { token: string; claims: { jti: string; device: string; scope: readonly string[]; exp: string } };
  };
  /** Default lifetime of newly issued tokens (`--token-ttl`), for the admin page's status. */
  tokenTtlSeconds?: number;
  /** Where the device registry is kept (next to the store). */
  devicesPath?: string;
  /** Where the hub app list is kept (next to the store); set on the hub surface only. */
  appsPath?: string;
  /** Where the revocation list is read from at startup (`--revoked-tokens`). */
  revocationPath?: string;
  /**
   * Revokes a token for the running process: the live set grows and, when a revocation file is
   * configured, the file catches up. The result says whether the revocation survives a restart —
   * a memory-only revocation is a speed bump, and the admin answer must not pretend otherwise.
   */
  revokeToken?: (jti: string) => { durable: boolean; error?: string };
  /**
   * Brute-force brake for the admin surface's secret checks (`server/hub.ts` injects one). Absent
   * means no throttling — the pure handler has no clock of its own.
   */
  adminThrottle?: AdminThrottle;
  /**
   * Last-seen stamps per accepted client credential kind (`server/presence.ts`), stamped by
   * `authorize()` and reported by `/admin/status`.
   *
   * The hub deliberately has no client registry: a reader that never writes leaves no trace. The two
   * stamps are the one honest signal it *does* have — they say when a signed token or the shared
   * secret was last accepted, not who presented it. Injected here so tests can pin the clock; when
   * absent, `presenceOf()` keeps one tracker per context object (memory only, never persisted).
   */
  presence?: PresenceTracker;
  /** `--allow-env-mismatch`: a foreign-environment write is promoted instead of refused (FR-14.8). */
  allowEnvMismatch?: boolean;
  /** `--cors <origin|*>`: the allowed origin; unset means no CORS headers at all. */
  cors?: string;
  /** Version reported by `/health`; defaults to `SERVER_VERSION`. */
  version?: string;
  /** App name stamped into bundles / the Markdown mirror, and reported as `/config.app` (FR-6.15). */
  appName?: string;
  /**
   * `true` when this process aggregates a registry (FR-6.15/FR-16.14). Reported by `/config`;
   * `/notes` stays the local single-environment contract regardless (FR-16.3/T22, T54).
   */
  federates?: boolean;
  /** Value of the bundle's `exportedBy` field. */
  exportedBy?: string;
  /**
   * How the hub calls itself (`--name`; `server/index.ts` defaults it to the machine's hostname).
   * Reported by `GET {base}/config` so a client can offer a readable entry instead of an address —
   * and so a container id (`c9da11460bfc`) can be replaced by a name a human recognises.
   */
  hubName?: string;
  /**
   * The address the process is *actually* listening on, filled in after `listen()` (FR-6.10).
   *
   * Read from the socket rather than from `--host`, because those differ: `--host localhost` may
   * bind `::1`, and `0.0.0.0` is the address a client needs to know about. The point of the field is
   * that a status display can say "this machine only" or "reachable from the network" and be right.
   */
  bind?: { host: string; port: number };
  /**
   * Extra names a loopback-bound hub answers to (SEC-02), besides `localhost`, `127.0.0.0/8` and
   * `[::1]`.
   *
   * A hub on this machine is often reached through a name that is not spelled "loopback" — a
   * hosts-file entry, a lab DNS name, the machine's own name. Those names cannot be guessed from the
   * bind address, so they are configured here; the Host gate accepts exactly this list and nothing
   * else. A name may be written with or without a port; the port is ignored on both sides.
   *
   * The CLI contract (0.12.0) names no flag for this yet, so a hub started by `server/index.ts`
   * accepts the loopback spellings only — the field exists for a host that embeds the handler.
   */
  hostAliases?: readonly string[];
  /** Injectable clock, so tests are deterministic (NFR-17). */
  now?: () => string;
  /**
   * Persists the current store state — called once per accepted mutation, *after* the state was
   * changed. A throwing persist rolls the mutation back and answers 500 (`internal_error` with a
   * fixed message; SEC-09), so the in-memory set never claims more than the medium holds.
   *
   * The optional `event` says *what* the mutation was, so a journal (FR-18) can record an audit
   * trail without guessing from a state diff.
   */
  persist?: (state: NoteStoreState, event?: MutationEvent) => void;
}

/** What a mutation was about — the hub's journal records this, the note set is the payload. */
export interface MutationEvent {
  op: "create" | "update" | "message" | "bulk-delete";
  /** The note the mutation was about; unset for a filtered bulk delete. */
  noteId?: string;
  /** How many notes a bulk delete removed. */
  removed?: number;
  /**
   * Who asked for the change — `X-Bluepencil-Actor`, or the `author` of the payload when the
   * request carries none (FR-18). The journal records it verbatim; without it an audit trail can
   * say *what* changed but never *who* did it.
   */
  actor?: string;
}

/**
 * What the handler needs to know about a presented token — and nothing more.
 *
 * Deliberately narrower than `server/tokens.ts`'s own verdict: the handler asks "may this request
 * proceed, and may it write", never "what format was this". That keeps the token format a detail of
 * one module, so a future non-HMAC scheme does not ripple into every route.
 */
export type TokenVerifier = (
  token: string,
  required: "read" | "write" | "apps",
  revoked: ReadonlySet<string>,
) =>
  | { readonly ok: true; readonly device?: string }
  | { readonly ok: false; readonly reason: "expired" | "revoked" | "insufficient-scope" | "other" };

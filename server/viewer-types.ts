/**
 * Viewer option and session types.
 *
 * Extracted from `server/viewer.ts` so `server/handler-types.ts` can reference `ViewerOptions`
 * without importing the viewer implementation (breaks the static handler <-> viewer cycle).
 * `server/viewer.ts` re-exports all three types.
 */
/** What the hub needs to run the viewer; absent means the door does not exist. */
export interface ViewerOptions {
  /** Directory holding the built layer bundles (`dist/`). */
  assetsDir: string;
  /** Hosts the viewer may fetch: `example.com` or `*.example.com`. */
  allow: readonly string[];
  /** Session lifetime in seconds. */
  ttlSeconds: number;
  /**
   * Public origin of the viewer listener, e.g. `https://view.example.com`. No path, query or
   * fragment. Resolved by `startHub()` **before the first served request**; the cookie's `Secure`
   * flag and every absolute link derive from it.
   */
  origin?: string;
  /**
   * @deprecated Input alias from 0.13.0. `resolveOptions()` normalises it onto `origin`; `origin`
   * wins when both are set.
   */
  publicBaseUrl?: string;
  /**
   * The hub's **bind** origin (`http://<bind address>:<port>`), used only for the launcher hint in
   * the session-refusal message. Never a secret and never the public hub origin: `startHub()` sets
   * it only when the hub bind is loopback.
   */
  hubOrigin?: string;
  /** Live sessions, in memory — a restart ends every viewer session. */
  sessions: ViewerSessions;
  /**
   * One-time launcher tickets, in memory. `resolveOptions()` creates this exactly once; the field is
   * optional here only so embedded hosts and the pre-viewer build keep compiling.
   */
  tickets?: ViewerTickets;
  /** Extra host names for the host gate (derived from `--viewer-origin`). */
  hostAliases?: readonly string[];
}

/** Sessions are a plain in-memory map: no persistence, so a restart is also a revocation. */
export interface ViewerSessions {
  mint(): { token: string; expiresAt: number };
  verify(token: string | undefined): boolean;
  /** Number of live sessions — the admin status line reports it. */
  size(): number;
}

/**
 * One-time launcher tickets: 24 random bytes as 48 hex characters, short-lived, single-use, memory
 * only. The operator's admin secret is exchanged for one of these on the hub origin, so the secret
 * never travels to the viewer origin in a URL the viewer can read.
 */
export interface ViewerTickets {
  mint(): { ticket: string; expiresAt: number };
  /** Atomically true only on the first call for a valid, unexpired ticket. */
  consume(ticket: string | undefined): boolean;
  /** Live tickets, after pruning the expired ones. */
  size(): number;
}

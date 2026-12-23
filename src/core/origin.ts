/**
 * Origin normalisation and parsing (FR-2.2, G5) — the one implementation every surface shares.
 *
 * A note carries the origin it was taken on (`NoteOrigin` in `model.ts`). Origins arrive from
 * browsers, bundles, the hub, the CLI and MCP, so they have to look identical everywhere: the
 * storage key, the bundle, the filter and the comparison all read the canonical form produced
 * here. There is deliberately no second normaliser (FR-15.3).
 *
 * The rules follow the URL Standard via the built-in `URL`:
 *  - only `http:`/`https:` (plus `blob:` whose inner URL is http(s));
 *  - scheme and host are lowercased, IDN labels become punycode;
 *  - the default port (80 for http, 443 for https) is elided, any other port stays;
 *  - userinfo, path, query and fragment are dropped;
 *  - an origin longer than 512 characters is refused.
 *
 * Everything that is not a usable origin maps to `null` — this module is total and never throws
 * (a page on `file:` is "unassigned", not a crash). Callers that must tell "invalid" from
 * "unassigned" apart use `parseOriginInput`, which is the strict variant for hub/MCP boundaries.
 *
 * This module is a leaf: it owns the `NoteOrigin` alias and imports nothing from `model.ts`
 * (model imports the runtime `normaliseOrigin` from here), so the edge stays one-way.
 */

/**
 * Origin a note was taken on (FR-2.2): a canonical `http(s)` origin, or `null` for "unassigned"
 * (agent, CLI, import, opaque page). The canonical form is produced by `normaliseOrigin` below;
 * `model.ts` re-exports the alias for every surface that builds on the note shape.
 */
export type NoteOrigin = string | null;

/** Longest origin we accept — protects storage keys and logs from absurd input. */
const MAX_ORIGIN_LENGTH = 512;

/** Schemes that have a real, comparable origin. */
const HTTP_PROTOCOLS = ["http:", "https:"];

/** Parse a string as a URL; `null` for anything the URL Standard refuses. */
function toUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isHttpProtocol(protocol: string): boolean {
  return HTTP_PROTOCOLS.includes(protocol);
}

/** Canonical origin of an already-parsed http(s) URL, or `null` when it has none. */
function httpOriginOf(url: URL): NoteOrigin {
  const origin = url.origin;
  if (origin === "null" || origin.length === 0 || origin.length > MAX_ORIGIN_LENGTH) {
    return null;
  }
  return origin;
}

/**
 * Normalise any value to a canonical origin or `null` (FR-2.2).
 *
 * Total by contract: non-strings, opaque schemes, unparseable input and over-long strings all
 * become `null` instead of throwing. A `blob:` URL is reduced to the origin of its inner URL,
 * but only when that inner URL is http(s) — `blob:null/…` and nested blob URLs stay `null`.
 */
export function normaliseOrigin(value: unknown): NoteOrigin {
  if (typeof value !== "string") {
    return null;
  }
  // Check the raw length first: a >512-character input is refused even if it would parse.
  if (value.length > MAX_ORIGIN_LENGTH) {
    return null;
  }
  const url = toUrl(value);
  if (url === null) {
    return null;
  }
  if (isHttpProtocol(url.protocol)) {
    return httpOriginOf(url);
  }
  if (url.protocol === "blob:") {
    const inner = toUrl(url.pathname);
    if (inner === null || !isHttpProtocol(inner.protocol)) {
      return null;
    }
    return httpOriginOf(inner);
  }
  return null;
}

/** Strict result of `parseOriginInput`: either a canonical origin or a named refusal. */
export type OriginInput =
  | { ok: true; origin: NoteOrigin }
  | { ok: false; code: "invalid_origin" };

/**
 * What every surface says when `parseOriginInput` refuses. It does not repeat the value: a pasted URL
 * can carry a password or a token, and the refusal ends up in logs and agent transcripts.
 */
export const INVALID_ORIGIN_MESSAGE =
  "an origin is scheme, host and port only, like http://localhost:3000 — " +
  "no path, query, fragment or credentials (invalid_origin)";

/** Does the URL carry more than an origin? A bare trailing slash is the empty path, not a path. */
function exceedsOrigin(url: URL): boolean {
  return (
    !isHttpProtocol(url.protocol) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  );
}

/**
 * Strict parser for the hub, MCP and CLI boundary (G5, RVW-08): tell "unassigned" from "invalid".
 *
 * `undefined`, `null`, `""` and the literal `"null"` mean "no origin" and succeed with `null`. An
 * http(s) origin succeeds in canonical form, whatever its case, default port or trailing slash. Every
 * other value is `invalid_origin`, including a URL with a path, query, fragment or credentials: cutting
 * it down silently would hide that the caller sent something it did not mean to store.
 */
export function parseOriginInput(value: unknown): OriginInput {
  if (value === undefined || value === null || value === "" || value === "null") {
    return { ok: true, origin: null };
  }
  if (typeof value !== "string") {
    return { ok: false, code: "invalid_origin" };
  }
  const origin = normaliseOrigin(value);
  const url = toUrl(value);
  if (origin === null || url === null || exceedsOrigin(url)) {
    return { ok: false, code: "invalid_origin" };
  }
  return { ok: true, origin };
}

/**
 * The only read access to a note's origin: an absent field means `null` (FR-2.2).
 *
 * The stored value is already canonical (schema and adapter enforce it); this is a reader, not
 * a normaliser, so a caller that needs normalisation uses `normaliseOrigin` on the raw input.
 */
export function originOf(note: { origin?: NoteOrigin }): NoteOrigin {
  return note.origin ?? null;
}

/**
 * The site behind a stored origin: a canonical http(s) origin, or an instance-qualified spelling used
 * by federated aggregates (`dev-web/https://shop-a.de`) without its prefix. `null` for anything else.
 */
export function storedSiteOf(value: unknown): NoteOrigin {
  if (typeof value !== "string") return null;
  const site = /^[a-z0-9][a-z0-9._-]{0,63}\/(https?:\/\/.*)$/.exec(value)?.[1] ?? value;
  return normaliseOrigin(site) === site ? site : null;
}

/** True for a stored origin in either spelling. Paths, queries and fragments are refused. */
export function isStoredOrigin(value: unknown): boolean {
  return storedSiteOf(value) !== null;
}

/**
 * Strict parser for `anchor.origin` at the hub/MCP boundary (issue #135).
 *
 * Stricter than `parseOriginInput`: the value has to be canonical already, so a different case or a
 * default port is refused too. Absent/`null`/empty stays "unassigned".
 */
export function parseAnchorOriginInput(value: unknown): OriginInput {
  if (value === undefined || value === null || value === "" || value === "null") {
    return { ok: true, origin: null };
  }
  if (typeof value !== "string" || normaliseOrigin(value) !== value) {
    return { ok: false, code: "invalid_origin" };
  }
  return { ok: true, origin: value };
}

/**
 * Effective site origin of a note, reading both spellings (issue #135).
 *
 * The note-level field (FR-2.2) wins; the anchor field is the fallback so a note written by a
 * transport that only carries it still answers `?origin=`. Both missing means `null` ("unknown"),
 * which is also what `?origin=null` selects.
 */
export function placeOriginOf(note: { origin?: NoteOrigin; anchor?: { origin?: NoteOrigin } }): NoteOrigin {
  return originOf(note) ?? normaliseOrigin(note.anchor?.origin);
}

/**
 * The origin a note is already assigned to, `null` for none. Unlike `placeOriginOf` it includes an
 * instance-qualified anchor origin (federated aggregate): no plain origin, but not a gap to fill either.
 */
export function assignedOriginOf(note: { origin?: NoteOrigin; anchor?: { origin?: NoteOrigin } }): NoteOrigin {
  return placeOriginOf(note) ?? note.anchor?.origin ?? null;
}

/**
 * Canonical origin of a location-like object — the capture entry point (FR-2.2).
 *
 * Takes `globalThis.location` (or any `{ origin }`) without touching the DOM: an opaque origin
 * (`"null"` on `file:`) and a missing/invalid value both become `null`.
 */
export function currentOrigin(location?: { origin?: unknown } | null): NoteOrigin {
  if (location === null || location === undefined) {
    return null;
  }
  const origin = location.origin;
  if (typeof origin !== "string") {
    return null;
  }
  return normaliseOrigin(origin);
}

/**
 * Hub fetch relay — the service worker's outbound path for the layer's hub requests (#116).
 *
 * The layer runs in the page's MAIN world, so its `fetch` is the page's `fetch`: a document with
 * `default-src 'self'` and no `connect-src` blocks every hub call, and the pair silently never
 * syncs. The MV3 service worker is outside the page's CSP and already has the host permission, so
 * the request is relayed page → isolated-world bridge → this module. This file is the only party
 * that talks to the hub, and it is therefore the trust boundary — **not** the bridge.
 *
 * Why the bridge cannot be the boundary: any page script can post
 * `{source:"bluepencil-page", kind:"fetch"}` to the window, and the bridge's job is relaying, not
 * authorising. All checks live here, and they are deliberately allowlists:
 *
 *   - **Target:** only the configured endpoint's origin *and* base path. `{base}/admin` is denied
 *     explicitly (defence in depth — the admin credential header is not on the allowlist anyway).
 *   - **Routes:** exactly the four requests the layer needs ({@link HubRoute}). Everything else below
 *     the base — `bulk-delete`, `/bundle`, `/sessions`, `/journal`, `/mcp`, the probes — is refused.
 *   - **Methods:** `GET`, `POST`, `PATCH`, each only on its own route.
 *   - **Headers:** `accept` and `content-type`, and nothing else. The two credential headers are
 *     **not** forwarded: the page never holds a credential (SEC-14), so `authorization` and
 *     `x-bluepencil-auth` are refused as `disallowed_header` (AC-B14). The worker attaches the one
 *     header the configured mode means *after* validation (AC-B13).
 *   - **No credential in cleartext:** a hub on plain HTTP outside this machine is refused as
 *     `insecure_endpoint` unless its connection carries the user's opt-in (SEC-18).
 *   - **No ambient credentials:** `credentials: "omit"`, `cache: "no-store"`,
 *     `referrerPolicy: "no-referrer"`. The layer authenticates with a header, never a cookie.
 *   - **No redirects:** `redirect: "manual"`. Following one would carry the credential to an origin
 *     the user never configured, and the browser hides `Location` on an opaque redirect, so the
 *     target cannot be checked before it is contacted. The caller is told to save the final URL.
 *   - **Budgets:** 30 s, 1 MiB request, 8 MiB response. A non-2xx status is a normal answer, not a
 *     transport error — the adapter turns it into an `HttpAdapterError` with the real status.
 *
 * Which *site* a request may read or change is the second half of the boundary and lives in
 * `hub-site.ts`; it calls this module for the validation and for every single request.
 *
 * The module is free of DOM and `chrome.*` so every rule above is unit-testable (the pattern is
 * `connection.ts` / `handoff.ts`). Nothing about the note content is inspected here: it is bytes and
 * headers, in and out.
 */

import { insecureEndpointRefusal } from "./connection";
import { authHeadersFor, type CredentialMode } from "./credential";
import { hubOriginPattern, permissionRefusal, permissionState } from "./permissions";

/** The `kind` a page uses on the bridge channel to ask for a relayed request. */
export const PAGE_FETCH_KIND = "fetch";

/** 30 s, 1 MiB request body, 8 MiB response body. Exported so the pins can assert the numbers. */
export const HUB_FETCH_LIMITS = {
  timeoutMs: 30_000,
  maxRequestBodyBytes: 1024 * 1024,
  maxResponseBodyBytes: 8 * 1024 * 1024,
} as const;

/** The only methods the adapter uses (`src/adapters/http.ts`); `DELETE` is deliberately absent. */
export const HUB_FETCH_METHODS = ["GET", "POST", "PATCH"] as const;
export type HubFetchMethod = (typeof HUB_FETCH_METHODS)[number];

/**
 * Forwarded headers, lowercased. `cookie`, `origin` and `referer` are absent on purpose: the page
 * must not be able to smuggle ambient credentials or forge a provenance header through the relay.
 *
 * The two credential headers are absent as well (SEC-14, AC-B14): the page has no credential to
 * send, and a page-supplied `authorization`/`x-bluepencil-auth` is answered with
 * `disallowed_header` instead of being forwarded. The worker adds the header itself, after this
 * validation, through {@link authHeadersFor} (AC-B13).
 */
export const HUB_FETCH_HEADERS = ["accept", "content-type"] as const;

/** The requests the layer's HTTP adapter makes, and the only ones the relay performs. */
export type HubRoute =
  | { kind: "list"; query: URLSearchParams }
  | { kind: "create" }
  | { kind: "update"; id: string }
  | { kind: "message"; id: string };

/** The list filters `src/adapters/http.ts` sends (`toQuery`). */
const LIST_FILTERS: ReadonlySet<string> = new Set([
  "route",
  "origin",
  "intent",
  "type",
  "session",
  "source",
  "environment",
  "includeDone",
  "since",
  "status",
]);

/** A note id as one literal path segment. Percent-encoding is refused before this is asked. */
const NOTE_ID = /^[A-Za-z0-9._~:@+-]+$/;

/** One header value may not exceed this; a header blob is not a payload channel. */
const MAX_HEADER_VALUE_BYTES = 4 * 1024;
/** A request with more headers than this is refused rather than truncated. */
const MAX_HEADERS = 8;

export type HubFetchErrorCode =
  | "disallowed_target"
  | "disallowed_method"
  | "disallowed_header"
  | "invalid_request"
  | "origin_unavailable"
  | "origin_mismatch"
  | "relay_closed"
  | "permission_missing"
  | "insecure_endpoint"
  | "payload_too_large"
  | "timeout"
  | "network"
  | "redirect_not_allowed";

export interface HubFetchError {
  code: HubFetchErrorCode;
  /** Human-readable, never contains a header value, a token or a query string. */
  message: string;
}

export interface HubFetchRequest {
  method: HubFetchMethod;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/** A successful relay, including non-2xx statuses: the adapter decides what a status means. */
export interface HubFetchSuccess {
  ok: true;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string | null;
}

export type HubFetchReply = HubFetchSuccess | { ok: false; error: HubFetchError };

export type HubFetchValidation =
  | { ok: true; request: HubFetchRequest; route: HubRoute; base: string }
  | { ok: false; error: HubFetchError };

export interface HubFetchPolicy {
  /** The configured API base, e.g. `http://127.0.0.1:8787/api/v1/bluepencil`. */
  endpoint: string;
  timeoutMs: number;
  maxRequestBodyBytes: number;
  maxResponseBodyBytes: number;
}

/** The production policy: the configured endpoint plus the fixed budgets. */
export function hubFetchPolicy(endpoint: string): HubFetchPolicy {
  return { endpoint, ...HUB_FETCH_LIMITS };
}

/** The credential the worker attaches to a validated request (AC-B13, AC-B36). */
export interface HubCredential {
  auth: CredentialMode;
  token: string;
  /** The user's cleartext opt-in for this hub. Absent means "not given" (fail-closed). */
  allowInsecure?: boolean;
}

/**
 * The worker's optional host grant, as `chrome.permissions.contains` spells it.
 *
 * A missing dep is **not** "granted": {@link runHubRequest} treats it as no permission at all, so a
 * wiring mistake fails closed with `permission_missing` instead of sending a request.
 */
export interface HubPermissionCheck {
  contains(pattern: string): Promise<boolean>;
}

export interface HubFetchDeps {
  /** Injectable for tests; the worker uses the service worker's global `fetch`. */
  fetchImpl?: typeof fetch;
  /**
   * The endpoint as it is configured *now*. The worker passes a closure over the settings it just
   * read, so an endpoint changed in the options page takes effect on the next request.
   */
  endpoint?: () => string;
  /** `chrome.permissions.contains`; absent means "cannot be granted" (fail-closed). */
  permissions?: HubPermissionCheck;
  /** The credential to attach; absent means the request carries none. */
  credential?: () => HubCredential;
}

function fail(code: HubFetchErrorCode, message: string): { ok: false; error: HubFetchError } {
  // `code` is a protocol field, not a code string: the Webstore scan only flags a `code` property
  // *inside* an `executeScript(...)` call (CR-116-04), so the documented `error.code` shape can be
  // written plainly. See `scripts/lib/webstore-rules.mjs`.
  return { ok: false, error: { code, message } };
}

/**
 * The fail-closed default for a caller that did not inject a permission check. "No check" must never
 * mean "allowed": a worker whose wiring is broken would otherwise send the credential to an origin
 * the user never granted.
 */
const NO_PERMISSION: HubPermissionCheck = { contains: async () => false };

/** Build a refusal reply for a caller that already knows why it is refusing (used by the worker). */
export function refuse(code: HubFetchErrorCode, message: string): HubFetchReply {
  return fail(code, message);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * Parse the configured endpoint once per call. A bad endpoint is a configuration error and is
 * reported as `disallowed_target`, the same code a page sees for a URL outside it — the worker never
 * has two kinds of "I do not know where the hub is".
 */
function baseOf(endpoint: string): URL | null {
  try {
    const base = new URL(endpoint);
    if (base.protocol !== "http:" && base.protocol !== "https:") return null;
    if (base.username !== "" || base.password !== "") return null;
    // The save-time cleartext check cannot judge such an address, so it must not be usable either.
    if (base.search !== "" || base.hash !== "") return null;
    return base;
  } catch {
    return null;
  }
}

/** `"/api/v1/bluepencil"` → `"/api/v1/bluepencil"`, `"/"` → `""` (the whole origin). */
function basePathOf(base: URL): string {
  return base.pathname.replace(/\/+$/, "");
}

/**
 * Is `url` inside the configured hub base?
 *
 * The prefix check always continues with a `/`, so `/api/v1/bluepencilX` cannot pass for
 * `/api/v1/bluepencil`. **Any** percent-encoding in the path is refused: `%2e%2e/` may be decoded
 * after the browser has stopped normalising it, and encoded letters let `{base}/admin` be spelled
 * around the deny rule (`%61dmin`, `ad%6din`). The adapter never percent-encodes a path segment it
 * generates (note ids are `n-<uuid>`), so nothing the layer sends is lost. A configured endpoint
 * whose own base path contains `%` would become unusable — that is preferable to a rule that is
 * only sometimes true.
 */
function checkTarget(rawUrl: string, base: URL): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return "the request URL is not absolute";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "only http and https targets are allowed";
  }
  if (url.username !== "" || url.password !== "") {
    return "the request URL must not carry credentials";
  }
  if (url.origin !== base.origin) {
    return "the request target is outside the configured hub origin";
  }
  if (url.hash !== "") {
    return "the request URL must not carry a fragment";
  }

  const basePath = basePathOf(base);
  const path = url.pathname;
  // Reject every percent-encoding, not just the separator/dot forms: the hub decodes the path, so
  // `%61dmin` is `/admin` to it while the literal segment check below only sees `%61dmin` (CR-116-02).
  if (path.includes("%")) {
    return "the request path is outside the configured hub base";
  }
  if (basePath !== "") {
    if (path !== basePath && !path.startsWith(`${basePath}/`)) {
      return "the request path is outside the configured hub base";
    }
  }

  const adminPath = basePath === "" ? "/admin" : `${basePath}/admin`;
  if (path === adminPath || path.startsWith(`${adminPath}/`)) {
    return "the hub admin surface is not reachable through the relay";
  }
  return null;
}

/**
 * Match method and path (below the base) against the route table, or `null` when it is not in it.
 *
 * The match is exact: no trailing slash, no empty segment, no query outside the list. The hub is more
 * lenient (it drops empty segments), so a tolerant match here would let the two disagree on a route.
 */
function matchRoute(method: string, path: string, query: URLSearchParams): HubRoute | null {
  if (path === "/notes" && method === "GET") {
    return [...query.keys()].every((name) => LIST_FILTERS.has(name)) ? { kind: "list", query } : null;
  }
  if ([...query.keys()].length > 0) return null;
  if (path === "/notes") return method === "POST" ? { kind: "create" } : null;

  const [, notes, id, messages, ...rest] = path.split("/");
  if (notes !== "notes" || id === undefined || rest.length > 0) return null;
  // `bulk-delete` sits where a note id would: it must not be addressable as one.
  if (!NOTE_ID.test(id) || id === "bulk-delete") return null;
  if (messages === undefined) return method === "PATCH" ? { kind: "update", id } : null;
  return messages === "messages" && method === "POST" ? { kind: "message", id } : null;
}

/** The outgoing URL of a route, built here so the page's own string is never sent. */
export function hubRouteUrl(base: string, route: HubRoute): string {
  switch (route.kind) {
    case "list": {
      const query = route.query.toString();
      return `${base}/notes${query === "" ? "" : `?${query}`}`;
    }
    case "create":
      return `${base}/notes`;
    case "update":
      return `${base}/notes/${route.id}`;
    case "message":
      return `${base}/notes/${route.id}/messages`;
  }
}

/**
 * Validate an untrusted request envelope from the bridge.
 *
 * Pure: no network, no globals, no clock. Every rejection is a named code, so a page (or the smoke
 * test) can assert *why* it was refused instead of matching prose.
 */
export function validateHubRequest(raw: unknown, policy: HubFetchPolicy): HubFetchValidation {
  if (!isRecord(raw)) {
    return fail("invalid_request", "the relay request must be an object");
  }

  const method = raw.method;
  if (typeof method !== "string") {
    return fail("invalid_request", "the relay request needs a method");
  }
  if (!(HUB_FETCH_METHODS as readonly string[]).includes(method)) {
    return fail("disallowed_method", `the relay does not allow ${method}`);
  }

  const rawUrl = raw.url;
  if (typeof rawUrl !== "string" || rawUrl === "") {
    return fail("invalid_request", "the relay request needs a URL");
  }
  const base = baseOf(policy.endpoint);
  if (base === null) {
    return fail("disallowed_target", "the configured hub endpoint is not a usable http(s) URL");
  }
  const targetError = checkTarget(rawUrl, base);
  if (targetError !== null) {
    return fail("disallowed_target", targetError);
  }
  const target = new URL(rawUrl);
  const basePath = basePathOf(base);
  const route = matchRoute(method, target.pathname.slice(basePath.length), target.searchParams);
  if (route === null) {
    return fail("disallowed_target", "the relay does not offer this hub route to pages");
  }

  const rawHeaders = raw.headers;
  if (rawHeaders !== undefined && !isRecord(rawHeaders)) {
    return fail("invalid_request", "the relay request headers must be an object");
  }
  const entries = Object.entries(rawHeaders ?? {});
  if (entries.length > MAX_HEADERS) {
    return fail("disallowed_header", `the relay allows at most ${MAX_HEADERS} headers`);
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of entries) {
    const lower = name.toLowerCase();
    if (!(HUB_FETCH_HEADERS as readonly string[]).includes(lower)) {
      return fail("disallowed_header", `the relay does not forward the "${lower}" header`);
    }
    if (/[\r\n]/.test(name)) {
      return fail("disallowed_header", "a header name must not contain CR or LF");
    }
    if (typeof value !== "string") {
      return fail("invalid_request", `the "${lower}" header needs a string value`);
    }
    if (/[\r\n]/.test(value)) {
      return fail("disallowed_header", `the "${lower}" header value must not contain CR or LF`);
    }
    if (byteLength(value) > MAX_HEADER_VALUE_BYTES) {
      return fail("disallowed_header", `the "${lower}" header value exceeds ${MAX_HEADER_VALUE_BYTES} bytes`);
    }
    // Case variants of one name would silently overwrite each other, so the last writer would win
    // without anyone noticing. A duplicate is a malformed envelope, not a merge.
    if (headers[lower] !== undefined) {
      return fail("disallowed_header", `the "${lower}" header is present twice`);
    }
    headers[lower] = value;
  }

  const rawBody = raw.body;
  if (rawBody !== undefined && typeof rawBody !== "string") {
    return fail("invalid_request", "the relay request body must be a string");
  }
  if (rawBody !== undefined && method === "GET") {
    return fail("invalid_request", "a GET request must not carry a body");
  }
  if (typeof rawBody === "string") {
    const size = byteLength(rawBody);
    if (size > policy.maxRequestBodyBytes) {
      return fail(
        "payload_too_large",
        `the request body is ${size} bytes, the relay allows ${policy.maxRequestBodyBytes}`,
      );
    }
  }

  return {
    ok: true,
    route,
    base: `${base.origin}${basePath}`,
    request: {
      method: method as HubFetchMethod,
      url: hubRouteUrl(`${base.origin}${basePath}`, route),
      headers,
      ...(typeof rawBody === "string" ? { body: rawBody } : {}),
    },
  };
}

/**
 * A failure text that cannot leak: only the error's *name* is used. Native fetch messages can carry
 * the URL (with its query) and a caller-supplied `Error` can carry anything, so neither is copied.
 */
function networkMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "UnknownError";
  return `the request could not be completed (${name})`;
}

/**
 * Perform one validated request in the worker and translate the answer into a reply the bridge can
 * relay. The fetch is made with the service worker's privileges but none of the page's ambient
 * state: no cookies, no cache, no referrer, no redirect following.
 *
 * **Precondition:** `request` must come from `validateHubRequest`. This function does not re-apply
 * the target/method/header policy — doing so would be a second implementation of it (FR-15.3). The
 * shape gate below only stops a caller that skipped the validator in the first place (CR-116-07).
 */
export async function runHubRequest(
  request: HubFetchRequest,
  policy: HubFetchPolicy,
  deps: HubFetchDeps = {},
): Promise<HubFetchReply> {
  if (
    typeof request !== "object" ||
    request === null ||
    typeof (request as { url?: unknown }).url !== "string" ||
    typeof (request as { method?: unknown }).method !== "string" ||
    !isRecord((request as { headers?: unknown }).headers)
  ) {
    return fail("invalid_request", "the relay request was not validated before it was performed");
  }
  const credential = deps.credential?.();
  // The save-time rule (SEC-18) again: an address stored before that check existed, or without its
  // opt-in, must not be sent a credential either. Judged by where this request goes, without the
  // query, because the rule does not judge an address that has one.
  if (credential !== undefined) {
    const { auth, allowInsecure } = credential;
    const target = request.url.replace(/[?#].*$/s, "");
    const insecure = insecureEndpointRefusal({ endpoint: target, auth, allowInsecure });
    if (insecure !== null) return fail("insecure_endpoint", insecure);
  }

  // The optional host grant is checked between validation and `fetch` (AC-B20). The editor asks for
  // exactly the hub origin, and a request to an origin that was never granted is refused here —
  // nothing is sent, and the message names the origin the user has to allow.
  const endpoint = (deps.endpoint ?? (() => policy.endpoint))();
  const pattern = hubOriginPattern(endpoint);
  const permission = pattern === null
    ? permissionRefusal(endpoint, "unknown")
    : permissionRefusal(
        endpoint,
        permissionState({
          contains: await (deps.permissions ?? NO_PERMISSION).contains(pattern),
          pattern,
          deniedPatterns: [],
        }),
      );
  if (permission !== null) {
    return { ok: false, error: permission };
  }

  const fetchImpl = deps.fetchImpl ?? (globalThis as { fetch?: typeof fetch }).fetch;
  if (typeof fetchImpl !== "function") {
    return fail("network", "this runtime has no fetch()");
  }

  // The one credential header, attached by the worker after validation (AC-B13). `authHeadersFor`
  // is the single header table, so the relay cannot drift from the connection probe.
  const requestHeaders =
    credential === undefined
      ? request.headers
      : { ...request.headers, ...authHeadersFor(credential.auth, credential.token) };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), policy.timeoutMs);
  try {
    const init: RequestInit = {
      method: request.method,
      headers: requestHeaders,
      credentials: "omit",
      cache: "no-store",
      redirect: "manual",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    };
    if (request.body !== undefined) {
      init.body = request.body;
    }

    const response = await fetchImpl(request.url, init);

    // `redirect: "manual"` gives an opaque redirect for a cross-origin 30x (status 0, no `Location`)
    // and the raw 3xx for a same-origin one. Both are refused: the credential has already been sent,
    // and the target cannot be inspected before following it.
    if (response.status >= 300 && response.status < 400) {
      return fail(
        "redirect_not_allowed",
        "the hub answered with a redirect; save its final URL in the options instead",
      );
    }
    if (response.type === "opaqueredirect") {
      return fail(
        "redirect_not_allowed",
        "the hub answered with a redirect; save its final URL in the options instead",
      );
    }
    if (response.status === 0) {
      return fail("network", "the request did not complete");
    }

    // `content-length` is a hint, not a guarantee, so it only short-circuits an obviously oversized
    // answer; the body is counted while it is read as well.
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > policy.maxResponseBodyBytes) {
      return fail(
        "payload_too_large",
        `the hub response is ${declared} bytes, the relay allows ${policy.maxResponseBodyBytes}`,
      );
    }

    const text = await readLimited(response, policy.maxResponseBodyBytes);
    if (text === null) {
      return fail(
        "payload_too_large",
        `the hub response is larger than the ${policy.maxResponseBodyBytes} bytes the relay allows`,
      );
    }

    // Only `content-type` is relayed back. The adapter needs it for nothing, but a caller reading the
    // body should be able to see what it is; no other response header is the page's business.
    const contentType = response.headers.get("content-type");
    const headers: Record<string, string> = {};
    if (contentType !== null) {
      headers["content-type"] = contentType;
    }

    return {
      ok: true,
      status: response.status,
      statusText: response.statusText,
      headers,
      body: text,
    };
  } catch (error) {
    // The only abort source is our own timer, so an AbortError is a timeout.
    if (error instanceof Error && error.name === "AbortError") {
      return fail("timeout", `the hub did not answer within ${policy.timeoutMs} ms`);
    }
    return fail("network", networkMessage(error));
  } finally {
    clearTimeout(timer);
  }
}

/** The body as text, or `null` once it has more than `limit` bytes; the rest is then not read. */
async function readLimited(response: Response, limit: number): Promise<string | null> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      // Not awaited: the answer is already decided, and a hub cannot be made to close its side.
      reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * Turn a successful reply back into a `Response` in the page, so the HTTP adapter needs no new
 * branch: it consumes exactly the object `fetch` would have returned.
 *
 * `204`, `205` and `304` are null-body statuses and throw if a body is passed, which is why they are
 * singled out. An error reply throws — a caller must not be able to mistake a refusal for data.
 */
export function replyToResponse(reply: HubFetchReply): Response {
  if (!reply.ok) {
    throw new Error(reply.error.message);
  }
  const nullBody = reply.status === 204 || reply.status === 205 || reply.status === 304;
  return new Response(nullBody ? null : (reply.body ?? ""), {
    status: reply.status,
    statusText: reply.statusText,
    headers: reply.headers,
  });
}

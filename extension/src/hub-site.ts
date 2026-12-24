/**
 * The hub relay's second boundary: which *site* a relayed request may read or change.
 *
 * `hub-fetch.ts` decides where a request may go; this module binds it to the site the message came
 * from (docs/specs/extension-relay-origin-binding.md). Every script on an activated page can post a
 * relay request, and the hub holds the notes of all sites, so nothing the page says about the origin
 * counts: it is taken from the sender the browser filled in.
 *
 *   - **List:** the origin filter is set here, and the answer is filtered again.
 *   - **Create:** both origin fields are set here; a different value is refused, not overwritten.
 *   - **Change by id:** the note is read first and has to belong to the site. A note of another site
 *     and an unknown id get the same answer.
 *
 * Answers are rebuilt from the fields the adapter reads, so a count, a cursor or any other field of a
 * hub's response cannot tell a page about other sites. Pure: no DOM, no `chrome.*`.
 */
import { normaliseOrigin, placeOriginOf } from "../../src/core/origin";
import {
  isRecord,
  refuse,
  runHubRequest,
  validateHubRequest,
  type HubFetchDeps,
  type HubFetchPolicy,
  type HubFetchReply,
  type HubFetchRequest,
  type HubFetchSuccess,
} from "./hub-fetch";

/** The part of `chrome.runtime.MessageSender` that says which document sent the message. */
export interface SiteSender {
  /** Filled in by the browser: the document's origin, `"null"` when it is opaque. */
  origin?: string;
  /** The document's own URL. Not `tab.url`, which may already be the next document's. */
  url?: string;
}

/**
 * The site a sender speaks for, or `null` when the browser did not name a usable one.
 *
 * `sender.url` is only a cross-check. A sandboxed document keeps its http(s) URL while its origin is
 * `"null"`, so the URL alone must never establish a site.
 */
export function siteOriginOf(sender: SiteSender | undefined): string | null {
  const origin = normaliseOrigin(sender?.origin);
  if (origin === null || origin !== sender?.origin) return null;
  if (sender.url !== undefined && originOfUrl(sender.url) !== origin) return null;
  return origin;
}

/**
 * The origin of a whole document URL. `normaliseOrigin` refuses input over 512 characters, which is a
 * limit for origins; a page address with a long query is ordinary. `URL.origin` reads through `blob:`.
 * The mount reads the tab URL with it too, but that alone does not make mount and relay agree: the
 * relay goes by the sender's origin, which is opaque for a sandboxed document whose URL is not, and
 * the tab may have navigated meanwhile. `mainWorldHandoff` therefore checks the page's own origin.
 */
export function originOfUrl(url: string): string | null {
  try {
    return normaliseOrigin(new URL(url).origin);
  } catch {
    return null;
  }
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

function jsonReply(status: number, statusText: string, payload: unknown): HubFetchSuccess {
  return { ok: true, status, statusText, headers: { ...JSON_HEADERS }, body: JSON.stringify(payload) };
}

/** One answer for "no such note" and "another site's note", so an id cannot be probed. */
function noteNotFound(): HubFetchSuccess {
  return jsonReply(404, "Not Found", {
    error: { code: "not_found", message: "this site has no note with that id" },
  });
}

function parseJson(text: string | null | undefined): unknown {
  try {
    return JSON.parse(text ?? "") as unknown;
  } catch {
    return undefined;
  }
}

function isSuccess(reply: HubFetchSuccess): boolean {
  return reply.status >= 200 && reply.status < 300;
}

/** The hub's own predicate for `?origin=` (`src/core/origin.ts`), applied to an untyped record. */
function belongsTo(note: unknown, site: string): note is Record<string, unknown> {
  return isRecord(note) && placeOriginOf(note as Parameters<typeof placeOriginOf>[0]) === site;
}

/** An error answer without anything but the documented `{ error: { code, message } }`. */
function errorReply(reply: HubFetchSuccess): HubFetchSuccess {
  const payload = parseJson(reply.body);
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
  return jsonReply(reply.status, reply.statusText, {
    error: {
      code: typeof error.code === "string" ? error.code : "hub_error",
      message: typeof error.message === "string" ? error.message : `the hub answered ${reply.status}`,
    },
  });
}

function noteOf(reply: HubFetchSuccess): unknown {
  const payload = parseJson(reply.body);
  return isRecord(payload) && isRecord(payload.note) ? payload.note : payload;
}

function listReply(reply: HubFetchSuccess, site: string): HubFetchReply {
  const payload = parseJson(reply.body);
  const notes = Array.isArray(payload) ? payload : isRecord(payload) ? payload.notes : undefined;
  if (!Array.isArray(notes)) return refuse("network", "the hub did not answer with a note list");
  return jsonReply(reply.status, reply.statusText, { notes: notes.filter((note) => belongsTo(note, site)) });
}

function noteReply(reply: HubFetchSuccess, site: string): HubFetchReply {
  const note = noteOf(reply);
  if (!belongsTo(note, site)) {
    return refuse("origin_mismatch", "the hub did not answer with a note of this site");
  }
  return jsonReply(reply.status, reply.statusText, { note });
}

const FOREIGN_ORIGIN = "a page can only use the hub for notes of its own site";

/** Absent and `null` mean "not stated"; any other value has to be the site itself. */
function mayStamp(value: unknown, site: string): boolean {
  return value === undefined || value === null || value === site;
}

/** The body to send, bound to the site, or the refusal. Parsed and re-serialised on purpose. */
function boundBody(
  kind: "create" | "update" | "message",
  raw: string | undefined,
  site: string,
): { ok: true; body: string } | Extract<HubFetchReply, { ok: false }> {
  const invalid = (message: string) =>
    refuse("invalid_request", message) as Extract<HubFetchReply, { ok: false }>;
  const foreign = () =>
    refuse("origin_mismatch", FOREIGN_ORIGIN) as Extract<HubFetchReply, { ok: false }>;

  const payload = parseJson(raw);
  if (!isRecord(payload)) return invalid("the relay request body must be a JSON object");
  if (kind === "message") return { ok: true, body: JSON.stringify(payload) };

  if (kind === "update") {
    // Not a mutable field. Refused here as well, so no hub has to be trusted with it.
    if ("origin" in payload) return foreign();
    if (!("anchor" in payload)) return { ok: true, body: JSON.stringify(payload) };
  } else if (!mayStamp(payload.origin, site)) {
    return foreign();
  }

  if (!isRecord(payload.anchor)) return invalid("the note anchor must be an object");
  if (!mayStamp(payload.anchor.origin, site)) return foreign();
  const bound: Record<string, unknown> = { ...payload, anchor: { ...payload.anchor, origin: site } };
  if (kind === "create") bound.origin = site;
  return { ok: true, body: JSON.stringify(bound) };
}

/**
 * Perform one page request on behalf of `site` — the worker's only way to the hub for a page.
 *
 * `raw` is the untrusted envelope. Check and write of a change share one time budget, which stays
 * below the page's own wait (`PAGE_RELAY_TIMEOUT_MS`), so a page never gives up on a request that is
 * still going to be written.
 */
export async function relayForSite(
  raw: unknown,
  site: string,
  policy: HubFetchPolicy,
  deps: HubFetchDeps,
): Promise<HubFetchReply> {
  const validated = validateHubRequest(raw, policy);
  if (!validated.ok) return validated;
  const { route, base } = validated;
  const deadline = Date.now() + policy.timeoutMs;
  let request: HubFetchRequest = validated.request;

  if (route.kind === "list") {
    if (route.query.getAll("origin").some((value) => value !== site)) {
      return refuse("origin_mismatch", FOREIGN_ORIGIN);
    }
    const url = new URL(request.url);
    url.searchParams.set("origin", site);
    const reply = await runHubRequest({ ...request, url: url.href }, policy, deps);
    if (!reply.ok) return reply;
    return isSuccess(reply) ? listReply(reply, site) : errorReply(reply);
  }

  const bound = boundBody(route.kind, request.body, site);
  if (!bound.ok) return bound;
  request = { ...request, body: bound.body };

  if (route.kind !== "create") {
    const check = await runHubRequest(
      { method: "GET", url: `${base}/notes/${route.id}`, headers: { accept: "application/json" } },
      policy,
      deps,
    );
    // Too large to read is still an answer about a note the page may not own.
    if (!check.ok) return check.error.code === "payload_too_large" ? noteNotFound() : check;
    if (check.status === 404) return noteNotFound();
    if (!isSuccess(check)) return errorReply(check);
    const note = noteOf(check);
    if (!belongsTo(note, site) || note.id !== route.id) return noteNotFound();
  }

  const timeoutMs = deadline - Date.now();
  if (timeoutMs <= 0) return refuse("timeout", `the hub did not answer within ${policy.timeoutMs} ms`);
  const reply = await runHubRequest(request, { ...policy, timeoutMs }, deps);
  if (!reply.ok) return reply;
  if (isSuccess(reply)) return noteReply(reply, site);
  return reply.status === 404 && route.kind !== "create" ? noteNotFound() : errorReply(reply);
}

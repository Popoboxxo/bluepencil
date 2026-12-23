/**
 * @vitest-environment node — drives the server handlers directly; no DOM involved.
 *
 * K14: a note taken through the viewer proxy belongs to the **target** page (FR-2.2), not to the
 * viewer. The proxied document runs on the viewer's origin, so the layer itself reports
 * `<viewer origin>` and `{base}/view`; the viewer therefore names the target in the injected layer's
 * request headers and the note routes of the viewer surface record it.
 */
import { describe, expect, it } from "vitest";

import { handleRequest } from "../../server/handler";
import { VIEWER_HEADER, handleViewer } from "../../server/viewer";
import type { Note } from "../../src/core/model";
import {
  BASE,
  VIEWER_ORIGIN,
  request,
  stubFetch,
  stubResolver,
  viewerContext,
  type ViewerFixture,
} from "./helpers/viewer-harness";

const TARGET_HEADER = "x-bluepencil-target";
const resolver = stubResolver({
  "example.com": ["93.184.216.34"],
  "shop.example.com": ["93.184.216.34"],
}).resolver;

/** The request headers the injected layer sends, read back out of the proxied document. */
async function injectedHeaders(
  context: ViewerFixture,
  target: string,
  fetchImpl: typeof fetch = stubFetch("<html><head></head><body><h1>T</h1></body></html>").fetchImpl,
): Promise<Record<string, string>> {
  const token = context.viewer.sessions.mint().token;
  const response = await handleViewer(
    request(`${BASE}/view?url=${encodeURIComponent(target)}`, { [VIEWER_HEADER]: token }),
    context,
    { resolver, fetchImpl },
  );
  expect(response?.status).toBe(200);
  const raw = /<bluepencil-notes[^>]*\sheaders="([^"]*)"/.exec(response?.body ?? "")?.[1] ?? "{}";
  return JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&")) as Record<string, string>;
}

/** What the layer on a proxied page sends: its own idea of the place is the viewer's. */
function draft(body: string): string {
  return JSON.stringify({
    type: "text",
    body,
    origin: VIEWER_ORIGIN,
    anchor: { selector: "h1", origin: VIEWER_ORIGIN, route: `${BASE}/view` },
  });
}

function send(
  context: ViewerFixture,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): { status: number; json: { note?: Note; notes?: Note[]; error?: { code: string } } } {
  const token = context.viewer.sessions.mint().token;
  const response = handleRequest(
    request(`${BASE}${path}`, { "content-type": "application/json", [VIEWER_HEADER]: token, ...headers }, method, body),
    context,
  );
  return { status: response.status, json: JSON.parse(response.body) as never };
}

describe("[FR-6.33] a note taken through the viewer belongs to the proxied page", () => {
  it("stores the target's origin and path instead of the viewer's", async () => {
    const context = viewerContext();
    const headers = await injectedHeaders(context, "https://example.com/a?token=s3cret#part");

    const created = send(context, "POST", "/notes", headers, draft("on a"));

    expect(created.status).toBe(200);
    expect(created.json.note?.origin).toBe("https://example.com");
    expect(created.json.note?.anchor.origin).toBe("https://example.com");
    expect(created.json.note?.anchor.route).toBe("/a");
    expect(JSON.stringify(context.store.notes)).not.toContain("s3cret");
    expect(JSON.stringify(context.store.notes)).not.toContain(VIEWER_ORIGIN);
  });

  it("keeps two targets apart, by path and by site", async () => {
    const context = viewerContext();
    const a = await injectedHeaders(context, "https://example.com/a");
    const b = await injectedHeaders(context, "https://example.com/b");
    const shop = await injectedHeaders(context, "https://shop.example.com/a");
    send(context, "POST", "/notes", a, draft("on a"));
    send(context, "POST", "/notes", b, draft("on b"));
    send(context, "POST", "/notes", shop, draft("on shop"));

    const bodies = (headers: Record<string, string>): string[] =>
      (send(context, "GET", "/notes", headers).json.notes ?? []).map((note) => note.body);

    expect(bodies(a)).toEqual(["on a"]);
    expect(bodies(b)).toEqual(["on b"]);
    expect(bodies(shop)).toEqual(["on shop"]);
    // Without the header (a script, the bookmarklet) the viewer's list stays complete.
    expect(bodies({})).toHaveLength(3);
  });

  it("records where the target ended up after a redirect", async () => {
    const context = viewerContext();
    const fetchImpl = (async (input: string | URL | Request) =>
      String(input) === "https://example.com/old"
        ? new Response(null, { status: 302, headers: { location: "https://shop.example.com/new" } })
        : new Response("<h1>T</h1>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;

    const headers = await injectedHeaders(context, "https://example.com/old", fetchImpl);
    const created = send(context, "POST", "/notes", headers, draft("moved"));

    expect(created.json.note?.origin).toBe("https://shop.example.com");
    expect(created.json.note?.anchor.route).toBe("/new");
  });

  it("does not let a replaced anchor move the note back to the viewer", async () => {
    const context = viewerContext();
    const headers = await injectedHeaders(context, "https://example.com/a");
    const id = send(context, "POST", "/notes", headers, draft("on a")).json.note?.id ?? "";

    const patched = send(
      context,
      "PATCH",
      `/notes/${id}`,
      headers,
      JSON.stringify({ anchor: { selector: "h2", origin: VIEWER_ORIGIN, route: `${BASE}/view` } }),
    );

    expect(patched.json.note?.anchor).toMatchObject({
      selector: "h2",
      origin: "https://example.com",
      route: "/a",
    });
  });

  it("leaves a note without the header as the client sent it (bookmarklet, scripts)", () => {
    const context = viewerContext();
    const body = JSON.stringify({
      type: "text",
      body: "from the real page",
      origin: "https://example.com",
      anchor: { selector: "h1", route: "/a" },
    });
    const created = send(context, "POST", "/notes", {}, body);
    expect(created.json.note?.origin).toBe("https://example.com");
    expect(created.json.note?.anchor.route).toBe("/a");
  });

  it.each([
    "not a url",
    "file:///etc/passwd",
    "https://user:pw@example.com/a",
    "https://example.com/a?x=1",
    "https://example.com/a#x",
    "",
  ])("refuses an unusable target instead of guessing (%j)", (value) => {
    const context = viewerContext();
    const created = send(context, "POST", "/notes", { [TARGET_HEADER]: value }, draft("x"));
    expect(created.status).toBe(400);
    expect(created.json.error?.code).toBe("invalid_origin");
    // The value may carry a password or a token; the refusal names the header, not the value.
    if (value !== "") expect(JSON.stringify(created.json)).not.toContain(value);
    expect(context.store.notes).toHaveLength(0);
    expect(send(context, "GET", "/notes", { [TARGET_HEADER]: value }).status).toBe(400);
  });

  it("authorizes nothing: the header without a session is a plain 401", () => {
    const context = viewerContext();
    const response = handleRequest(
      request(`${BASE}/notes`, { [TARGET_HEADER]: "https://example.com/a" }),
      context,
    );
    expect(response.status).toBe(401);
  });

  it("means nothing on the hub surface", () => {
    const context = viewerContext({ surface: "hub" });
    const response = handleRequest(
      request(
        `${BASE}/notes`,
        { "content-type": "application/json", [TARGET_HEADER]: "https://example.com/a" },
        "POST",
        draft("hub"),
      ),
      context,
    );
    expect(response.status).toBe(200);
    expect((JSON.parse(response.body) as { note: Note }).note.origin).toBe(VIEWER_ORIGIN);
  });
});

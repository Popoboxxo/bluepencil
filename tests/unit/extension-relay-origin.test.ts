/**
 * @vitest-environment node — headless suite: no DOM access.
 *
 * The hub relay against a hostile page (docs/specs/extension-relay-origin-binding.md).
 *
 * The real worker listener (`sw.ts`) receives what the bridge would send, and its `fetch` ends in the
 * real hub handler with notes of two sites. So every case asserts two things: what the page gets, and
 * what the hub store looks like afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleRequest, type HandlerContext } from "../../server/handler";
import { createNote, type Note } from "../../src/core/model";

const HUB = "https://hub.example";
const BASE = `${HUB}/api/v1/bluepencil`;
const A = "https://a.example";
const B = "https://b.example";

interface Sender {
  tab?: { id?: number; url?: string };
  origin?: string;
  url?: string;
}
type Listener = (message: unknown, sender: Sender, sendResponse: (reply: unknown) => void) => boolean;

interface Reply {
  ok: boolean;
  status?: number;
  headers?: Record<string, string>;
  body?: string | null;
  error?: { code: string; message: string };
}

const PAGE_A: Sender = { tab: { id: 7, url: `${A}/shop` }, origin: A, url: `${A}/shop` };

let context: HandlerContext;
let listener: Listener;
let calls: { method: string; url: string; body?: string }[];
/** Lets a case replace the hub's answer; `undefined` means "ask the real handler". */
let intercept: ((method: string, url: string) => Response | undefined) | undefined;
/** What the extension has stored; the 0.19 settings unless a case replaces them. */
let storage: Record<string, unknown>;

function note(id: string, origin: string | null, extra: { anchorOrigin?: string; sessionRef?: string } = {}): Note {
  return createNote({
    id,
    type: "text",
    body: `body of ${id}`,
    origin,
    anchor: { route: "/shop", selector: "#x", ...(extra.anchorOrigin === undefined ? {} : { origin: extra.anchorOrigin }) },
    ...(extra.sessionRef === undefined ? {} : { sessionRef: extra.sessionRef }),
  });
}

const stored = (id: string): Note | undefined => context.store.notes.find((entry) => entry.id === id);

async function relay(
  request: { method: string; url: string; body?: unknown; headers?: Record<string, string> },
  sender: Sender = PAGE_A,
): Promise<Reply> {
  return new Promise((resolve) => {
    listener(
      {
        type: "bluepencil:fetch",
        request: {
          method: request.method,
          url: request.url,
          headers: request.headers ?? { "content-type": "application/json" },
          ...(request.body === undefined
            ? {}
            : { body: typeof request.body === "string" ? request.body : JSON.stringify(request.body) }),
        },
      },
      sender,
      (reply) => resolve(reply as Reply),
    );
  });
}

const json = (reply: Reply): Record<string, unknown> => JSON.parse(reply.body ?? "null") as Record<string, unknown>;
const ids = (reply: Reply): string[] => (json(reply).notes as Note[]).map((entry) => entry.id).sort();

beforeEach(async () => {
  calls = [];
  intercept = undefined;
  storage = {
    "bluepencil:settings": { store: "http", endpoint: BASE, auth: "secret", token: "stored-secret" },
  };
  context = {
    base: "/api/v1/bluepencil",
    environment: "dev",
    store: {
      notes: [
        note("n-a1", A, { sessionRef: "round-a" }),
        note("n-a2", null, { anchorOrigin: A }),
        note("n-b1", B, { sessionRef: "round-b" }),
        note("n-none", null),
      ],
    },
  } as unknown as HandlerContext;

  vi.resetModules();
  vi.stubGlobal("self", {});
  vi.stubGlobal("chrome", {
    runtime: { id: "own", onMessage: { addListener: (cb: Listener) => (listener = cb) } },
    action: { onClicked: { addListener: () => undefined } },
    commands: { onCommand: { addListener: () => undefined } },
    storage: {
      local: {
        get: async () => storage,
      },
    },
    permissions: { contains: async () => true },
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? init.body : undefined;
    calls.push({ method, url, ...(body === undefined ? {} : { body }) });
    const replaced = intercept?.(method, url);
    if (replaced !== undefined) return replaced;
    const target = new URL(url);
    const answer = handleRequest(
      {
        method,
        url: `${target.pathname}${target.search}`,
        headers: init.headers as Record<string, string>,
        ...(body === undefined ? {} : { body }),
      },
      context,
    );
    return new Response(answer.body ?? null, { status: answer.status, headers: answer.headers as Record<string, string> });
  });
  await import("../../extension/src/sw");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("route allowlist (task-13)", () => {
  it.each([
    ["POST", "/notes/bulk-delete", { ids: ["n-a1"], confirm: true }],
    ["POST", "/notes/bulk-delete", { filter: { origin: A }, confirm: true }],
    ["POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
    ["GET", "/bundle", undefined],
    ["GET", "/journal", undefined],
    ["GET", "/sessions", undefined],
    ["GET", "/config", undefined],
    ["GET", "/health", undefined],
    ["GET", "/admin", undefined],
    ["GET", "/viewer/start", undefined],
    ["GET", "", undefined],
    ["GET", "/", undefined],
    ["GET", "/notes/n-a1", undefined],
    ["GET", "/notes/", undefined],
    ["GET", "//notes", undefined],
    ["GET", "/notes/../bundle", undefined],
    ["GET", "/notes/%2e%2e/bundle", undefined],
    ["GET", "/notes\\..\\bundle", undefined],
    ["GET", "/%6eotes", undefined],
    ["GET", "/Notes", undefined],
    ["POST", "/notes/", { body: "x" }],
    ["PATCH", "/notes", { status: "done" }],
    ["PATCH", "/notes/bulk-delete", { status: "done" }],
    ["PATCH", "/notes/n-a1/", { status: "done" }],
    ["PATCH", "/notes/n-a1/messages", { text: "x" }],
    ["PATCH", "/notes/n-a1?x=1", { status: "done" }],
    ["POST", "/notes/n-a1", { body: "x" }],
    ["POST", "/notes/n-a1/messages/", { text: "x" }],
    ["POST", "/notes/n-a1/messages/extra", { text: "x" }],
    ["POST", "/notes/n-a1%2fmessages", { text: "x" }],
    ["POST", "/notes?x=1", { body: "x" }],
    ["GET", "/notes?cursor=1", undefined],
    ["GET", "/notes?format=bundle", undefined],
  ])("refuses %s %s without contacting the hub", async (method, path, body) => {
    const reply = await relay({ method, url: `${BASE}${path}`, body });
    expect(reply).toMatchObject({ ok: false, error: { code: "disallowed_target" } });
    expect(calls).toEqual([]);
    expect(context.store.notes).toHaveLength(4);
  });

  it.each(["patch", "Post", "DELETE", "PUT"])("refuses the method %s", async (method) => {
    const reply = await relay({ method, url: `${BASE}/notes/n-a1`, body: { status: "done" } });
    expect(reply).toMatchObject({ ok: false, error: { code: "disallowed_method" } });
    expect(calls).toEqual([]);
  });

  it("accepts every filter the HTTP adapter sends", async () => {
    const query = "route=%2Fshop&origin=https%3A%2F%2Fa.example&intent=implement&type=text&environment=dev" +
      "&includeDone=true&since=2020-01-01T00%3A00%3A00.000Z&status=open&status=done";
    const reply = await relay({ method: "GET", url: `${BASE}/notes?${query}` });
    expect(ids(reply)).toEqual(["n-a1", "n-a2"]);
    expect(new URL(calls[0]?.url ?? "").searchParams.getAll("status")).toEqual(["open", "done"]);
  });
});

describe("list (task-14)", () => {
  it("returns only notes of the sender's site", async () => {
    const reply = await relay({ method: "GET", url: `${BASE}/notes` });
    expect(ids(reply)).toEqual(["n-a1", "n-a2"]);
    expect(calls[0]?.url).toBe(`${BASE}/notes?origin=${encodeURIComponent(A)}`);
  });

  it.each([encodeURIComponent(B), "null", "", `${encodeURIComponent(A)}&origin=${encodeURIComponent(B)}`])(
    "refuses the foreign origin filter %s",
    async (origin) => {
      const reply = await relay({ method: "GET", url: `${BASE}/notes?origin=${origin}` });
      expect(reply).toMatchObject({ ok: false, error: { code: "origin_mismatch" } });
      expect(calls).toEqual([]);
    },
  );

  it("filters again when the hub ignores the filter, and drops every other field", async () => {
    intercept = () =>
      new Response(JSON.stringify({ notes: context.store.notes, total: 4, cursor: "n-b1", sessions: ["round-b"] }), {
        headers: { "content-type": "application/json", etag: "W/\"4\"", "x-total-count": "4" },
      });
    const reply = await relay({ method: "GET", url: `${BASE}/notes` });
    expect(ids(reply)).toEqual(["n-a1", "n-a2"]);
    expect(Object.keys(json(reply))).toEqual(["notes"]);
    expect(Object.keys(reply.headers ?? {})).toEqual(["content-type"]);
  });

  it("does not pass an unreadable answer through", async () => {
    intercept = () => new Response("secret of b");
    const reply = await relay({ method: "GET", url: `${BASE}/notes` });
    expect(reply.ok).toBe(false);
    expect(JSON.stringify(reply)).not.toContain("secret of b");
  });

  it("reduces an error answer to its code and message", async () => {
    intercept = () =>
      new Response(JSON.stringify({ error: { code: "unauthorized", message: "no", ids: ["n-b1"] }, notes: ["n-b1"] }), {
        status: 401,
      });
    const reply = await relay({ method: "GET", url: `${BASE}/notes` });
    expect(reply).toMatchObject({ ok: true, status: 401 });
    expect(json(reply)).toEqual({ error: { code: "unauthorized", message: "no" } });
  });
});

describe("create (task-14)", () => {
  const draft = { type: "text", body: "hello", anchor: { route: "/shop", selector: "#x" } };

  it("stamps the sender's site on both origin fields", async () => {
    const reply = await relay({ method: "POST", url: `${BASE}/notes`, body: { ...draft, id: "n-new" } });
    expect(reply).toMatchObject({ ok: true, status: 200 });
    expect(stored("n-new")).toMatchObject({ origin: A, anchor: { origin: A } });
  });

  it("accepts the layer's own draft unchanged", async () => {
    const own = { ...draft, id: "n-own", origin: A, anchor: { route: "/shop", selector: "#x", origin: A } };
    expect(await relay({ method: "POST", url: `${BASE}/notes`, body: own })).toMatchObject({ ok: true, status: 200 });
    expect(stored("n-own")).toMatchObject({ origin: A });
  });

  it.each([
    { ...draft, origin: B },
    { ...draft, anchor: { route: "/shop", origin: B } },
    { ...draft, origin: A, anchor: { origin: B } },
    { ...draft, origin: ["https://b.example"] },
  ])("refuses a forged origin %#", async (body) => {
    const reply = await relay({ method: "POST", url: `${BASE}/notes`, body });
    expect(reply).toMatchObject({ ok: false, error: { code: "origin_mismatch" } });
    expect(calls).toEqual([]);
    expect(context.store.notes).toHaveLength(4);
  });

  it("lets the last duplicate JSON key decide once, for the check and the hub alike", async () => {
    const body = `{"type":"text","body":"x","id":"n-dup","anchor":{"selector":"#x"},"origin":"${A}","origin":"${B}"}`;
    expect(await relay({ method: "POST", url: `${BASE}/notes`, body })).toMatchObject({
      ok: false,
      error: { code: "origin_mismatch" },
    });
    expect(stored("n-dup")).toBeUndefined();
  });

  it.each(["not json", "[]", "null", "\"x\"", undefined])("refuses the body %s", async (body) => {
    const reply = await relay({ method: "POST", url: `${BASE}/notes`, body });
    expect(reply).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(calls).toEqual([]);
  });
});

describe("change by id (task-14)", () => {
  it("changes a note of the sender's site, also one that only has an anchor origin", async () => {
    for (const id of ["n-a1", "n-a2"]) {
      const reply = await relay({ method: "PATCH", url: `${BASE}/notes/${id}`, body: { status: "done" } });
      expect(reply).toMatchObject({ ok: true, status: 200 });
      expect(stored(id)?.status).toBe("done");
    }
  });

  it("appends a message to a note of the sender's site", async () => {
    const reply = await relay({
      method: "POST",
      url: `${BASE}/notes/n-a1/messages`,
      body: { text: "answer", author: "me", author_type: "human", kind: "reply" },
    });
    expect(reply).toMatchObject({ ok: true, status: 200 });
    expect(stored("n-a1")?.messages.at(-1)?.text).toBe("answer");
  });

  it.each([
    ["PATCH", "", { status: "done" }],
    ["POST", "/messages", { text: "injected", kind: "reply" }],
  ])("answers %s%s on a foreign, an unassigned and an unknown note identically", async (method, suffix, body) => {
    const before = JSON.stringify(context.store.notes);
    const replies = [];
    for (const id of ["n-b1", "n-none", "n-missing"]) {
      replies.push(await relay({ method, url: `${BASE}/notes/${id}${suffix}`, body }));
    }
    expect(replies[0]).toMatchObject({ ok: true, status: 404 });
    expect(replies[1]).toEqual(replies[0]);
    expect(replies[2]).toEqual(replies[0]);
    expect(JSON.stringify(context.store.notes)).toBe(before);
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("cannot move a note to another site", async () => {
    for (const body of [{ origin: B }, { origin: A }, { anchor: { route: "/x", selector: "#x", origin: B } }, { anchor: null }]) {
      const reply = await relay({ method: "PATCH", url: `${BASE}/notes/n-a2`, body });
      expect(reply.ok).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it("keeps the site when the anchor is replaced", async () => {
    const reply = await relay({ method: "PATCH", url: `${BASE}/notes/n-a2`, body: { anchor: { route: "/new", selector: "#y" } } });
    expect(reply).toMatchObject({ ok: true, status: 200 });
    expect(stored("n-a2")?.anchor).toEqual({ route: "/new", selector: "#y", origin: A });
  });

  it("writes nothing when the check itself fails", async () => {
    intercept = (method) => (method === "GET" ? new Response("{}", { status: 500 }) : undefined);
    const reply = await relay({ method: "PATCH", url: `${BASE}/notes/n-a1`, body: { status: "done" } });
    expect(reply).toMatchObject({ ok: true, status: 500 });
    expect(calls).toHaveLength(1);
    expect(stored("n-a1")?.status).toBe("open");
  });

  it("does not trust an answer for a different id", async () => {
    intercept = (method) =>
      method === "GET" ? new Response(JSON.stringify({ note: stored("n-a1") })) : undefined;
    const reply = await relay({ method: "PATCH", url: `${BASE}/notes/n-b1`, body: { status: "done" } });
    expect(reply).toMatchObject({ ok: true, status: 404 });
    expect(stored("n-b1")?.status).toBe("open");
  });

  it("withholds a written note that no longer belongs to the site", async () => {
    intercept = (method) =>
      method === "PATCH" ? new Response(JSON.stringify({ note: stored("n-b1") })) : undefined;
    const reply = await relay({ method: "PATCH", url: `${BASE}/notes/n-a1`, body: { status: "done" } });
    expect(reply.ok).toBe(false);
    expect(JSON.stringify(reply)).not.toContain("n-b1");
  });
});

describe("the site comes from the browser, or the relay stays shut (task-14)", () => {
  // Review finding 1: the length limit is about origins, not about the document's whole URL.
  it.each([
    ["a long query", `${A}/shop?q=${"x".repeat(600)}`],
    ["a long blob: URL", `blob:${A}/${"x".repeat(600)}`],
    ["a short blob: URL", `blob:${A}/1234`],
  ])("serves a page with %s", async (_name, url) => {
    const reply = await relay({ method: "GET", url: `${BASE}/notes` }, { ...PAGE_A, url });
    expect(ids(reply)).toEqual(["n-a1", "n-a2"]);
  });

  it.each([
    ["another site", `${B}/shop?q=${"x".repeat(600)}`],
    ["another site's blob:", `blob:${B}/${"x".repeat(600)}`],
    ["an opaque blob:", `blob:null/${"x".repeat(600)}`],
    ["an unparseable value", "x".repeat(600)],
  ])("refuses a long sender URL of %s", async (_name, url) => {
    const reply = await relay({ method: "GET", url: `${BASE}/notes` }, { ...PAGE_A, url });
    expect(reply).toMatchObject({ ok: false, error: { code: "origin_unavailable" } });
    expect(calls).toEqual([]);
  });

  it.each<[string, Sender]>([
    ["opaque", { tab: { id: 7 }, origin: "null", url: `${A}/sandboxed` }],
    ["file://", { tab: { id: 7 }, origin: "file://", url: "file:///home/x.html" }],
    ["missing", { tab: { id: 7, url: `${A}/shop` }, url: `${A}/shop` }],
    ["contradicting", { tab: { id: 7 }, origin: A, url: `${B}/` }],
    ["non-canonical", { tab: { id: 7 }, origin: "https://A.example" }],
    ["extension page", { tab: { id: 7 }, origin: "chrome-extension://own" }],
  ])("refuses a sender with an %s origin", async (_name, sender) => {
    const reply = await relay({ method: "GET", url: `${BASE}/notes` }, sender);
    expect(reply).toMatchObject({ ok: false, error: { code: "origin_unavailable" } });
    expect(calls).toEqual([]);
  });

  it("ignores where the tab has navigated to in the meantime", async () => {
    const reply = await relay({ method: "GET", url: `${BASE}/notes` }, {
      tab: { id: 7, url: `${B}/` },
      origin: A,
      url: `${A}/shop`,
    });
    expect(ids(reply)).toEqual(["n-a1", "n-a2"]);
  });

  it("ignores an origin the page puts into the envelope", async () => {
    const reply = await new Promise<Reply>((resolve) => {
      listener(
        { type: "bluepencil:fetch", origin: B, request: { method: "GET", url: `${BASE}/notes`, headers: {}, origin: B } },
        PAGE_A,
        (value) => resolve(value as Reply),
      );
    });
    expect(ids(reply)).toEqual(["n-a1", "n-a2"]);
  });
});

describe("two profiles on the same hub keep their sites apart", () => {
  const profile = (id: string, origin: string) => ({
    id, connectionId: "hub", source: "local", origins: [{ origin, state: "on" }],
  });
  const PAGE_B: Sender = { tab: { id: 8, url: `${B}/` }, origin: B, url: `${B}/` };

  beforeEach(() => {
    storage = {
      "bluepencil:config:v2": {
        version: 2,
        connections: [{ id: "hub", endpoint: BASE, auth: "token", token: "tok-a" }],
        profiles: [profile("a", A), profile("b", B)],
        catchAllProfileId: null,
        offOrigins: [],
      },
    };
  });

  it("lists only the notes of the sending site", async () => {
    expect(ids(await relay({ method: "GET", url: `${BASE}/notes` }))).toEqual(["n-a1", "n-a2"]);
    expect(ids(await relay({ method: "GET", url: `${BASE}/notes` }, PAGE_B))).toEqual(["n-b1"]);
  });

  it("does not let one app change a note of the other", async () => {
    const reply = await relay({ method: "PATCH", url: `${BASE}/notes/n-b1`, body: { status: "done" } });
    expect(reply).toMatchObject({ ok: true, status: 404 });
    expect(stored("n-b1")?.status).toBe("open");
  });
});

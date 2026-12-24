/**
 * @vitest-environment node — headless suite: no DOM access.
 *
 * The all-notes listing against hostile senders (FR-6.35).
 *
 * The real worker listener (`sw.ts`) receives the message and its `fetch` ends in the real hub handler
 * with notes of two sites. Only the extension's own review page may get the list; what a page, a
 * content script or another extension can send must neither be answered with notes nor reach the hub.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALL_NOTES_MESSAGE } from "../../extension/src/all-notes";
import { checkPageEnvelope } from "../../extension/src/bridge-messages";
import { handleRequest, type HandlerContext } from "../../server/handler";
import { createNote } from "../../src/core/model";

const BASE = "https://hub.example/api/v1/bluepencil";
const EXT = "chrome-extension://own";
const REVIEW = { id: "own", origin: EXT, url: `${EXT}/review.html`, tab: { id: 3, url: `${EXT}/review.html` } };

interface Sender {
  id?: string;
  origin?: string;
  url?: string;
  tab?: { id?: number; url?: string };
}
type Listener = (message: unknown, sender: Sender, sendResponse: (reply: unknown) => void) => boolean;
interface Reply {
  ok: boolean;
  notes?: { id: string }[];
  error?: { code: string; message: string };
}

let context: HandlerContext;
let listener: Listener;
let settings: Record<string, unknown>;
let config: Record<string, unknown> | undefined;
let caches: Record<string, unknown>;
let granted: boolean;
let calls: { method: string; url: string; headers: Record<string, string>; redirect?: string; credentials?: string }[];
let answer: (() => Response) | undefined;

const ask = (sender: Sender, message: Record<string, unknown> = {}): Promise<Reply> =>
  new Promise((resolve) => {
    listener({ type: ALL_NOTES_MESSAGE, connectionId: "conn-v1", ...message }, sender, (reply) => resolve(reply as Reply));
  });

beforeEach(async () => {
  calls = [];
  answer = undefined;
  granted = true;
  settings = { store: "http", endpoint: BASE, auth: "secret", token: "stored-secret" };
  config = undefined;
  caches = {};
  const note = (id: string, origin: string | null) =>
    createNote({ id, type: "text", body: id, origin, anchor: { selector: "#x" } });
  context = {
    base: "/api/v1/bluepencil",
    environment: "dev",
    store: { notes: [note("n-a", "https://a.example"), note("n-b", "https://b.example"), note("n-none", null)] },
  } as unknown as HandlerContext;

  vi.resetModules();
  vi.stubGlobal("self", {});
  vi.stubGlobal("chrome", {
    runtime: {
      id: "own",
      getURL: (path: string) => `${EXT}/${path}`,
      onMessage: { addListener: (cb: Listener) => (listener = cb) },
    },
    action: { onClicked: { addListener: () => undefined } },
    commands: { onCommand: { addListener: () => undefined } },
    storage: {
      local: {
        get: async () => ({
          "bluepencil:settings": settings,
          ...caches,
          ...(config === undefined ? {} : { "bluepencil:config:v2": config }),
        }),
      },
    },
    permissions: { contains: async () => granted },
  });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({
      method: String(init.method),
      url,
      headers: init.headers as Record<string, string>,
      redirect: init.redirect,
      credentials: init.credentials,
    });
    if (answer !== undefined) return answer();
    const target = new URL(url);
    const response = handleRequest(
      { method: String(init.method), url: `${target.pathname}${target.search}`, headers: {} },
      context,
    );
    return new Response(response.body ?? null, { status: response.status });
  });
  await import("../../extension/src/sw");
});

afterEach(() => vi.unstubAllGlobals());

describe("the review page", () => {
  it("gets the notes of all sites and those without one, with a single GET", async () => {
    const reply = await ask(REVIEW);
    expect(reply.ok, JSON.stringify(reply)).toBe(true);
    expect(reply.notes?.map((note) => note.id).sort()).toEqual(["n-a", "n-b", "n-none"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "GET", url: `${BASE}/notes`, redirect: "manual", credentials: "omit" });
    expect(calls[0]?.headers["x-bluepencil-auth"]).toBe("stored-secret");
    expect(JSON.stringify(reply)).not.toContain("stored-secret");
  });

  describe("with several hubs", () => {
    const connection = (id: string, dormant = false) => ({
      id,
      endpoint: `https://${id}.example/api/v1/bluepencil`,
      auth: "secret",
      token: `value-of-${id}`,
      dormant,
    });
    const profile = (id: string, connectionId: string) => ({ id, connectionId, source: "local", origins: [] });

    beforeEach(() => {
      config = {
        version: 2,
        connections: [connection("hub"), connection("second"), connection("idle"), connection("asleep", true)],
        profiles: [profile("1", "hub"), profile("2", "second")],
      };
    });

    it("asks the named hub only, with that hub's credential", async () => {
      expect((await ask(REVIEW, { connectionId: "second", endpoint: "https://evil.example/" })).ok).toBe(true);
      expect(calls.map((call) => call.url)).toEqual(["https://second.example/api/v1/bluepencil/notes"]);
      expect(calls[0]?.headers["x-bluepencil-auth"]).toBe("value-of-second");
    });

    it("asks a hub that only its own app list gives a profile, but not one with an empty list (AC21)", async () => {
      const cache = (id: string, apps: unknown[]) => ({
        [`bluepencil:hub-apps:${id}`]: {
          endpoint: connection(id).endpoint,
          attemptedAt: 0,
          list: { revision: 1, environment: "dev", apps },
        },
      });
      caches = cache("idle", []);
      expect(await ask(REVIEW, { connectionId: "idle" })).toMatchObject({ error: { code: "disallowed_target" } });
      expect(calls).toEqual([]);
      const apps = [{ id: "shop", name: "Shop", origins: [] }];
      caches = { ...cache("idle", apps), ...cache("asleep", apps) };
      expect((await ask(REVIEW, { connectionId: "idle" })).ok).toBe(true);
      expect(calls[0]?.headers["x-bluepencil-auth"]).toBe("value-of-idle");
      expect(await ask(REVIEW, { connectionId: "asleep" })).toMatchObject({ error: { code: "disallowed_target" } });
      expect(calls).toHaveLength(1);
    });

    it("sends no credential over cleartext without the opt-in of that hub", async () => {
      const lan = { ...connection("asleep", true), endpoint: "http://hub.lan/api" };
      const stored = (more: Record<string, unknown>) => ({
        version: 2,
        connections: [{ ...lan, ...more }],
        profiles: [profile("1", "asleep")],
      });
      config = stored({});
      const refused = await ask(REVIEW, { connectionId: "asleep" });
      expect(refused).toMatchObject({ ok: false, error: { code: "insecure_endpoint" } });
      expect(calls).toEqual([]);

      config = stored({ allowInsecureEndpoint: true });
      await ask(REVIEW, { connectionId: "asleep" });
      expect(calls.map((call) => call.url)).toEqual(["http://hub.lan/api/notes"]);
    });

    it.each<[string, unknown]>([
      ["an unreferenced", "idle"],
      ["a dormant unreferenced", "asleep"],
      ["an unknown", "nothing"],
      ["no", undefined],
      ["a non-string", 1],
    ])("refuses %s connection id without a request", async (_name, connectionId) => {
      const reply = await ask(REVIEW, { connectionId, endpoint: BASE });
      expect(reply).toMatchObject({ ok: false, error: { code: "disallowed_target" } });
      expect(calls).toEqual([]);
    });
  });

  it("cannot steer the request: every field of the message is ignored", async () => {
    await ask(REVIEW, {
      url: "https://evil.example/",
      request: { method: "POST", url: `${BASE}/notes/bulk-delete`, headers: { cookie: "x" }, body: "{}" },
    });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([`GET ${BASE}/notes`]);
  });

  it("gets a named refusal and no request without the hub store or the host grant", async () => {
    granted = false;
    expect(await ask(REVIEW)).toMatchObject({ ok: false, error: { code: "permission_missing" } });
    granted = true;
    settings = { ...settings, store: "chromeStorage" };
    expect(await ask(REVIEW)).toMatchObject({ ok: false, error: { code: "disallowed_target" } });
    expect(calls).toEqual([]);
  });

  it.each([
    ["file:///etc", "disallowed_target"],
    ["https://user:pw@hub.example/api", "disallowed_target"],
    ["https://hub.example/api?x=1", "disallowed_target"],
    ["https://hub.example/api#x", "disallowed_target"],
  ])("does not turn the endpoint %s into a request", async (endpoint, code) => {
    settings = { ...settings, endpoint };
    const reply = await ask(REVIEW);
    expect(reply).toMatchObject({ ok: false, error: { code } });
    expect(calls).toEqual([]);
  });

  it("reports a rejected credential, a redirect and an answer that is no list", async () => {
    answer = () => new Response("{}", { status: 401 });
    expect(await ask(REVIEW)).toMatchObject({ ok: false, error: { code: "unauthorised" } });
    answer = () => new Response("oops", { status: 500 });
    expect(await ask(REVIEW)).toMatchObject({ ok: false, error: { code: "hub_error" } });
    answer = () => new Response(null, { status: 302 });
    expect(await ask(REVIEW)).toMatchObject({ ok: false, error: { code: "redirect_not_allowed" } });
    answer = () => new Response("<html>", { status: 200 });
    expect(await ask(REVIEW)).toMatchObject({ ok: false, error: { code: "invalid_response" } });
  });
});

describe("everybody else", () => {
  const page = "https://a.example";
  it.each<[string, Sender]>([
    ["a content script on a website", { id: "own", origin: page, url: `${page}/`, tab: { id: 7, url: `${page}/` } }],
    ["a page that puts the review URL in its own", { id: "own", origin: page, url: `${page}/?${EXT}/review.html` }],
    ["a sender without an origin", { id: "own", url: REVIEW.url }],
    ["a sender without a URL", { id: "own", origin: EXT }],
    ["an opaque document", { id: "own", origin: "null", url: REVIEW.url }],
    ["another page of the extension", { id: "own", origin: EXT, url: `${EXT}/options.html` }],
    ["a look-alike path", { id: "own", origin: EXT, url: `${EXT}/review.html/../options.html` }],
    ["another extension", { ...REVIEW, id: "other" }],
    ["another extension's page", { id: "own", origin: "chrome-extension://other", url: "chrome-extension://other/review.html" }],
    ["an anonymous sender", {}],
  ])("%s gets no notes and causes no request", async (_name, sender) => {
    const reply = await ask(sender);
    expect(reply).toMatchObject({ ok: false, error: { code: "foreign_sender" } });
    expect(reply.notes).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("the page relay still answers with the page's own site only", async () => {
    const reply = await new Promise<{ body?: string }>((resolve) => {
      listener(
        { type: "bluepencil:fetch", request: { method: "GET", url: `${BASE}/notes`, headers: {} } },
        { id: "own", origin: page, url: `${page}/`, tab: { id: 7 } },
        (value) => resolve(value as { body?: string }),
      );
    });
    expect(JSON.parse(reply.body ?? "").notes.map((note: { id: string }) => note.id)).toEqual(["n-a"]);
  });
});

describe("the page channel", () => {
  it("has no kind that leads to the listing", () => {
    for (const kind of [ALL_NOTES_MESSAGE, "list-all-notes", "all-notes", "notes"]) {
      expect(checkPageEnvelope({ source: "bluepencil-page", kind, requestId: "r1" })).toMatchObject({ ok: false });
    }
  });

  it("is not mentioned anywhere in what runs on a page, and no page can open the review page", () => {
    const read = (path: string) => readFileSync(join(process.cwd(), "extension", path), "utf8");
    for (const name of ["bridge.ts", "bridge-messages.ts", "bridge-fetch.ts", "page-relay.ts", "bootstrap.ts", "storage-relay.ts"]) {
      expect(read(`src/${name}`), name).not.toMatch(/all-notes/);
    }
    const manifest = JSON.parse(read("manifest.json")) as Record<string, unknown>;
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
  });
});

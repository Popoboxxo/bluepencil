/**
 * @vitest-environment node — headless suite: no DOM access, so it skips the jsdom set-up cost.
 *
 * The MCP door on the hub (FR-16.8/16.9).
 *
 * Two things are asserted, and they are different claims:
 *   - the rules of the door: POST only, no credential no entry, a claimed protocol version has to be
 *     the one this hub speaks, a parse error is a parse error, `exit` cannot stop the service;
 *   - that both doors really share one store: a note an agent writes over MCP is what the notes API
 *     returns, and a note the notes API stores is what the agent's next `list_notes` sees. That second
 *     claim is the one worth a socket, because a wrong store wiring looks perfectly healthy in a unit
 *     test with a fake — it only fails when the two paths meet.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as nodeRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_BASE_PATH, handleRequest, type HandlerContext, type TokenVerifier } from "../../server/handler";
import { handleMcpRoute } from "../../server/mcp";
import { startServer } from "../../server/index";
import type { StoreFileIo } from "../../src/mcp/tools";

const BASE = DEFAULT_BASE_PATH;
const SHARED = "hub-mcp-shared-value";
type Json = Record<string, unknown>;

let tempDir: string | undefined;
const servers: Array<Awaited<ReturnType<typeof startServer>>> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
  if (tempDir !== undefined) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

function tempStorePath(): string {
  tempDir = mkdtempSync(join(tmpdir(), "bp-hub-mcp-"));
  return join(tempDir, "notes.bluepencil.json");
}

function context(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    store: { notes: [] },
    base: BASE,
    environment: "dev",
    readOnly: false,
    persist: () => undefined,
    ...overrides,
  };
}

/** The store medium, in memory: the same `{read, write}` pair the hub hands over. */
function memoryIo(initial: string | null = null): { io: StoreFileIo; text: () => string | null } {
  let text = initial;
  return {
    io: {
      read: async () => text,
      write: async (next: string) => {
        text = next;
      },
    },
    text: () => text,
  };
}

async function mcp(
  body: unknown,
  options: { method?: string; headers?: Record<string, string>; overrides?: Partial<HandlerContext>; io?: StoreFileIo } = {},
): Promise<{ status: number; body: Json; headers: Record<string, string> }> {
  const { io } = memoryIo();
  const response = await handleMcpRoute(
    {
      method: options.method ?? "POST",
      url: `${BASE}/mcp`,
      headers: options.headers ?? {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    context(options.overrides ?? {}),
    options.io ?? io,
  );
  if (response === null) {
    throw new Error("the MCP door did not answer — this request does not belong to it");
  }
  return {
    status: response.status,
    body: response.body === "" ? {} : (JSON.parse(response.body) as Json),
    headers: response.headers as Record<string, string>,
  };
}

describe("the MCP door: what it accepts", () => {
  it("leaves paths that are not its own to the notes API", async () => {
    const response = await handleMcpRoute(
      { method: "POST", url: `${BASE}/notes`, headers: {}, body: "{}" },
      context(),
      memoryIo().io,
    );
    expect(response).toBe(null);
  });

  it("is POST only — the hub sends nothing on its own", async () => {
    const answered = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { method: "GET" });
    expect(answered.status).toBe(405);
    expect(answered.headers["allow"]).toBe("POST");
  });

  it("refuses a claimed protocol version it does not speak", async () => {
    const good = await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { "mcp-protocol-version": "2024-11-05" } });
    expect(good.status).toBe(200);

    const bad = await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { "mcp-protocol-version": "1999-01-01" } });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain("1999-01-01");
  });

  it("refuses the revision Hermes speaks on a request after the handshake, but not on the handshake itself (#100)", async () => {
    // The client's initialize names ITS revision — a proposal the hub answers with its own
    // (#100). Rejecting that message would refuse the exchange that settles the question.
    const handshake = await mcp(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", clientInfo: { name: "hermes" } },
      },
      { headers: { "mcp-protocol-version": "2025-11-25" } },
    );
    expect(handshake.status).toBe(200);
    // The counter-offer: this hub's revision, never the proposal.
    expect((handshake.body["result"] as Json)["protocolVersion"]).toBe("2024-11-05");

    // Everything after the handshake keeps the strict gate — the negotiated revision applies.
    const after = await mcp(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { headers: { "mcp-protocol-version": "2025-11-25" } },
    );
    expect(after.status).toBe(400);
    expect(JSON.stringify(after.body)).toContain("2025-11-25");

    // The same request with the negotiated revision passes.
    const negotiated = await mcp(
      { jsonrpc: "2.0", id: 3, method: "ping" },
      { headers: { "mcp-protocol-version": "2024-11-05" } },
    );
    expect(negotiated.status).toBe(200);
  });

  it("answers a parse error as a parse error", async () => {
    const answered = await mcp("{not json");
    expect(answered.status).toBe(400);
    expect((answered.body["error"] as Json)["code"]).toBe(-32700);
  });

  it("rejects a non-object payload as an invalid request, never as a 500 (AC-D10)", async () => {
    // The audit's reproduction: body `null`. `needsWrite` used to dereference `null.method` outside
    // any try block and the glue answered 500 with the raw TypeError text (SEC-09).
    for (const body of ["null", "[]", '"ping"', "42"]) {
      const answered = await mcp(body);
      expect(answered.status).toBe(400);
      expect((answered.body["error"] as Json)["code"]).toBe(-32600);
      expect(String((answered.body["error"] as Json)["message"])).toContain("JSON object");
    }
  });

  it("names an unknown method and an unknown tool the way the protocol does", async () => {
    const unknownMethod = await mcp({ jsonrpc: "2.0", id: 1, method: "nope" });
    expect((unknownMethod.body["error"] as Json)["code"]).toBe(-32601);

    const unknownTool = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "no_such_tool" } });
    expect((unknownTool.body["error"] as Json)["code"]).toBe(-32602);
  });

  it("accepts a initialize and answers with its own identity", async () => {
    const answered = await mcp({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", clientInfo: { name: "vitest-agent" } },
    });
    const result = answered.body["result"] as Json;
    expect(answered.status).toBe(200);
    expect(result["protocolVersion"]).toBe("2024-11-05");
    expect((result["serverInfo"] as Json)["name"]).toBe("bluepencil");
  });

  it("executes a notification without answering it", async () => {
    const { io } = memoryIo(JSON.stringify([]));
    const answered = await mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, { io });
    expect(answered.status).toBe(202);
    expect(answered.body).toEqual({});
  });

  it("never lets a caller stop the hub it is talking to", async () => {
    const answered = await mcp({ jsonrpc: "2.0", id: 9, method: "exit" });
    expect(answered.status).toBe(200);
    expect((answered.body["error"] as Json)["code"]).toBe(-32601);
    expect(String((answered.body["error"] as Json)["message"])).toContain("keeps running");
  });
});

/**
 * The browser preflight (#102). A cross-origin MCP client sends `OPTIONS` before it can know a
 * credential, so the answer has to be CORS metadata only — and it has to name every header the real
 * request carries, or the browser drops that request before it is sent.
 */
describe("the MCP door: the CORS preflight (#102)", () => {
  it("answers OPTIONS with the CORS headers and needs no credential", async () => {
    const answered = await mcp(
      {},
      { method: "OPTIONS", overrides: { cors: "*", authSecret: SHARED } },
    );

    expect(answered.status).toBe(204);
    expect(answered.body).toEqual({});
    expect(answered.headers["access-control-allow-origin"]).toBe("*");

    // The preflight names what this door documents and nothing else: no `GET`/`PATCH` from the notes
    // vocabulary may leak into the MCP answer (#102).
    expect(answered.headers["access-control-allow-methods"]).toBe("POST, OPTIONS");

    const allowed = (answered.headers["access-control-allow-headers"] ?? "").toLowerCase();
    for (const name of ["content-type", "authorization", "x-bluepencil-auth", "mcp-protocol-version"]) {
      expect(allowed, name).toContain(name);
    }
  });

  it("keeps the 405 without --cors, because there is no cross-origin caller to answer", async () => {
    const answered = await mcp({}, { method: "OPTIONS", overrides: { authSecret: SHARED } });

    expect(answered.status).toBe(405);
    expect(answered.headers["allow"]).toBe("POST");
    expect(answered.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("keeps the credential gate on the POST itself while CORS is on", async () => {
    const refused = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { overrides: { cors: "*", authSecret: SHARED } },
    );
    expect(refused.status).toBe(401);

    const allowed = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { overrides: { cors: "*", authSecret: SHARED }, headers: { "x-bluepencil-auth": SHARED } },
    );
    expect(allowed.status).toBe(200);
  });

  it("answers the preflight through a running hub, before the credential gate", async () => {
    // The hub routes the MCP door before the notes handler, so a unit call alone cannot prove the
    // wiring. This drives the real socket with a real auth secret and no credential at all.
    const server = await startServer({
      storePath: tempStorePath(),
      port: 0,
      authSecret: SHARED,
      cors: "*",
      quiet: true,
    });
    servers.push(server);

    const response = await fetch(`http://127.0.0.1:${server.port}${BASE}/mcp`, {
      method: "OPTIONS",
      headers: { origin: "https://app.example", "access-control-request-method": "POST" },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect((response.headers.get("access-control-allow-methods") ?? "").toLowerCase()).toContain("post");
  });
});

describe("the MCP door: who gets in", () => {
  it("needs the credential the notes API needs", async () => {
    const refused = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { overrides: { authSecret: SHARED } });
    expect(refused.status).toBe(401);

    const allowed = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { overrides: { authSecret: SHARED }, headers: { "x-bluepencil-auth": SHARED } },
    );
    expect(allowed.status).toBe(200);
  });

  it("lets a read-scoped device read, and stops it from writing", async () => {
    // A POST looks like a write; the message decides. Otherwise a read-only device could never call a
    // read tool over HTTP, which is the whole point of the door.
    const verifier: TokenVerifier = (_token, required) =>
      required === "read" ? { ok: true, device: "graph-viewer" } : { ok: false, reason: "insufficient-scope" };
    const overrides: Partial<HandlerContext> = { verifyToken: verifier };
    const headers = { authorization: "Bearer whatever" };

    const reading = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_notes", arguments: {} } },
      { overrides, headers },
    );
    expect(reading.status).toBe(200);
    expect((reading.body["result"] as Json)["content"]).toBeDefined();

    const writing = await mcp(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "create_note", arguments: { body: "should not land" } },
      },
      { overrides, headers },
    );
    expect(writing.status).toBe(403);
    expect(String((writing.body["error"] as Json)["message"])).toContain("insufficient-scope");
  });

  it("refuses a write on a read-only hub as a refusal of the tool, not of the protocol", async () => {
    const answered = await mcp(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "create_note", arguments: { body: "nope", selector: "#a" } },
      },
      { overrides: { readOnly: true } },
    );
    expect(answered.status).toBe(200);
    const result = answered.body["result"] as Json;
    expect(result["isError"]).toBe(true);
    expect(JSON.stringify(result)).toMatch(/read-only/i);
  });
});

describe("the MCP door: Host gate and credential split (AC-D12)", () => {
  /** What `listen()` reports for the default `--host 127.0.0.1`. */
  const LOOPBACK = { host: "127.0.0.1", port: 8787 } as const;
  const ADMIN = "hub-mcp-admin-value";

  it("refuses a foreign Host with 403 host_not_allowed", async () => {
    // The door is reachable by an agent without a child process, which makes it as interesting to a
    // rebound page as the notes API — so it asks the same Host gate, with no MCP-specific bypass.
    const refused = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { headers: { host: "evil.example" }, overrides: { bind: LOOPBACK } },
    );
    expect(refused.status).toBe(403);
    expect((refused.body["error"] as Json)["code"]).toBe("host_not_allowed");
  });

  it("answers the same request under a loopback Host", async () => {
    const allowed = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { headers: { host: "localhost:8787" }, overrides: { bind: LOOPBACK } },
    );
    expect(allowed.status).toBe(200);
    expect(allowed.body["result"]).toBeDefined();
  });

  it("needs a credential for a read tool and for a write tool", async () => {
    const overrides: Partial<HandlerContext> = { authSecret: SHARED };

    const reading = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_notes", arguments: {} } },
      { overrides },
    );
    expect(reading.status).toBe(401);
    expect((reading.body["error"] as Json)["code"]).toBe("unauthorized");

    // The write tool is not a second gate that can be reached without the first: the identity check
    // answers 401 before the write scope is even asked about.
    const writing = await mcp(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "create_note", arguments: { body: "should not land", selector: "#a" } },
      },
      { overrides },
    );
    expect(writing.status).toBe(401);
    expect((writing.body["error"] as Json)["code"]).toBe("unauthorized");
  });

  it("never accepts the admin secret at the MCP door", async () => {
    const overrides: Partial<HandlerContext> = { authSecret: SHARED, adminSecret: ADMIN };

    const refused = await mcp(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_notes", arguments: {} } },
      { overrides, headers: { "x-bluepencil-auth": ADMIN } },
    );
    expect(refused.status).toBe(401);
    expect((refused.body["error"] as Json)["code"]).toBe("unauthorized");

    // Control: the same value is the operator's bridge on the notes routes — that is why the door
    // has to say no explicitly rather than by accident.
    const notes = handleRequest(
      {
        method: "GET",
        url: `${BASE}/notes`,
        headers: { "x-bluepencil-auth": ADMIN },
        body: "",
      },
      context(overrides),
    );
    expect(notes.status).toBe(200);
  });
});

describe("the MCP door: one store, two doors (FR-16.9)", () => {
  function post(port: number, path: string, payload: unknown, headers: Record<string, string>): Promise<{ status: number; body: Json }> {
    return new Promise((resolvePromise, rejectPromise) => {
      const text = JSON.stringify(payload);
      const request = nodeRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method: "POST",
          headers: { "content-type": "application/json", "content-length": Buffer.byteLength(text), ...headers },
        },
        (response) => {
          let received = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => {
            received += chunk;
          });
          response.on("end", () =>
            resolvePromise({ status: response.statusCode ?? 0, body: JSON.parse(received) as Json }),
          );
        },
      );
      request.on("error", rejectPromise);
      request.end(text);
    });
  }

  function get(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; body: Json }> {
    return new Promise((resolvePromise, rejectPromise) => {
      const request = nodeRequest({ host: "127.0.0.1", port, path, method: "GET", headers }, (response) => {
        let received = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          received += chunk;
        });
        response.on("end", () =>
          resolvePromise({ status: response.statusCode ?? 0, body: JSON.parse(received) as Json }),
        );
      });
      request.on("error", rejectPromise);
      request.end();
    });
  }

  it("shows each door what the other one wrote", async () => {
    const storePath = tempStorePath();
    const auth = { "x-bluepencil-auth": SHARED };
    const server = await startServer({
      storePath,
      port: 0,
      host: "127.0.0.1",
      authSecret: SHARED,
      quiet: true,
    });
    servers.push(server);

    const agentNote = "written by the agent over MCP";
    const written = await post(
      server.port,
      `${BASE}/mcp`,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "create_note",
          arguments: { body: agentNote, type: "text", intent: "implement", route: "/checkout", selector: "#pay" },
        },
      },
      auth,
    );
    expect(written.status).toBe(200);
    expect((written.body["result"] as Json)["isError"]).toBeUndefined();

    // The browser door reads the same set — no file was opened twice, no copy was left stale.
    const notes = await get(server.port, `${BASE}/notes`, auth);
    expect(notes.status).toBe(200);
    expect((notes.body["notes"] as Json[]).map((note) => note["body"])).toContain(agentNote);

    // …and the other direction: a note stored by the notes API is what the agent's next call sees.
    const browserNote = "written by the browser";
    const created = await post(
      server.port,
      `${BASE}/notes`,
      {
        body: browserNote,
        type: "text",
        intent: "feedback",
        author: "daniel",
        authorType: "human",
        anchor: { route: "/cart", selector: "#total" },
      },
      auth,
    );
    expect(created.status).toBe(200);

    const listed = await post(
      server.port,
      `${BASE}/mcp`,
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_notes", arguments: {} } },
      auth,
    );
    const text = JSON.stringify(listed.body);
    expect(text).toContain(browserNote);
    expect(text).toContain(agentNote);

    // One file, one format: the hub's own bundle, written by both doors.
    const stored = JSON.parse(readFileSync(storePath, "utf8")) as Json;
    expect(stored["kind"]).toBe("bluepencil.bundle");
    expect((stored["notes"] as Json[]).length).toBe(2);
  });
});

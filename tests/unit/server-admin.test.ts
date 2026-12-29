/**
 * @vitest-environment node — starts real servers on real ports, same reasoning as
 * server-token-wiring.test.ts: the class of bug this surface invites is a wiring gap (a parsed flag
 * that never reaches the context), which a hand-built context cannot see.
 *
 * The admin surface ({base}/admin and its routes): existence rules, its own gate, the notes bridge
 * it rides on, and token issuing/revocation being live *and* durable.
 */
import { afterEach, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseServerArgs, startServer, type ServerOptions } from "../../server/index";
import { adminGate, handleAdmin, verifyOperatorSecret } from "../../server/admin";
import { handleRequest, type AdminThrottle, type HandlerContext } from "../../server/handler";
import { hubFetchPolicy, validateHubRequest } from "../../extension/src/hub-fetch";
import {
  createViewerSessions,
  createViewerTickets,
  type ViewerOptions,
} from "../../server/viewer";

const ADMIN = "admin-fixture-secret-1";
const CLIENT_CREDENTIAL = "hub-fixture-secret-1";
const KEY = "signing-key-admin-1";

interface Running {
  port: number;
  close: () => Promise<void>;
}

const started: Running[] = [];
const dirs: string[] = [];

afterEach(async () => {
  while (started.length > 0) await started.pop()?.close();
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function freshDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bp-admin-"));
  dirs.push(dir);
  return dir;
}

async function serve(options: Partial<ServerOptions>): Promise<{ port: number; dir: string }> {
  const dir = freshDir();
  const storePath = join(dir, "notes.json");
  writeFileSync(storePath, JSON.stringify({ notes: [] }), "utf8");
  const running = await startServer({ storePath, port: 0, environment: "dev", quiet: true, ...options });
  started.push(running);
  return { port: running.port, dir };
}

async function call(
  port: number,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<{ status: number; body: string; json: Record<string, unknown>; headers: Headers }> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: init.method ?? "GET", headers, body });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    /* the HTML route answers non-JSON on purpose */
  }
  return { status: response.status, body: text, json: parsed, headers: response.headers };
}

describe("the admin surface exists only where it was switched on", () => {
  it("is not there at all without --admin-secret", async () => {
    const { port } = await serve({ authSecret: CLIENT_CREDENTIAL });

    const page = await call(port, "/api/v1/bluepencil/admin", { headers: { "x-bluepencil-admin": ADMIN } });
    const status = await call(port, "/api/v1/bluepencil/admin/status", { headers: { "x-bluepencil-admin": ADMIN } });

    // 404, not 401: an admin surface that merely looks locked still advertises itself.
    expect(page.status).toBe(404);
    expect(status.status).toBe(404);
  });

  it("answers the page without a credential — the secret is typed into it, not read from it", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const page = await call(port, "/api/v1/bluepencil/admin");

    expect(page.status).toBe(200);
    expect(page.body).toContain("Bluepencil");
  });

  it("refuses its routes without the admin header, and with the wrong value", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const missing = await call(port, "/api/v1/bluepencil/admin/status");
    const wrong = await call(port, "/api/v1/bluepencil/admin/status", { headers: { "x-bluepencil-admin": "not-it" } });

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(JSON.stringify(missing.json)).toContain("x-bluepencil-admin");
  });

  it("describes itself to the operator who holds the secret", async () => {
    const { port } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL });

    const status = await call(port, "/api/v1/bluepencil/admin/status", { headers: { "x-bluepencil-admin": ADMIN } });

    expect(status.status).toBe(200);
    expect(status.json.admin).toBe(true);
    expect(status.json.auth).toBe("secret");
    expect(status.json.tokenIssuing).toBe(false);
    expect(status.json.notes).toBe(0);
  });
});

describe("the admin status names every accepted client credential (#112)", () => {
  /**
   * The bug (#112): `auth` named only the strongest credential, so a hub that accepted both a
   * signed token and the shared secret looked like a token-only hub. `auth` now says
   * `token+secret`, and the additive `credentials` list names them in acceptance order.
   */
  async function statusOf(options: Partial<ServerOptions>): Promise<Record<string, unknown>> {
    const { port } = await serve({ adminSecret: ADMIN, ...options });
    const status = await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": ADMIN } });
    expect(status.status).toBe(200);
    return status.json;
  }

  it("reports a token-only hub as token / [token]", async () => {
    const json = await statusOf({ tokenKey: KEY });
    expect(json.auth).toBe("token");
    expect(json.credentials).toEqual(["token"]);
  });

  it("reports a secret-only hub as secret / [secret]", async () => {
    const json = await statusOf({ authSecret: CLIENT_CREDENTIAL });
    expect(json.auth).toBe("secret");
    expect(json.credentials).toEqual(["secret"]);
  });

  it("reports a hub that accepts both as token+secret / [token, secret]", async () => {
    const json = await statusOf({ authSecret: CLIENT_CREDENTIAL, tokenKey: KEY });
    expect(json.auth).toBe("token+secret");
    // Token first: the stronger credential is the one a client should prefer.
    expect(json.credentials).toEqual(["token", "secret"]);
  });

  it("reports a hub without a client credential as none / []", async () => {
    const json = await statusOf({});
    expect(json.auth).toBe("none");
    expect(json.credentials).toEqual([]);
  });

  it("carries no credential value in the status payload", async () => {
    const json = await statusOf({ authSecret: CLIENT_CREDENTIAL, tokenKey: KEY });
    const body = JSON.stringify(json);
    expect(body).not.toContain(CLIENT_CREDENTIAL);
    expect(body).not.toContain(KEY);
    expect(body).not.toContain(ADMIN);
  });

  it("actually accepts both credentials on the notes routes", async () => {
    // The status answer is only true if the gate behind it is: this is the premise of #108 — a
    // hub with a token key must not have stopped accepting the shared secret.
    const { port } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL, tokenKey: KEY });

    const viaSecret = await call(port, `${API}/notes`, {
      headers: { "x-bluepencil-auth": CLIENT_CREDENTIAL },
    });
    expect(viaSecret.status).toBe(200);

    const minted = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "both-credential-device" },
    });
    expect(minted.status).toBe(201);
    const viaToken = await call(port, `${API}/notes`, {
      headers: { authorization: "Bearer " + String(minted.json.token) },
    });
    expect(viaToken.status).toBe(200);
  });
});

describe("the admin status reports OIDC for the connect tab (FR-6.36)", () => {
  async function statusOf(options: Partial<ServerOptions>): Promise<Record<string, unknown>> {
    const { port } = await serve({ adminSecret: ADMIN, ...options });
    const status = await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": ADMIN } });
    return status.json;
  }

  it("is false without OIDC and true with it", async () => {
    expect((await statusOf({})).oidc).toBe(false);
    // The hub loads the keys at start, so the key set is inlined instead of served.
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const keys = [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }];
    const oidc = {
      issuer: "https://login.example.test",
      audience: "bp",
      jwksUrl: `data:application/json,${encodeURIComponent(JSON.stringify({ keys }))}`,
    };
    expect((await statusOf({ oidc })).oidc).toBe(true);
  });

  it("serves no shared secret and no token key in the page or the responses it fills blocks from", async () => {
    const { port } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL, tokenKey: KEY });
    for (const path of [`${API}/admin`, `${API}/admin/status`, `${API}/config`]) {
      const answer = await call(port, path, { headers: { "x-bluepencil-admin": ADMIN } });
      expect(answer.status, path).toBe(200);
      expect(answer.body, path).not.toContain(CLIENT_CREDENTIAL);
      expect(answer.body, path).not.toContain(KEY);
    }
  });
});

describe("the admin secret bridges to the notes API", () => {
  it("edits notes with the one credential the page holds", async () => {
    const { port } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL });

    const refused = await call(port, "/api/v1/bluepencil/notes");
    const created = await call(port, "/api/v1/bluepencil/notes", {
      method: "POST",
      headers: { "x-bluepencil-auth": ADMIN },
      body: { type: "text", body: "from the admin page", anchor: { selector: "main", route: "/probe" } },
    });

    // The hub's client credential alone still gates the door; the admin value is the second key.
    expect(refused.status).toBe(401);
    expect(created.status).toBe(200);

    const status = await call(port, "/api/v1/bluepencil/admin/status", { headers: { "x-bluepencil-admin": ADMIN } });
    expect(status.json.notes).toBe(1);
  });
});

describe("token issuing and revocation", () => {
  it("says plainly that it cannot mint without a signing key", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const mint = await call(port, "/api/v1/bluepencil/admin/devices", {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "laptop" },
    });

    expect(mint.status).toBe(409);
    expect(JSON.stringify(mint.json)).toContain("--token-key");
  });

  it("mints a token the hub accepts at once, and records it in the registry", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const mint = await call(port, "/api/v1/bluepencil/admin/devices", {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "caro-laptop", scope: ["read", "write"] },
    });

    expect(mint.status).toBe(201);
    const token = String(mint.json.token);
    const works = await call(port, "/api/v1/bluepencil/notes", {
      headers: { authorization: "Bearer " + token },
    });
    expect(works.status).toBe(200);

    const registry = JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")) as Array<Record<string, unknown>>;
    expect(registry).toHaveLength(1);
    expect(registry[0]?.device).toBe("caro-laptop");
    expect(registry[0]?.revoked).toBe(false);
  });

  it("revokes at once and durably — the file is what a restart reads", async () => {
    // An existing, empty list in a directory the test owns (serve() makes its own for the store); the
    // missing file is covered by hub-revocation-restart.test.ts.
    const revocationDir = freshDir();
    const revocationPath = join(revocationDir, "revoked.json");
    writeFileSync(revocationPath, "[]", "utf8");
    const { port, dir } = await serve({ adminSecret: ADMIN, tokenKey: KEY, revokedPath: revocationPath });

    const mint = await call(port, "/api/v1/bluepencil/admin/devices", {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "tablet" },
    });
    const token = String(mint.json.token);
    const jti = String(mint.json.jti);

    const revoked = await call(port, "/api/v1/bluepencil/admin/devices/revoke", {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { jti },
    });

    expect(revoked.status).toBe(200);
    expect(revoked.json.durable).toBe(true);
    const refused = await call(port, "/api/v1/bluepencil/notes", {
      headers: { authorization: "Bearer " + token },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    // live and on disk
    expect(JSON.parse(readFileSync(revocationPath, "utf8"))).toContain(jti);
    const registry = JSON.parse(readFileSync(join(dir, "devices.json"), "utf8")) as Array<Record<string, unknown>>;
    expect(registry[0]?.revoked).toBe(true);
  });

  it("validates what it is asked to mint", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const empty = await call(port, "/api/v1/bluepencil/admin/devices", {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "  " },
    });
    const badScope = await call(port, "/api/v1/bluepencil/admin/devices", {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "ok", scope: ["admin"] },
    });

    expect(empty.status).toBe(400);
    expect(badScope.status).toBe(400);
  });
});

describe("the flag itself", () => {
  it("refuses an empty value, because that reads as a typo rather than as off", () => {
    const parsed = parseServerArgs(["--store", "x.json", "--admin-secret", ""]);
    expect(typeof parsed).toBe("string");
    expect(String(parsed)).toContain("--admin-secret must not be empty");
  });

  it("reaches the options from the environment as well", () => {
    // The environment is read by the argument parser (the CLI's entry into these options), not by
    // `startServer` — so the wiring that matters is parser → ServerOptions.
    process.env.BLUEPENCIL_ADMIN_SECRET = ADMIN;
    try {
      const parsed = parseServerArgs(["--store", join(freshDir(), "notes.json")]);
      expect(typeof parsed).not.toBe("string");
      expect((parsed as ServerOptions).adminSecret).toBe(ADMIN);
    } finally {
      delete process.env.BLUEPENCIL_ADMIN_SECRET;
    }
  });
});

/* ------------------------------------------------------------------------------------------------
 * PR #106 review fixes — the admin surface's credential bridge, CORS, input limits, throttling and
 * its behaviour around a broken device registry. These are contract claims about what goes over the
 * wire, so they are asserted against a real socket for the same reason as the tests above: a parsed
 * option that never reaches the context looks healthy in a hand-built context.
 * ---------------------------------------------------------------------------------------------- */

const API = "/api/v1/bluepencil";

describe("the admin secret is a notes credential and nothing more", () => {
  it("[FR-6.8] edits notes on a token-only hub with the admin secret alone", async () => {
    // No --auth-secret: the only client credentials are signed tokens. The admin secret is still
    // enough for the notes API, because that is the one credential the page holds.
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const listed = await call(port, `${API}/notes`, { headers: { "x-bluepencil-auth": ADMIN } });
    expect(listed.status).toBe(200);

    const created = await call(port, `${API}/notes`, {
      method: "POST",
      headers: { "x-bluepencil-auth": ADMIN },
      body: { type: "text", body: "from the admin page", anchor: { selector: "main", route: "/settings" } },
    });
    expect(created.status).toBe(200);
    const note = created.json.note as Record<string, unknown> | undefined;
    expect(typeof note?.id).toBe("string");

    const patched = await call(port, `${API}/notes/${String(note?.id)}`, {
      method: "PATCH",
      headers: { "x-bluepencil-auth": ADMIN },
      body: { status: "done" },
    });
    expect(patched.status).toBe(200);
    expect((patched.json.note as Record<string, unknown> | undefined)?.status).toBe("done");
  });

  it("[FR-6.8] does not open the MCP door", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const refused = await call(port, `${API}/mcp`, {
      method: "POST",
      headers: { "x-bluepencil-auth": ADMIN },
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(refused.status).toBe(401);

    // The same request with the credential this door actually speaks is accepted.
    const mint = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "caro-laptop", scope: ["read"] },
    });
    const token = String(mint.json.token);
    const allowed = await call(port, `${API}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.body).toContain("tools");
  });

  it("[FR-6.8] does not switch authentication on by itself", async () => {
    // An admin secret is an operator credential, not a client one: without --auth-secret or
    // --token-key the notes API stays open, exactly as it was before the flag existed.
    const { port } = await serve({ adminSecret: ADMIN });

    const open = await call(port, `${API}/notes`);
    expect(open.status).toBe(200);
  });
});

describe("CORS on the admin surface", () => {
  it("[FR-6.8] carries CORS headers and answers a preflight when CORS is configured", async () => {
    const { port } = await serve({ adminSecret: ADMIN, cors: "*" });

    const status = await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": ADMIN } });
    expect(status.status).toBe(200);
    expect(status.headers.get("access-control-allow-origin")).toBe("*");

    // A refusal is still an answer from this surface: a browser script must be able to read why
    // it was refused, so the CORS vocabulary is on the error too.
    const refused = await call(port, `${API}/admin/status`);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("access-control-allow-origin")).toBe("*");

    const preflight = await call(port, `${API}/admin/status`, { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect((preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase()).toContain("x-bluepencil-admin");
    // `/admin/status` documents GET only, so the preflight must not advertise the notes API's
    // `POST`/`PATCH` (#102).
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
  });

  it("[FR-6.8] refuses OPTIONS on the admin surface when no CORS origin is configured", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const preflight = await call(port, `${API}/admin/status`, { method: "OPTIONS" });
    expect(preflight.status).toBe(405);
  });
});

describe("a corrupt device registry is reported, not swallowed", () => {
  it("[FR-6.8] answers 500 registry_unreadable and leaves the file bytes alone", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN, tokenKey: KEY });
    const registryPath = join(dir, "devices.json");
    // Truncated on purpose: a registry the hub cannot parse must not read as "no devices yet".
    const corrupt = "{ this is not the registry";
    writeFileSync(registryPath, corrupt, "utf8");

    const listed = await call(port, `${API}/admin/devices`, { headers: { "x-bluepencil-admin": ADMIN } });
    expect(listed.status).toBe(500);
    const error = listed.json.error as Record<string, unknown> | undefined;
    expect(error?.code).toBe("registry_unreadable");

    const minted = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "caro-laptop" },
    });
    expect(minted.status).toBe(500);
    // A failed write must not turn the operator's broken file into a silently empty one.
    expect(readFileSync(registryPath, "utf8")).toBe(corrupt);
  });

  it("[FR-6.8] still answers status 200 with a devicesError", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN, tokenKey: KEY });
    writeFileSync(join(dir, "devices.json"), "not json at all", "utf8");

    const status = await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": ADMIN } });
    expect(status.status).toBe(200);
    expect(typeof status.json.devicesError).toBe("string");
    expect(String(status.json.devicesError).length).toBeGreaterThan(0);
  });

  it("[FR-6.8] still revokes live and durably without clobbering the registry", async () => {
    const revocationDir = freshDir();
    const revocationPath = join(revocationDir, "revoked.json");
    writeFileSync(revocationPath, "[]", "utf8");
    const { port, dir } = await serve({ adminSecret: ADMIN, tokenKey: KEY, revokedPath: revocationPath });
    const registryPath = join(dir, "devices.json");
    const corrupt = "{ broken registry";
    writeFileSync(registryPath, corrupt, "utf8");

    const jti = "jti-revoked-while-registry-broken";
    const revoked = await call(port, `${API}/admin/devices/revoke`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { jti },
    });

    expect(revoked.status).toBe(200);
    expect(revoked.json.revoked).toBe(jti);
    expect(revoked.json.durable).toBe(true);
    expect(typeof revoked.json.registryError).toBe("string");
    expect(JSON.parse(readFileSync(revocationPath, "utf8"))).toContain(jti);
    expect(readFileSync(registryPath, "utf8")).toBe(corrupt);
  });
});

describe("revoking an id the registry has never seen", () => {
  it("[FR-6.8] revokes durably without claiming it was live only", async () => {
    const revocationDir = freshDir();
    const revocationPath = join(revocationDir, "revoked.json");
    writeFileSync(revocationPath, "[]", "utf8");
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY, revokedPath: revocationPath });

    const jti = "jti-unknown-9f3c";
    const revoked = await call(port, `${API}/admin/devices/revoke`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { jti },
    });

    expect(revoked.status).toBe(200);
    expect(revoked.json.revoked).toBe(jti);
    expect(revoked.json.known).toBe(false);
    expect(revoked.json.durable).toBe(true);
    expect(JSON.parse(readFileSync(revocationPath, "utf8"))).toContain(jti);
    // The id is on disk; telling the operator "live only" would be a false statement.
    expect(String(revoked.json.note ?? "")).not.toContain("live only");
  });
});

describe("the admin page address", () => {
  it("[FR-6.8] answers at /admin and /admin/ alike", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const bare = await call(port, `${API}/admin`);
    const slash = await call(port, `${API}/admin/`);

    expect(bare.status).toBe(200);
    expect(slash.status).toBe(200);
    expect(bare.body).toContain("Bluepencil");
    expect(slash.body).toContain("Bluepencil");
  });

  it("[FR-6.8] answers 404 for an unknown path under the surface", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const unknown = await call(port, `${API}/admin/nope`, { headers: { "x-bluepencil-admin": ADMIN } });

    expect(unknown.status).toBe(404);
    expect((unknown.json.error as Record<string, unknown> | undefined)?.code).toBe("not_found");
  });
});

describe("the devices list reports the live revocation set", () => {
  it("[FR-6.8] marks a record revoked when the live set holds its jti", () => {
    // The record on disk says `revoked: false`, but this process holds the revocation. The list
    // must report what the hub actually does, not what a stale file says.
    const dir = freshDir();
    const devicesPath = join(dir, "devices.json");
    writeFileSync(
      devicesPath,
      JSON.stringify([
        {
          jti: "jti-live-1",
          device: "caro-laptop",
          scope: ["read"],
          createdAt: "2026-01-01T00:00:00.000Z",
          expiresAt: "2027-01-01T00:00:00.000Z",
          revoked: false,
        },
      ]),
      "utf8",
    );
    const context: HandlerContext = {
      store: { notes: [] },
      base: API,
      environment: "dev",
      adminSecret: ADMIN,
      devicesPath,
      revokedTokens: new Set(["jti-live-1"]),
    };

    const response = handleAdmin(
      { method: "GET", url: `${API}/admin/devices`, headers: { "x-bluepencil-admin": ADMIN } },
      context,
    );

    expect(response?.status).toBe(200);
    const body = JSON.parse(response?.body ?? "{}") as { devices?: Array<Record<string, unknown>> };
    expect(body.devices?.[0]?.revoked).toBe(true);
  });
});

describe("a host that wired no revoker", () => {
  it("[FR-6.8] refuses with 409 revocation_unavailable instead of claiming a revocation", () => {
    const context: HandlerContext = {
      store: { notes: [] },
      base: API,
      environment: "dev",
      adminSecret: ADMIN,
    };

    const response = handleAdmin(
      {
        method: "POST",
        url: `${API}/admin/devices/revoke`,
        headers: { "x-bluepencil-admin": ADMIN },
        body: JSON.stringify({ jti: "jti-x" }),
      },
      context,
    );

    expect(response?.status).toBe(409);
    const body = JSON.parse(response?.body ?? "{}") as {
      error?: { code?: string };
      revoked?: unknown;
      durable?: unknown;
    };
    expect(body.error?.code).toBe("revocation_unavailable");
    expect(body.revoked).toBeUndefined();
    expect(body.durable).toBeUndefined();
  });
});

describe("the admin secret's minimum length", () => {
  it("[NFR-13] refuses a secret shorter than 16 characters and names the minimum", () => {
    const parsed = parseServerArgs(["--store", join(freshDir(), "notes.json"), "--admin-secret", "a".repeat(15)]);

    expect(typeof parsed).toBe("string");
    expect(String(parsed)).toContain("16");
  });

  it("[NFR-13] accepts a 16-character secret", () => {
    const secret = "a".repeat(16);
    const parsed = parseServerArgs(["--store", join(freshDir(), "notes.json"), "--admin-secret", secret]);

    expect(typeof parsed).not.toBe("string");
    expect((parsed as ServerOptions).adminSecret).toBe(secret);
  });
});

describe("failed admin-secret checks are throttled per remote", () => {
  it("[FR-6.8] answers 429 with retry-after after ten failures", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const refused = await call(port, `${API}/admin/status`, {
        headers: { "x-bluepencil-admin": `wrong-secret-${attempt}` },
      });
      statuses.push(refused.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401, 401, 401, 401, 401]);

    const throttled = await call(port, `${API}/admin/status`, {
      headers: { "x-bluepencil-admin": "wrong-secret-again" },
    });
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).toBe("300");
  });

  it("[FR-6.8] a successful check resets the counter", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    for (let attempt = 0; attempt < 9; attempt += 1) {
      await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": `wrong-secret-${attempt}` } });
    }
    const accepted = await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": ADMIN } });
    expect(accepted.status).toBe(200);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const refused = await call(port, `${API}/admin/status`, {
        headers: { "x-bluepencil-admin": `wrong-after-success-${attempt}` },
      });
      expect(refused.status).toBe(401);
    }
  });
});

/* ------------------------------------------------------------------------------------------------
 * RT-04 (spec §2.3, §4.5, §5.3): the `verifyOperatorSecret` refactor keeps every status code and
 * text, but changes what spends the `admin` budget — a *wrong* value does, a *missing* one does not.
 * The launcher (Task 7) calls the same function with its `?k=` value; both doors share one budget.
 *
 * This block is the canonical unit definition of RT-04. The RT-04 copy in
 * `viewer-surface.integration.test.ts` is only the wire re-observation of this contract.
 * ---------------------------------------------------------------------------------------------- */

describe("operator-secret verification and the shared admin budget (RT-04)", () => {
  it("[FR-6.16] a missing x-bluepencil-admin is 401 and spends no budget", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    // Far more than a whole budget: none of these is a guess, so none may count.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const missing = await call(port, `${API}/admin/status`);
      expect(missing.status).toBe(401);
      expect((missing.json.error as Record<string, unknown> | undefined)?.code).toBe("unauthorized");
    }

    // The first *wrong* value is therefore still the first failure: ten are admitted, no 429 yet.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const wrong = await call(port, `${API}/admin/status`, {
        headers: { "x-bluepencil-admin": `wrong-${attempt}` },
      });
      expect(wrong.status).toBe(401);
    }

    // The eleventh guess is the one that finds the budget exhausted — with the unchanged answer.
    const throttled = await call(port, `${API}/admin/status`, {
      headers: { "x-bluepencil-admin": "wrong-after-budget" },
    });
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).toBe("300");
    expect((throttled.json.error as Record<string, unknown> | undefined)?.code).toBe("too_many_attempts");
  });

  it("[FR-6.16] a wrong value spends budget; a missing one stays 401 even when exhausted", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const wrong = await call(port, `${API}/admin/status`, {
        headers: { "x-bluepencil-admin": `wrong-${attempt}` },
      });
      expect(wrong.status).toBe(401);
    }
    const throttled = await call(port, `${API}/admin/status`, {
      headers: { "x-bluepencil-admin": "wrong-after-budget" },
    });
    expect(throttled.status).toBe(429);

    // Missing is not a guess: it is checked before the brake (spec §2.3 rule 2 before rule 3), so
    // it keeps the same 401/hint it has always answered with and does not become a 429.
    const missing = await call(port, `${API}/admin/status`);
    expect(missing.status).toBe(401);
    expect(JSON.stringify(missing.json)).toContain("x-bluepencil-admin");
  });

  it("[FR-6.16] /admin/* and the launcher share one admin budget", () => {
    // The launcher (Task 7) is another caller of `verifyOperatorSecret()` with its `?k=` value. The
    // sharing is the contract "one secret, one budget": five wrong header values plus five wrong
    // launcher values are ten failures, and the eleventh attempt through either door is throttled.
    let failures = 0;
    const throttle: AdminThrottle = {
      allow: (_remote, kind = "admin") => kind !== "admin" || failures < 10,
      failure: (_remote, kind = "admin") => {
        if (kind === "admin") failures += 1;
      },
      success: (_remote, kind = "admin") => {
        if (kind === "admin") failures = 0;
      },
    };
    const context: HandlerContext = {
      store: { notes: [] },
      base: API,
      environment: "dev",
      adminSecret: ADMIN,
      adminThrottle: throttle,
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const gate = adminGate(
        {
          method: "GET",
          url: `${API}/admin/status`,
          headers: { "x-bluepencil-admin": `wrong-${attempt}` },
          remote: "203.0.113.5",
        },
        context,
      );
      expect(gate.kind).toBe("response");
      if (gate.kind === "response") expect(gate.response.status).toBe(401);
    }
    expect(failures).toBe(5);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(verifyOperatorSecret({ remote: "203.0.113.5" }, context, `wrong-k-${attempt}`)).toEqual({
        kind: "invalid",
        missing: false,
      });
    }
    expect(failures).toBe(10);

    // Either door now reports the shared exhaustion.
    expect(verifyOperatorSecret({ remote: "203.0.113.5" }, context, "wrong-k-after")).toEqual({
      kind: "throttled",
      retryAfterSeconds: 300,
    });
    const gate = adminGate(
      {
        method: "GET",
        url: `${API}/admin/status`,
        headers: { "x-bluepencil-admin": "wrong-after" },
        remote: "203.0.113.5",
      },
      context,
    );
    expect(gate.kind).toBe("response");
    if (gate.kind === "response") {
      expect(gate.response.status).toBe(429);
      expect(gate.response.headers["retry-after"]).toBe("300");
    }
  });
  it("[FR-6.16] an empty programmatic admin secret never authorizes and never spends budget (R2-F1)", async () => {
    // Hand-built context: `adminGate` treats the empty secret as missing. Every gated route is the
    // ordinary 401, no route is returned, and the `admin` brake is not even read.
    const calls: string[] = [];
    const throttle: AdminThrottle = {
      allow: () => {
        calls.push("allow");
        return true;
      },
      failure: () => {
        calls.push("failure");
      },
      success: () => {
        calls.push("success");
      },
    };
    const context: HandlerContext = {
      store: { notes: [] },
      base: API,
      environment: "dev",
      adminSecret: "",
      adminThrottle: throttle,
    };

    for (const headers of [{ "x-bluepencil-admin": "" }, { "x-bluepencil-admin": "wrong" }, {}]) {
      const gate = adminGate(
        { method: "GET", url: `${API}/admin/status`, headers, remote: "203.0.113.5" },
        context,
      );
      expect(gate.kind).toBe("response");
      if (gate.kind === "response") {
        expect(gate.response.status).toBe(401);
        expect(gate.response.body).toContain("unauthorized");
      }
    }
    expect(calls).toEqual([]);

    // The real programmatic start normalises `""` to `undefined`: the surface is not configured at
    // all, so `/admin/*` is the router's ordinary 404 and never advertises itself.
    const { port } = await serve({ adminSecret: "" });
    const status = await call(port, `${API}/admin/status`);
    expect(status.status).toBe(404);
    expect((status.json.error as Record<string, unknown> | undefined)?.code).toBe("not_found");
    const page = await call(port, `${API}/admin`, { headers: { "x-bluepencil-admin": "" } });
    expect(page.status).toBe(404);
  });
});

describe("read-only still allows the admin to issue and revoke tokens", () => {
  it("[FR-16.13] mints and revokes while a note write with the admin secret is refused", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY, readOnly: true });

    const mint = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "caro-laptop", scope: ["read", "write"] },
    });
    expect(mint.status).toBe(201);

    const jti = String(mint.json.jti);
    const revoked = await call(port, `${API}/admin/devices/revoke`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { jti },
    });
    expect(revoked.status).toBe(200);

    const write = await call(port, `${API}/notes`, {
      method: "POST",
      headers: { "x-bluepencil-auth": ADMIN },
      body: { type: "text", body: "should not land", anchor: { selector: "main", route: "/settings" } },
    });
    expect(write.status).toBe(403);
    expect((write.json.error as Record<string, unknown> | undefined)?.code).toBe("read_only");
  });
});

describe("the journal records the verified device as the actor", () => {
  it("[FR-18] attributes a token-written note to the device that owns the token", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY, journal: "file" });

    const mint = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "caro-laptop", scope: ["read", "write"] },
    });
    const token = String(mint.json.token);

    // No x-bluepencil-actor here: the token already names the device, and the journal must use it.
    const created = await call(port, `${API}/notes`, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: { type: "text", body: "written by caro", anchor: { selector: "main", route: "/settings" } },
    });
    expect(created.status).toBe(200);

    const journal = await call(port, `${API}/journal`);
    expect(journal.status).toBe(200);
    const entries = journal.json.entries as Array<Record<string, unknown>>;
    const create = entries.find((entry) => entry.op === "create");
    expect(create?.actor).toBe("caro-laptop");
  });
});

describe("admin input limits", () => {
  it("[FR-6.8] refuses a device name longer than 200 characters", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const mint = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "d".repeat(201) },
    });
    expect(mint.status).toBe(400);
  });

  it("[FR-6.8] refuses a ttlSeconds beyond a year", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const mint = await call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device: "caro-laptop", ttlSeconds: 31536001 },
    });
    expect(mint.status).toBe(400);
  });

  it("[FR-6.8] refuses a revoke id longer than 256 characters", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });

    const revoked = await call(port, `${API}/admin/devices/revoke`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { jti: "j".repeat(257) },
    });
    expect(revoked.status).toBe(400);
  });
});

describe("the admin page follows Accept-Language", () => {
  it("[FR-11.1] serves the German page for de and the English page by default", async () => {
    const { port } = await serve({ adminSecret: ADMIN });

    const german = await call(port, `${API}/admin`, { headers: { "accept-language": "de" } });
    expect(german.status).toBe(200);
    expect(german.body).toContain("Verbinden");

    const fallback = await call(port, `${API}/admin`);
    expect(fallback.status).toBe(200);
    expect(fallback.body).toContain("Connect");
  });
});

describe("presence is pinned to the hub context, not to one request", () => {
  it("[#113] a credential accepted on the notes door shows up in /admin/status", async () => {
    const { port } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL });

    // A real client read on the notes door, authenticated with the shared secret. The request runs
    // through one handler context; the status request below runs through another route.
    const notes = await call(port, `${API}/notes`, { headers: { "x-bluepencil-auth": CLIENT_CREDENTIAL } });
    expect(notes.status).toBe(200);

    // `startHub` builds its `HandlerContext` once and every request reuses it, so `presenceOf()`
    // finds the same WeakMap entry here. If the context were rebuilt per request, the stamp made
    // above would be invisible and this would read `null` — the wiring gap this test pins.
    const status = await call(port, `${API}/admin/status`, { headers: { "x-bluepencil-admin": ADMIN } });
    expect(status.status).toBe(200);

    const presence = status.json.presence as { token: unknown; secret: unknown };
    expect(typeof presence.secret).toBe("string");
    expect(presence.secret).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    // Only the shared secret was ever accepted; the token kind stays "not seen".
    expect(presence.token).toBeNull();

    // The payload carries the timestamp, never the credential that produced it.
    expect(status.body).not.toContain(CLIENT_CREDENTIAL);
    expect(status.body).not.toContain(ADMIN);
  });
});

/* ------------------------------------------------------------------------------------------------
 * FR-6.29 — the admin status reports the viewer (spec §5.6, AC-L21/AC-L22)
 *
 * The payload is the only place the admin page learns whether it can open the viewer and where.
 * It is therefore asserted in all three real states: off, configured but unresolved (the start
 * window), and resolved.
 * ---------------------------------------------------------------------------------------------- */

function viewerOptions(overrides: Partial<ViewerOptions> = {}): ViewerOptions {
  return {
    assetsDir: freshDir(),
    allow: ["example.com"],
    ttlSeconds: 3600,
    origin: "https://view.example.com",
    sessions: createViewerSessions(3600),
    tickets: createViewerTickets(),
    ...overrides,
  };
}

function adminContext(overrides: Partial<HandlerContext> = {}): HandlerContext {
  return {
    store: { notes: [] },
    base: API,
    environment: "dev",
    adminSecret: ADMIN,
    ...overrides,
  };
}

function statusOf(context: HandlerContext): Record<string, unknown> {
  const answer = handleAdmin(
    { method: "GET", url: `${API}/admin/status`, headers: { "x-bluepencil-admin": ADMIN }, body: "" },
    context,
  );
  expect(answer?.status).toBe(200);
  return JSON.parse(String(answer?.body)) as Record<string, unknown>;
}

describe("the admin status reports the viewer (FR-6.29)", () => {
  it("reports the viewer as enabled with its resolved origin", () => {
    const status = statusOf(adminContext({ viewer: viewerOptions() }));
    expect(status.viewer).toEqual({ enabled: true, origin: "https://view.example.com" });
  });

  it("reports the disabled viewer as exactly enabled false and origin null", () => {
    const status = statusOf(adminContext());
    expect(status.viewer).toEqual({ enabled: false, origin: null });
    // The key exists; the page must not have to guess between "off" and "old hub".
    expect(Object.prototype.hasOwnProperty.call(status, "viewer")).toBe(true);
  });

  it("reports enabled true with origin null while the origin is unresolved", () => {
    const status = statusOf(adminContext({ viewer: viewerOptions({ origin: undefined }) }));
    expect(status.viewer).toEqual({ enabled: true, origin: null });
  });

  it("carries no credential and no ticket in the viewer field", () => {
    const body = JSON.stringify(statusOf(adminContext({ viewer: viewerOptions() })));
    expect(body).not.toContain(ADMIN);
    expect(body).not.toContain("ticket");
  });
});

describe("the hub app list routes (FR-6.40)", () => {
  const SHOP = { name: "Shop", origins: ["https://shop.example"] };
  const operator = { "x-bluepencil-admin": ADMIN };
  const client = { "x-bluepencil-auth": CLIENT_CREDENTIAL };

  const get = (port: number, headers: Record<string, string> = operator) =>
    call(port, `${API}/admin/apps`, { headers });
  const put = (port: number, body: unknown, headers: Record<string, string> = operator) =>
    call(port, `${API}/admin/apps`, { method: "PUT", headers, body });
  const codeOf = (answer: { json: Record<string, unknown> }) =>
    (answer.json.error as { code: string; message: string }).code;

  it("stores a replacement and answers it with the next revision", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL });
    expect((await get(port)).json).toEqual({ revision: 0, apps: [] });

    const stored = await put(port, { revision: 0, apps: [SHOP] });
    expect(stored.status).toBe(200);
    expect(stored.json).toEqual({ revision: 1, apps: [{ id: expect.any(String), ...SHOP }] });
    expect((await get(port)).json).toEqual(stored.json);
    expect(JSON.parse(readFileSync(join(dir, "apps.json"), "utf8"))).toEqual(stored.json);

    const seen = await call(port, `${API}/apps`, { headers: client });
    expect(seen.status).toBe(200);
    expect(seen.json).toEqual({ ...stored.json, environment: "dev" });
  });

  it("refuses a stale revision and a bad body without writing", async () => {
    const { port } = await serve({ adminSecret: ADMIN });
    await put(port, { revision: 0, apps: [SHOP] });

    const stale = await put(port, { revision: 0, apps: [] });
    expect(stale.status).toBe(409);
    expect(codeOf(stale)).toBe("stale_revision");

    const noRevision = await put(port, { apps: [] });
    expect(noRevision.status).toBe(400);
    expect(codeOf(noRevision)).toBe("invalid_payload");

    const badOrigin = await put(port, { revision: 1, apps: [{ name: "X", origins: ["nope"] }] });
    expect(badOrigin.status).toBe(400);
    expect(codeOf(badOrigin)).toBe("invalid_origin");

    expect((await get(port)).json.revision).toBe(1);
  });

  it("accepts the list on a read-only hub", async () => {
    const { port } = await serve({ adminSecret: ADMIN, readOnly: true });
    expect((await put(port, { revision: 0, apps: [SHOP] })).status).toBe(200);
  });

  it("reports a corrupt file on both routes, keeps its bytes and names the path only to the operator", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN });
    const file = join(dir, "apps.json");
    writeFileSync(file, "{ fragment-of-the-file", "utf8");

    const admin = await get(port);
    const write = await put(port, { revision: 0, apps: [] });
    const open = await call(port, `${API}/apps`);
    for (const answer of [admin, write, open]) {
      expect(answer.status).toBe(500);
      expect(codeOf(answer)).toBe("registry_unreadable");
    }
    expect(admin.body).toContain(file);
    expect(open.body).not.toContain(dir);
    expect(open.body).not.toContain("fragment");
    expect(readFileSync(file, "utf8")).toBe("{ fragment-of-the-file");
  });

  it("guards GET /apps like the notes and ignores the admin secret there", async () => {
    const { port } = await serve({ adminSecret: ADMIN, authSecret: CLIENT_CREDENTIAL });
    expect((await call(port, `${API}/apps`)).status).toBe(401);
    expect((await call(port, `${API}/apps`, { headers: operator })).status).toBe(401);
    expect((await call(port, `${API}/apps`, { headers: client })).status).toBe(200);
  });

  it("is open on a hub without a client credential", async () => {
    const { port } = await serve({});
    const answer = await call(port, `${API}/apps`);
    expect(answer.json).toEqual({ revision: 0, environment: "dev", apps: [] });
  });

  it("answers 405 to other methods and lets PUT through the preflight", async () => {
    const { port } = await serve({ adminSecret: ADMIN, cors: "https://ops.example" });
    // POST /apps is the registration route now; PUT stays undocumented on the client surface.
    expect((await call(port, `${API}/apps`, { method: "PUT", body: {} })).status).toBe(405);
    expect((await call(port, `${API}/admin/apps`, { method: "POST", headers: operator, body: {} })).status).toBe(405);
    const preflight = await call(port, `${API}/admin/apps`, { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, PUT, OPTIONS");
  });

  it("leaves /config unchanged and reads the file back after a restart", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN });
    const before = (await call(port, `${API}/config`)).json;
    await put(port, { revision: 0, apps: [SHOP] });
    const after = (await call(port, `${API}/config`)).json;
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(JSON.stringify(after)).not.toContain("shop.example");

    await started.pop()?.close();
    const again = await startServer({
      storePath: join(dir, "notes.json"),
      port: 0,
      environment: "dev",
      quiet: true,
      adminSecret: ADMIN,
    });
    started.push(again);
    expect((await get(again.port)).json.revision).toBe(1);
  });

  it("has no list to write without a store path, and serves an empty one", () => {
    const context: HandlerContext = {
      store: { notes: [] },
      base: API,
      environment: "dev",
      adminSecret: ADMIN,
    };
    expect(handleRequest({ method: "GET", url: `${API}/apps` }, context).status).toBe(200);
    const write = handleAdmin(
      { method: "PUT", url: `${API}/admin/apps`, headers: operator, body: '{"revision":0,"apps":[]}' },
      context,
    );
    expect(write?.status).toBe(500);
    expect(write?.body).toContain("registry_unreadable");
  });

  it("is not reachable through the extension relay", () => {
    const base = `http://127.0.0.1:8787${API}`;
    const result = validateHubRequest({ method: "GET", url: `${base}/apps`, headers: {} }, hubFetchPolicy(base));
    expect(result).toMatchObject({ ok: false, error: { code: "disallowed_target" } });
  });
});

describe("app registration with the apps capability (POST /apps)", () => {
  const SHOP = { name: "Shop", origins: ["https://shop.example"] };
  const mint = async (port: number, device: string, scope: string[]) =>
    call(port, `${API}/admin/devices`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: { device, scope },
    });

  it("lets a token with the apps scope register one app, and it can read the list", async () => {
    const { port, dir } = await serve({ adminSecret: ADMIN, tokenKey: KEY });
    const appsToken = await mint(port, "registrar", ["apps"]);
    expect(appsToken.status).toBe(201);
    const bearer = { authorization: `Bearer ${String(appsToken.json.token)}` };

    const created = await call(port, `${API}/apps`, { method: "POST", headers: bearer, body: SHOP });

    expect(created.status).toBe(201);
    expect(created.json.app).toMatchObject(SHOP);
    expect(typeof (created.json.app as { id?: unknown }).id).toBe("string");
    expect(JSON.parse(readFileSync(join(dir, "apps.json"), "utf8"))).toMatchObject({
      revision: 1,
      apps: [expect.objectContaining(SHOP)],
    });

    // An apps-only token may read the app list (self-registration flow refreshes it) but not notes.
    const list = await call(port, `${API}/apps`, { headers: bearer });
    expect(list.status).toBe(200);
    expect((list.json.apps as unknown[]).length).toBe(1);
    const notes = await call(port, `${API}/notes`, { headers: bearer });
    expect(notes.status).toBe(403);
  });

  it("refuses read/write tokens and the notes admin secret on POST /apps", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY, authSecret: CLIENT_CREDENTIAL });
    const rw = await mint(port, "notes-device", ["read", "write"]);

    const viaRw = await call(port, `${API}/apps`, {
      method: "POST",
      headers: { authorization: `Bearer ${String(rw.json.token)}` },
      body: SHOP,
    });
    expect(viaRw.status).toBe(403);
    expect((viaRw.json.error as { code?: string }).code).toBe("insufficient_scope");

    const viaAdmin = await call(port, `${API}/apps`, {
      method: "POST",
      headers: { "x-bluepencil-admin": ADMIN },
      body: SHOP,
    });
    expect(viaAdmin.status).toBe(401);

    const viaSecret = await call(port, `${API}/apps`, {
      method: "POST",
      headers: { "x-bluepencil-auth": CLIENT_CREDENTIAL },
      body: SHOP,
    });
    expect(viaSecret.status).toBe(201);
  });

  it("rejects duplicate origins, invalid origins and bad payloads", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY });
    const appsToken = await mint(port, "registrar", ["apps"]);
    const headers = { authorization: `Bearer ${String(appsToken.json.token)}` };

    expect((await call(port, `${API}/apps`, { method: "POST", headers, body: SHOP })).status).toBe(201);

    const duplicate = await call(port, `${API}/apps`, { method: "POST", headers, body: SHOP });
    expect(duplicate.status).toBe(400);

    const invalidOrigin = await call(port, `${API}/apps`, {
      method: "POST",
      headers,
      body: { name: "X", origins: ["nope"] },
    });
    expect(invalidOrigin.status).toBe(400);
    expect((invalidOrigin.json.error as { code?: string }).code).toBe("invalid_origin");

    const badBody = await call(port, `${API}/apps`, { method: "POST", headers, body: { name: 5, origins: [] } });
    expect(badBody.status).toBe(400);
  });

  it("refuses POST /apps on a read-only hub", async () => {
    const { port } = await serve({ adminSecret: ADMIN, tokenKey: KEY, readOnly: true });
    const appsToken = await mint(port, "registrar", ["apps"]);
    const response = await call(port, `${API}/apps`, {
      method: "POST",
      headers: { authorization: `Bearer ${String(appsToken.json.token)}` },
      body: SHOP,
    });

    expect(response.status).toBe(403);
    expect((response.json.error as { code?: string }).code).toBe("read_only");
  });
});

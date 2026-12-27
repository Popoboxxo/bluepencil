/**
 * @vitest-environment node — starts real hubs on real ports: the defects are about what survives a
 * restart, which only a second process-like start can show.
 *
 * K15a: a revocation recorded in `devices.json` has to be enforced after a restart, not only shown.
 * K15b: a `--revoked-tokens` file that does not exist yet is a first run, not a startup failure;
 *       an unreadable or corrupt one stays a startup failure.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseServerArgs, startServer, type ServerOptions } from "../../server/index";
import { createTokenIssuer } from "../../server/tokens";

const ADMIN = "admin-fixture-secret-1";
const KEY = "signing-key-restart-0123456789abcdef";
const API = "/api/v1/bluepencil";

const closers: Array<() => Promise<void>> = [];
const dirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A directory no hub has used yet: neither a store nor a device registry. */
function firstRunDir(): string {
  const dir = freshDir();
  rmSync(join(dir, "notes.json"));
  return dir;
}

function freshDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "bp-restart-"));
  dirs.push(dir);
  writeFileSync(join(dir, "notes.json"), JSON.stringify({ notes: [] }), "utf8");
  return dir;
}

interface Hub {
  call(path: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }): Promise<{ status: number; json: Record<string, any> }>;
  close(): Promise<void>;
}

async function start(dir: string, extra: Partial<ServerOptions> = {}): Promise<Hub> {
  const running = await startServer({
    storePath: join(dir, "notes.json"),
    environment: "dev",
    quiet: true,
    adminSecret: ADMIN,
    tokenKey: KEY,
    ...extra,
    // Always use an ephemeral port: parsed CLI defaults (e.g. 8787) must not collide with
    // services that happen to run on the developer/CI host.
    port: 0,
  });
  let open = true;
  const close = async (): Promise<void> => {
    if (!open) return;
    open = false;
    await running.close();
  };
  closers.push(close);
  return {
    close,
    async call(path, init = {}) {
      const response = await fetch(`http://127.0.0.1:${running.port}${API}${path}`, {
        method: init.method ?? "GET",
        headers: { "content-type": "application/json", ...init.headers },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      return { status: response.status, json: (await response.json()) as Record<string, any> };
    },
  };
}

const admin = { "x-bluepencil-admin": ADMIN };
const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

async function mint(hub: Hub, device: string): Promise<{ token: string; jti: string }> {
  const answer = await hub.call("/admin/devices", { method: "POST", headers: admin, body: { device } });
  expect(answer.status).toBe(201);
  return { token: String(answer.json.token), jti: String(answer.json.jti) };
}

const revoke = (hub: Hub, jti: string): ReturnType<Hub["call"]> =>
  hub.call("/admin/devices/revoke", { method: "POST", headers: admin, body: { jti } });

describe("[FR-6.16] a revoked device stays revoked after a restart without --revoked-tokens", () => {
  it("refuses the token on every door and shows the same state", async () => {
    const dir = freshDir();
    const first = await start(dir);
    const lost = await mint(first, "lost-laptop");
    const kept = await mint(first, "kept-laptop");
    const answer = await revoke(first, lost.jti);
    // It survives through devices.json, so the answer has to say so.
    expect(answer.json.durable).toBe(true);
    expect(answer.json.note).toBeUndefined();
    await first.close();

    const second = await start(dir);

    const refused = await second.call("/notes", { headers: bearer(lost.token) });
    expect(refused.status).toBe(401);
    expect(refused.json.error.code).toBe("token_revoked");
    const mcp = await second.call("/mcp", {
      method: "POST",
      headers: bearer(lost.token),
      body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(mcp.status).toBe(401);
    expect((await second.call("/notes", { headers: bearer(kept.token) })).status).toBe(200);

    const devices = (await second.call("/admin/devices", { headers: admin })).json.devices as Array<Record<string, unknown>>;
    expect(devices.map((entry) => [entry.device, entry.revoked])).toEqual([
      ["lost-laptop", true],
      ["kept-laptop", false],
    ]);
    expect((await second.call("/admin/status", { headers: admin })).json.revoked).toBe(1);
  });

  it("says live only for an id that no file records", async () => {
    const hub = await start(freshDir());
    const answer = await revoke(hub, "minted-elsewhere");
    expect(answer.json).toMatchObject({ known: false, durable: false });
    expect(String(answer.json.note)).toContain("live only");
  });

  it("never shows revoked for a token it still accepts", async () => {
    const dir = freshDir();
    const hub = await start(dir);
    const device = await mint(hub, "edited-by-hand");
    // An edit of the registry behind the running hub takes effect at the next start, so it must not
    // be displayed as if it were enforced now.
    const path = join(dir, "devices.json");
    const records = JSON.parse(readFileSync(path, "utf8")) as Array<Record<string, unknown>>;
    writeFileSync(path, JSON.stringify(records.map((record) => ({ ...record, revoked: true }))), "utf8");

    expect((await hub.call("/notes", { headers: bearer(device.token) })).status).toBe(200);
    const shown = (await hub.call("/admin/devices", { headers: admin })).json.devices as Array<Record<string, unknown>>;
    expect(shown[0]?.revoked).toBe(false);
  });

  it.each([["\"true\"", "true"], ["1", 1], ["null", null]])(
    "refuses to start when a registry entry records revoked as %s",
    async (_name, revoked) => {
      const dir = freshDir();
      writeFileSync(join(dir, "devices.json"), JSON.stringify([{ jti: "a", device: "laptop", revoked }]), "utf8");
      await expect(start(dir)).rejects.toThrow(/devices\.json.*"revoked"/);
    },
  );

  it("refuses to start with signed tokens when the registry cannot be read", async () => {
    const dir = freshDir();
    writeFileSync(join(dir, "devices.json"), "{ broken", "utf8");
    await expect(start(dir)).rejects.toThrow(/devices\.json/);
  });
});

describe("[FR-6.8] the --revoked-tokens file on the first run", () => {
  function parse(dir: string, revokedPath: string): ServerOptions | string {
    return parseServerArgs(["--store", join(dir, "notes.json"), "--token-key", KEY, "--revoked-tokens", revokedPath]);
  }

  it("starts, creates an empty list, says so, and records revocations in it", async () => {
    const dir = firstRunDir();
    const revokedPath = join(dir, "revoked.json");
    const parsed = parse(dir, revokedPath);
    if (typeof parsed === "string") throw new Error(parsed);
    // Parsing arguments writes nothing: a later usage error must not leave a file behind.
    expect(existsSync(revokedPath)).toBe(false);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    const hub = await start(dir, parsed);

    expect(JSON.parse(readFileSync(revokedPath, "utf8"))).toEqual([]);
    expect(stderr.mock.calls.map((call) => String(call[0])).join("")).toContain(revokedPath);
    const jti = createTokenIssuer({ key: KEY }).issue({ device: "cli", scope: ["read"] }).claims.jti;
    expect((await revoke(hub, jti)).json.durable).toBe(true);
    expect(JSON.parse(readFileSync(revokedPath, "utf8"))).toEqual([jti]);
  });

  it.each([
    ["corrupt", (path: string) => writeFileSync(path, "{", "utf8")],
    ["empty", (path: string) => writeFileSync(path, "", "utf8")],
    ["unreadable", (path: string) => mkdirSync(path)],
  ])("stays fail-closed for a file that is %s", (_name, prepare) => {
    const dir = freshDir();
    const path = join(dir, "revoked.json");
    prepare(path);
    expect(typeof parse(dir, path)).toBe("string");
  });

  it.each([
    ["the directory is missing", (dir: string) => join(dir, "nope", "revoked.json")],
    ["the path is a dangling link", (dir: string) => {
      const path = join(dir, "revoked.json");
      symlinkSync(join(dir, "gone.json"), path);
      return path;
    }],
  ])("refuses to start when it cannot create the list because %s", async (_name, path) => {
    const dir = firstRunDir();
    const revokedPath = path(dir);
    const parsed = parse(dir, revokedPath);
    if (typeof parsed === "string") throw new Error(parsed);
    await expect(start(dir, parsed)).rejects.toThrow(/revoked\.json/);
  });

  it.each([
    ["a store", "notes.json", "{\"notes\":[]}"],
    ["a device registry", "devices.json", "[]"],
  ])("refuses a missing list on a hub that already has %s, and says how to create it", async (_name, file, content) => {
    const dir = firstRunDir();
    writeFileSync(join(dir, file), content, "utf8");
    const revokedPath = join(dir, "revoked.json");
    const parsed = parse(dir, revokedPath);
    if (typeof parsed === "string") throw new Error(parsed);

    await expect(start(dir, parsed)).rejects.toThrow(`echo '[]' > '${revokedPath}'`);
    expect(existsSync(revokedPath)).toBe(false);
  });

  it("keeps earlier revocations when the list disappears while the hub runs", async () => {
    const dir = firstRunDir();
    const revokedPath = join(dir, "revoked.json");
    const parsed = parse(dir, revokedPath);
    if (typeof parsed === "string") throw new Error(parsed);
    const hub = await start(dir, { ...parsed, quiet: true });
    await revoke(hub, "first");
    rmSync(revokedPath);

    expect((await revoke(hub, "second")).json.durable).toBe(true);

    expect(JSON.parse(readFileSync(revokedPath, "utf8"))).toEqual(["first", "second"]);
  });
});

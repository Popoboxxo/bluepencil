/**
 * A hub never re-tags stored notes (NFR-18). The store file is one bundle with one environment, so a
 * hub bound to another environment refuses the file instead of stamping its own on every note.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNote, type Environment, type Note } from "../../src/core/model";
import { createBundle } from "../../src/data/bundle";
import { StoreFileError, createFileStore, startServer, type RunningServer } from "../../server/index";

const note = (id: string, environment: Environment): Note =>
  createNote({
    id,
    type: "text",
    body: `body of ${id}`,
    anchor: { route: "/", selector: "#a" },
    environment,
    now: "2026-09-15T09:00:00.000Z",
  });

describe("hub environment isolation of stored notes (NFR-18)", () => {
  let dir: string;
  let storePath: string;
  let running: RunningServer | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "bp-hub-env-"));
    storePath = join(dir, "notes.json");
  });

  afterEach(async () => {
    await running?.close();
    running = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  const writeBundle = (notes: Note[], environment: Environment): string => {
    const text = JSON.stringify(createBundle(notes, { environment }));
    writeFileSync(storePath, text, "utf8");
    return text;
  };

  const start = async (environment: Environment, allowEnvMismatch = false): Promise<RunningServer> => {
    running = await startServer({ storePath, port: 0, quiet: true, environment, allowEnvMismatch });
    return running;
  };

  const post = (path: string, body: unknown): Promise<Response> =>
    fetch(`${running!.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const stored = (): Record<string, string> => {
    const parsed = JSON.parse(readFileSync(storePath, "utf8")) as { notes?: Note[] } | Note[];
    const notes = Array.isArray(parsed) ? parsed : (parsed.notes ?? []);
    return Object.fromEntries(notes.map((entry) => [entry.id, entry.environment]));
  };

  const draft = { id: "new", type: "text", body: "hello", anchor: { route: "/", selector: "#b" } };

  it.each([false, true])("refuses to start on foreign notes (allowEnvMismatch=%s)", async (allow) => {
    const before = writeBundle([note("live-1", "live")], "live");

    await expect(start("dev", allow)).rejects.toThrow(StoreFileError);
    expect(() => createFileStore({ storePath, environment: "dev" })).toThrow(/live/);
    expect(readFileSync(storePath, "utf8")).toBe(before);
  });

  it("refuses writes and the export when a foreign note appears while running", async () => {
    await start("dev");
    const before = writeBundle([note("live-1", "live")], "live");

    const created = await post("/notes", draft);
    expect(created.status).toBe(400);
    expect(((await created.json()) as { error: { code: string } }).error.code).toBe("environment_mismatch");

    const exported = await fetch(`${running!.url}/bundle`);
    expect(exported.status).toBe(400);
    expect(readFileSync(storePath, "utf8")).toBe(before);
  });

  it("still stamps a new note with the hub environment and keeps the stored ones", async () => {
    writeBundle([note("dev-1", "dev")], "dev");
    await start("dev");

    expect((await post("/notes", draft)).status).toBe(200);
    expect(stored()).toEqual({ "dev-1": "dev", new: "dev" });
  });

  it("gives legacy notes without an environment the hub's, over HTTP and MCP", async () => {
    const { environment: _omitted, ...legacy } = note("old-1", "dev");
    writeFileSync(storePath, JSON.stringify([legacy]), "utf8");
    await start("live");

    const call = await post("/mcp", {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "create_note", arguments: { type: "text", body: "from an agent", route: "/", selector: "#c" } },
    });
    expect(call.status).toBe(200);
    expect(Object.values(stored())).toEqual(["live", "live"]);
    expect((await post("/notes", draft)).status).toBe(200);
    expect(Object.values(stored())).toEqual(["live", "live", "live"]);
  });
});

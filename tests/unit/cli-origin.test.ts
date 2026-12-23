/**
 * @vitest-environment node — the CLI is bundled with esbuild and spawned as a child process.
 *
 * Giving notes a site from the shell: `assign-origin` for a stored set, `--origin` on `import` and
 * `merge` for the incoming notes that have none (FR-14.10). Nothing here may replace an origin.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

import { createNote, type Note } from "../../src/core/model";
import { bundleToJson, createBundle } from "../../src/data/bundle";
import { parseNoteSet, serializeNoteSet } from "../../src/data/note-set";

const ROOT = process.cwd();
const WORK = join(ROOT, ".tmp", "vitest-cli-origin");
const OUT = join(WORK, "cli.js");
const A = "https://a.example";
const B = "https://b.example";

beforeAll(async () => {
  mkdirSync(WORK, { recursive: true });
  await build({
    entryPoints: [join(ROOT, "src", "cli", "bin.ts")],
    outfile: OUT,
    bundle: true,
    format: "esm",
    platform: "node",
    target: ["node20"],
    logLevel: "silent",
    define: { __BLUEPENCIL_VERSION__: JSON.stringify("0.0.0-test") },
  });
}, 60_000);

const run = (...args: string[]) => spawnSync(process.execPath, [OUT, ...args], { encoding: "utf8" });

function note(id: string, origin: string | null, route = "/shop"): Note {
  return createNote({ id, type: "text", body: id, origin, anchor: { selector: "#x", route } });
}

function store(name: string, notes: Note[]): string {
  const path = join(WORK, name);
  writeFileSync(path, serializeNoteSet(notes));
  return path;
}

function bundle(name: string, notes: Note[]): string {
  const path = join(WORK, name);
  writeFileSync(path, bundleToJson(createBundle(notes, { environment: "dev", app: { name: "t" }, exportedBy: "t" })));
  return path;
}

const origins = (path: string): Record<string, unknown> =>
  Object.fromEntries(parseNoteSet(readFileSync(path, "utf8")).map((entry) => [entry.id, entry.origin]));

describe("bluepencil assign-origin", () => {
  it("fills the notes without an origin in place and keeps the store format", () => {
    const cue: Note = { ...note("n-1", null), sessionRef: "round-1", timing: { at: 30 } };
    const path = store("assign.json", [cue, note("n-2", B)]);
    const result = run("assign-origin", path, "--origin", A, "--json");

    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ applied: true, origin: A, assigned: ["n-1"], other_origin: ["n-2"] });
    expect(origins(path)).toEqual({ "n-1": A, "n-2": B });
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ version: 1 });

    // Nothing but the origin changed, optional fields included.
    const [first] = parseNoteSet(readFileSync(path, "utf8"));
    expect(first).toEqual({ ...cue, origin: A, anchor: { ...cue.anchor, origin: A } });

    const again = run("assign-origin", path, "--origin", A, "--json");
    expect(JSON.parse(again.stdout)).toMatchObject({ applied: false, assigned: [] });
  });

  it("keeps a bundle a bundle", () => {
    const path = bundle("assign-bundle.json", [note("n-1", null)]);
    expect(run("assign-origin", path, "--origin", A).status).toBe(0);
    expect(run("validate", path).stdout).toContain("valid");
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ kind: "bluepencil.bundle", app: { name: "t" } });
  });

  /** A bundle from before `kind` and `schemaVersion`; its environment is only in the header. */
  function legacyBundle(name: string, extra: Record<string, unknown> = {}): string {
    const { schemaVersion: _v, environment: _e, ...old } = { ...note("n-1", null), sessionRef: "r-1", timing: { at: 30 } };
    const path = join(WORK, name);
    const header = {
      app: { name: "shop", buildRef: "b7" },
      environment: "live",
      sessions: [{ ref: "r-1", label: "Round one", createdAt: "2026-01-01T00:00:00.000Z" }],
      exportedAt: "2026-01-02T00:00:00.000Z",
      exportedBy: "noa",
    };
    writeFileSync(path, JSON.stringify({ ...header, notes: [old], ...extra }));
    return path;
  }

  it("keeps the header, the environment and the cue of a legacy bundle", () => {
    const path = legacyBundle("legacy-bundle.json");
    const result = run("assign-origin", path, "--origin", A);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({
      kind: "bluepencil.bundle",
      app: { name: "shop", buildRef: "b7" },
      environment: "live",
      sessions: [{ ref: "r-1", label: "Round one" }],
      exportedBy: "noa",
      notes: [{ id: "n-1", origin: A, environment: "live", timing: { at: 30 } }],
    });
  });

  it("takes the environment of the notes for a legacy bundle without one", () => {
    const { schemaVersion: _v, ...old } = note("n-1", null);
    const path = join(WORK, "legacy-no-environment.json");
    writeFileSync(path, JSON.stringify({ app: { name: "shop" }, notes: [{ ...old, environment: "live" }] }));
    expect(run("assign-origin", path, "--origin", A).status).toBe(0);
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ environment: "live", notes: [{ environment: "live" }] });
  });

  it.each(["app", "environment", "sessions", "exportedAt", "exportedBy"])(
    "does not take a document with only the bundle key %s for a store",
    (key) => {
      const all = JSON.parse(readFileSync(legacyBundle("legacy-all.json"), "utf8")) as Record<string, unknown>;
      const path = join(WORK, "legacy-one-key.json");
      writeFileSync(path, JSON.stringify({ [key]: all[key], notes: all.notes }));
      expect(run("assign-origin", path, "--origin", A).status).toBe(0);
      expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ kind: "bluepencil.bundle", [key]: all[key] });
    },
  );

  it("refuses a versioned document without kind and leaves it alone (exit 4)", () => {
    const path = legacyBundle("no-kind.json", { schemaVersion: 1 });
    const before = readFileSync(path, "utf8");
    const result = run("assign-origin", path, "--origin", A);
    expect(result.status).toBe(4);
    expect(result.stderr).toContain("bundle.kind");
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("adds the origin to the sessions that list their origins, and only to those", () => {
    const session = (ref: string, origins?: string[]) => ({
      ref,
      label: ref,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...(origins === undefined ? {} : { origins }),
    });
    const notes = ["r-1", "r-2", "r-3"].map((sessionRef, index) => ({ ...note(`n-${index}`, null), sessionRef }));
    const path = join(WORK, "sessions.json");
    writeFileSync(
      path,
      bundleToJson(createBundle(notes, { sessions: [session("r-1", [B]), session("r-2"), session("r-3", [B])] })),
    );
    expect(run("assign-origin", path, "--origin", A, "--ids", "n-0,n-1").status).toBe(0);
    const { sessions } = JSON.parse(readFileSync(path, "utf8")) as { sessions: { origins?: string[] }[] };
    expect(sessions.map((entry) => entry.origins)).toEqual([[A, B], undefined, [B]]);
  });

  it("selects by id and by filter, and writes nothing on --dry-run", () => {
    const path = store("select.json", [note("n-1", null), note("n-2", null, "/cart"), note("n-3", null, "/cart")]);
    const before = readFileSync(path, "utf8");
    expect(run("assign-origin", path, "--origin", A, "--dry-run").status).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(before);

    expect(run("assign-origin", path, "--origin", A, "--ids", "n-3").status).toBe(0);
    expect(origins(path)).toEqual({ "n-1": null, "n-2": null, "n-3": A });
    expect(run("assign-origin", path, "--origin", B, "--route", "/cart").status).toBe(0);
    expect(origins(path)).toEqual({ "n-1": null, "n-2": B, "n-3": A });
  });

  it("refuses to change the origin of a note named by id (exit 2, nothing written)", () => {
    const path = store("conflict.json", [note("n-1", null), note("n-2", B)]);
    const before = readFileSync(path, "utf8");
    const result = run("assign-origin", path, "--origin", A, "--ids", "n-1,n-2");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("n-2");
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it.each([
    [["--origin", `${A}/shop?x=1`], "invalid_origin"],
    [["--origin", "null"], "origin"],
    [[], "--origin"],
    [["--origin", A, "--ids", "n-9"], "n-9"],
    [["--origin", A, "--id", "n-1"], "--id"],
  ])("refuses %j as a usage error", (args, text) => {
    const path = store("usage.json", [note("n-1", null)]);
    const before = readFileSync(path, "utf8");
    const result = run("assign-origin", path, ...args);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(text);
    expect(readFileSync(path, "utf8")).toBe(before);
  });
});

describe("bluepencil import/merge --origin", () => {
  it("gives incoming notes without an origin the site and keeps the others", () => {
    const target = bundle("import-target.json", []);
    const incoming = bundle("import-in.json", [note("n-1", null), note("n-2", B)]);
    const result = run("import", incoming, target, "--origin", A, "--json");
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ added: 2, origin_assigned: 1 });
    expect(origins(target)).toEqual({ "n-1": A, "n-2": B });

    const again = run("import", incoming, target, "--origin", A, "--json");
    expect(JSON.parse(again.stdout)).toMatchObject({ added: 0, skipped: 2, conflicts: [] });
  });

  it("stores no origin without the flag, as before", () => {
    const target = bundle("import-plain.json", []);
    const incoming = bundle("import-plain-in.json", [note("n-1", null)]);
    expect(run("import", incoming, target).status).toBe(0);
    expect(origins(target)).toEqual({ "n-1": null });
  });

  it.each([
    ["only the anchor", null],
    ["both fields", B],
  ])("never replaces an origin that %s of the target note carries", (_name, noteOrigin) => {
    const own: Note = { ...note("n-1", noteOrigin), anchor: { selector: "#x", origin: B } };
    const target = bundle("import-own.json", [own]);
    const incoming = bundle("import-own-in.json", [{ ...note("n-1", null), body: "rewritten" }]);
    const result = run("import", incoming, target, "--origin", A, "--mode", "upsert", "--on-conflict", "keep-incoming");
    expect(result.status, result.stderr).toBe(0);
    expect(parseNoteSet(readFileSync(target, "utf8"))[0]).toMatchObject({ body: "rewritten", origin: B, anchor: { origin: B } });
  });

  it("export, assign-origin and import again keep the cue (docs/EXTENSION.md)", () => {
    const cue: Note = { ...note("n-1", null), timing: { at: 30, label: "intro" } };
    const hub = store("roundtrip.json", [cue]);
    const file = join(WORK, "roundtrip-bundle.json");
    expect(run("export", hub, "--format", "json", "--out", file).status).toBe(0);
    expect(run("assign-origin", file, "--origin", A).status).toBe(0);
    const back = run("import", file, hub, "--mode", "upsert", "--on-conflict", "keep-incoming");
    expect(back.status, back.stderr).toBe(0);
    expect(parseNoteSet(readFileSync(hub, "utf8"))[0]).toMatchObject({ origin: A, timing: cue.timing });
  });
});

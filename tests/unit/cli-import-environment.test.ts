/**
 * @vitest-environment node — the CLI is bundled with esbuild and spawned as a child process.
 *
 * `import`/`merge` must never re-tag the notes of the target (FR-14.1, NFR-18). A store file
 * (`{ version, notes }`) and a bare array have no header, so their environment is that of their notes.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

import { createNote, type Environment, type Note } from "../../src/core/model";
import { serializeNoteSet } from "../../src/data/note-set";

const ROOT = process.cwd();
const WORK = join(ROOT, ".tmp", "vitest-cli-import-env");
const OUT = join(WORK, "cli.js");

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

function note(id: string, environment: Environment): Note {
  return createNote({ id, type: "text", body: id, environment, anchor: { selector: "#x" } });
}

function file(name: string, text: string): string {
  const path = join(WORK, name);
  writeFileSync(path, text);
  return path;
}

const SHAPES: [string, (notes: Note[]) => string][] = [
  ["store file", (notes) => serializeNoteSet(notes)],
  ["bare array", (notes) => JSON.stringify(notes)],
];

function environments(path: string): Record<string, unknown> {
  const doc = JSON.parse(readFileSync(path, "utf8")) as { environment: string; notes: Note[] };
  return { header: doc.environment, ...Object.fromEntries(doc.notes.map((n) => [n.id, n.environment])) };
}

describe.each(SHAPES)("import and merge into a %s of live notes", (_shape, write) => {
  const target = () => file("target.json", write([note("n-live", "live")]));

  it("keeps the notes live", () => {
    const path = target();
    const incoming = file("in-live.json", write([note("n-new", "live")]));
    const result = run("import", incoming, path);
    expect(result.status, result.stderr).toBe(0);
    expect(environments(path)).toEqual({ header: "live", "n-live": "live", "n-new": "live" });
  });

  it("refuses dev notes and leaves the file alone (exit 3)", () => {
    const path = target();
    const before = readFileSync(path, "utf8");
    const result = run("import", file("in-dev.json", write([note("n-dev", "dev")])), path);
    expect(result.status).toBe(3);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("promotes only the incoming notes with --allow-env-mismatch", () => {
    const out = join(WORK, "promoted.json");
    const incoming = file("in-dev.json", write([note("n-dev", "dev")]));
    const result = run("merge", target(), incoming, "--allow-env-mismatch", "--out", out);
    expect(result.status, result.stderr).toBe(0);
    expect(environments(out)).toEqual({ header: "live", "n-live": "live", "n-dev": "live" });
  });

  it("does not re-tag them for another --environment (exit 3)", () => {
    const path = target();
    const before = readFileSync(path, "utf8");
    const incoming = file("in-dev.json", write([note("n-dev", "dev")]));
    for (const extra of [[], ["--allow-env-mismatch"]]) {
      const result = run("import", incoming, path, "--environment", "dev", ...extra);
      expect(result.status, result.stderr).toBe(3);
      expect(readFileSync(path, "utf8")).toBe(before);
    }
  });
});

describe.each(SHAPES)("a %s with several environments", (_shape, write) => {
  it.each([[[]], [["--environment", "live", "--allow-env-mismatch"]]])(
    "is not flattened by import %j (exit 3)",
    (extra) => {
      const path = file("mixed.json", write([note("n-live", "live"), note("n-dev", "dev")]));
      const before = readFileSync(path, "utf8");
      const result = run("import", file("in.json", write([note("n-new", "dev")])), path, ...extra);
      expect(result.status, result.stderr).toBe(3);
      expect(readFileSync(path, "utf8")).toBe(before);
    },
  );
});

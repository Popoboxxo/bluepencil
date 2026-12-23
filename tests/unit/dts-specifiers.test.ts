// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error -- build script, no declarations
import { rewriteDeclarationSpecifiers } from "../../scripts/lib/dts-specifiers.mjs";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bp-dts-"));
  mkdirSync(join(root, "core"));
  writeFileSync(join(root, "core/model.d.ts"), "export type Note = string;\n");
  writeFileSync(join(root, "core/index.d.ts"), "export * from './model';\n");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const rewrite = (source: string): string => {
  writeFileSync(join(root, "entry.d.ts"), source);
  rewriteDeclarationSpecifiers(root);
  return readFileSync(join(root, "entry.d.ts"), "utf8");
};

describe("rewriteDeclarationSpecifiers", () => {
  it("adds .js or /index.js to imports, re-exports and import() types", () => {
    const output = rewrite(
      [
        'import type { Note } from "./core/model";',
        'export * from "./core";',
        'export type A = import("./core/model").Note;',
        'import "./core/model.js";',
      ].join("\n"),
    );
    expect(output).toBe(
      [
        'import type { Note } from "./core/model.js";',
        'export * from "./core/index.js";',
        'export type A = import("./core/model.js").Note;',
        'import "./core/model.js";',
      ].join("\n"),
    );
    expect(readFileSync(join(root, "core/index.d.ts"), "utf8")).toBe("export * from './model.js';\n");
  });

  it("leaves comments and package specifiers alone", () => {
    const source = '/** import { x } from "./nowhere"; */\n// from "./gone"\nimport "node:fs";\n';
    expect(rewrite(source)).toBe(source);
  });

  it("fails on a specifier that resolves to no declaration", () => {
    expect(() => rewrite('export * from "./missing";')).toThrow('"./missing"');
  });
});

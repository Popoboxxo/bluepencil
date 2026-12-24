/**
 * The hub app list file `apps.json` (FR-6.40).
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_LIMITS, appsPathFor, readApps, validateApps, writeApps, type AppList } from "../../server/apps";

const EMPTY: AppList = { revision: 0, apps: [] };
const CURRENT: AppList = { revision: 3, apps: [{ id: "a1", name: "Shop", origins: ["https://shop.example"] }] };

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bp-apps-"));
  file = join(dir, "apps.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function ids(): () => string {
  let next = 0;
  return () => `new-${++next}`;
}

function check(input: unknown, current: AppList = EMPTY) {
  return validateApps(input, current, ids());
}

function codeOf(input: unknown, current: AppList = EMPTY): string {
  const result = check(input, current);
  return result.ok ? "ok" : result.code;
}

const app = (origins: unknown, name: unknown = "App") => ({ name, origins });
const many = (count: number) => Array.from({ length: count }, (_, i) => app([`https://h${i}.example`]));
const origins = (count: number) => Array.from({ length: count }, (_, i) => `https://o${i}.example`);

describe("appsPathFor", () => {
  it("names a file next to the store, or nothing without one", () => {
    expect(appsPathFor(join(dir, "notes.json"))).toBe(file);
    expect(appsPathFor(undefined)).toBeUndefined();
  });
});

describe("readApps", () => {
  it("reads a missing file or path as revision 0 and empty", () => {
    expect(readApps(file)).toEqual({ ok: true, list: EMPTY });
    expect(readApps(undefined)).toEqual({ ok: true, list: EMPTY });
  });

  it.each([
    ["corrupt JSON", "{"],
    ["an array", "[]"],
    ["null", "null"],
    ["no revision", '{"apps":[]}'],
    ["a negative revision", '{"revision":-1,"apps":[]}'],
    ["a fractional revision", '{"revision":1.5,"apps":[]}'],
    ["no apps", '{"revision":1}'],
    ["an app without an id", '{"revision":1,"apps":[{"name":"A","origins":[]}]}'],
    ["an empty id", '{"revision":1,"apps":[{"id":"","name":"A","origins":[]}]}'],
    ["a repeated id", '{"revision":1,"apps":[{"id":"a","name":"A","origins":[]},{"id":"a","name":"B","origins":[]}]}'],
    ["a bad origin", '{"revision":1,"apps":[{"id":"a","name":"A","origins":["file:///x"]}]}'],
  ])("reports %s as an error naming the file and leaves it untouched", (_, text) => {
    writeFileSync(file, text);
    const read = readApps(file);
    expect(read.ok).toBe(false);
    expect(!read.ok && read.error).toContain(file);
    expect(readFileSync(file, "utf8")).toBe(text);
  });

  it("reports an unreadable path as an error", () => {
    expect(readApps(dir).ok).toBe(false);
  });
});

describe("writeApps", () => {
  it("writes a list that reads back, without temp files", () => {
    writeApps(file, CURRENT);
    expect(readApps(file)).toEqual({ ok: true, list: CURRENT });
    expect(readdirSync(dir)).toEqual(["apps.json"]);
  });
});

describe("validateApps", () => {
  it("gives an entry without an id one, keeps known ids and drops unknown fields", () => {
    const result = check([{ ...CURRENT.apps[0], extra: true }, app(["http://localhost:3000"])], CURRENT);
    expect(result).toEqual({
      ok: true,
      apps: [CURRENT.apps[0], { id: "new-1", name: "App", origins: ["http://localhost:3000"] }],
    });
  });

  it.each([["zz"], [""], [7], [null]])("refuses the unknown id %j", (id) => {
    expect(codeOf([{ ...app([]), id }], CURRENT)).toBe("invalid_payload");
  });

  it("refuses one id twice", () => {
    expect(codeOf([CURRENT.apps[0], { ...app([]), id: "a1" }], CURRENT)).toBe("invalid_payload");
  });

  it("accepts the limits", () => {
    expect(codeOf(many(APP_LIMITS.apps))).toBe("ok");
    expect(codeOf([app(origins(APP_LIMITS.origins), "x".repeat(APP_LIMITS.name))])).toBe("ok");
  });

  it.each([
    ["too many apps", many(APP_LIMITS.apps + 1)],
    ["too many origins", [app(origins(APP_LIMITS.origins + 1))]],
    ["a long name", [app([], "x".repeat(APP_LIMITS.name + 1))]],
    ["an empty name", [app([], "")]],
    ["a name of only spaces", [app([], "   ")]],
    ["a non-string name", [app([], 1)]],
    ["no origins list", [app("https://a.example")]],
    ["a non-object entry", ["x"]],
    ["a non-array", { apps: [] }],
  ])("refuses %s", (_, input) => {
    expect(codeOf(input)).toBe("invalid_payload");
  });

  it.each([
    ["HTTPS://a.example"],
    ["https://a.example/"],
    ["https://a.example:443"],
    ["https://a.example/path"],
    ["https://user:pw@a.example"],
    ["ftp://a.example"],
    ["null"],
    [""],
    [null],
    [5],
    ["https://*.a.example"],
    ["https://*"],
  ])("refuses the origin %j", (origin) => {
    expect(codeOf([app([origin])])).toBe("invalid_origin");
  });

  it("does not repeat a refused origin in the message", () => {
    const result = check([app(["https://user:hunter2@a.example"])]);
    expect(!result.ok && result.message).not.toContain("hunter2");
  });

  it("refuses one origin in two apps or twice in one", () => {
    expect(codeOf([app(["https://a.example"]), app(["https://a.example"])])).toBe("invalid_payload");
    expect(codeOf([app(["https://a.example", "https://a.example"])])).toBe("invalid_payload");
  });
});

/**
 * @vitest-environment node — headless: the wording is a pure function, the rest is read as source.
 *
 * K16: Chrome never assigns a suggested shortcut that the browser uses itself, and says nothing about
 * it. `Alt+Shift+B` focuses the bookmarks bar on Windows and Linux, so it was never bound there while
 * the options page advertised it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { describeShortcut } from "../../extension/src/shortcut";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");
const MANIFEST = JSON.parse(source("extension/manifest.json")) as {
  permissions: string[];
  commands: Record<string, { suggested_key: Record<string, string> }>;
};

/**
 * Letters Chrome binds itself with Alt+Shift outside macOS (`chrome/browser/ui/accelerator_table.cc`,
 * read 2026-12-23). `CommandService::CanAutoAssign` refuses a suggestion that is one of them.
 */
const TAKEN_WITH_ALT_SHIFT = "ABCDINPRTWXZ";

describe("the suggested shortcut", () => {
  it("is one Chrome can assign on every platform", () => {
    const keys = Object.values(MANIFEST.commands["toggle-bluepencil"]?.suggested_key ?? {});
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const letter = /^Alt\+Shift\+([A-Z])$/.exec(key)?.[1];
      expect(letter, key).toBeDefined();
      expect(TAKEN_WITH_ALT_SHIFT).not.toContain(letter);
    }
  });

  it("needs no permission", () => {
    expect(MANIFEST.permissions).toEqual(["scripting", "storage", "activeTab"]);
  });
});

describe("what the options page says about it", () => {
  it("names the shortcut Chrome reports, in Chrome's spelling", () => {
    expect(describeShortcut([{ name: "toggle-bluepencil", shortcut: "Alt+Umschalttaste+U" }])).toMatch(
      /Alt\+Umschalttaste\+U.*chrome:\/\/extensions\/shortcuts/,
    );
  });

  it("names both when the user also bound the toolbar button", () => {
    const text = describeShortcut([
      { name: "_execute_action", shortcut: "Ctrl+Shift+Y" },
      { name: "toggle-bluepencil", shortcut: "Alt+Shift+U" },
    ]);
    expect(text).toContain("Ctrl+Shift+Y");
    expect(text).toContain("Alt+Shift+U");
  });

  it.each([
    ["nothing is assigned", [{ name: "toggle-bluepencil", shortcut: "" }]],
    ["the command is missing", []],
    ["another command has one", [{ name: "else", shortcut: "Alt+Shift+Q" }]],
  ])("says so and points at Chrome's page when %s", (_name, commands) => {
    const text = describeShortcut(commands);
    expect(text).toMatch(/no keyboard shortcut is assigned/i);
    expect(text).toContain("chrome://extensions/shortcuts");
    expect(text).not.toMatch(/Alt\+/);
  });

  it("does not claim either state when Chrome gave no answer", () => {
    const text = describeShortcut(null);
    expect(text).toMatch(/could not be read/i);
    expect(text).toContain("chrome://extensions/shortcuts");
  });

  it("is filled from Chrome, not written into the page", () => {
    const html = source("extension/options.html");
    expect(html).not.toMatch(/Alt|<kbd>/);
    expect(html).toContain('id="shortcut"');
    expect(source("extension/src/options.ts")).toContain("chrome.commands.getAll()");
  });
});

describe("no text promises a key that may be unassigned", () => {
  it.each(["README.md", "docs/EXTENSION.md", "docs/WEBSTORE.md", "docs/RELEASING.md", "docs/PRIVACY.md"])(
    "%s does not name the old key",
    (file) => {
      expect(source(file)).not.toContain("Alt+Shift+B");
    },
  );
});

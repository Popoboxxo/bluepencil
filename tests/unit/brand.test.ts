/**
 * @vitest-environment node
 *
 * The project icon on the hub's pages and on the extension's pages.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ADMIN_STRINGS } from "../../server/admin-i18n";
import { renderAdminHtml } from "../../server/admin-html";
import { BRAND_FAVICON, BRAND_MARK } from "../../server/brand";
import { renderLauncherHtml } from "../../server/launcher-html";
import { renderLoginHtml } from "../../server/login-html";
import { renderViewerHtml } from "../../server/viewer-html";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const source = (relative: string): string => readFileSync(join(ROOT, relative), "utf8");

/** The drawing elements with their attributes, whitespace-independent. */
const shapes = (markup: string): string[] =>
  [...markup.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(g|path|rect)\b([^>]*?)\/?>/g)].map(
    ([, tag, attributes]) => `${tag} ${(attributes ?? "").trim().replace(/\s+/g, " ")}`,
  );

describe("brand icon on the hub pages", () => {
  const admin = renderAdminHtml(ADMIN_STRINGS.en);
  const viewer = renderViewerHtml({
    base: "/api",
    origin: "http://127.0.0.1:8787",
    allow: [],
    environment: "dev",
    bookmarklet: "javascript:void 0",
  });
  const login = renderLoginHtml(ADMIN_STRINGS.en, {
    issuer: "https://id.example.com",
    clientId: "c",
    redirectUri: "https://hub.example.com/admin/login",
    returnTo: "/admin",
  });
  const launcher = renderLauncherHtml(ADMIN_STRINGS.en, { action: "/viewer/start" });

  it("draws the same shapes as the extension icon", () => {
    expect(shapes(BRAND_MARK)).toEqual(shapes(source("extension/icons/icon.svg")));
  });

  it("puts the mark into every page heading", () => {
    for (const html of [admin, viewer, login, launcher]) {
      expect(html).toContain(`<h1>${BRAND_MARK}`);
    }
  });

  it("adds the data: favicon only where the page policy allows an image", () => {
    expect(admin).toContain(BRAND_FAVICON);
    expect(viewer).toContain(BRAND_FAVICON);
    expect(login).not.toContain("<link");
    expect(launcher).not.toContain("<link");
  });
});

describe("brand icon on the extension pages", () => {
  it.each(["extension/options.html", "extension/review.html"])("%s uses the packaged PNGs", (page) => {
    const html = source(page);
    expect(html).toContain('<link rel="icon" type="image/png" href="icons/icon32.png">');
    expect(html).toContain('<img src="icons/icon48.png" alt=""');
  });

  it("opens the review policy for packaged images only", () => {
    expect(source("extension/review.html")).toContain("img-src 'self';");
  });
});

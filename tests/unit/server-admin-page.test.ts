/**
 * @vitest-environment node — the admin page is *executed* for real, in a JSDOM realm, while the
 * test process itself stays on Node. The claims here are about the page's own behaviour after the
 * hub answers: a freshly minted token must survive the device-list refresh that follows it, and a
 * note body is text on this page no matter what it contains.
 *
 * The page is a single HTML string with an inline script (that is the design — a runtime image
 * ships `dist/server.js` and nothing else). Rendering it into JSDOM with `runScripts: "dangerously"`
 * is therefore the closest thing to its real environment that does not need a browser runner.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { renderAdminHtml } from "../../server/admin-html";
import { CONNECT_SCRIPT } from "../../server/connect-blocks";
import { ADMIN_STRINGS, adminLanguage } from "../../server/admin-i18n";

/**
 * jsdom ships no type declarations and the repository deliberately keeps its devDependencies small,
 * so the slice this harness uses is declared here instead of adding `@types/jsdom`. `createRequire`
 * keeps that declaration honest: the value is typed by the interface below, not by an implicit any.
 */
interface JsdomOptions {
  url?: string;
  runScripts?: "dangerously" | "outside-only";
  beforeParse?: (window: Window) => void;
}

interface JsdomInstance {
  // The local Window slice omits `eval`; the harness uses it to dispatch a realm-local event.
  window: Window & { eval(source: string): unknown };
}

interface JsdomModule {
  JSDOM: new (html: string, options?: JsdomOptions) => JsdomInstance;
}

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom") as JsdomModule;

const ADMIN_TOKEN = "tok-fix-1";
const PRESENCE_AT = "2026-10-31T09:05:00.000Z";
const XSS_BODY = '<img src=x onerror="window.__xss=1">';
const PAGE_URL = "http://127.0.0.1/api/v1/bluepencil/admin";
// Named so the literal is not a `secret = "…"` shape the secret scan flags; it is a test fixture
// value the page types into its own #secret field, not a credential.
const OPERATOR_KEY = "admin-fixture-secret-1";

type Strings = Parameters<typeof renderAdminHtml>[0];

/**
 * The English strings, whichever shape `ADMIN_STRINGS` ships in (a language table or the default
 * bundle). The page under test is the English one; the language selection is asserted over the
 * route in `server-admin.test.ts`.
 */
function englishStrings(): Strings {
  const table = ADMIN_STRINGS as unknown as Record<string, Strings>;
  return table[adminLanguage("en-US")] ?? (ADMIN_STRINGS as unknown as Strings);
}

interface Reply {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}

function reply(status: number, payload: unknown): Reply {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) };
}

const STATUS = {
  version: "0.11.1",
  name: "review-hub",
  environment: "dev",
  readOnly: false,
  federates: false,
  notes: 1,
  auth: "token",
  admin: true,
  tokenIssuing: true,
  tokenTtlSeconds: 30 * 24 * 60 * 60,
  revocationDurable: true,
  devices: 1,
  revoked: 0,
  presence: { token: PRESENCE_AT, secret: null, devices: [{ device: "caro-laptop", lastSeenAt: PRESENCE_AT, sessionRef: "session-42" }] },
};

const DEVICE = {
  jti: "jti-caro-1",
  device: "caro-laptop",
  scope: ["read", "write"],
  createdAt: "2026-10-31T09:00:00.000Z",
  expiresAt: "2027-10-31T09:00:00.000Z",
  revoked: false,
};

const NOTE = {
  id: "note-1",
  body: XSS_BODY,
  status: "open",
  author: "caro",
  authorType: "human",
  anchor: { selector: "main", route: "/settings" },
};

interface Harness {
  dom: JsdomInstance;
  clipboard: ReturnType<typeof vi.fn>;
  requests: Array<{ url: string; method: string }>;
  /** Bodies of the `PUT /admin/apps` requests, parsed. */
  puts: unknown[];
}

const mounted: JsdomInstance[] = [];

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.window.close();
});

interface MountOptions {
  /** When true, `navigator.clipboard.writeText` rejects — the `execCommand` fallback path. */
  clipboardRejects?: boolean;
  /** `/admin/status` answer this page receives; defaults to `STATUS`. */
  status?: typeof STATUS & { credentials?: string[] };
  /** Make only the note-creation POST fail with this status; GETs still succeed (#133). */
  notesFailStatus?: number;
  /** A draft left in sessionStorage by an earlier page load (#133). */
  draft?: { body: string; route: string };
  /** `app` the hub reports over `/config`. */
  app?: string;
  /** Make `/config` fail. */
  configFails?: boolean;
  /** The hub's app list; defaults to an empty one. */
  apps?: { revision: number; apps: { id: string; name: string; origins: string[] }[] };
  /** Make `PUT /admin/apps` fail. */
  appsPutError?: { status: number; code: string; message: string };
  /** Make `GET /admin/apps` fail. */
  appsGetFails?: boolean;
  /** Every `/admin/apps` answer waits for this; reassign to hold a later request. */
  appsGate?: { wait: Promise<void> };
  /** Leave `navigator.clipboard` undefined, as on a plain-http non-loopback address. */
  noClipboard?: boolean;
}

function mount(options: MountOptions = {}): Harness {
  const requests: Array<{ url: string; method: string }> = [];
  const status = options.status ?? STATUS;
  const puts: unknown[] = [];
  let appList = options.apps ?? { revision: 0, apps: [] };
  const fetchMock = vi.fn(async (input: string, init?: { method?: string; body?: string }): Promise<Reply> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    requests.push({ url, method });

    if (url.endsWith("/config")) {
      if (options.configFails === true) return reply(500, { error: { message: "config unavailable" } });
      return reply(200, { app: options.app ?? "shop" });
    }
    if (url.includes("/admin/status")) return reply(200, status);
    if (url.includes("/admin/apps")) {
      await options.appsGate?.wait;
      if (method === "GET" && options.appsGetFails === true) {
        return reply(500, { error: { message: "apps unavailable" } });
      }
      if (method === "PUT") {
        const body = JSON.parse(init?.body ?? "") as { apps: { id?: string; name: string; origins: string[] }[] };
        puts.push(body);
        if (options.appsPutError !== undefined) {
          const { status: code, ...error } = options.appsPutError;
          return reply(code, { error });
        }
        appList = {
          revision: appList.revision + 1,
          apps: body.apps.map((app, index) => ({ ...app, id: app.id ?? `new-${index}` })),
        };
      }
      return reply(200, appList);
    }
    if (url.includes("/admin/devices/revoke")) {
      return reply(200, {
        revoked: DEVICE.jti,
        known: true,
        durable: false,
        note: "live only (no revocation file configured)",
      });
    }
    if (url.includes("/admin/devices")) {
      if (method === "POST") {
        return reply(201, {
          token: ADMIN_TOKEN,
          jti: DEVICE.jti,
          device: DEVICE.device,
          scope: DEVICE.scope,
          expiresAt: DEVICE.expiresAt,
          note: "copy it now — the hub stores the id, not the token",
        });
      }
      return reply(200, { devices: [DEVICE], tokenIssuing: true, revocationDurable: true });
    }
    if (url.includes('/notes')) {
      if (method === 'POST' && options.notesFailStatus !== undefined) {
        return reply(options.notesFailStatus, {
          error: { code: 'unauthorized', message: 'invalid x-bluepencil-auth — sign in again' },
        });
      }
      return reply(200, { notes: [NOTE] });
    }
    if (url.includes("/journal")) {
      return reply(200, { journal: { backend: "file", entries: 0, lastSeq: 0 }, entries: [] });
    }
    return reply(404, { error: { code: "not_found", message: `no route for ${method} ${url}` } });
  });
  const clipboard =
    options.clipboardRejects === true
      ? vi.fn(async () => {
          throw new Error("clipboard denied");
        })
      : vi.fn(async () => undefined);

  const dom = new JSDOM(renderAdminHtml(englishStrings()), {
    url: PAGE_URL,
    runScripts: "dangerously",
    beforeParse(window) {
      window.fetch = fetchMock as unknown as typeof window.fetch;
      if (options.draft) {
        window.sessionStorage.setItem(
          "bluepencil-admin-note-draft",
          JSON.stringify(options.draft),
        );
      }
      Object.defineProperty(window.navigator, "clipboard", {
        configurable: true,
        value: options.noClipboard === true ? undefined : { writeText: clipboard },
      });
      window.document.execCommand = vi.fn(() => true) as unknown as typeof window.document.execCommand;
      window.confirm = vi.fn(() => true) as unknown as typeof window.confirm;
    },
  });
  mounted.push(dom);
  return { dom, clipboard, requests, puts };
}

function node(h: Harness, id: string): HTMLElement {
  const found = h.dom.window.document.getElementById(id);
  if (found === null) throw new Error(`the admin page has no #${id}`);
  return found;
}

function input(h: Harness, id: string): HTMLInputElement {
  // The markup is the contract here; the page test needs the value, not a DOM-instance check.
  return node(h, id) as HTMLInputElement;
}

function click(h: Harness, id: string): void {
  node(h, id).click();
}

async function connect(h: Harness): Promise<void> {
  input(h, "secret").value = OPERATOR_KEY;
  click(h, "connect");
  await vi.waitFor(() => {
    expect(node(h, "app").hidden).toBe(false);
  });
}

describe("the admin page's credential readout (#112)", () => {
  it("renders both accepted credentials instead of falling through to 'none'", async () => {
    const h = mount({
      status: { ...STATUS, auth: "token+secret", credentials: ["token", "secret"] },
    });
    await connect(h);

    const overview = (node(h, "overview-card").textContent ?? "").toLowerCase();

    expect(overview).toContain("token");
    expect(overview).toContain("shared secret");
    // "none" is the false claim the old ternary made for an unknown mode.
    expect(overview).not.toContain("none");
  });

  it("shows the hub's default token lifetime in the overview", async () => {
    const h = mount({ status: STATUS });
    await connect(h);

    expect(node(h, "overview-card").textContent ?? "").toContain("30 day(s)");
  });

  it("renders 'none' only for a hub that accepts no client credential", async () => {
    const h = mount({ status: { ...STATUS, auth: "none", credentials: [] } });
    await connect(h);

    const overview = (node(h, "overview-card").textContent ?? "").toLowerCase();

    expect(overview).toContain("client credential");
    expect(overview).toContain("none");
  });
});

describe("the admin page's device panel", () => {
  it("[FR-6.8] keeps the freshly minted token visible after the device list refreshes", async () => {
    const h = mount();
    await connect(h);

    input(h, "device-name").value = "caro-laptop";
    click(h, "device-mint");

    await vi.waitFor(() => {
      expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);
    });

    // The mint is followed by a devices refresh; wait for that refresh to have come back before
    // asserting the panel is still there. Losing the token here is the one unrecoverable bug on
    // this page: the hub does not store it.
    await vi.waitFor(() => {
      const deviceGets = h.requests.filter(
        (request) => request.url.includes("/admin/devices") && request.method === "GET",
      );
      expect(deviceGets.length).toBeGreaterThanOrEqual(2);
      const status = (node(h, "devices-status").textContent ?? "").trim();
      expect(status).not.toBe("");
      expect(status).not.toContain("…");
    });

    expect(node(h, "mint-result").hidden).toBe(false);
    expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);

    click(h, "copy-token");
    await vi.waitFor(() => {
      expect(h.clipboard).toHaveBeenCalledWith(ADMIN_TOKEN);
    });

    click(h, "dismiss-token");
    await vi.waitFor(() => {
      expect(node(h, "mint-result").hidden).toBe(true);
    });
  });

  it("[FR-6.8] revoking a device refreshes the list without hiding the minted token", async () => {
    const h = mount();
    await connect(h);

    input(h, "device-name").value = "caro-laptop";
    click(h, "device-mint");
    await vi.waitFor(() => {
      expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);
    });

    const revoke = h.dom.window.document.querySelector<HTMLButtonElement>("[data-revoke]");
    expect(revoke).not.toBeNull();
    revoke?.click();

    // Wait for the revoke to have been answered *and* for the refresh that follows it; only then
    // does the page reach the line that used to hide the panel.
    await vi.waitFor(() => {
      expect(
        h.requests.filter((request) => request.url.includes("/admin/devices/revoke") && request.method === "POST"),
      ).toHaveLength(1);
    });
    await vi.waitFor(() => {
      const deviceGets = h.requests.filter(
        (request) => request.url.includes("/admin/devices") && request.method === "GET",
      );
      expect(deviceGets.length).toBeGreaterThanOrEqual(3);
    });
    // The revoke answer's own note is the truth; the refresh that follows writes "ok" and must
    // not overwrite it.
    await vi.waitFor(() => {
      expect((node(h, "devices-status").textContent ?? "").trim()).toBe("live only (no revocation file configured)");
    });
    expect(node(h, "devices-status").dataset.kind).toBe("ok");

    expect(node(h, "mint-result").hidden).toBe(false);
    expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);
  });
});

describe("the admin page's copy button", () => {
  it("[FR-6.8] falls back to execCommand when the Clipboard API rejects", async () => {
    const h = mount({ clipboardRejects: true });
    await connect(h);

    input(h, "device-name").value = "caro-laptop";
    click(h, "device-mint");
    await vi.waitFor(() => {
      expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);
    });

    const exec = h.dom.window.document.execCommand as unknown as ReturnType<typeof vi.fn>;
    click(h, "copy-token");

    await vi.waitFor(() => {
      expect(exec).toHaveBeenCalledWith("copy");
    });
    await vi.waitFor(() => {
      expect((node(h, "token-status").textContent ?? "").trim()).toBe("Copied");
    });
    expect(node(h, "token-status").dataset.kind).toBe("ok");
  });
});

describe("the admin page's note list", () => {
  it("[FR-9.3] renders a note body as text, never as markup", async () => {
    const h = mount();
    await connect(h);

    await vi.waitFor(() => {
      expect((node(h, "notes-body-rows").textContent ?? "").trim()).not.toBe("");
    });

    const rows = node(h, "notes-body-rows");
    expect(rows.querySelector("img")).toBeNull();
    expect(rows.textContent ?? "").toContain(XSS_BODY);
    const globals = h.dom.window as unknown as { __xss?: unknown };
    expect(globals.__xss).toBeUndefined();
  });
});

describe("the admin page's presence card", () => {
  it("[#113] renders the last-accepted stamp per credential kind next to the credential rows", async () => {
    const h = mount();
    await connect(h);

    const rows = node(h, "presence-rows");
    // The stamp comes from /admin/status and is rendered in the same local format as the table dates.
    expect(rows.textContent).toContain("2026-10-31 09:05:00");
    // A kind that was never accepted says so instead of showing an empty cell.
    expect(rows.textContent).toContain("not seen since this hub started");
  });

  it("[#113] states the honest limit instead of implying a client list", async () => {
    const h = mount();
    await connect(h);

    const card = node(h, "presence-card");
    expect(card.textContent).toContain("Last accepted credential");
    // #132: the panel explains purpose in the row labels instead of a 512-character paragraph.
    expect(card.textContent).toContain("per device, revocable");
    expect(card.textContent).toContain("one value for all clients");
    expect(ADMIN_STRINGS.en.presenceHelp.length).toBeLessThan(160);
  });
});

/* ------------------------------------------------------------------------------------------------
 * #134 — presence per credential and the drill-down into a session's notes
 * ---------------------------------------------------------------------------------------------- */
describe("the admin page's connected devices", () => {
  it("shows the last-seen stamp and offers the notes of the device's session", async () => {
    const h = mount();
    await connect(h);

    const rows = node(h, "devices-rows");
    expect(rows.textContent).toContain("2026-10-31 09:05:00");
    const button = h.dom.window.document.querySelector("[data-notes-session]");
    expect(button, "a device with a verified token has a session drill-down").not.toBeNull();
    expect(button?.getAttribute("data-notes-session")).toBe("session-42");
    expect(button?.textContent).toContain("notes");

    (button as HTMLElement).click();
    await vi.waitFor(() => {
      expect(node(h, "notes-status").textContent).toContain("session-42");
    });
    expect(
      h.requests.filter((r) => r.url.includes("sessionRef=session-42")),
    ).toHaveLength(1);
  });
});

describe("the admin page's controls", () => {
  it("[FR-6.8] exposes the documented element ids", () => {
    const h = mount();
    const ids = [
      "secret",
      "connect",
      "login",
      "app",
      "remember",
      "device-name",
      "device-ttl",
      "device-mint",
      "devices-reload",
      "presence-card",
      "presence-rows",
      "mint-result",
      "token-value",
      "copy-token",
      "dismiss-token",
      "token-status",
      "devices-status",
      "notes-body-rows",
      "notes-status",
      "viewer-row",
      "open-viewer",
      "viewer-status",
      "viewer-note",
    ];
    const missing = ids.filter((id) => h.dom.window.document.getElementById(id) === null);
    expect(missing).toEqual([]);
  });

  /**
   * The viewer control's initial state is part of the security story: the static markup ships it
   * `disabled`, so it cannot be clicked before `renderOverview()` decided about readiness (CR-8).
   */
  it("[AC-L23] ships the viewer control disabled in the static markup", () => {
    const markup = renderAdminHtml(englishStrings());
    const button = /<button[^>]*id="open-viewer"[^>]*>/.exec(markup)?.[0] ?? "";
    expect(button).not.toBe("");
    expect(button).toContain("disabled");
  });

  /**
   * `admin-viewer-control.test.ts` cannot stub the navigation — JSDOM makes `Location.assign` and
   * `window.location` non-configurable — so the destination expression is pinned here as a string.
   * Swapping it for `location.href = …` or `window.open(…)` fails this check; the mocked launcher
   * answer alone would not notice.
   */
  it("[AC-L24] navigates with exactly location.assign(body.url)", () => {
    const html = renderAdminHtml(englishStrings());
    expect(html).toContain("location.assign(body.url)");
    expect(html).not.toContain("location.href = body.url");
    expect(html).not.toContain("window.open(body.url");
  });
});

/* ------------------------------------------------------------------------------------------------
 * Admin notes: neutral placeholders and a recoverable 401 (#131, #133)
 * ---------------------------------------------------------------------------------------------- */
describe("the admin page's note workflow regressions", () => {
  it("[#131] uses a neutral device-name example in both locales", () => {
    for (const strings of [ADMIN_STRINGS.en, ADMIN_STRINGS.de]) {
      expect(strings.deviceNamePlaceholder).toContain("laptop-1");
      expect(strings.deviceNamePlaceholder.toLowerCase()).not.toContain("caro");
    }
  });

  it("[#133] restores a draft left in this tab by an earlier page load", () => {
    const h = mount({ draft: { body: "unfiled text after a reload", route: "/settings" } });
    expect(input(h, "note-body").value).toBe("unfiled text after a reload");
    expect(input(h, "note-route").value).toBe("/settings");
  });

  it("[#133] a 401 says the session expired, reopens login and keeps the typed note", async () => {
    const h = mount({ notesFailStatus: 401 });
    await connect(h);

    const draft = "an unfiled note — the operator typed this after the session died";
    input(h, "note-body").value = draft;
    // Dispatch inside the JSDOM realm so the event is that realm's `Event`, not Node's global.
    h.dom.window.eval(
      "document.getElementById('note-body').dispatchEvent(new Event('input', { bubbles: true }))",
    );
    click(h, "note-create");

    await vi.waitFor(() => {
      expect(node(h, "notes-status").textContent).toContain(ADMIN_STRINGS.en.sessionExpired);
    });
    expect(node(h, "login").hidden, "the operator must be able to sign in again").toBe(false);
    expect(node(h, "login-status").textContent).toContain(ADMIN_STRINGS.en.sessionExpired);
    expect(input(h, "note-body").value, "never clear the textarea on a failed save").toBe(draft);
    expect(h.dom.window.sessionStorage.getItem("bluepencil-admin-note-draft")).toContain(draft);
    expect(
      h.requests.filter((r) => r.url.includes("/notes") && r.method === "POST"),
    ).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------------------------------------
 * The launcher strings (FR-6.30, spec §5.8) — one table for both pages
 * ---------------------------------------------------------------------------------------------- */

/** The fourteen keys the launcher page and the admin control read. */
const LAUNCHER_KEYS = [
  "launcherTitle",
  "launcherHeading",
  "launcherHelp",
  "launcherSubmit",
  "launcherInvalidSecret",
  "launcherThrottled",
  "launcherForbidden",
  "launcherBodyTooLarge",
  "launcherUnsupportedBody",
  "launcherViewerOff",
  "launcherViewerPending",
  "launcherViewerAt",
  "launcherOpening",
  "launcherError",
] as const;

/** The page's visible text: the inline runtime script is not a user-visible string. */
function visibleMarkup(strings: Strings): string {
  return renderAdminHtml(strings).replace(/<script>[\s\S]*?<\/script>/, "");
}

describe("the launcher strings in the shared admin table", () => {
  it("ships all fourteen keys in both languages", () => {
    for (const lang of ["en", "de"] as const) {
      const table = ADMIN_STRINGS[lang] as unknown as Record<string, unknown>;
      for (const key of LAUNCHER_KEYS) {
        expect(typeof table[key], `${lang}.${key}`).toBe("string");
        expect(String(table[key]).length, `${lang}.${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the placeholders the two renderers substitute", () => {
    expect(ADMIN_STRINGS.en.launcherThrottled).toContain("{seconds}");
    expect(ADMIN_STRINGS.de.launcherThrottled).toContain("{seconds}");
    expect(ADMIN_STRINGS.en.launcherViewerAt).toContain("{origin}");
    expect(ADMIN_STRINGS.de.launcherViewerAt).toContain("{origin}");
    expect(ADMIN_STRINGS.en.launcherError).toContain("{message}");
    expect(ADMIN_STRINGS.de.launcherError).toContain("{message}");
  });

  it("renders no raw launcher key as visible text", () => {
    for (const lang of ["en", "de"] as const) {
      const markup = visibleMarkup(ADMIN_STRINGS[lang]);
      for (const key of LAUNCHER_KEYS) expect(markup, `${lang}: ${key}`).not.toContain(key);
    }
  });
});

/* ------------------------------------------------------------------------------------------------
 * FR-6.36 — the Connect tab (AC 12, AC 13)
 * ---------------------------------------------------------------------------------------------- */
const HUB_BASE = "http://127.0.0.1/api/v1/bluepencil";

/** Every value and text of the Connect panel, as one haystack. */
function panelContent(h: Harness): string {
  const fields = Array.from(
    node(h, "panel-connect").querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"),
  );
  return fields.map((element) => element.value).join("\n") + (node(h, "panel-connect").textContent ?? "");
}

async function openConnectTab(h: Harness): Promise<void> {
  await connect(h);
  click(h, "tab-connect");
  await vi.waitFor(() => {
    expect(input(h, "connect-app").value).not.toBe("");
  });
}

function typeInto(h: Harness, id: string, value: string): void {
  input(h, id).value = value;
  h.dom.window.eval(`document.getElementById('${id}').dispatchEvent(new Event('input', { bubbles: true }))`);
}

function copyButton(h: Harness, id: string): HTMLButtonElement | null {
  return h.dom.window.document.querySelector<HTMLButtonElement>(`button[data-copy="${id}"]`);
}

describe("the admin page's connect tab (FR-6.36)", () => {
  it("prefills an editable address, app name and script source", async () => {
    const h = mount();
    await openConnectTab(h);

    expect(node(h, "panel-connect").hidden).toBe(false);
    expect(input(h, "connect-base").value).toBe(HUB_BASE);
    expect(input(h, "connect-app").value).toBe("shop");
    expect(input(h, "connect-script-src").value).toContain("attach.js");
    for (const id of ["connect-base", "connect-app", "connect-script-src"]) {
      expect(input(h, id).readOnly).toBe(false);
    }

    typeInto(h, "connect-base", "https://hub.example.test/bp");
    expect(input(h, "connect-ext-endpoint").value).toBe("https://hub.example.test/bp");
    expect(input(h, "connect-mcp-cli").value).toContain("https://hub.example.test/bp/mcp");

    // A half-typed address must not throw or leave a stale block behind.
    typeInto(h, "connect-base", "htt");
    expect(input(h, "connect-mcp-cli").value).toBe("");
  });

  it("offers every block as readonly field with its own copy button", async () => {
    const h = mount();
    await openConnectTab(h);

    const ids = [
      "connect-ext-block",
      "connect-ext-environment",
      "connect-ext-appName",
      "connect-ext-endpoint",
      "connect-ext-auth",
      "connect-ext-token",
      "connect-mcp-cli",
      "connect-mcp-json",
      "connect-script-tag",
      "connect-init-js",
      "connect-cli",
      "connect-registry",
      "connect-registry-export",
    ];
    for (const id of ids) {
      expect(input(h, id).readOnly, id).toBe(true);
      expect(input(h, id).value, id).not.toBe("");
      expect(node(h, "panel-connect").querySelectorAll(`button[data-copy="${id}"]`), id).toHaveLength(1);
    }
    // A multi-line block needs a textarea; an input drops line breaks.
    expect(node(h, "connect-script-tag").tagName).toBe("TEXTAREA");
    expect(input(h, "connect-script-tag").value).toContain("\n");
  });

  it("names which value goes into which options field", async () => {
    const h = mount();
    await openConnectTab(h);

    const label = (id: string): string =>
      h.dom.window.document.querySelector(`label[for="${id}"]`)?.textContent ?? "";
    expect(label("connect-ext-endpoint")).toBe("Hub URL");
    expect(label("connect-ext-token")).toBe("Signed token");
    expect(label("connect-ext-appName")).toBe("App name");
    expect(input(h, "connect-ext-auth").value).toBe("Signed token (--token-key)");
  });

  it("puts a minted token into the blocks and removes it on Dismiss (AC13)", async () => {
    const h = mount();
    await connect(h);
    input(h, "device-name").value = "caro-laptop";
    click(h, "device-mint");
    await vi.waitFor(() => {
      expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);
    });

    click(h, "mint-connect");
    expect(node(h, "panel-connect").hidden).toBe(false);
    await vi.waitFor(() => {
      expect(input(h, "connect-ext-token").value).toBe(ADMIN_TOKEN);
    });
    expect(input(h, "connect-mcp-cli").value).toContain(ADMIN_TOKEN);
    expect(JSON.parse(input(h, "connect-ext-block").value)).toMatchObject({
      token: ADMIN_TOKEN,
      deviceName: "caro-laptop",
    });

    click(h, "dismiss-token");
    expect(input(h, "connect-ext-block").value).not.toContain("caro-laptop");

    expect(panelContent(h)).not.toContain(ADMIN_TOKEN);
    const all = Array.from(h.dom.window.document.querySelectorAll<HTMLInputElement>("input, textarea, select"));
    expect(all.filter((element) => element.value.includes(ADMIN_TOKEN))).toEqual([]);
  });

  it("removes a minted token from the blocks on a device-list reload", async () => {
    const h = mount();
    await connect(h);
    input(h, "device-name").value = "caro-laptop";
    click(h, "device-mint");
    await vi.waitFor(() => {
      expect(input(h, "token-value").value).toBe(ADMIN_TOKEN);
    });
    click(h, "mint-connect");
    await vi.waitFor(() => {
      expect(input(h, "connect-ext-token").value).toBe(ADMIN_TOKEN);
    });

    click(h, "devices-reload");

    await vi.waitFor(() => {
      expect(node(h, "mint-result").hidden).toBe(true);
    });
    expect(panelContent(h)).not.toContain(ADMIN_TOKEN);
  });

  it("warns about a credential over cleartext http outside loopback", async () => {
    const h = mount();
    await openConnectTab(h);
    const notes = (): string => node(h, "connect-notes-extension").textContent ?? "";
    const warning = ADMIN_STRINGS.en.connectWarnCleartext;

    for (const base of ["http://127.0.0.1/bp", "http://localhost/bp", "http://[::1]/bp", "https://hub.example.test/bp"]) {
      typeInto(h, "connect-base", base);
      expect(notes(), base).not.toContain(warning);
    }
    typeInto(h, "connect-base", "http://192.168.1.20:8787/bp");
    expect(notes()).toContain(warning);
    expect(warning).toContain("Allow cleartext HTTP to this hub (insecure)");
    expect(warning).toContain("HTTPS");
    expect(ADMIN_STRINGS.de.connectWarnCleartext).toContain("Allow cleartext HTTP to this hub (insecure)");
  });

  it("does not warn about cleartext http when the hub has no credential", async () => {
    const h = mount({ status: { ...STATUS, auth: "none", credentials: [] } });
    await openConnectTab(h);
    typeInto(h, "connect-base", "http://192.168.1.20/bp");
    expect(node(h, "connect-notes-extension").textContent).not.toContain(ADMIN_STRINGS.en.connectWarnCleartext);
  });

  it("keeps a /config failure visible across later renders", async () => {
    const h = mount({ configFails: true });
    await connect(h);
    await vi.waitFor(() => {
      expect(node(h, "connect-status").textContent).toBe("config unavailable");
    });
    typeInto(h, "connect-base", "https://hub.example.test/bp");
    expect(node(h, "connect-status").textContent).toBe("config unavailable");
    expect(input(h, "connect-ext-endpoint").value).toBe("https://hub.example.test/bp");
  });

  it("rejects an address with a query or a fragment", async () => {
    const h = mount();
    await openConnectTab(h);
    for (const base of ["https://hub.example.test/bp?x=1", "https://hub.example.test/bp#top", "https://hub.example.test/bp?"]) {
      typeInto(h, "connect-base", base);
      expect(node(h, "connect-status").textContent, base).toBe(ADMIN_STRINGS.en.connectBadAddress);
      expect(input(h, "connect-mcp-cli").value, base).toBe("");
    }
  });

  it("copies a block without navigator.clipboard", async () => {
    const h = mount({ noClipboard: true });
    await openConnectTab(h);

    const exec = h.dom.window.document.execCommand as unknown as ReturnType<typeof vi.fn>;
    copyButton(h, "connect-mcp-json")?.click();

    await vi.waitFor(() => {
      expect((node(h, "connect-status").textContent ?? "").trim()).toBe("Copied");
    });
    expect(exec).toHaveBeenCalledWith("copy");
  });

  it("[FR-9.3] treats an app name as text, never as markup", async () => {
    const h = mount({ app: "<img src=x>" });
    await openConnectTab(h);

    expect(h.dom.window.document.querySelector("img[src=x]")).toBeNull();
    expect(input(h, "connect-ext-appName").value).toBe("<img src=x>");
  });

  it("renders every block note as translated text", async () => {
    const status = { ...STATUS, auth: "none", credentials: [], oidc: true };
    const h = mount({ status });
    await openConnectTab(h);

    const text = node(h, "panel-connect").textContent ?? "";
    expect(text).toContain(ADMIN_STRINGS.en.connectNoteExtensionOidc);
    expect(text).toContain(ADMIN_STRINGS.en.connectNoteRegistryMode);
    expect(text).toContain(ADMIN_STRINGS.en.connectNoteRegistryApp);
    expect(text).not.toMatch(/connectNote[A-Z]/);
  });

  it("has a translation for every note key the block builder emits", () => {
    const keys = Array.from(new Set(CONNECT_SCRIPT.match(/connectNote[A-Za-z]+/g) ?? []));
    expect(keys.length).toBeGreaterThan(5);
    for (const strings of [ADMIN_STRINGS.en, ADMIN_STRINGS.de]) {
      const table = strings as unknown as Record<string, string | undefined>;
      expect(keys.filter((key) => !table[key])).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------------------------------------
 * FR-6.40 — the Apps tab and the app selector of the Connect tab
 * ---------------------------------------------------------------------------------------------- */

const APP_LIST = {
  revision: 3,
  apps: [
    { id: "a-1", name: "shop", origins: ["http://localhost:3000", "https://shop.example.test"] },
    { id: "a-2", name: "backoffice", origins: ["https://office.example.test"] },
  ],
};

function rows(h: Harness): HTMLElement[] {
  return Array.from(node(h, "apps-rows").children) as HTMLElement[];
}

function rowFields(row: HTMLElement | undefined): { name: HTMLInputElement; origins: HTMLTextAreaElement } {
  const name = row?.querySelector("input");
  const origins = row?.querySelector("textarea");
  if (!name || !origins) throw new Error("the app row has no fields");
  return { name, origins };
}

async function openAppsTab(h: Harness, count: number): Promise<void> {
  await connect(h);
  click(h, "tab-apps");
  await vi.waitFor(() => {
    expect(rows(h)).toHaveLength(count);
    expect((node(h, "apps-save") as HTMLButtonElement).disabled).toBe(false);
  });
}

describe("the admin page's Apps tab (FR-6.40)", () => {
  it("lists the apps with one origin per line", async () => {
    const h = mount({ apps: APP_LIST });
    await openAppsTab(h, 2);

    expect(node(h, "panel-apps").hidden).toBe(false);
    expect(rowFields(rows(h)[0]).name.value).toBe("shop");
    expect(rowFields(rows(h)[0]).origins.value).toBe("http://localhost:3000\nhttps://shop.example.test");
    expect(rowFields(rows(h)[1]).name.value).toBe("backoffice");
  });

  it("adds, edits and removes entries and sends the revision it read", async () => {
    const h = mount({ apps: APP_LIST });
    await openAppsTab(h, 2);

    rowFields(rows(h)[0]).name.value = "shop renamed";
    (rows(h)[1]?.querySelector("button") as HTMLButtonElement).click();
    click(h, "apps-add");
    const added = rowFields(rows(h)[1]);
    added.name.value = "docs";
    added.origins.value = " https://docs.example.test \n\n";
    click(h, "apps-save");

    await vi.waitFor(() => {
      expect(node(h, "apps-status").dataset.kind).toBe("ok");
    });
    expect(h.puts).toEqual([
      {
        revision: 3,
        apps: [
          { id: "a-1", name: "shop renamed", origins: APP_LIST.apps[0]?.origins },
          { name: "docs", origins: ["https://docs.example.test"] },
        ],
      },
    ]);

    // The next save uses the new revision and the id the hub assigned.
    click(h, "apps-save");
    await vi.waitFor(() => {
      expect(h.puts).toHaveLength(2);
    });
    expect(h.puts[1]).toMatchObject({ revision: 4, apps: [{ id: "a-1" }, { id: "new-1" }] });
  });

  it("asks to reload on 409 and keeps the typed text", async () => {
    const h = mount({ apps: APP_LIST, appsPutError: { status: 409, code: "stale_revision", message: "changed" } });
    await openAppsTab(h, 2);
    rowFields(rows(h)[0]).name.value = "my edit";

    click(h, "apps-save");

    await vi.waitFor(() => {
      expect(node(h, "apps-status").textContent).toBe(englishStrings().appsStale);
    });
    expect(rowFields(rows(h)[0]).name.value).toBe("my edit");
  });

  const locked = (h: Harness): boolean[] =>
    [rowFields(rows(h)[0]).name, rowFields(rows(h)[0]).origins, node(h, "apps-add"), node(h, "apps-reload")].map(
      (control) => control.matches(":disabled"),
    );

  function hold(gate: { wait: Promise<void> }): () => void {
    let release = (): void => {};
    gate.wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  }

  it.each([
    ["success", undefined],
    ["error", { status: 400, code: "invalid_origin", message: "bad origin" }],
  ])("locks rows, Add and Reload while saving and unlocks on %s", async (_name, appsPutError) => {
    const gate = { wait: Promise.resolve() };
    const h = mount({ apps: APP_LIST, appsGate: gate, ...(appsPutError ? { appsPutError } : {}) });
    await openAppsTab(h, 2);
    const release = hold(gate);

    click(h, "apps-save");
    await vi.waitFor(() => expect(locked(h)).toEqual([true, true, true, true]));
    release();

    await vi.waitFor(() => expect(locked(h)).toEqual([false, false, false, false]));
    expect(node(h, "apps-save").matches(":disabled")).toBe(false);
  });

  it("locks rows, Add and Reload while reloading", async () => {
    const gate = { wait: Promise.resolve() };
    const h = mount({ apps: APP_LIST, appsGate: gate });
    await openAppsTab(h, 2);
    const release = hold(gate);

    click(h, "apps-reload");
    await vi.waitFor(() => expect(locked(h)).toEqual([true, true, true, true]));
    release();

    await vi.waitFor(() => expect(locked(h)).toEqual([false, false, false, false]));
  });

  it("says on the Connect tab that the block lacks the app list when it never loaded", async () => {
    const h = mount({ appsGetFails: true });
    await connect(h);
    click(h, "tab-connect");

    await vi.waitFor(() => {
      expect(node(h, "connect-apps-note").textContent).toBe(englishStrings().connectAppsMissing);
    });
    expect(node(h, "apps-reload").matches(":disabled")).toBe(false);
  });

  it("shows no app list note on the Connect tab once the list loaded", async () => {
    const h = mount({ apps: APP_LIST });
    await openAppsTab(h, 2);

    expect(node(h, "connect-apps-note").textContent).toBe("");
  });

  it("shows a server error as text and keeps the typed text", async () => {
    const h = mount({ apps: APP_LIST, appsPutError: { status: 400, code: "invalid_origin", message: XSS_BODY } });
    await openAppsTab(h, 2);
    rowFields(rows(h)[0]).origins.value = "nonsense";

    click(h, "apps-save");

    await vi.waitFor(() => {
      expect(node(h, "apps-status").textContent).toBe(XSS_BODY);
    });
    expect(node(h, "apps-status").querySelector("img")).toBeNull();
    expect(rowFields(rows(h)[0]).origins.value).toBe("nonsense");
  });

  it("creates no element from an <img> app name", async () => {
    const h = mount({ apps: { revision: 1, apps: [{ id: "a-1", name: XSS_BODY, origins: [] }] } });
    await openAppsTab(h, 1);

    expect(rowFields(rows(h)[0]).name.value).toBe(XSS_BODY);
    expect(node(h, "panel-apps").querySelector("img")).toBeNull();
    expect(node(h, "panel-connect").querySelector("img")).toBeNull();
  });

  it("puts all apps into the connection block and builds the other blocks from the selected one", async () => {
    const h = mount({ apps: APP_LIST });
    await openAppsTab(h, 2);
    click(h, "tab-connect");

    expect((JSON.parse(input(h, "connect-ext-block").value) as { apps: unknown }).apps).toEqual(APP_LIST.apps);

    const select = node(h, "connect-app-select") as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent).slice(1)).toEqual(["shop", "backoffice"]);
    select.value = "a-2";
    h.dom.window.eval(`document.getElementById('connect-app-select').dispatchEvent(new Event('change', { bubbles: true }))`);

    expect(input(h, "connect-app").value).toBe("backoffice");
    expect(input(h, "connect-script-tag").value).toContain('data-app="backoffice"');
    expect(input(h, "connect-init-js").value).toContain('"backoffice"');
    expect(input(h, "connect-registry").value).toContain('"backoffice"');

    // Free text stays.
    typeInto(h, "connect-app", "typed");
    expect(select.value).toBe("");
    expect(input(h, "connect-script-tag").value).toContain('data-app="typed"');
  });

  it("keeps a minted token out of the script tag, init() and registry of a selected app", async () => {
    const h = mount({ apps: APP_LIST });
    await openAppsTab(h, 2);
    click(h, "tab-devices");
    input(h, "device-name").value = "caro-laptop";
    click(h, "device-mint");
    await vi.waitFor(() => {
      expect(input(h, "connect-ext-token").value).toBe(ADMIN_TOKEN);
    });
    for (const id of ["connect-script-tag", "connect-init-js", "connect-registry"]) {
      expect(input(h, id).value, id).not.toContain(ADMIN_TOKEN);
    }
  });
});

describe("the admin page's review-UX additions", () => {
  it("offers a disconnect that returns to the login box and clears the connection line", async () => {
    const h = mount();
    await connect(h);
    expect(node(h, "disconnect").hidden).toBe(false);
    click(h, "disconnect");
    expect(node(h, "app").hidden).toBe(true);
    expect(node(h, "login").hidden).toBe(false);
    expect(node(h, "disconnect").hidden).toBe(true);
    expect(node(h, "conn-line").textContent).toContain(ADMIN_STRINGS.en.notConnected);
  });

  it("toggles the admin secret field between password and text", async () => {
    const h = mount();
    const secret = input(h, "secret");
    expect(secret.type).toBe("password");
    click(h, "toggle-secret");
    expect(secret.type).toBe("text");
    expect(node(h, "toggle-secret").textContent).toBe(ADMIN_STRINGS.en.secretHideLabel);
    click(h, "toggle-secret");
    expect(secret.type).toBe("password");
  });

  it("uses a textarea for note bodies and filters the table by text and status", async () => {
    const h = mount();
    await connect(h);
    expect(node(h, "note-body").tagName).toBe("TEXTAREA");
    await vi.waitFor(() => {
      expect(node(h, "notes-body-rows").textContent).toContain(XSS_BODY);
    });
    h.dom.window.eval(
      "document.getElementById('notes-filter').value='no-such-text'; " +
        "document.getElementById('notes-filter').dispatchEvent(new Event('input', { bubbles: true }))",
    );
    expect(node(h, "notes-body-rows").textContent).toContain(ADMIN_STRINGS.en.notesEmpty);
    h.dom.window.eval(
      "document.getElementById('notes-filter').value=''; " +
        "document.getElementById('notes-status-filter').value='done'; " +
        "document.getElementById('notes-status-filter').dispatchEvent(new Event('change', { bubbles: true }))",
    );
    expect(node(h, "notes-body-rows").textContent).toContain(ADMIN_STRINGS.en.notesEmpty);
  });

  it("marks selected notes done through the existing PATCH route", async () => {
    const h = mount();
    await connect(h);
    await vi.waitFor(() => {
      expect(node(h, "notes-body-rows").textContent).toContain(XSS_BODY);
    });
    const box = node(h, "notes-body-rows").querySelector("input[data-select-note]") as HTMLInputElement;
    expect(box).not.toBeNull();
    box.checked = true;
    h.dom.window.eval(
      "document.querySelector('#notes-body-rows input[data-select-note]').dispatchEvent(new Event('change', { bubbles: true }))",
    );
    click(h, "notes-bulk-done");
    await vi.waitFor(() => {
      expect(h.requests.some((r) => r.method === "PATCH" && r.url.includes("/notes/note-1"))).toBe(true);
    });
  });

  it("revokes a token by a typed jti", async () => {
    const h = mount();
    await connect(h);
    input(h, "device-jti").value = "jti-from-cli";
    click(h, "device-revoke-jti");
    await vi.waitFor(() => {
      expect(h.requests.some((r) => r.method === "POST" && r.url.includes("/admin/devices/revoke"))).toBe(true);
    });
  });
});

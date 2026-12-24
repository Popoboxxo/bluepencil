/**
 * The mount sequence (B.5) — the worker's one owner of `mountOnTab` and of the settings reader.
 *
 * Three things live here and nowhere else:
 *
 * 1. **`readConfig` / `readSettings`** — the worker's single config reader, and the settings that
 *    `profiles.ts` resolves from it for one site. `sw.ts` imports them; it does not keep a second
 *    copy. The graph stays acyclic: this module never imports from `./sw`.
 *
 * 2. **`runMountStep`** — exactly one injection. It cannot decide the order and cannot loop; that
 *    keeps "which step failed" answerable instead of "the mount failed somewhere".
 *
 * 3. **`mountOnTab`** — `readSettings` → `planMount` → `runMountStep` for each step, with the
 *    **whole** sequence in one `try/catch`. Every one of the three `executeScript` calls therefore
 *    ends in `{ ok: false, error }` instead of a rejection: a `chrome://` tab refuses injection at
 *    each of the three steps, and a user whose toolbar click hits one must see a message, not a
 *    silent `unhandledrejection` in the worker console (CQ-06).
 *
 * The module is injectable through `MountDeps`: the worker passes the browser's own
 * `chrome.scripting.executeScript`, tests pass a recorder. The production defaults are the browser
 * APIs; nothing else about the sequence changes between the two.
 */
import { originOfUrl } from "./hub-site";
import { planMount, type MountStep, type PageConfig } from "./mount-plan";
import { CONFIG_KEY, configFrom, resolveOrigin, settingsFor, type ExtensionConfig } from "./profiles";
import type { ExtensionSettings } from "./settings";

/** What a mount answers. `{ ok: false }` always carries a message a caller can show or log. */
export interface MountResult {
  ok: boolean;
  tabUrl?: string;
  error?: string;
}

/**
 * The three injection shapes, modelled separately because they are not interchangeable.
 *
 * Chrome has two overloads and they differ in more than the payload: a file injection names
 * `files`, a function injection names `func`/`args`. Collapsing them into one shape would force a
 * cast at exactly the place where the distinction is the point of the type.
 */
export type MountInjection =
  | { target: { tabId: number }; files: string[]; injectImmediately: true }
  | { target: { tabId: number }; files: string[]; world: "MAIN"; injectImmediately: true }
  | {
      target: { tabId: number };
      world: "MAIN";
      func: (...args: never[]) => void;
      args: unknown[];
      injectImmediately: boolean;
    };

/** The seams `mountOnTab` needs. Each default is the real browser path (see `resolveDeps`). */
export interface MountDeps {
  readSettings(origin: string | null): Promise<ExtensionSettings>;
  executeScript(injection: MountInjection): Promise<unknown[]>;
  handoff(config: PageConfig): void;
}

/** The settings of 0.19 and older, read while no v2 config is stored. */
const SETTINGS_KEY = "bluepencil:settings";

// Declared instead of imported: the extension's sources declare the few members they use, so the
// worker can be typechecked without `@types/chrome` (see extension/tsconfig.json).
declare const chrome: {
  storage: { local: { get(keys: string[]): Promise<Record<string, unknown>> } };
  scripting: { executeScript(injection: MountInjection): Promise<unknown[]> };
};

/**
 * Read the stored config; `configFrom` decides between v2, the migrated v1 settings and none.
 *
 * Only the two settings keys are requested, because the same area holds the notes of every site. A
 * throw (storage unavailable) ends in the empty config: every page is then local and no hub is asked.
 */
export async function readConfig(): Promise<ExtensionConfig> {
  try {
    return configFrom(await chrome.storage.local.get([CONFIG_KEY, SETTINGS_KEY]));
  } catch {
    return configFrom({});
  }
}

/**
 * The settings that apply to one site. `origin` is what the browser says about the tab or the sending
 * document, never a value from the page; `null` means it has no web origin. Without a hub for the
 * site, `store` is a local one and `endpoint` and `token` are empty (the binding rule, `profiles.ts`).
 */
export async function readSettings(origin: string | null): Promise<ExtensionSettings> {
  const config = await readConfig();
  return settingsFor(config, resolveOrigin(config, origin));
}

/**
 * The MAIN-world handoff.
 *
 * This carries **data only** — the settings. It does not evaluate anything, and it cannot: the page's
 * CSP refuses string evaluation outright ("'unsafe-eval' is not an allowed source of script:
 * script-src 'self'"), and it does so regardless of how the string arrived. The element's own code
 * travels bundled inside the injected `bootstrap.js`.
 *
 * Passing a plain object is neither evaluation nor a fetch: it is the documented way to hand
 * arguments to an injected function, and MV3's no-remote-code rule is untouched because no code
 * crosses this boundary at runtime.
 *
 * The hub was chosen for the tab's address as it was before the injections. The page gets it only if
 * `self.origin` still is that site; a CSP-sandboxed document answers `"null"` and a navigated tab
 * answers another one. Both mount locally instead. `self.origin` is replaceable by the page, so this
 * catches honest mismatches only — the relay checks every request again (`hub-site.ts`).
 *
 * The body must stay self-contained: it is serialised and evaluated in the page, where module scope
 * does not exist.
 */
export function mainWorldHandoff(config: PageConfig): void {
  const g = globalThis as Record<string, unknown>;
  let { settings, tabUrl } = config;
  if (settings.endpoint !== "") {
    let expected: string | undefined;
    try {
      expected = new URL(tabUrl).origin;
    } catch {
      // No readable address: nothing to match.
    }
    if (expected !== g.origin) {
      settings = { ...settings, store: "localStorage", endpoint: "", appName: "" };
      tabUrl = "";
    }
  }
  g.__bluepencilConfig__ = { settings, tabUrl };
  // The bootstrap has not necessarily seen this document (an already-open tab), so it is woken
  // through its own hook instead of being injected again. A *successful* mount is final and is
  // skipped; a stand-aside for a host embed (#70) leaves the guard unset, so a forced activation
  // still reaches the bootstrap — and the force is handed to it, not inferred here.
  if (g.__bluepencilMounted === true) return;
  const w = g as { __bluepencilTryMount?: (options?: { force?: boolean }) => void };
  if (typeof w.__bluepencilTryMount === "function") {
    w.__bluepencilTryMount(config.force ? { force: true } : undefined);
  }
}

/**
 * The production seam for the handoff.
 *
 * The real write happens **in the page**, through the function injection of the config step; this
 * local default is deliberately inert. It exists so `MountDeps.handoff` has a default at all: a test
 * supplies its own to record the `PageConfig`, and the worker must not also run the handoff in its
 * own global scope (that would write `__bluepencilConfig__` into the service worker).
 */
const noopHandoff = (): void => undefined;

/**
 * Execute exactly one step.
 *
 * Failures are returned, never thrown: the caller decides what a failed step means for the mount as
 * a whole, and it does so in one place (`mountOnTab`).
 */
export async function runMountStep(
  step: MountStep,
  tabId: number,
  config: PageConfig,
  deps: MountDeps,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    switch (step.kind) {
      case "bridge":
        // The bridge runs in the tab's isolated world and is what relays messages between the page
        // and the worker. Injected rather than declared in `content_scripts`, because access is
        // granted per tab — a declared content script would run on every page the user visits,
        // which is what `activeTab` exists to avoid.
        await deps.executeScript({
          target: { tabId },
          files: ["bridge.js"],
          injectImmediately: true,
        });
        return { ok: true };
      case "bootstrap":
        // The element can only be registered in the page's MAIN world; the isolated world's
        // `customElements` is `null` (measured, see #32). A second run in an already-mounted
        // document is a no-op because the bootstrap's own guard checks `__bluepencilMounted`.
        await deps.executeScript({
          target: { tabId },
          files: ["bootstrap.js"],
          world: "MAIN",
          injectImmediately: true,
        });
        return { ok: true };
      case "config":
        // Only now: the config is written and the bootstrap's hook woken, after the script that
        // reads both is demonstrably in the page.
        await deps.executeScript({
          target: { tabId },
          world: "MAIN",
          func: mainWorldHandoff,
          args: [config],
          injectImmediately: true,
        });
        // The observation seam (see `noopHandoff`): inert in production, recorded by tests.
        deps.handoff(config);
        return { ok: true };
    }
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

/** A failure a caller can show: an `Error`'s message, or the string form of whatever was thrown. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Fill the missing seams with the browser's own implementations.
 *
 * `executeScript` is read from `chrome` lazily, inside the returned closure, so importing this
 * module never touches `chrome`: a unit test that injects all three deps runs without a browser.
 */
function resolveDeps(deps: Partial<MountDeps>): MountDeps {
  return {
    readSettings: deps.readSettings ?? readSettings,
    executeScript: deps.executeScript ?? ((injection) => chrome.scripting.executeScript(injection)),
    handoff: deps.handoff ?? noopHandoff,
  };
}

/**
 * Inject the review layer into one tab.
 *
 * `tabUrl` is best-effort and may be empty, and that is not a problem: until the user has granted
 * `activeTab` by clicking, `chrome.tabs` reports every field of a tab except `url` and `title`
 * (measured: `id`, `index`, `status`, `width` … all present, `url` absent). The tab id is what this
 * function needs to inject, and the click handler already has it. The URL's origin selects the profile;
 * an empty or unreadable URL has none, and the page is then mounted without a hub.
 *
 * **Never throws.** `readSettings`, `planMount` and every `executeScript` call are inside one
 * `try/catch`; a page that forbids injection (`chrome://settings`, the Chrome Web Store, a PDF
 * viewer) answers `{ ok: false, error }` at whichever step refuses, and both callers — the toolbar
 * button and the keyboard command — can pass that back to the user.
 */
export async function mountOnTab(
  tabId: number,
  tabUrl: string = "",
  options: { force?: boolean } = {},
  deps: Partial<MountDeps> = {},
): Promise<MountResult> {
  try {
    const resolved = resolveDeps(deps);
    const settings = await resolved.readSettings(originOfUrl(tabUrl));
    const { steps, config } = planMount({ settings, tabUrl, force: options.force === true });
    for (const step of steps) {
      const result = await runMountStep(step, tabId, config, resolved);
      if (!result.ok) return { ok: false, error: result.error };
    }
    return { ok: true, tabUrl };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

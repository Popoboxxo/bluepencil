/**
 * Service worker — the extension's entry point (#34).
 *
 * Its responsibilities, deliberately kept small:
 *
 * 1. **Inject the layer on demand.** The user asks for access to a page (toolbar click, keyboard
 *    shortcut) and the injection happens under `activeTab`, so the grant expires when they leave.
 *    There is **no** persistent content-script registration: the manifest asks for the http/https
 *    hosts only as *optional* permissions (`optional_host_permissions`), granted for the hub origin
 *    the user configured, and a fresh document has no config and no overlay until the user invokes
 *    the extension again (SEC-20, AC-B18, AC-B56).
 *
 * 2. **Run it in the page's MAIN world.** Chromium's isolated content-script world reports
 *    `customElements === null` (measured: `typeof` is `"object"`, the value is `null`), so
 *    `defineBluepencilElement()` cannot register the custom element there — see #32. The element
 *    therefore has to be evaluated in the page itself, where the registry is real. The isolated
 *    world stays in the picture only as the bridge that carries the response back.
 *
 * 3. **Own the store configuration.** The layer runs in the page, so it cannot read
 *    `chrome.storage` itself. The worker resolves the profile of the page's address (`profiles.ts`)
 *    and hands its non-secret values to the page through a `postMessage` handshake; `content-bridge.js` relays it.
 *
 * 4. **Relay hub requests (#116).** A page's `connect-src` governs the layer's `fetch`, so a strict
 *    policy silently blocks note sync. The page registers a transport that sends the request here; the
 *    sending site selects the hub and the credential, `hub-fetch.ts` validates it (that hub's origin
 *    and base path only, the layer's four routes, a header allowlist, no cookies, no redirects, a
 *    timeout), `hub-site.ts` binds it to the site of the
 *    sending document (never to what the page says), and the worker checks the optional host grant
 *    (`permission_missing` before any `fetch`) and attaches the credential header itself
 *    (`authHeadersFor`). The page never holds or sends a credential (SEC-14, AC-B13/14/20).
 *    The worker — not the bridge — is the trust boundary.
 *
 * 5. **List all notes for the review page (FR-6.35).** A separate message that only this extension's own
 *    `review.html` can use (`all-notes.ts`).
 *
 * 6. **Mark unassigned sites (FR-6.38).** A badge says that a page is not assigned to a profile; a toolbar
 *    click or shortcut also records its origin for the options page (`pending.ts`).
 *
 * 7. **Refresh the hub app lists (FR-6.41).** After the mount of a toolbar click or shortcut, at most
 *    every five minutes per hub (`hub-apps.ts`).
 *
 * The worker holds no state between events. A MV3 service worker is terminated aggressively, so
 * anything that must survive a restart has to live in `chrome.storage`, not in a module variable.
 */

import { ALL_NOTES_MESSAGE, isReviewPage, listAllNotes, refuseAllNotes } from "./all-notes";
import type { WorkerOutcome } from "./bridge-messages";
import { refreshHubApps, type StorageArea } from "./hub-apps";
import { hubFetchPolicy, refuse, type HubFetchDeps } from "./hub-fetch";
import { originOfUrl, relayForSite, siteOriginOf } from "./hub-site";
import { mountOnTab, readConfig, readSettings } from "./mount";
import { RELAY_GATE_KEY } from "./relay-gate";
import { addPending, badgeFor, PENDING_KEY } from "./pending";
import { referencedConnections, type HubConnection } from "./profiles";
import { dispatchTabMessage, type DispatchHooks } from "./tab-binding";

/**
 * Publish the worker's own entry points on its global scope.
 *
 * A MV3 service worker cannot `import()` its own module (measured: "import() is disallowed on
 * ServiceWorkerGlobalScope by the HTML specification"), and it does not receive messages it sends
 * itself ("Receiving end does not exist"). Without this handle, the only way to invoke `mountOnTab`
 * from a test is a real toolbar click, which a headless browser cannot produce — so the mount
 * function would be unreachable in CI while working perfectly for a user.
 *
 * It is a test seam, and it is deliberately inert: nothing in the extension reads it, and it grants
 * no capability that `chrome.scripting` does not already require a permission for.
 */
declare const self: {
  __bluepencilModule?: { mountOnTab: typeof mountOnTab };
};

self.__bluepencilModule = { mountOnTab };

/**
 * The badge text shown when the page already carries the layer itself (#70). Four characters is the
 * most Chrome will fit in a toolbar badge without trimming.
 */
const HOST_EMBED_BADGE = "host";

/**
 * Put a badge and its sentence on one tab's toolbar icon.
 *
 * A failure here is swallowed — a badge is a courtesy, and a tab that can no longer be addressed must
 * not turn an otherwise successful or informed outcome into an error.
 */
async function showBadge(tabId: number, text: string, title: string): Promise<void> {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: "#6b7280" });
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setTitle({ tabId, title });
  } catch {
    // Ignored on purpose: see above.
  }
}

/**
 * Mark a tab whose page embeds Bluepencil on its own (#70).
 *
 * A click that mounts nothing must not look like a broken extension: the badge says the extension
 * stepped aside, and the title names the shape that was found and how to run alongside it anyway.
 */
async function markHostEmbed(tabId: number | undefined, host: string): Promise<void> {
  if (tabId === undefined) return;
  await showBadge(
    tabId,
    HOST_EMBED_BADGE,
    `Bluepencil — this page already embeds it (${host}); switch on "also load" in the options to run alongside`,
  );
}

/**
 * After a successful mount or toggle: the host-embed badge is stale, and the icon shows the site's
 * assignment state again, which is nothing for an assigned site (FR-6.38).
 */
async function showAssignment(tabId: number | undefined, site: string | null): Promise<void> {
  if (tabId === undefined) return;
  const badge = badgeFor(await readConfig(), site);
  // An empty title restores the manifest's own `default_title`.
  await showBadge(tabId, badge?.text ?? "", badge?.title ?? "");
}

/**
 * Badge a site that needs an assignment and record it for the options page.
 *
 * Only the two gesture handlers call this: a page can post `request-mount` at will and must not be
 * able to fill the list. It runs before the mount, so a host-embed report overrides its badge.
 */
async function markUnassigned(tabId: number, tabUrl: string): Promise<void> {
  const site = originOfUrl(tabUrl);
  const badge = badgeFor(await readConfig(), site);
  if (site === null || badge === null) return;
  await showBadge(tabId, badge.text, badge.title);
  await recordPending(site);
}

/** Read and write of the pending list run one after another, or two quick clicks lose an origin. */
let pendingWrite: Promise<void> = Promise.resolve();

function recordPending(site: string): Promise<void> {
  pendingWrite = pendingWrite.then(async () => {
    try {
      const stored = (await chrome.storage.session.get([PENDING_KEY]))[PENDING_KEY];
      const list = Array.isArray(stored) ? stored.filter((entry) => typeof entry === "string") : [];
      await chrome.storage.session.set({ [PENDING_KEY]: addPending(list, site) });
    } catch {
      // Without session storage the badge still shows; the mount must not depend on the list.
    }
  });
  return pendingWrite;
}

/**
 * Ask the hubs for their app lists; what comes back counts from the next start of a page (FR-6.41).
 *
 * Only the two gesture handlers call this, after the mount: a page can post `request-mount` at will and
 * must not cause requests, and a hub that does not answer must not delay the layer. Never rejects.
 */
async function refreshAppLists(): Promise<void> {
  try {
    await refreshHubApps(
      {
        area: chrome.storage.local,
        fetch,
        contains: (pattern) => chrome.permissions.contains({ origins: [pattern] }),
        now: () => Date.now(),
      },
      { force: false },
    );
  } catch {
    // The cached lists stay in use; the options page reports what is wrong with a hub.
  }
}

/**
 * Let the hub relay work again in a tab the user has just addressed.
 *
 * Only the two gesture handlers call this. A `request-mount` or `toggle` message must not: every script
 * on the page can post one, and the gate exists to end their access (`relay-gate.ts`). It runs *before*
 * the mount, because the layer loads its notes while mounting. A document without a bridge has nothing
 * to arm — its first bridge starts armed — and a page that refuses injection is reported by the mount.
 */
async function armRelay(tabId: number): Promise<void> {
  await callRelayGate(tabId, "arm");
}

/** Reach the gate of a tab's bridge. A tab without one, or one that refuses injection, has nothing to do. */
async function callRelayGate(tabId: number, action: "arm" | "close"): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      func: isolatedRelayGate,
      args: [RELAY_GATE_KEY, action],
      injectImmediately: true,
    });
  } catch {
    // Ignored on purpose: see above.
  }
}

/** Runs in the bridge's world; self-contained because it is serialised. */
function isolatedRelayGate(key: string, action: "arm" | "close"): void {
  (globalThis as unknown as Record<string, Partial<Record<"arm" | "close", () => void>> | undefined>)[key]?.[action]?.();
}

/**
 * Switch the layer in one tab, as a `WorkerOutcome` instead of a raw reply.
 *
 * A `chrome://` page refuses the injection, and that must reach the caller as `toggle_failed`
 * rather than as a rejection in the worker console (AC-B38). Anything else is a success: whether the
 * page actually carried the element is reported by `mainWorldToggle` through the bridge, which is
 * the channel that can observe the page.
 *
 * Switching off closes the hub relay first and in the bridge's own world: a page script decides what the
 * DOM looks like afterwards, not whether the gate is shut. Switching on never opens it.
 */
async function toggleOnTab(tabId: number, enabled: boolean): Promise<WorkerOutcome> {
  // Issued first but not awaited here: a wait would let a quick "off, on" reach the page as "on, off".
  const closing = enabled ? undefined : callRelayGate(tabId, "close");
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: mainWorldToggle,
      args: [enabled],
      injectImmediately: true,
    });
    await closing;
    return { kind: "toggle", ok: true, enabled };
  } catch (error) {
    return {
      kind: "toggle",
      ok: false,
      enabled,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * The two effects the dispatcher may trigger.
 *
 * They live here because the browser APIs do; `tab-binding.ts` stays pure and cannot look up a tab
 * on its own. `mount` is the same `mountOnTab` the toolbar and command paths call — there is no
 * registration in front of it any more (SEC-20).
 */
const dispatchHooks: DispatchHooks = {
  async mount(tabId, tabUrl, options) {
    const result = await mountOnTab(tabId, tabUrl, options);
    return { kind: "mount", ok: result.ok, tabUrl: result.tabUrl, error: result.error };
  },
  toggle: toggleOnTab,
};

/**
 * What a hub request needs from the extension, from the connection resolved for this message. The credential is
 * attached behind this; no page and no caller of the worker ever sees it. `contains` is Chrome's own check.
 */
function hubDeps(settings: Pick<HubConnection, "endpoint" | "auth" | "token" | "allowInsecureEndpoint">): HubFetchDeps {
  return {
    endpoint: () => settings.endpoint,
    permissions: {
      contains: (pattern) => chrome.permissions.contains({ origins: [pattern] }),
    },
    credential: () => ({
      auth: settings.auth,
      token: settings.token,
      allowInsecure: settings.allowInsecureEndpoint,
    }),
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message !== "object" || message === null) return false;
  const { type } = message as { type?: unknown };

  // The page's MAIN world reports, through the bridge, that it already embeds the layer and did not
  // mount (#70). The badge is how the user learns why the click did nothing. It arrives from a content
  // script, so `sender.tab` is the tab the report is about.
  if (type === "bluepencil:host-embed") {
    const host =
      typeof (message as { host?: unknown }).host === "string"
        ? (message as { host: string }).host
        : "host embed";
    void markHostEmbed(sender?.tab?.id, host);
    return false;
  }
  // A mount or toggle that *succeeded* means any host-embed badge is stale: the layer is up now, or
  // the user switched it, and the "step aside" state no longer describes the tab. The message shape
  // the bridge sends carries the outcome in `ok`; a failure (`ok: false` — a mount error, or a toggle
  // on a page with no layer) must leave the badge in place, because it still says why nothing is up.
  // A reported success replaces it with the sender's assignment state; it records nothing.
  if (type === "bluepencil:mounted") {
    if ((message as { ok?: unknown }).ok === true) void showAssignment(sender?.tab?.id, siteOriginOf(sender));
    return false;
  }

  // The hub relay (#116). The layer's `fetch` runs in the page and is therefore subject to the
  // document's CSP; a strict `connect-src` blocks every hub call. This worker is outside that policy
  // and already holds the host permission, so the page's request is performed here instead.
  //
  // This is the trust boundary: the bridge is unauthenticated and any page script can post the
  // envelope, so *every* rule (route, headers, sizes, whose notes) is enforced behind `relayForSite`.
  // The settings are read per message, never cached: an endpoint changed in the options page must
  // take effect on the next request, and a MV3 worker is torn down between events anyway.
  if (type === "bluepencil:fetch") {
    if (sender?.tab?.id === undefined) {
      sendResponse(refuse("invalid_request", "the relay request did not come from a tab"));
      return false;
    }
    // Read once, from what the browser says about the sending document. A navigation while the request
    // runs therefore cannot change whose notes it is about.
    const site = siteOriginOf(sender);
    if (site === null) {
      sendResponse(refuse("origin_unavailable", "this page has no web origin, so the hub is not available on it"));
      return false;
    }
    const request = (message as { request?: unknown }).request;
    void (async () => {
      try {
        // Resolved again here, whatever the mount decided: an open tab (or any script on an activated
        // page) can still post requests after its site was switched off, reassigned or made local.
        const settings = await readSettings(site);
        if (settings.store !== "http") {
          sendResponse(refuse("disallowed_target", "this site is not connected to a hub in the options"));
          return;
        }
        const policy = hubFetchPolicy(settings.endpoint);
        sendResponse(await relayForSite(request, site, policy, hubDeps(settings)));
      } catch (error) {
        sendResponse(
          refuse("network", error instanceof Error ? error.message : "the relay request failed"),
        );
      }
    })();
    // The answer is asynchronous; keep the message channel open.
    return true;
  }

  // The review page's list of all notes (FR-6.35). Not part of the relay above: it answers one document
  // of this extension, and nothing a website or the bridge sends gets past the check. The only parameter
  // is a connection id; endpoint and credential come from the stored config.
  if (type === ALL_NOTES_MESSAGE) {
    if (!isReviewPage(sender, { id: chrome.runtime.id, reviewUrl: chrome.runtime.getURL("review.html") })) {
      sendResponse(refuseAllNotes("foreign_sender", "only the extension's review page can list all notes"));
      return false;
    }
    void (async () => {
      try {
        // Only a hub some profile uses: one that is merely stored is never contacted.
        const { connectionId } = message as { connectionId?: unknown };
        const hub = referencedConnections(await readConfig()).find(({ id }) => id === connectionId);
        sendResponse(
          hub === undefined
            ? refuseAllNotes("disallowed_target", "no profile uses this hub in the options")
            : await listAllNotes(hubFetchPolicy(hub.endpoint), hubDeps(hub)),
        );
      } catch (error) {
        sendResponse(refuseAllNotes("network", error instanceof Error ? error.message : "the request failed"));
      }
    })();
    return true;
  }

  // `bluepencil:mount` and `bluepencil:toggle` are the one dispatch path (B.5). The sender's own tab
  // wins; the lookup of "the active tab" is deliberately absent here, because it would let a
  // background tab act on whichever tab is in front (SEC-15). Only a gesture may address the
  // active tab: the toolbar click already receives it from the browser, and the keyboard command
  // looks it up in its own handler below.
  if (type !== "bluepencil:mount" && type !== "bluepencil:toggle") return false;

  void dispatchTabMessage(
    { message, sender, ownExtensionId: chrome.runtime.id },
    dispatchHooks,
  )
    .then(sendResponse)
    .catch(() => undefined);
  // Keeps the message channel open for the async response.
  return true;
});

// The toolbar button is the primary entry point: one click grants access to this tab and mounts.
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;
  await armRelay(tab.id);
  // The click is what grants `activeTab`, so `tab.url` is readable here even though it is not
  // before. Its origin selects the profile for this mount.
  // The result is the answer: a refused injection resolves to `{ ok: false, error }` instead of
  // rejecting, so there is no promise to catch here. The visible failure path is the page's report
  // and badge (#70), not the gesture.
  await markUnassigned(tab.id, tab.url ?? "");
  await mountOnTab(tab.id, tab.url ?? "");
  void refreshAppLists();
});

/**
 * Turn the layer off again, on the page that has it.
 *
 * The element's own contract is the `enabled` attribute (FR-12.1/12.2), so switching off is setting
 * that to `false` rather than tearing the element out: `disable()` is idempotent and leaves the note
 * set intact, and the bar can be brought back without another injection. Removing the element would
 * also work and would be simpler, but it would discard the note state a user has open.
 *
 * The MAIN world is needed because that is where the element lives — the same isolation gap #34
 * documented, and the same reason the mount path cannot use the isolated world.
 */
function mainWorldToggle(enabled: boolean): void {
  const el = document.querySelector("bluepencil-notes");
  const found = el !== null;
  if (found) el.setAttribute("enabled", enabled ? "true" : "false");
  // The same channel the mount reports on, so a caller (or the smoke test) sees both outcomes the
  // same way instead of having to know which path produced the answer.
  window.postMessage(
    {
      source: "bluepencil-extension",
      kind: "toggled",
      ok: found,
      enabled,
      error: found ? undefined : "the layer is not on this page",
    },
    window.location.origin === "null" ? "*" : window.location.origin,
  );
}

chrome.commands.onCommand.addListener((command) => {
  if (command !== "toggle-bluepencil" && command !== "_execute_action") return;
  void chrome.tabs.query({ active: true, currentWindow: true }).then(async (tabs) => {
    const tab = tabs[0];
    if (tab?.id === undefined) return;
    await armRelay(tab.id);
    // A keyboard command grants `activeTab` for the current tab as well, so the same path applies.
    // The call resolves even when the mount is refused; there is nothing to catch.
    await markUnassigned(tab.id, tab.url ?? "");
    await mountOnTab(tab.id, tab.url ?? "");
    void refreshAppLists();
  });
});

// Declared for the type checker; the object itself is provided by the extension host.
//
// `url` is declared because the gesture handlers pass `tab.url` to `mountOnTab`, where its origin
// selects the profile (and with it the hub) and the handoff checks it against the page. Without it
// every mount is local. The `tabs` permission is deliberately NOT requested: the active tab's URL is
// readable under the `activeTab` grant the gesture itself makes, and the query / `tab.id` never needed
// a permission at all. `npm run smoke:webstore` fails if `tabs` comes back.
declare const chrome: {
  runtime: {
    /** This extension's own id; an extension page is recognised by it, a foreign sender is not. */
    id: string;
    getURL(path: string): string;
    onMessage: {
      addListener(
        cb: (
          message: unknown,
          sender: { id?: string; origin?: string; url?: string; tab?: { id?: number; url?: string } },
          sendResponse: (r: unknown) => void,
        ) => boolean,
      ): void;
    };
  };
  action: {
    onClicked: { addListener(cb: (tab: { id?: number; url?: string }) => Promise<void>): void };
    setBadgeText(details: { tabId?: number; text: string }): Promise<void>;
    setBadgeBackgroundColor(details: { color: string }): Promise<void>;
    setTitle(details: { tabId?: number; title: string }): Promise<void>;
  };
  commands: { onCommand: { addListener(cb: (command: string) => void): void } };
  storage: {
    local: StorageArea;
    // In memory until the browser closes; covered by the `storage` permission.
    session: {
      get(keys: string[]): Promise<Record<string, unknown>>;
      set(entries: Record<string, unknown>): Promise<void>;
    };
  };
  tabs: { query(info: { active: boolean; currentWindow: boolean }): Promise<{ id?: number; url?: string }[]> };
  scripting: {
    // Only function injections are used here (toggle, relay gate); the file injections of the mount
    // sequence belong to `mount.ts`, which owns its own `MountInjection` union. A second declaration
    // of the file shapes would be a second place to keep them right.
    executeScript(injection: {
      target: { tabId: number };
      world: "MAIN" | "ISOLATED";
      func: (...args: never[]) => void;
      args: unknown[];
      injectImmediately: boolean;
    }): Promise<unknown[]>;
  };
  // The optional host grant (`optional_host_permissions`). No content-script registration API is
  // declared: the boundary commit deleted the persistent registration (SEC-20, AC-B56).
  permissions: {
    contains(details: { origins: string[] }): Promise<boolean>;
  };
};

/**
 * The admin page, rendered from one typed string table (`server/admin-i18n.ts`) — plain HTML/JS, no
 * build step, no client dependency, no second origin.
 *
 * What this page is, and what it deliberately is not:
 *
 * - **One secret.** The hub's admin secret (`--admin-secret`) is sent as `x-bluepencil-admin`; the
 *   ordinary notes and journal routes accept the same value as `x-bluepencil-auth`, so the
 *   operator types exactly one credential and the page never asks for the hub's client secret.
 * - **Memory by default.** The secret lives in a closure variable for as long as the page is open.
 *   Writing it to `sessionStorage` is opt-in ("Remember in this tab"): only then is a reload able to
 *   reconnect without re-entry, and the page warns next to the box that any same-origin script can
 *   read a remembered secret. A failed connect clears both the in-memory value and the stored one.
 * - **The minted token persists.** `#mint-result` is not hidden by the device-list refresh that
 *   follows a mint: the token stays visible, selectable and copyable until the operator dismisses
 *   it, reloads the device list, or mints another one. The hub keeps the id, not the token.
 * - **The notes bridge.** Notes are edited through the existing notes API with the admin secret;
 *   there is exactly one note implementation in this repository. A typed note draft is kept in
 *   `sessionStorage` across reloads so a lost in-memory secret cannot cost the operator's text —
 *   the secret itself is never stored there (see "Memory by default" above).
 * - **i18n (FR-11.1).** Every user-visible string comes from `AdminStrings` (`en`/`de`), selected by
 *   the request's `Accept-Language` through `adminLanguage()`. The runtime table is injected as a
 *   JSON value with `<` (and U+2028/U+2029) escaped, so no translation can close the script element.
 * - **CSS contract.** Every class is `bp-` prefixed and every custom property is `--bp-*`. The page
 *   is standalone and loads no external resource.
 * - **XSS-safe rendering.** Static labels are escaped when interpolated into the template; rows that
 *   carry hub data (notes, devices, activity) are built with `document.createElement` +
 *   `textContent`, never concatenated HTML.
 */
import { ADMIN_STRINGS, type AdminStrings } from "./admin-i18n";
import { BRAND_FAVICON, BRAND_MARK, BRAND_MARK_CSS } from "./brand";
import { CONNECT_SCRIPT } from "./connect-blocks";
import { escapeHtml } from "./html";

/**
 * Serializes the string table for the page's `<script>`. `<` is escaped so a value containing
 * `</script>` cannot end the element; U+2028/U+2029 are escaped because they are line terminators
 * in JavaScript source but legal JSON.
 */
function scriptJson(value: unknown): string {
  const json = JSON.stringify(value) ?? "null";
  return json
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Renders the complete admin page in the given language. One template, no runtime dependencies:
 * `server/admin.ts` calls this per request with `ADMIN_STRINGS[adminLanguage(header)]`.
 */
export interface AdminPageOptions {
  /** When set, the login card offers a link to the hub's OIDC login page. */
  readonly oidcLoginHref?: string;
}

/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminHead(s: AdminStrings): string {
  return `<!doctype html>
<html lang="${escapeHtml(s.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(s.title)}</title>
${BRAND_FAVICON}
<style>
  ${BRAND_MARK_CSS}
  :root { color-scheme: light dark; --bp-bg:#fbfbfd; --bp-fg:#1c1c1f; --bp-muted:#61616a; --bp-line:#e3e3ea;
          --bp-card:#fff; --bp-accent:#2f5fd0; --bp-danger:#b3261e; --bp-ok:#1a7f37; --bp-warn:#8a6d00; }
  @media (prefers-color-scheme: dark) {
    :root { --bp-bg:#16161a; --bp-fg:#ececf1; --bp-muted:#9a9aa6; --bp-line:#2c2c34; --bp-card:#1d1d22;
            --bp-accent:#7aa2f7; --bp-danger:#f28b82; --bp-ok:#81c995; --bp-warn:#e0b000; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bp-bg); color:var(--bp-fg); font:15px/1.5 system-ui, sans-serif; }
  main { max-width: 920px; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
  h1 { font-size: 1.2rem; margin: 0 0 .25rem; }
  h2 { font-size: 1rem; margin: 1.5rem 0 .5rem; }
  .bp-muted { color: var(--bp-muted); font-size: .9rem; }
  .bp-card { background: var(--bp-card); border: 1px solid var(--bp-line); border-radius: 10px; padding: 1rem; margin: .75rem 0; }
  input, select, button { font: inherit; padding: .45rem .6rem; border-radius: 8px; border: 1px solid var(--bp-line);
                          background: var(--bp-card); color: var(--bp-fg); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--bp-accent); outline-offset: 1px; }
  button:focus-visible { outline: 2px solid var(--bp-accent); outline-offset: 2px; }
  a:focus-visible { outline: 2px solid var(--bp-accent); outline-offset: 2px; }
  button { cursor: pointer; }
  button.bp-primary { background: var(--bp-accent); border-color: var(--bp-accent); color: #fff; }
  @media (prefers-color-scheme: dark) { button.bp-primary { color: #10101a; } }
  a.bp-primary { display:inline-block; text-decoration:none; padding:.45rem .6rem; border-radius:8px;
                 background:var(--bp-accent); border:1px solid var(--bp-accent); color:#fff; font-weight:600; }
  @media (prefers-color-scheme: dark) { a.bp-primary { color:#10101a; } }
  button.bp-danger { color: var(--bp-danger); border-color: var(--bp-danger); background: transparent; }
  button[disabled] { opacity: .55; cursor: not-allowed; }
  .bp-tabs { display:flex; gap:.5rem; flex-wrap:wrap; margin:1rem 0; }
  .bp-tabs button[aria-selected="true"] { border-color: var(--bp-accent); color: var(--bp-accent); font-weight:600; }
  table { width:100%; border-collapse: collapse; font-size: .92rem; }
  th, td { text-align:left; padding:.4rem .5rem; border-bottom:1px solid var(--bp-line); vertical-align: top; }
  th { color: var(--bp-muted); font-weight:600; }
  code, .bp-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .86em; }
  .bp-status { margin-left:.6rem; font-size:.9rem; }
  .bp-status[data-kind="ok"] { color: var(--bp-ok); }
  .bp-status[data-kind="error"] { color: var(--bp-danger); }
  .bp-status[data-kind="busy"] { color: var(--bp-muted); }
  .bp-status[data-kind="warn"] { color: var(--bp-warn); }
  .bp-row { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; margin:.5rem 0; }
  .bp-between { justify-content: space-between; }
  .bp-note-actions { display:flex; gap:.35rem; flex-wrap:wrap; }
  .bp-note-actions button { padding:.25rem .5rem; font-size:.85rem; }
  .bp-pill { display:inline-block; padding:.05rem .5rem; border:1px solid var(--bp-line); border-radius:999px;
             font-size:.8rem; color:var(--bp-muted); }
  .bp-pill.bp-revoked { color: var(--bp-danger); border-color: var(--bp-danger); }
  .bp-pill.bp-live { color: var(--bp-ok); border-color: var(--bp-ok); }
  .bp-pill.bp-decision { color: var(--bp-warn); border-color: var(--bp-warn); }
  .bp-pill.bp-done { color: var(--bp-muted); }
  .bp-pill.bp-open { color: var(--bp-accent); border-color: var(--bp-accent); }
  .bp-banner { border:1px solid var(--bp-warn); color:var(--bp-warn); border-radius:8px; padding:.5rem .75rem; margin:.75rem 0; }
  .bp-secret-wrap { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; }
  .bp-kv { display:grid; grid-template-columns: max-content 1fr; gap:.35rem .75rem; margin:0; }
  .bp-kv dt { color: var(--bp-muted); font-weight:600; }
  .bp-kv dd { margin:0; }
  .bp-sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden;
                clip:rect(0 0 0 0); white-space:nowrap; border:0; }
  #login { max-width: 30rem; }
  #token-value { flex: 1 1 22rem; min-width: 12rem; }
  textarea { font: inherit; padding:.45rem .6rem; border-radius:8px; border:1px solid var(--bp-line);
             background: var(--bp-card); color: var(--bp-fg); resize: vertical; }
  .bp-note-body { flex: 1 1 22rem; min-width: 14rem; min-height: 3.2rem; }
  .bp-field { margin:.6rem 0; }
  .bp-field label { display:block; font-weight:600; font-size:.9rem; }
  .bp-field input, .bp-field textarea { flex: 1 1 20rem; min-width: 12rem; }
  .bp-field textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:.82rem; white-space: pre; }
  .bp-field .bp-row { align-items: flex-start; margin:.2rem 0; }
  /* Copy feedback stays in view: the buttons are far below the top of the tab. */
  #apps-form { margin:0; padding:0; border:0; min-width:0; }
#connect-status:not(:empty) { position:fixed; right:1rem; bottom:1rem; padding:.4rem .75rem;
             background:var(--bp-card); border:1px solid var(--bp-line); border-radius:8px; }
</style>
</head>`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminLoginCard(s: AdminStrings, options: AdminPageOptions): string {
  return `<body>
<main>
  <h1>${BRAND_MARK}Bluepencil <span class="bp-muted">${escapeHtml(s.brandAdmin)}</span></h1>
  <p class="bp-row">
    <span class="bp-muted" id="conn-line">${escapeHtml(s.notConnected)}</span>
    <button type="button" id="disconnect" hidden>${escapeHtml(s.disconnectButton)}</button>
  </p>

  <section id="login" class="bp-card">
    <h2>${escapeHtml(s.connectHeading)}</h2>
    <p class="bp-muted">${escapeHtml(s.connectHelp)}</p>
    ${
      options.oidcLoginHref === undefined
        ? ""
        : `<div class="bp-row"><a class="bp-primary" id="oidc-login" href="${escapeHtml(options.oidcLoginHref)}">${escapeHtml(s.oidcLogin)}</a></div>
    <p class="bp-muted">${escapeHtml(s.oidcLoginHelp)}</p>`
    }
    <div class="bp-field">
      <label for="secret">${escapeHtml(s.secretLabel)}</label>
      <div class="bp-secret-wrap">
        <input type="password" id="secret" placeholder="${escapeHtml(s.secretPlaceholder)}" aria-label="${escapeHtml(s.secretLabel)}" autocomplete="off" size="28">
        <button type="button" class="quiet" id="toggle-secret">${escapeHtml(s.secretShowLabel)}</button>
        <button type="button" class="bp-primary" id="connect">${escapeHtml(s.connectButton)}</button>
      </div>
    </div>
    <div class="bp-row">
      <label class="bp-muted"><input type="checkbox" id="remember"> ${escapeHtml(s.rememberLabel)}</label>
    </div>
    <p class="bp-muted">${escapeHtml(s.rememberWarning)}</p>
    <span class="bp-status" id="login-status" role="status" aria-live="polite"></span>
  </section>`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminTabs(s: AdminStrings): string {
  return `
  <section id="app" hidden>
    <div class="bp-banner" id="app-warning" hidden></div>
    <nav class="bp-tabs" role="tablist" aria-label="${escapeHtml(s.sectionsLabel)}">
      <button type="button" role="tab" id="tab-overview" data-tab="overview" aria-controls="panel-overview" aria-selected="true" tabindex="0">${escapeHtml(s.tabOverview)}</button>
      <button type="button" role="tab" id="tab-notes" data-tab="notes" aria-controls="panel-notes" aria-selected="false" tabindex="-1">${escapeHtml(s.tabNotes)}</button>
      <button type="button" role="tab" id="tab-sessions" data-tab="sessions" aria-controls="panel-sessions" aria-selected="false" tabindex="-1">${escapeHtml(s.tabSessions)}</button>
      <button type="button" role="tab" id="tab-devices" data-tab="devices" aria-controls="panel-devices" aria-selected="false" tabindex="-1">${escapeHtml(s.tabDevices)}</button>
      <button type="button" role="tab" id="tab-activity" data-tab="activity" aria-controls="panel-activity" aria-selected="false" tabindex="-1">${escapeHtml(s.tabActivity)}</button>
      <button type="button" role="tab" id="tab-apps" data-tab="apps" aria-controls="panel-apps" aria-selected="false" tabindex="-1">${escapeHtml(s.tabApps)}</button>
      <button type="button" role="tab" id="tab-connect" data-tab="connect" aria-controls="panel-connect" aria-selected="false" tabindex="-1">${escapeHtml(s.tabConnect)}</button>
    </nav>
`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminOverviewPanel(s: AdminStrings): string {
  return `    <section role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" tabindex="0" data-view="overview">
      <div class="bp-row" id="viewer-row">
        <button type="button" class="bp-primary" id="open-viewer" aria-describedby="viewer-note" disabled>${escapeHtml(s.launcherSubmit)}</button>
        <span class="bp-status" id="viewer-status" role="status" aria-live="polite"></span>
      </div>
      <p class="bp-muted" id="viewer-note"></p>
      <div class="bp-card" id="quickstart-card">
        <h2>${escapeHtml(s.quickstartHeading)}</h2>
        <ol class="bp-muted">
          <li>${escapeHtml(s.quickstartStep1)}</li>
          <li>${escapeHtml(s.quickstartStep2)}</li>
          <li>${escapeHtml(s.quickstartStep3)}</li>
        </ol>
      </div>
      <div class="bp-card" id="overview-card"></div>
    </section>
`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminNotesPanel(s: AdminStrings): string {
  return `    <section role="tabpanel" id="panel-notes" aria-labelledby="tab-notes" tabindex="0" data-view="notes" hidden>
      <h2>${escapeHtml(s.notesHeading)}</h2>
      <div class="bp-row">
        <textarea id="note-body" class="bp-note-body" rows="2" placeholder="${escapeHtml(s.notePlaceholder)}" aria-label="${escapeHtml(s.noteLabel)}" spellcheck="true"></textarea>
        <input id="note-route" placeholder="${escapeHtml(s.routePlaceholder)}" aria-label="${escapeHtml(s.routeLabel)}" size="16">
        <input id="note-origin" placeholder="${escapeHtml(s.originPlaceholder)}" aria-label="${escapeHtml(s.originLabel)}" size="22">
        <button type="button" class="bp-primary" id="note-create">${escapeHtml(s.addButton)}</button>
      </div>
      <div class="bp-row bp-between">
        <div>
          <input id="notes-filter" placeholder="${escapeHtml(s.notesFilterLabel)}" aria-label="${escapeHtml(s.notesFilterLabel)}" size="24">
          <select id="notes-status-filter" aria-label="${escapeHtml(s.notesStatusFilterLabel)}">
            <option value="">${escapeHtml(s.statusAll)}</option>
            <option value="open">${escapeHtml(s.statusOpen)}</option>
            <option value="needs_decision">${escapeHtml(s.statusDecision)}</option>
            <option value="done">${escapeHtml(s.statusDone)}</option>
          </select>
        </div>
        <button type="button" id="notes-reload">${escapeHtml(s.reloadButton)}</button>
      </div>
      <div class="bp-row">
        <label class="bp-muted"><input type="checkbox" id="notes-select-all"> ${escapeHtml(s.selectAllLabel)}</label>
        <button type="button" id="notes-bulk-done">${escapeHtml(s.bulkDone)}</button>
        <button type="button" id="notes-bulk-reopen">${escapeHtml(s.bulkReopen)}</button>
        <button type="button" class="bp-danger" id="notes-bulk-delete">${escapeHtml(s.bulkDelete)}</button>
      </div>
      <span class="bp-status" id="notes-status" role="status" aria-live="polite"></span>
      <table>
        <thead><tr>
          <th scope="col"><span class="bp-sr-only">${escapeHtml(s.selectAllLabel)}</span></th>
          <th scope="col">${escapeHtml(s.colBody)}</th>
          <th scope="col">${escapeHtml(s.colRoute)}</th>
          <th scope="col">${escapeHtml(s.colOrigin)}</th>
          <th scope="col">${escapeHtml(s.colStatus)}</th>
          <th scope="col">${escapeHtml(s.colAuthor)}</th>
          <th scope="col">${escapeHtml(s.colCreated)}</th>
          <th scope="col"><span class="bp-sr-only">${escapeHtml(s.colActions)}</span></th>
        </tr></thead>
        <tbody id="notes-body-rows"></tbody>
      </table>
    </section>
`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminSessionsPanel(s: AdminStrings): string {
  return `    <section role="tabpanel" id="panel-sessions" aria-labelledby="tab-sessions" tabindex="0" data-view="sessions" hidden>
      <h2>${escapeHtml(s.sessionsHeading)}</h2>
      <p class="bp-muted">${escapeHtml(s.sessionsHelp)}</p>
      <div class="bp-row">
        <input id="session-filter" placeholder="${escapeHtml(s.sessionsFilterLabel)}" aria-label="${escapeHtml(s.sessionsFilterLabel)}" size="36">
        <button type="button" id="sessions-reload">${escapeHtml(s.reloadButton)}</button>
      </div>
      <span class="bp-status" id="sessions-status" role="status" aria-live="polite"></span>
      <table>
        <thead><tr>
          <th scope="col">${escapeHtml(s.colSession)}</th>
          <th scope="col">${escapeHtml(s.colOrigins)}</th>
          <th scope="col">${escapeHtml(s.colFirstSeen)}</th>
          <th scope="col">${escapeHtml(s.colLastSeen)}</th>
          <th scope="col">${escapeHtml(s.colNotes)}</th>
          <th scope="col"><span class="bp-sr-only">${escapeHtml(s.colActions)}</span></th>
        </tr></thead>
        <tbody id="sessions-rows"></tbody>
      </table>
    </section>
`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminDevicesPanel(s: AdminStrings): string {
  return `    <section role="tabpanel" id="panel-devices" aria-labelledby="tab-devices" tabindex="0" data-view="devices" hidden>
      <h2>${escapeHtml(s.devicesHeading)}</h2>
      <div class="bp-banner" id="token-warning" hidden></div>
      <div class="bp-row">
        <input id="device-name" placeholder="${escapeHtml(s.deviceNamePlaceholder)}" aria-label="${escapeHtml(s.deviceNameLabel)}" maxlength="200" size="22">
        <select id="device-scope" aria-label="${escapeHtml(s.scopeLabel)}">
          <option value="read write">${escapeHtml(s.scopeReadWrite)}</option>
          <option value="read">${escapeHtml(s.scopeReadOnly)}</option>
          <option value="read write apps">${escapeHtml(s.scopeReadWriteApps)}</option>
          <option value="apps">${escapeHtml(s.scopeAppsOnly)}</option>
        </select>
        <input id="device-ttl" type="number" min="1" max="365" step="1" placeholder="${escapeHtml(s.deviceTtlPlaceholder)}" aria-label="${escapeHtml(s.deviceTtlLabel)}" size="7">
        <button type="button" class="bp-primary" id="device-mint">${escapeHtml(s.mintButton)}</button>
        <button type="button" id="devices-reload">${escapeHtml(s.reloadButton)}</button>
      </div>
      <span class="bp-status" id="devices-status" role="status" aria-live="polite"></span>
      <div class="bp-row">
        <input id="device-jti" placeholder="${escapeHtml(s.revokeJtiLabel)}" aria-label="${escapeHtml(s.revokeJtiLabel)}" size="30">
        <button type="button" class="bp-danger" id="device-revoke-jti">${escapeHtml(s.revokeJtiButton)}</button>
      </div>
      <div class="bp-card" id="presence-card" aria-labelledby="presence-heading">
        <h2 id="presence-heading">${escapeHtml(s.presenceHeading)}</h2>
        <p class="bp-muted">${escapeHtml(s.presenceHelp)}</p>
        <dl class="bp-kv" id="presence-rows"></dl>
      </div>
      <div class="bp-card" id="mint-result" hidden aria-labelledby="mint-heading">
        <h2 id="mint-heading"></h2>
        <p class="bp-muted">${escapeHtml(s.tokenHelp)}</p>
        <div class="bp-row">
          <input id="token-value" type="text" readonly autocomplete="off" spellcheck="false" aria-label="${escapeHtml(s.tokenLabel)}" size="48">
          <button type="button" class="bp-primary" id="copy-token">${escapeHtml(s.copyButton)}</button>
          <button type="button" id="dismiss-token">${escapeHtml(s.dismissButton)}</button>
        </div>
        <span class="bp-status" id="token-status" role="status" aria-live="polite"></span>
        <div class="bp-row"><button type="button" id="mint-connect">${escapeHtml(s.connectFromDevices)}</button></div>
      </div>
      <table>
        <thead><tr>
          <th scope="col">${escapeHtml(s.colDevice)}</th>
          <th scope="col">${escapeHtml(s.colScope)}</th>
          <th scope="col">${escapeHtml(s.colDeviceLastSeen)}</th>
          <th scope="col">${escapeHtml(s.colIssued)}</th>
          <th scope="col">${escapeHtml(s.colExpires)}</th>
          <th scope="col">${escapeHtml(s.colState)}</th>
          <th scope="col">${escapeHtml(s.colJti)}</th>
          <th scope="col"><span class="bp-sr-only">${escapeHtml(s.colActions)}</span></th>
        </tr></thead>
        <tbody id="devices-rows"></tbody>
      </table>
      <p class="bp-muted" id="devices-note">${escapeHtml(s.devicesInventoryNote)}</p>
    </section>
`;
}
/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminActivityPanel(s: AdminStrings): string {
  return `    <section role="tabpanel" id="panel-activity" aria-labelledby="tab-activity" tabindex="0" data-view="activity" hidden>
      <h2>${escapeHtml(s.activityHeading)}</h2>
      <p class="bp-muted">${escapeHtml(s.activityHelp)}</p>
      <button type="button" id="activity-reload">${escapeHtml(s.reloadButton)}</button>
      <span class="bp-status" id="activity-status" role="status" aria-live="polite"></span>
      <table>
        <thead><tr>
          <th scope="col">${escapeHtml(s.colWhen)}</th>
          <th scope="col">${escapeHtml(s.colWho)}</th>
          <th scope="col">${escapeHtml(s.colWhat)}</th>
        </tr></thead>
        <tbody id="activity-rows"></tbody>
      </table>
    </section>
`;
}

/** Section of the admin page - concatenated in order by renderAdminHtml. */
function adminAppsPanel(s: AdminStrings): string {
  return `    <section role="tabpanel" id="panel-apps" aria-labelledby="tab-apps" tabindex="0" data-view="apps" hidden>
      <h2>${escapeHtml(s.appsHeading)}</h2>
      <p class="bp-muted">${escapeHtml(s.appsHelp)}</p>
      <fieldset id="apps-form">
      <div class="bp-row">
        <button type="button" id="apps-add" disabled>${escapeHtml(s.appsAdd)}</button>
        <button type="button" class="bp-primary" id="apps-save" disabled>${escapeHtml(s.appsSave)}</button>
        <button type="button" id="apps-reload">${escapeHtml(s.reloadButton)}</button>
      </div>
      <span class="bp-status" id="apps-status" role="status" aria-live="polite"></span>
      <div id="apps-rows"></div>
      </fieldset>
    </section>
`;
}

/** One copyable value: the label names where it goes, the field is filled by `renderConnect()`. */
function connectField(s: AdminStrings, id: string, label: string, rows = 1): string {
  const control =
    rows === 1
      ? `<input id="${id}" type="text" readonly autocomplete="off" spellcheck="false">`
      : `<textarea id="${id}" rows="${rows}" readonly autocomplete="off" spellcheck="false" wrap="off"></textarea>`;
  return `        <div class="bp-field" id="${id}-field">
          <label for="${id}">${escapeHtml(label)}</label>
          <div class="bp-row">${control}<button type="button" data-copy="${id}">${escapeHtml(s.copyButton)}</button></div>
        </div>
`;
}

/** One card per connector, with the list its notes are written into. */
function connectCard(heading: string, key: string, body: string): string {
  return `      <div class="bp-card">
        <h2>${escapeHtml(heading)}</h2>
${body}        <ul class="bp-muted" id="connect-notes-${key}"></ul>
      </div>
`;
}

/** An editable value the blocks are built from. */
function connectInput(id: string, label: string): string {
  return `      <div class="bp-field">
        <label for="${id}">${escapeHtml(label)}</label>
        <div class="bp-row"><input id="${id}" type="text" autocomplete="off" spellcheck="false"></div>
      </div>
`;
}

/** Section of the admin page - concatenated in order by renderAdminHtml. Closes `#app` and `main`. */
function adminConnectPanel(s: AdminStrings): string {
  return (
    `    <section role="tabpanel" id="panel-connect" aria-labelledby="tab-connect" tabindex="0" data-view="connect" hidden>
      <h2>${escapeHtml(s.connectTabHeading)}</h2>
      <p class="bp-muted">${escapeHtml(s.connectTabHelp)}</p>
` +
    connectInput("connect-base", s.connectAddressLabel) +
    `      <div class="bp-field">
        <label for="connect-app-select">${escapeHtml(s.connectAppSelectLabel)}</label>
        <div class="bp-row"><select id="connect-app-select"></select></div>
      </div>
` +
    connectInput("connect-app", s.connectAppLabel) +
    connectInput("connect-script-src", s.connectScriptSrcLabel) +
    `      <span class="bp-status" id="connect-status" role="status" aria-live="polite"></span>
      <p class="bp-muted" id="connect-apps-note" role="status"></p>
` +
    connectCard(
      s.connectExtHeading,
      "extension",
      `        <p class="bp-muted">${escapeHtml(s.connectExtHelp)}</p>
` +
        connectField(s, "connect-ext-block", s.connectExtBlock, 9) +
        `        <p class="bp-muted">${escapeHtml(s.connectExtFieldsHelp)}</p>
        <h3>${escapeHtml(s.connectExtConnectionHeading)}</h3>
` +
        connectField(s, "connect-ext-endpoint", s.connectExtEndpoint) +
        connectField(s, "connect-ext-auth", s.connectExtAuth) +
        connectField(s, "connect-ext-token", s.connectExtToken) +
        `        <h3>${escapeHtml(s.connectExtProfileHeading)}</h3>
` +
        connectField(s, "connect-ext-appName", s.connectExtAppName) +
        connectField(s, "connect-ext-environment", s.connectExtEnvironment),
    ) +
    connectCard(
      s.connectMcpHeading,
      "mcp",
      connectField(s, "connect-mcp-cli", s.connectMcpCliLabel, 3) +
        connectField(s, "connect-mcp-json", s.connectMcpJsonLabel, 11),
    ) +
    connectCard(s.connectScriptHeading, "script", connectField(s, "connect-script-tag", s.connectScriptHeading, 5)) +
    connectCard(s.connectInitHeading, "init", connectField(s, "connect-init-js", s.connectInitHeading, 13)) +
    connectCard(s.connectCliHeading, "cli", connectField(s, "connect-cli", s.connectMcpCliLabel, 3)) +
    connectCard(
      s.connectRegistryHeading,
      "registry",
      connectField(s, "connect-registry", s.connectRegistryLabel, 14) +
        connectField(s, "connect-registry-export", s.connectRegistryExportLabel),
    ) +
    connectCard(
      s.connectViewerHeading,
      "viewer",
      connectField(s, "connect-viewer-url", s.connectViewerUrlLabel) +
        connectField(s, "connect-bookmarklet-url", s.connectBookmarkletUrlLabel),
    ) +
    `    </section>
  </section>
</main>`
  );
}

/** Static head of the inline admin script, up to `var T = <strings JSON>;`. */
const ADMIN_SCRIPT_BEFORE_T = `<script>
(function () {
  'use strict';
  var T = `;

/** Static section 1 of the inline admin script. */
const ADMIN_SCRIPT_PART_1 = `;
  var KEY = 'bluepencil-admin-secret';
  var memorySecret = '';
  // Computed once per status render: 'enabled' alone is not enough (the start window reports
  // enabled true with a null origin), so the control and its note share exactly one predicate.
  var viewerReady = false;
  // #134: the presence snapshot from the last /admin/status read drives the devices column and the
  // session drill-down. Refreshed by the reload button through a fresh status read below.
  var presenceSnapshot = { devices: [] };
  var sessionFilter = '';
  var pathName = location.pathname;
  var adminIndex = pathName.lastIndexOf('/admin');
  var BASE = adminIndex === -1 ? '' : pathName.slice(0, adminIndex);
  var el = function (id) { return document.getElementById(id); };

  function readStored() {
    try { return sessionStorage.getItem(KEY) || ''; } catch (e) { return ''; }
  }
  function writeStored(value) {
    try { sessionStorage.setItem(KEY, value); } catch (e) { /* storage unavailable */ }
  }
  function clearStored() {
    try { sessionStorage.removeItem(KEY); } catch (e) { /* storage unavailable */ }
  }

  // A note draft is not a credential: keeping it across a reload is what makes a lost in-memory
  // secret recoverable without losing typed work. This is deliberately a different key from KEY —
  // the admin secret is never written here, even when "remember in this tab" is ticked.
  var DRAFT_KEY = 'bluepencil-admin-note-draft';
  function readDraft() {
    try {
      var raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var value = JSON.parse(raw);
      return value && typeof value === 'object' ? value : null;
    } catch (e) { return null; }
  }
  function writeDraft(body, route) {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ body: body, route: route }));
    } catch (e) { /* storage unavailable — the in-memory textarea still holds the draft */ }
  }

  // The secret the page sends: the closure, never a DOM value read on every call.
  function secret() { return memorySecret; }

  // OIDC login state. The login page writes these two keys; the admin page only reads/clears them.
  var OIDC_KEY = 'bp_oidc_token';
  var OIDC_EXP = 'bp_oidc_expires';
  function oidcToken() {
    try {
      var value = sessionStorage.getItem(OIDC_KEY) || '';
      var expires = Number(sessionStorage.getItem(OIDC_EXP) || 0);
      if (!value) return '';
      if (expires > 0 && Date.now() > expires - 30000) {
        sessionStorage.removeItem(OIDC_KEY);
        sessionStorage.removeItem(OIDC_EXP);
        return '';
      }
      return value;
    } catch (e) { return ''; }
  }
  function clearOidc() {
    try {
      sessionStorage.removeItem(OIDC_KEY);
      sessionStorage.removeItem(OIDC_EXP);
    } catch (e) { /* storage unavailable */ }
  }

  function say(id, message, kind) {
    var node = el(id);
    if (!node) return;
    node.textContent = message || '';
    if (!kind) { node.removeAttribute('data-kind'); } else { node.dataset.kind = kind; }
  }

  function fmt(template, vars) {
    return String(template).replace(/{([A-Za-z0-9_]+)}/g, function (match, key) {
      return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
    });
  }

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(value) {
    var text = String(value === undefined || value === null ? '' : value);
    return text ? text.slice(0, 19).replace('T', ' ') : '—';
  }

  async function call(path, init, accept) {
    // A reload drops the in-memory secret and may leave an expired OIDC token. Fail before the
    // fetch with the same typed 401 the hub would send, so the status line can say "sign in again"
    // instead of "could not save".
    var token = oidcToken();
    if (!secret() && !token) {
      var gone = new Error(T.sessionExpired);`;

/** Static section 2 of the inline admin script. */
const ADMIN_SCRIPT_PART_2 = `      gone.status = 401;
      throw gone;
    }
    var headers = { 'Content-Type': 'application/json' };
    if (accept === 'json') { headers['accept'] = 'application/json'; }
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    } else {
      headers['x-bluepencil-admin'] = secret();
      // The notes and journal are the ordinary API routes; the admin secret doubles as their
      // credential, so this page never needs the hub's own secret. The launcher is not an admin
      // route and needs only the admin header: exactly one credential per request.
      if (path.indexOf('/admin') === -1 && path.indexOf('/viewer/start') === -1) {
        headers['x-bluepencil-auth'] = secret();
      }
    }
    var response = await fetch(BASE + path, Object.assign({ headers: headers }, init || {}));
    var text = await response.text();
    var body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
    if (!response.ok) {
      // An expired or revoked OIDC token must not be retried as if it were a secret.
      if (response.status === 401 && token) { clearOidc(); }
      var message = body && body.error && body.error.message ? body.error.message : 'HTTP ' + response.status;
      var failure = new Error(message);
      // The status is the only reliable way to distinguish "sign in again" from a validation
      // error or a network hiccup — the message text is the hub's and may change.
      failure.status = response.status;
      throw failure;
    }
    return body;
  }

  function showConnected(status) {
    say('login-status', T.connected, 'ok');
    el('secret').value = '';
    el('login').hidden = true;
    el('app').hidden = false;
    el('disconnect').hidden = false;
    var warning = el('app-warning');
    if (status.devicesError) {
      warning.textContent = fmt(T.devicesErrorBanner, { message: String(status.devicesError) });
      warning.hidden = false;
    } else {
      warning.textContent = '';
      warning.hidden = true;
    }
    // status.devices is the issued-credential registry size (the JSON key keeps its old name for
    // compatibility); the label says so and the presence card says what is *not* tracked.
    el('conn-line').textContent = fmt(T.connectionLine, {
      name: status.name,
      version: status.version,
      environment: status.environment,
      notes: status.notes,
      issued: status.devices
    });
    renderOverview(status);
    presenceSnapshot = status.presence || presenceSnapshot;
    renderPresence(status);
    hubStatus = status;
    prefillApp();
    // Signing in again must not replace rows the operator has not saved yet.
    if (!appsDirty) { loadApps(); }
    loadNotes();
    loadDevices();
    loadActivity();
  }

  async function connect(value) {
    var presented = String(value === undefined || value === null ? '' : value).trim();
    if (!presented) { say('login-status', T.typeSecretFirst, 'error'); return; }
    memorySecret = presented;
    clearOidc();
    say('login-status', T.checking, 'busy');
    try {
      var status = await call('/admin/status');
      if (el('remember').checked) { writeStored(presented); } else { clearStored(); }
      showConnected(status);
    } catch (error) {
      memorySecret = '';
      clearStored();
      el('remember').checked = false;
      say('login-status', error.message, 'error');
    }
  }

  async function connectOidc() {
    if (!oidcToken()) return false;
    memorySecret = '';
    clearStored();
    say('login-status', T.checking, 'busy');
    try {
      var status = await call('/admin/status');
      showConnected(status);
      return true;
    } catch (error) {
      if (error && error.status === 401) { clearOidc(); }
      el('login').hidden = false;
      say('login-status', error.message || T.sessionExpired, 'error');
      return false;
    }
  }

  function credentialKinds(status) {
    return Array.isArray(status.credentials) ? status.credentials : [];`;

/** Static section 3 of the inline admin script. */
const ADMIN_SCRIPT_PART_3 = `  }

  function credentialNames(status) {
    return credentialKinds(status).map(function (kind) {
      if (kind === 'token') return T.credentialKindToken;
      if (kind === 'secret') return T.credentialKindSecret;
      return String(kind);
    });
  }

  function credentialLabel(status) {
    var names = credentialNames(status);
    if (status.auth === 'token+secret') return T.credentialTokenAndSecret;
    if (status.auth === 'token') return T.credentialToken;
    if (status.auth === 'secret') return T.credentialSecret;
    // A mode this page does not know yet must not read as "none" while the payload lists
    // accepted credentials: saying "none" about a gated hub is the one wrong answer.
    if (names.length > 0) return names.join(' + ');
    return T.credentialNone;
  }

  function renderOverview(status) {
    // A 0.14.0 hub answers without the viewer field; the fallback keeps the page from throwing.
    var viewer = status.viewer || { enabled: false, origin: null };
    viewerReady = viewer.enabled === true && typeof viewer.origin === 'string' && viewer.origin !== '';
    // The static markup ships the control 'disabled', so a click can never reach the launcher
    // before this line ran; this assignment is the only place that enables it.
    var button = el('open-viewer');
    if (button) { button.disabled = !viewerReady; }
    var note = el('viewer-note');
    if (note) {
      // Every state gets one true sentence: not enabled, configured but not ready (start window),
      // or the resolved origin. The word "null" is never rendered.
      note.textContent = viewerReady
        ? fmt(T.launcherViewerAt, { origin: viewer.origin })
        : (viewer.enabled === true ? T.launcherViewerPending : T.launcherViewerOff);
    }
    var accepted = credentialNames(status);
    var ttlDays = Math.max(1, Math.round((typeof status.tokenTtlSeconds === 'number' && status.tokenTtlSeconds > 0 ? status.tokenTtlSeconds : 2592000) / 86400));
    var rows = [
      [T.overviewHub, status.name + ' (v' + status.version + ')'],
      [T.overviewEnvironment, status.environment],
      [T.overviewNotes, String(status.notes)],
      [T.overviewClientCredential, credentialLabel(status)],
      [T.overviewTokenIssuing, status.tokenIssuing ? T.issuingAvailable : T.issuingUnavailable],
      [T.overviewTokenTtl, fmt(T.tokenTtlDays, { days: ttlDays })],
      [T.overviewRevocation, status.revocationDurable ? T.revocationDurable : T.revocationLive],
      [T.overviewIssuedCredentials, fmt(T.issuedCredentialsSummary, { issued: status.devices, revoked: status.revoked })],
      [T.overviewReadOnly, status.readOnly ? T.yes : T.no],
      [T.overviewFederates, status.federates ? T.federatesYes : T.federatesNo]
    ];
    if (accepted.length > 0) {
      rows.splice(5, 0, [T.overviewAcceptedCredentials, accepted.join(' + ')]);
    }
    var card = el('overview-card');
    card.textContent = '';
    var list = document.createElement('dl');
    list.className = 'bp-kv';
    rows.forEach(function (pair) {
      var dt = document.createElement('dt');
      dt.textContent = pair[0];
      var dd = document.createElement('dd');
      dd.textContent = String(pair[1]);
      list.appendChild(dt);
      list.appendChild(dd);
    });
    card.appendChild(list);
  }

  // What the hub can and cannot see. The two stamps are the only "is anyone there" signal this
  // hub has; the paragraph above them states the limit rather than letting the table imply a
  // client list. Presence is memory-only, so a restart shows "not seen since this hub started".
  function renderPresence(status) {
    var presence = status.presence || {};
    var list = el('presence-rows');
    list.textContent = '';
    [
      [T.presenceToken, presence.token],
      [T.presenceSecret, presence.secret]
    ].forEach(function (pair) {
      var dt = document.createElement('dt');
      dt.textContent = pair[0];
      var dd = document.createElement('dd');
      dd.textContent = pair[1] === undefined || pair[1] === null || pair[1] === ''
        ? T.presenceNever
        : fmtDate(pair[1]);
      list.appendChild(dt);
      list.appendChild(dd);
    });
  }

  // Variant B of FR-6.29: the already authenticated page fetches the launcher with the admin
  // header and navigates to the one-time ticket. The secret never enters a URL, and a failed
  // attempt never navigates (no automatic retry — the message is the whole answer).
  async function openViewer() {
    var button = el('open-viewer');
    if (!button || button.disabled) { return; }
    button.disabled = true;
    say('viewer-status', T.launcherOpening, 'busy');
    try {
      var body = await call('/viewer/start', { method: 'POST' }, 'json');
      if (!body || typeof body.url !== 'string' || body.url === '') {`;

/** Static section 4 of the inline admin script. */
const ADMIN_SCRIPT_PART_4 = `        throw new TypeError('');
      }
      location.assign(body.url);
      // No restore on success: the document navigates away, so re-enabling would be dead code.
    } catch (error) {
      var message = error && error.message ? error.message : String(error);
      // A transport failure carries no server sentence, so it is wrapped in this page's own.
      if (error && error.name === 'TypeError') { message = fmt(T.launcherError, { message: message }); }
      say('viewer-status', message, 'error');
      button.disabled = !viewerReady;
    }
  }

  function emptyRow(colspan, primary, note) {
    var tr = document.createElement('tr');
    var td = document.createElement('td');
    td.colSpan = colspan;
    td.className = 'bp-muted';
    td.textContent = primary;
    if (note) {
      td.appendChild(document.createElement('br'));
      td.appendChild(document.createTextNode(note));
    }
    tr.appendChild(td);
    return tr;
  }

  function cell(tr, text, className) {
    var td = document.createElement('td');
    td.textContent = text === undefined || text === null ? '—' : String(text);
    if (className) { td.className = className; }
    tr.appendChild(td);
    return td;
  }

  function pill(tr, text, className) {
    var td = document.createElement('td');
    var span = document.createElement('span');
    span.className = className ? 'bp-pill ' + className : 'bp-pill';
    span.textContent = text;
    td.appendChild(span);
    tr.appendChild(td);
    return td;
  }

  function actionButton(tr) {
    var td = document.createElement('td');
    tr.appendChild(td);
    return td;
  }

  var noteList = [];
  var selectedNotes = {};

  function noteStatusText(status) {
    if (status === 'done') return T.statusDone;
    if (status === 'needs_decision') return T.statusDecision;
    return T.statusOpen;
  }

  function selectedNoteIds() {
    return noteList.filter(function (note) { return selectedNotes[note.id] === true; })
      .map(function (note) { return String(note.id); });
  }

  function renderNotes() {
    var query = el('notes-filter').value.trim().toLowerCase();
    var status = el('notes-status-filter').value;
    var shown = noteList.filter(function (note) {
      if (status !== '' && note.status !== status) return false;
      if (query !== '') {
        var hay = [note.body, note.anchor && note.anchor.route, note.origin, note.author]
          .filter(function (value) { return value !== undefined && value !== null; }).join(' ').toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
    var tbody = el('notes-body-rows');
    tbody.textContent = '';
    if (shown.length === 0) {
      tbody.appendChild(emptyRow(8, T.notesEmpty));
    } else {
      shown.forEach(function (note) {
        var tr = document.createElement('tr');
        var selectTd = document.createElement('td');
        var box = document.createElement('input');
        box.type = 'checkbox';
        box.setAttribute('aria-label', T.selectAllLabel);
        box.dataset.selectNote = String(note.id);
        box.checked = selectedNotes[note.id] === true;
        selectTd.appendChild(box);
        tr.appendChild(selectTd);
        cell(tr, note.body);
        cell(tr, note.anchor && note.anchor.route ? note.anchor.route : '—', 'bp-mono');
        var origin = note.origin === undefined || note.origin === null
          ? (note.anchor && note.anchor.origin ? note.anchor.origin : null)
          : note.origin;
        cell(tr, origin === null ? 'unknown' : String(origin), 'bp-mono');
        pill(tr, noteStatusText(note.status), note.status === 'done' ? 'bp-done' : (note.status === 'needs_decision' ? 'bp-decision' : 'bp-open'));
        var authorTd = document.createElement('td');
        authorTd.textContent = note.author === undefined || note.author === null ? '—' : String(note.author);
        var authorPill = document.createElement('span');
        authorPill.className = 'bp-pill';
        authorPill.textContent = note.authorType === undefined || note.authorType === null ? '' : String(note.authorType);
        authorTd.appendChild(document.createTextNode(' '));
        authorTd.appendChild(authorPill);
        tr.appendChild(authorTd);
        cell(tr, fmtDate(note.createdAt), 'bp-mono');
        var actionTd = actionButton(tr);
        var button = document.createElement('button');
        button.type = 'button';
        if (note.status === 'done') {
          button.dataset.reopen = String(note.id);
          button.textContent = T.reopenButton;
        } else {
          button.dataset.done = String(note.id);
          button.textContent = T.doneButton;
        }
        actionTd.appendChild(button);
        tbody.appendChild(tr);
      });
    }
    say('notes-status', fmt(T.notesCount, { count: shown.length }) + (sessionFilter ? ' · ' + sessionFilter : ''), 'ok');
  }

  async function loadNotes() {
    say('notes-status', T.loading, 'busy');
    try {
      var query = '/notes?includeDone=true' + (sessionFilter ? '&sessionRef=' + encodeURIComponent(sessionFilter) : '');
      var data = await call(query);
      noteList = data.notes || [];
      var present = {};
      noteList.forEach(function (note) { present[note.id] = true; });
      Object.keys(selectedNotes).forEach(function (id) { if (!present[id]) delete selectedNotes[id]; });
      renderNotes();
    } catch (error) {
      say('notes-status', error.message, 'error');
    }
  }
`;

/** The Connect tab (FR-6.36): fills the fields from the blocks `bpConnect` builds. */
const ADMIN_SCRIPT_PART_CONNECT = `  // The last /admin/status answer. The hub address, app and token are read from the page itself,
  // so a dismissed token is gone from every block at the next render.
  var hubStatus = null;
  var appTouched = false;
  var configError = '';

  // The app list as the hub last answered it. The connection block carries it; the Apps tab edits a
  // copy in its rows, saved against the revision it was read with.
  var hubApps = [];
  var appsRevision = null;
  var appsDirty = false;
  var appsFailed = false;

  function appControl(row, tag, label, value) {
    var field = document.createElement('div');
    field.className = 'bp-field';
    var caption = document.createElement('label');
    var control = document.createElement(tag);
    caption.textContent = label;
    control.autocomplete = 'off';
    control.spellcheck = false;
    control.value = value;
    caption.appendChild(control);
    field.appendChild(caption);
    row.appendChild(field);
    return control;
  }

  function appRow(app) {
    var row = document.createElement('div');
    row.className = 'bp-card';
    if (app.id) { row.dataset.id = app.id; }
    appControl(row, 'input', T.appsName, app.name);
    var origins = appControl(row, 'textarea', T.appsOrigins, app.origins.join('\\n'));
    origins.rows = 4;
    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'bp-danger';
    remove.dataset.removeApp = 'true';
    remove.textContent = T.appsRemove;
    row.appendChild(remove);
    return row;
  }

  function showApps(list) {
    appsRevision = list.revision;
    hubApps = Array.isArray(list.apps) ? list.apps : [];
    appsDirty = false;
    appsFailed = false;
    var rows = el('apps-rows');
    rows.textContent = '';
    hubApps.forEach(function (app) { rows.appendChild(appRow(app)); });

    var select = el('connect-app-select');
    select.textContent = '';
    [{ id: '', name: T.connectAppTyped }].concat(hubApps).forEach(function (app) {
      var option = document.createElement('option');
      option.value = app.id;
      option.textContent = app.name;
      select.appendChild(option);
    });
    el('apps-add').disabled = false;
    el('apps-save').disabled = false;
    renderConnect();
  }

  async function loadApps() {
    say('apps-status', T.loading, 'busy');
    // Locked while the hub answers: showApps() rebuilds the rows, so anything typed now would be lost.
    el('apps-form').disabled = true;
    try {
      var list = await call('/admin/apps');
      showApps(list);
      say('apps-status', hubApps.length === 0 ? T.appsEmpty : '', hubApps.length === 0 ? 'ok' : '');
    } catch (error) {
      say('apps-status', error.message, 'error');
      // Never loaded: the connection block carries an empty list, so the Connect tab says so.
      appsFailed = appsRevision === null;
      renderConnect();
    } finally {
      el('apps-form').disabled = false;
    }
  }

  async function saveApps() {
    var apps = Array.prototype.map.call(el('apps-rows').children, function (row) {
      var app = {
        name: row.querySelector('input').value,
        origins: row.querySelector('textarea').value.split('\\n')
          .map(function (line) { return line.trim(); })
          .filter(function (line) { return line !== ''; })
      };
      if (row.dataset.id) { app.id = row.dataset.id; }
      return app;
    });
    say('apps-status', T.loading, 'busy');
    el('apps-form').disabled = true;
    try {
      showApps(await call('/admin/apps', { method: 'PUT', body: JSON.stringify({ revision: appsRevision, apps: apps }) }));
      say('apps-status', T.appsSaved, 'ok');
    } catch (error) {
      say('apps-status', error.status === 409 ? T.appsStale : error.message, 'error');
      // The click handler asks for a new sign-in; the rows stay as typed.
      if (error.status === 401) { throw error; }
    } finally {
      el('apps-form').disabled = false;
    }
  }

  function setField(id, value) {
    el(id).value = value === null ? '' : value;
    el(id + '-field').hidden = value === null;
  }

  function renderConnect() {
    if (!hubStatus) return;
    var base = el('connect-base').value.trim();
    var url = null;
    try { url = new URL(base); } catch (e) { url = null; }
    // Paths are appended to the address, so a query or fragment would swallow them.
    var usable = url !== null && /^https?:$/.test(url.protocol) && !/[?#]/.test(base);
    var problem = usable ? configError : T.connectBadAddress;
    say('connect-status', problem, problem ? 'error' : '');
    el('connect-apps-note').textContent = appsFailed ? T.connectAppsMissing : '';

    var auth = String(hubStatus.auth || '');
    var credential = auth.indexOf('token') !== -1 ? 'token' : (auth === 'secret' ? 'secret' : 'none');
    var blocks = usable ? bpConnect.blocks({
      base: base,
      environment: String(hubStatus.environment),
      app: el('connect-app').value,
      credential: credential,
      oidc: hubStatus.oidc === true,
      token: el('mint-result').hidden ? null : (el('token-value').value || null),
      deviceName: el('mint-result').dataset.device || '',
      apps: hubApps,
      viewer: hubStatus.viewer || { enabled: false, origin: null },
      scriptSrc: el('connect-script-src').value
    }) : null;

    var extension = {};
    (blocks ? blocks.extension.connection.concat(blocks.extension.profile) : [])
      .forEach(function (entry) { extension[entry.field] = entry.value; });
    if (extension.auth !== undefined) {
      extension.auth = extension.auth === 'token'
        ? T.connectExtAuthToken
        : (extension.auth === 'secret' ? T.connectExtAuthSecret : T.connectExtAuthNone);
    }
    ['endpoint', 'auth', 'appName', 'environment'].forEach(function (name) {
      setField('connect-ext-' + name, extension[name] === undefined ? '' : extension[name]);
    });
    setField('connect-ext-token', extension.token === undefined ? null : extension.token);
    document.querySelector('label[for="connect-ext-token"]').textContent =
      credential === 'secret' ? T.connectExtSecret : T.connectExtToken;

    var values = blocks || {};
    [
      ['connect-ext-block', values.connection],
      ['connect-mcp-cli', values.mcpCli],
      ['connect-mcp-json', values.mcpJson],
      ['connect-script-tag', values.scriptTag],
      ['connect-init-js', values.initJs],
      ['connect-cli', values.cli],
      ['connect-registry', values.registry]
    ].forEach(function (pair) { setField(pair[0], pair[1] || ''); });
    setField('connect-registry-export', values.registryExport || null);
    setField('connect-viewer-url', values.viewerUrl || null);
    setField('connect-bookmarklet-url', values.bookmarkletUrl || null);

    // Notes are i18n keys; the key's prefix says which card it belongs to.
    [
      ['extension', /^connectNoteExtension/],
      ['script', /^connectNoteScript/],
      ['registry', /^connectNoteRegistry/],
      ['viewer', /^connectNote(Viewer|Bookmarklet)/]
    ].forEach(function (pair) {
      var list = el('connect-notes-' + pair[0]);
      list.textContent = '';
      (blocks ? blocks.notes : []).filter(function (key) { return pair[1].test(key); }).forEach(function (key) {
        var item = document.createElement('li');
        item.textContent = T[key];
        list.appendChild(item);
      });
    });

    // Mirrors the extension's refusal: a credential over plain HTTP only to this machine.
    if (usable && credential !== 'none' && url.protocol === 'http:' &&
        url.hostname !== '[::1]' && !/^(localhost|127([.][0-9]{1,3}){3})$/.test(url.hostname)) {
      var warning = document.createElement('li');
      warning.textContent = T.connectWarnCleartext;
      el('connect-notes-extension').appendChild(warning);
    }
  }

  // The app name the hub was started with; a name the operator already typed wins.
  async function prefillApp() {
    try {
      var config = await call('/config');
      if (!appTouched && config && typeof config.app === 'string') { el('connect-app').value = config.app; }
      configError = '';
    } catch (error) {
      configError = error.message;
    }
    renderConnect();
  }

  el('connect-base').value = bpConnect.baseFromAdminUrl(location.href);
  el('connect-script-src').value = 'https://<YOUR-HOST>/attach.js';
  el('connect-base').addEventListener('input', renderConnect);
  el('connect-script-src').addEventListener('input', renderConnect);
  el('connect-app').addEventListener('input', function () {
    appTouched = true;
    el('connect-app-select').value = '';
    renderConnect();
  });
  el('connect-app-select').addEventListener('change', function () {
    var id = el('connect-app-select').value;
    var chosen = hubApps.filter(function (app) { return app.id === id; })[0];
    if (!chosen) return;
    el('connect-app').value = chosen.name;
    appTouched = true;
    renderConnect();
  });
  el('apps-rows').addEventListener('input', function () { appsDirty = true; });

`;

/** Static section 5 of the inline admin script. */
const ADMIN_SCRIPT_PART_5 = `  /** Sessions overview (issue #135) — derived data only, plus the already-specified purge. */
  async function loadSessions() {
    say('sessions-status', T.loading, 'busy');
    try {
      var data = await call('/sessions');
      var sessions = data.sessions || [];
      var filter = el('session-filter').value.trim().toLowerCase();
      var shown = filter === '' ? sessions : sessions.filter(function (session) {
        return String(session.ref).toLowerCase().indexOf(filter) !== -1 ||
          (session.origins || []).some(function (origin) {
            return String(origin).toLowerCase().indexOf(filter) !== -1;
          });
      });
      var tbody = el('sessions-rows');
      tbody.textContent = '';
      if (shown.length === 0) {
        tbody.appendChild(emptyRow(6, T.sessionsEmpty));
      } else {
        shown.forEach(function (session) {
          var tr = document.createElement('tr');
          cell(tr, session.label || session.ref, 'bp-mono');
          cell(tr, (session.origins && session.origins.length ? session.origins : ['unknown']).join(', '), 'bp-mono');
          cell(tr, session.firstSeen || session.createdAt || '—', 'bp-mono');
          cell(tr, session.lastSeen || '—', 'bp-mono');
          var counts = session.notes || { total: 0, open: 0, done: 0 };
          cell(tr, String(counts.total) + ' / ' + String(counts.open) + ' / ' + String(counts.done));
          var actions = actionButton(tr);
          var purge = document.createElement('button');
          purge.type = 'button';
          purge.dataset.purgeSession = String(session.ref);
          purge.textContent = T.purgeButton;
          actions.appendChild(purge);
          tbody.appendChild(tr);
        });
      }
      say('sessions-status', fmt(T.sessionsCount, { count: shown.length }), 'ok');
    } catch (error) {
      say('sessions-status', error.message, 'error');
    }
  }

  function hideMint() {
    el('mint-heading').textContent = '';
    delete el('mint-result').dataset.device;
    el('token-value').value = '';
    say('token-status', '', '');
    el('mint-result').hidden = true;
    renderConnect();
  }

  async function loadDevices(options) {
    var keepMint = !!(options && options.keepMint === true);
    say('devices-status', T.loading, 'busy');
    try {
      var data = await call('/admin/devices');
      var warning = el('token-warning');
      if (data.tokenIssuing) {
        warning.textContent = '';
        warning.hidden = true;
      } else {
        warning.textContent = T.noIssuingBanner;
        warning.hidden = false;
      }
      if (!keepMint) { hideMint(); }
      var tbody = el('devices-rows');
      tbody.textContent = '';
      var devices = data.devices || [];
      if (devices.length === 0) {
        tbody.appendChild(emptyRow(8, T.devicesEmpty));
      } else {
        devices.slice().reverse().forEach(function (device) {
          var tr = document.createElement('tr');
          cell(tr, device.device);
          cell(tr, (device.scope || []).join(' '), 'bp-mono');
          // #134: a device with a verified token has a lastSeenAt from the presence snapshot.
          var seen = (presenceSnapshot.devices || []).filter(function (entry) {
            return entry.device === device.device;
          })[0];
          cell(tr, seen ? fmtDate(seen.lastSeenAt) : T.presenceNever);
          cell(tr, fmtDate(device.createdAt));
          cell(tr, fmtDate(device.expiresAt));
          pill(tr, device.revoked ? T.stateRevoked : T.stateLive, device.revoked ? 'bp-revoked' : 'bp-live');
          cell(tr, String(device.jti === undefined || device.jti === null ? '' : device.jti).slice(0, 8) + '…', 'bp-mono');
          var actionTd = actionButton(tr);
          // #134 increment 2: the session id captured at authentication is enough to drill from
          // this device to the notes of that round through the existing /notes?sessionRef= filter.
          if (seen && seen.sessionRef) {
            var notesButton = document.createElement('button');
            notesButton.type = 'button';
            notesButton.dataset.notesSession = seen.sessionRef;
            notesButton.textContent = T.deviceNotesButton;
            actionTd.appendChild(notesButton);
          }
          // Without a --revoked-tokens file the registry alone makes a revocation durable. If that
          // write failed, the operator must be able to revoke the record again.
          if (!device.revoked || data.revocationDurable !== true) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'bp-danger';
            button.dataset.revoke = String(device.jti);
            button.textContent = T.revokeButton;
            actionTd.appendChild(button);`;

/** Static section 6 of the inline admin script. */
const ADMIN_SCRIPT_PART_6 = `          }
          tbody.appendChild(tr);
        });
      }
      say('devices-status', T.statusOk, 'ok');
    } catch (error) {
      // A 500 from /admin/devices carries the registry message; showing it here is the whole point
      // of the status line — the page keeps working, the operator sees what the hub said.
      say('devices-status', error.message, 'error');
    }
  }

  async function loadActivity() {
    say('activity-status', T.loading, 'busy');
    try {
      var data = await call('/journal');
      var entries = (data.entries || data.journal || []).slice().reverse();
      var tbody = el('activity-rows');
      tbody.textContent = '';
      if (entries.length === 0) {
        tbody.appendChild(emptyRow(3, T.activityEmpty));
      } else {
        entries.forEach(function (entry) {
          var tr = document.createElement('tr');
          cell(tr, fmtDate(entry.ts), 'bp-mono');
          cell(tr, entry.actor === undefined || entry.actor === null ? '—' : String(entry.actor));
          cell(tr, String(entry.op === undefined || entry.op === null ? '' : entry.op) + ' ' +
            String(entry.summary === undefined || entry.summary === null ? '' : entry.summary));
          tbody.appendChild(tr);
        });
      }
      say('activity-status', fmt(T.activityCount, { count: entries.length }), 'ok');
    } catch (error) {
      say('activity-status', error.message, 'error');
    }
  }

  function activateTab(name) {
    var tabs = document.querySelectorAll('.bp-tabs [role="tab"]');
    Array.prototype.forEach.call(tabs, function (tab) {
      var active = tab.getAttribute('data-tab') === name;
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
    });
    var panels = document.querySelectorAll('[role="tabpanel"][data-view]');
    Array.prototype.forEach.call(panels, function (panel) {
      panel.hidden = panel.getAttribute('data-view') !== name;
    });
    if (name === 'connect') { renderConnect(); }
  }

  function legacyCopy(input) {
    input.focus();
    input.select();
    var copied = document.execCommand ? document.execCommand('copy') : false;
    if (!copied) { throw new Error('copy failed'); }
  }

  async function copyFrom(fieldId, statusId) {
    var input = el(fieldId);
    if (input.value.indexOf('<') !== -1) {
      say(statusId, T.copyUnresolved, 'warn');
      return;
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(input.value);
      } else {
        legacyCopy(input);
      }
      say(statusId, T.copied, 'ok');
    } catch (error) {
      try {
        legacyCopy(input);
        say(statusId, T.copied, 'ok');
      } catch (fallbackError) {
        say(statusId, T.copyFailed, 'error');
      }
    }
  }

  var tablist = document.querySelector('.bp-tabs');
  if (tablist) {
    tablist.addEventListener('keydown', function (event) {
      var tabs = Array.prototype.slice.call(tablist.querySelectorAll('[role="tab"]'));
      var index = tabs.indexOf(document.activeElement);
      if (index === -1) { return; }
      var next = null;
      if (event.key === 'ArrowRight') { next = tabs[(index + 1) % tabs.length]; }
      else if (event.key === 'ArrowLeft') { next = tabs[(index - 1 + tabs.length) % tabs.length]; }
      else if (event.key === 'Home') { next = tabs[0]; }
      else if (event.key === 'End') { next = tabs[tabs.length - 1]; }
      if (!next) { return; }
      event.preventDefault();
      var targetTab = next.getAttribute('data-tab');
      if (targetTab) { activateTab(targetTab); }
      next.focus();
    });
  }

  document.addEventListener('click', async function (event) {
    var target = event.target;
    if (!(target instanceof HTMLElement)) return;
    try {
      if (target.id === 'connect') { await connect(el('secret').value); return; }`;

/** Static section 7 of the inline admin script. */
const ADMIN_SCRIPT_PART_7 = `      if (target.id === 'toggle-secret') {
        var secretInput = el('secret');
        var show = secretInput.type === 'password';
        secretInput.type = show ? 'text' : 'password';
        target.textContent = show ? T.secretHideLabel : T.secretShowLabel;
        return;
      }
      if (target.id === 'disconnect') {
        memorySecret = '';
        clearStored();
        clearOidc();
        el('remember').checked = false;
        el('app').hidden = true;
        el('disconnect').hidden = true;
        el('login').hidden = false;
        el('conn-line').textContent = T.notConnected;
        say('login-status', '', '');
        return;
      }
      if (target.id === 'open-viewer') { await openViewer(); return; }
      if (target.id === 'notes-reload') { await loadNotes(); return; }
      if (target.id === 'notes-bulk-done' || target.id === 'notes-bulk-reopen') {
        var doneIds = selectedNoteIds();
        if (doneIds.length === 0) { say('notes-status', T.bulkNoSelection, 'error'); return; }
        var nextStatus = target.id === 'notes-bulk-done' ? 'done' : 'open';
        for (var i = 0; i < doneIds.length; i += 1) {
          await call('/notes/' + encodeURIComponent(doneIds[i]), { method: 'PATCH', body: JSON.stringify({ status: nextStatus }) });
        }
        selectedNotes = {};
        el('notes-select-all').checked = false;
        await loadNotes();
        return;
      }
      if (target.id === 'notes-bulk-delete') {
        var deleteIds = selectedNoteIds();
        if (deleteIds.length === 0) { say('notes-status', T.bulkNoSelection, 'error'); return; }
        if (!window.confirm(fmt(T.bulkDeleteConfirm, { count: deleteIds.length }))) return;
        await call('/notes/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: deleteIds, confirm: true }) });
        selectedNotes = {};
        el('notes-select-all').checked = false;
        await loadNotes();
        return;
      }
      if (target.id === 'device-revoke-jti') {
        var jti = el('device-jti').value.trim();
        if (!jti) { say('devices-status', T.jtiRequired, 'error'); return; }
        if (!window.confirm(T.revokeJtiConfirm)) return;
        say('devices-status', T.revoking, 'busy');
        var revokeResult = await call('/admin/devices/revoke', { method: 'POST', body: JSON.stringify({ jti: jti }) });
        el('device-jti').value = '';
        await loadDevices({ keepMint: true });
        var revokeTrouble = revokeResult && (revokeResult.revocationError || revokeResult.registryError);
        if (revokeTrouble) {
          say('devices-status', String(revokeTrouble), 'error');
        } else if (revokeResult && revokeResult.note) {
          say('devices-status', String(revokeResult.note), 'ok');
        }
        return;
      }
      if (target.id === 'sessions-reload') { await loadSessions(); return; }
      if (target.id === 'devices-reload') {
        var fresh = await call('/admin/status');
        presenceSnapshot = fresh.presence || presenceSnapshot;
        await loadDevices();
        return;
      }
      if (target.dataset.notesSession) {
        sessionFilter = target.dataset.notesSession;
        activateTab('notes');
        await loadNotes();
        return;
      }
      if (target.id === 'activity-reload') { await loadActivity(); return; }
      if (target.id === 'apps-reload') { await loadApps(); return; }
      if (target.id === 'apps-save') { await saveApps(); return; }
      if (target.id === 'apps-add') {
        el('apps-rows').appendChild(appRow({ name: '', origins: [] }));
        appsDirty = true;
        return;
      }
      if (target.dataset.removeApp) {
        target.parentElement.remove();
        appsDirty = true;
        return;
      }
      if (target.id === 'copy-token') { await copyFrom('token-value', 'token-status'); return; }
      if (target.dataset.copy) { await copyFrom(target.dataset.copy, 'connect-status'); return; }
      if (target.id === 'mint-connect') { activateTab('connect'); return; }
      if (target.id === 'dismiss-token') { hideMint(); return; }
      if (target.id === 'token-value' && target instanceof HTMLInputElement) {
        target.focus();
        target.select();
        return;
      }
      if (target.getAttribute('role') === 'tab' && target.getAttribute('data-tab')) {
        activateTab(target.getAttribute('data-tab'));
        if (target.getAttribute('data-tab') === 'sessions') { await loadSessions(); }
        return;
      }
      if (target.id === 'note-create') {
        var body = el('note-body').value.trim();
        if (!body) { say('notes-status', T.typeNoteFirst, 'error'); return; }
        var route = el('note-route').value.trim() || '/';
        var origin = el('note-origin').value.trim();
        say('notes-status', T.adding, 'busy');
        await call('/notes', { method: 'POST', body: JSON.stringify({
          type: 'text', body: body,
          anchor: { selector: 'main', route: route, ...(origin === '' ? {} : { origin: origin }) },
          ...(origin === '' ? {} : { origin: origin }) }) });
        el('note-body').value = '';
        // Keep the route for the next note, but drop the saved body: it was just filed.
        writeDraft('', route);
        await loadNotes();
        return;
      }
      if (target.dataset.purgeSession) {
        var ref = String(target.dataset.purgeSession);
        if (!window.confirm(fmt(T.purgeConfirm, { ref: ref }))) return;
        say('sessions-status', T.adding, 'busy');
        var purged = await call('/notes/bulk-delete', {
          method: 'POST', body: JSON.stringify({ filter: { session: ref }, confirm: true }) });
        say('sessions-status', fmt(T.purged, { count: purged.removed }), 'ok');
        await loadSessions();
        await loadNotes();
        return;
      }
      if (target.dataset.done) {
        await call('/notes/' + encodeURIComponent(target.dataset.done), { method: 'PATCH', body: JSON.stringify({ status: 'done' }) });
        await loadNotes();
        return;
      }
      if (target.dataset.reopen) {
        await call('/notes/' + encodeURIComponent(target.dataset.reopen), { method: 'PATCH', body: JSON.stringify({ status: 'open' }) });
        await loadNotes();
        return;
      }
      if (target.id === 'device-mint') {
        var device = el('device-name').value.trim();
        if (!device) { say('devices-status', T.nameDeviceFirst, 'error'); return; }
        var rawTtl = el('device-ttl').value.trim();
        var payload = { device: device, scope: el('device-scope').value.split(' ') };
        if (rawTtl !== '') {
          var days = Number(rawTtl);
          if (!Number.isInteger(days) || days < 1 || days > 365) {
            say('devices-status', T.ttlError, 'error');
            return;
          }
          payload.ttlSeconds = days * 86400;
        }
        say('devices-status', T.issuing, 'busy');
        var issued = await call('/admin/devices', { method: 'POST', body: JSON.stringify(payload) });
        el('mint-heading').textContent = fmt(T.tokenHeading, { device: issued.device });
        el('mint-result').dataset.device = String(issued.device);
        el('token-value').value = issued.token;
        say('token-status', '', '');
        el('mint-result').hidden = false;
        renderConnect();
        el('device-name').value = '';
        // Refresh the list without touching the panel: the token stays visible until dismissed,
        // reloaded or replaced by the next mint.
        await loadDevices({ keepMint: true });
        var tokenInput = el('token-value');
        tokenInput.focus();
        tokenInput.select();
        return;
      }
      if (target.dataset.revoke) {
        if (!window.confirm(T.revokeConfirm)) return;
        say('devices-status', T.revoking, 'busy');
        var result = await call('/admin/devices/revoke', { method: 'POST', body: JSON.stringify({ jti: target.dataset.revoke }) });
        // A revoke refreshes the list like any other refresh: the mint panel keeps its token.
        await loadDevices({ keepMint: true });
        // The refresh writes "ok"; the revoke answer is the one that carries the truth (a durable`;

/** Static section 8 of the inline admin script. */
const ADMIN_SCRIPT_PART_8 = `        // revocation note, or a registry/revocation-list write error), so it is said last.
        var trouble = result && (result.revocationError || result.registryError);
        if (trouble) {
          say('devices-status', String(trouble), 'error');
        } else if (result && result.note) {
          say('devices-status', String(result.note), 'ok');
        }
        return;
      }
    } catch (error) {
      var unauthorized = !!error && error.status === 401;
      var message = unauthorized
        ? T.sessionExpired
        : (error && error.message ? error.message : String(error));
      // A missing credential is a session problem, not a failed save. Show the login box again and
      // say so in the notes status; the textarea and its saved draft are deliberately untouched.
      if (unauthorized) {
        say('login-status', message, 'error');
        el('login').hidden = false;
      }
      say('devices-status', message, 'error');
      say('notes-status', message, 'error');
    }
  });

  // Restore on page load: typing into an empty box after a reload is exactly the loss this fixes.
  // Only note text and route are persisted — never the admin secret.
  var savedDraft = readDraft();
  if (savedDraft && typeof savedDraft.body === 'string') el('note-body').value = savedDraft.body;
  if (savedDraft && typeof savedDraft.route === 'string') el('note-route').value = savedDraft.route;
  function persistDraft() {
    writeDraft(el('note-body').value, el('note-route').value);
  }
  el('note-body').addEventListener('input', persistDraft);
  el('note-route').addEventListener('input', persistDraft);
  el('notes-filter').addEventListener('input', renderNotes);
  el('notes-status-filter').addEventListener('change', renderNotes);
  document.addEventListener('change', function (event) {
    var target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target instanceof HTMLInputElement && target.dataset.selectNote) {
      if (target.checked) selectedNotes[target.dataset.selectNote] = true;
      else delete selectedNotes[target.dataset.selectNote];
      return;
    }
    if (target.id === 'notes-select-all' && target instanceof HTMLInputElement) {
      var boxes = el('notes-body-rows').querySelectorAll('input[data-select-note]');
      Array.prototype.forEach.call(boxes, function (box) {
        box.checked = target.checked;
        if (box.checked) selectedNotes[box.dataset.selectNote] = true;
        else delete selectedNotes[box.dataset.selectNote];
      });
    }
  });
  el('session-filter').addEventListener('input', function () { void loadSessions(); });

  // Auto-connect: a token from the OIDC login page wins; otherwise only a secret explicitly
  // remembered in this tab is restored. A reload without either starts at the login box again.
  if (oidcToken()) {
    connectOidc();
  } else {
    var remembered = readStored();
    if (remembered) {
      el('remember').checked = true;
      connect(remembered);
    }
  }
})();
</script>
</body>
</html>
`;

export function renderAdminHtml(strings: AdminStrings, options: AdminPageOptions = {}): string {
  const s = strings;
  return (
    adminHead(s) +
    adminLoginCard(s, options) +
    adminTabs(s) +
    adminOverviewPanel(s) +
    adminNotesPanel(s) +
    adminSessionsPanel(s) +
    adminDevicesPanel(s) +
    adminActivityPanel(s) +
    adminAppsPanel(s) +
    adminConnectPanel(s) +
    ADMIN_SCRIPT_BEFORE_T +
    scriptJson(s) +
    ";" +
    CONNECT_SCRIPT +
    ADMIN_SCRIPT_PART_1 +
    ADMIN_SCRIPT_PART_2 +
    ADMIN_SCRIPT_PART_3 +
    ADMIN_SCRIPT_PART_4 +
    ADMIN_SCRIPT_PART_CONNECT +
    ADMIN_SCRIPT_PART_5 +
    ADMIN_SCRIPT_PART_6 +
    ADMIN_SCRIPT_PART_7 +
    ADMIN_SCRIPT_PART_8
  );
}

/** English rendering kept as a constant for existing importers. */
export const ADMIN_HTML: string = renderAdminHtml(ADMIN_STRINGS.en);

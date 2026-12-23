/**
 * The minimal browser login page for an OIDC-configured hub.
 *
 * It is deliberately a single static document: Authorization Code + PKCE happens in the browser,
 * the access token lives in `sessionStorage` for this tab, and the page then hands control to the
 * existing admin page. No cookie, no server-side session, no client dependency.
 *
 * The page is only served when `--oidc-issuer`, `--oidc-audience` and `--oidc-redirect-uri` are all
 * configured, so a hub that only accepts API tokens never advertises a login route it cannot finish.
 */
import type { AdminStrings } from "./admin-i18n";
import { BRAND_MARK, BRAND_MARK_CSS } from "./brand";
import { escapeHtml } from "./html";

export interface LoginPageOptions {
  readonly issuer: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly returnTo: string;
  readonly scope?: string;
}

function scriptJson(value: unknown): string {
  const json = JSON.stringify(value) ?? "null";
  return json
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Renders the login page. `strings` carries the visible copy; the OIDC values are public by design
 * (issuer, client id, redirect URI) and are embedded as JSON, never as HTML.
 */
export function renderLoginHtml(strings: AdminStrings, options: LoginPageOptions): string {
  const s = strings;
  const config = {
    issuer: options.issuer.replace(/\/+$/, ""),
    clientId: options.clientId,
    redirectUri: options.redirectUri,
    returnTo: options.returnTo,
    scope: options.scope ?? "openid profile email urn:zitadel:iam:org:project:roles",
  };
  return `<!doctype html>
<html lang="${escapeHtml(s.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(s.title)} — ${escapeHtml(s.oidcLogin)}</title>
<style>
  ${BRAND_MARK_CSS}
  :root { color-scheme: light dark; --bp-bg:#fbfbfd; --bp-fg:#1c1c1f; --bp-muted:#61616a; --bp-line:#e3e3ea;
          --bp-card:#fff; --bp-accent:#2f5fd0; --bp-danger:#b3261e; --bp-ok:#1a7f37; }
  @media (prefers-color-scheme: dark) {
    :root { --bp-bg:#16161a; --bp-fg:#ececf1; --bp-muted:#9a9aa6; --bp-line:#2c2c34; --bp-card:#1d1d22;
            --bp-accent:#7aa2f7; --bp-danger:#f28b82; --bp-ok:#81c995; }
  }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; padding:1.5rem;
         background:var(--bp-bg); color:var(--bp-fg); font:15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width:min(30rem, 100%); background:var(--bp-card); border:1px solid var(--bp-line);
         border-radius:12px; padding:1.5rem; }
  h1 { font-size:1.25rem; margin:0 0 .35rem; }
  h1 span { color:var(--bp-muted); font-weight:500; }
  p { margin:.5rem 0 1rem; color:var(--bp-muted); }
  button { font:inherit; width:100%; padding:.7rem .9rem; border-radius:9px; border:1px solid var(--bp-accent);
           background:var(--bp-accent); color:#fff; cursor:pointer; font-weight:600; }
  @media (prefers-color-scheme: dark) { button { color:#10101a; } }
  button:disabled { opacity:.55; cursor:wait; }
  button:focus-visible { outline:2px solid var(--bp-accent); outline-offset:2px; }
  .bp-status { display:block; min-height:1.5rem; margin-top:.85rem; font-size:.9rem; }
  .bp-status[data-kind="error"] { color:var(--bp-danger); }
  .bp-status[data-kind="busy"] { color:var(--bp-muted); }
  .bp-status[data-kind="ok"] { color:var(--bp-ok); }
  code { font:inherit; }
</style>
</head>
<body>
<main>
  <h1>${BRAND_MARK}Bluepencil <span>${escapeHtml(s.oidcLogin)}</span></h1>
  <p>${escapeHtml(s.oidcLoginHelp)}</p>
  <button type="button" id="oidc-start">${escapeHtml(s.oidcLogin)}</button>
  <span class="bp-status" id="oidc-status" role="status" aria-live="polite"></span>
  <noscript><p>${escapeHtml(s.oidcLoginHelp)}</p></noscript>
</main>
<script>
(function () {
  'use strict';
  var T = ${scriptJson({
    oidcLoginError: s.oidcLoginError,
    oidcLoginRedirect: s.oidcLoginRedirect,
    oidcLoginExchanging: s.oidcLoginExchanging,
    oidcLoginSuccess: s.oidcLoginSuccess,
    oidcInsecureContext: s.oidcInsecureContext,
  })};
  var CONFIG = ${scriptJson(config)};
  var VERIFIER = 'bp_oidc_verifier';
  var STATE = 'bp_oidc_state';
  var NONCE = 'bp_oidc_nonce';
  var TOKEN_KEY = 'bp_oidc_token';
  var EXPIRES = 'bp_oidc_expires';
  var statusNode = document.getElementById('oidc-status');
  var button = document.getElementById('oidc-start');

  function say(message, kind) {
    if (!statusNode) return;
    statusNode.textContent = message || '';
    if (!kind) statusNode.removeAttribute('data-kind');
    else statusNode.setAttribute('data-kind', kind);
  }
  function fail(error) {
    say((T.oidcLoginError || 'Login failed') + ': ' + (error && error.message ? error.message : String(error)), 'error');
    if (button) button.disabled = false;
  }
  function store(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) { /* storage unavailable */ }
  }
  function read(key) {
    try { return sessionStorage.getItem(key) || ''; } catch (e) { return ''; }
  }
  function drop(key) {
    try { sessionStorage.removeItem(key); } catch (e) { /* storage unavailable */ }
  }
  function token() {
    var value = read(TOKEN_KEY);
    var expires = Number(read(EXPIRES) || 0);
    if (!value) return '';
    if (expires > 0 && Date.now() > expires - 30000) {
      drop(TOKEN_KEY); drop(EXPIRES);
      return '';
    }
    return value;
  }
  function b64url(bytes) {
    var text = '';
    for (var i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
    return btoa(text).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  function randomBytes(size) {
    var bytes = new Uint8Array(size);
    crypto.getRandomValues(bytes);
    return bytes;
  }
  function randomString(size) {
    return b64url(randomBytes(size));
  }
  /**
   * PKCE needs crypto.subtle, and browsers only expose it in a secure context (https or localhost).
   * Opened over plain http on a LAN address the page used to die with
   * "Cannot read properties of undefined (reading 'digest')" — a TypeError that names nothing the
   * operator can act on. Ask the platform instead of guessing, and say what to do.
   */
  function secureContext() {
    return !!(window.isSecureContext && window.crypto && window.crypto.subtle);
  }
  function requireSecureContext() {
    if (secureContext()) return true;
    say(T.oidcInsecureContext, 'error');
    if (button) button.disabled = true;
    return false;
  }
  async function challenge(verifier) {
    var digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return b64url(new Uint8Array(digest));
  }
  async function discovery() {
    var response = await fetch(CONFIG.issuer + '/.well-known/openid-configuration', { cache: 'no-store' });
    if (!response.ok) throw new Error('discovery answered ' + response.status);
    var doc = await response.json();
    if (!doc.authorization_endpoint || !doc.token_endpoint) throw new Error('discovery lacks authorization/token endpoint');
    return doc;
  }
  async function start() {
    if (button) button.disabled = true;
    if (!requireSecureContext()) return;
    try {
      var doc = await discovery();
      var verifier = randomString(48);
      var state = randomString(24);
      var nonce = randomString(24);
      store(VERIFIER, verifier);
      store(STATE, state);
      store(NONCE, nonce);
      var url = new URL(doc.authorization_endpoint);
      url.searchParams.set('client_id', CONFIG.clientId);
      url.searchParams.set('redirect_uri', CONFIG.redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', CONFIG.scope);
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', await challenge(verifier));
      url.searchParams.set('code_challenge_method', 'S256');
      say(T.oidcLoginRedirect || 'Redirecting to the identity provider…', 'busy');
      location.assign(url.toString());
    } catch (error) {
      fail(error);
    }
  }
  async function finish() {
    var params = new URLSearchParams(location.search);
    var error = params.get('error');
    if (error) { fail(new Error(params.get('error_description') || error)); return; }
    var code = params.get('code');
    if (!code) return;
    var expectedState = read(STATE);
    if (!expectedState || params.get('state') !== expectedState) {
      fail(new Error('state mismatch'));
      return;
    }
    var verifier = read(VERIFIER);
    if (!verifier) { fail(new Error('missing PKCE verifier')); return; }
    if (button) button.disabled = true;
    say(T.oidcLoginExchanging || 'Exchanging the code…', 'busy');
    try {
      var doc = await discovery();
      var body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: CONFIG.redirectUri,
        client_id: CONFIG.clientId,
        code_verifier: verifier
      });
      var response = await fetch(doc.token_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        cache: 'no-store'
      });
      var payload = await response.json().catch(function () { return {}; });
      if (!response.ok || !payload.access_token) {
        throw new Error(payload.error_description || payload.error || ('token endpoint answered ' + response.status));
      }
      store(TOKEN_KEY, payload.access_token);
      store(EXPIRES, String(Date.now() + (Number(payload.expires_in || 300) * 1000)));
      drop(VERIFIER); drop(STATE); drop(NONCE);
      say(T.oidcLoginSuccess || 'Signed in — opening Bluepencil…', 'ok');
      location.replace(CONFIG.returnTo);
    } catch (error) {
      fail(error);
    }
  }
  if (button) button.addEventListener('click', function () { void start(); });
  // Fail on load, not on click: on plain http the button cannot work, and a disabled button with the
  // reason next to it beats a TypeError after the operator already pressed it.
  if (!requireSecureContext()) return;
  if (token()) {
    say(T.oidcLoginSuccess || 'Signed in — opening Bluepencil…', 'ok');
    location.replace(CONFIG.returnTo);
    return;
  }
  void finish();
})();
</script>
</body>
</html>
`;
}

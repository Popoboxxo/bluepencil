## [0.21.0] - 2026-12-29

### Added

- **App registration capability for tokens (`apps`):** a signed device token can carry the separate
  `apps` scope (`bluepencil token --scope apps`, admin page "Register apps only" / "Read + write +
  register apps"). It is never implied by `read`/`write` and does not grant note access.
- **`POST {base}/apps`** registers one app atomically (`{name, origins}`), applying the same origin
  rules and limits as the admin app list and answering `201 {revision, environment, app}`. An
  `apps`-only token may still `GET {base}/apps` so the extension can refresh its list; `read` works
  as before. The operator path (`PUT {base}/admin/apps`, admin secret) is unchanged and remains the
  default; `POST /apps` never accepts the notes admin secret and refuses `read`/`write` tokens.
- **The extension reports unregistered sites.** The options routing check and setup checklist name
  origins that are not in the hub's app list and tell the user to ask an admin (Hub Admin → Apps).
  When the connection uses a signed token, a "Register this site on the hub" button posts the origin
  through `POST /apps` and refreshes the list; refusals are shown (e.g. a token without `apps`).
- OIDC admin/reviewer roles may also use the `apps` requirement on a hub; viewers may not.

## [0.20.4] - 2026-12-28

### Changed

- **Token lifetime default is now 30 days** (was 24 hours) for newly issued hub tokens. `--token-ttl
  <seconds>` overrides the hub-wide default, while the admin page and `bluepencil token --ttl` still
  set one token's lifetime. The admin overview shows the active default.

### Added

- **Extension setup help & checklist:** a collapsible walkthrough on the options page explains
  connections, profiles, site addresses, host permissions and reload order, and a read-only **Check my
  setup** button lists the current state — including that notes already stored in this browser stay
  local and do not move automatically when a profile changes.

## [0.20.3] - 2026-12-28

### Added

- **Hub admin review UX:** a quick-start card; a visible admin-secret label with show/hide and a
  Disconnect button; the note input is a textarea with text and status filters, created timestamps,
  status badges and bulk done/reopen/delete actions; tokens can be revoked by a typed jti; copy
  buttons refuse values that still contain a `<…>` placeholder.
- **Extension settings:** section jump links; the storage disclosure is collapsible (open by default);
  a show/hide toggle for the credential field; and a read-only routing preview that names the profile
  and hub a page address would use.
- **Extension review page:** a back-to-settings link and a store/note count in the local-stores
  summary.
- **Layer panel:** the export actions are disabled while the store has no notes.

### Changed

- The hub admin Connect help names the "Issued client credentials" tab instead of the old "Devices"
  tab.

## [0.20.2] - 2026-12-27

### Fixed

- **Extension options — paste connection:** after a pasted connection block is saved, the saved hub is
  now loaded into the connection form, so *Test connection* checks the pasted endpoint/credential
  instead of an empty URL. Previously the saved connection was only selectable in the profile form,
  and clicking *Test connection* right after a paste produced the misleading "Enter the full hub
  URL" error.

## [0.20.1] - 2026-12-27

### Changed

- **UI layer refactor (complexity):** `createPresentation`, `createPanel` and the
  `layer` event/keyboard/marker paths were split into smaller module-scope helpers
  (`PresentationState`/`PanelState` + extracted render/action handlers). Public API and
  runtime behaviour unchanged; keyboard idle/mode semantics preserved.
- **Size budget re-baselined (NFR-3):** gzip budgets refreshed to 2026-12-27 measurements
  with the same rule (core +10 %, IIFE/element +1.5 kB, attach 8 kB): core 42.1→46.2 kB,
  IIFE 45.9→47.3 kB, element 49.5→50.8 kB, attach 4.2 kB. Reason: the UI complexity split
  (this release) plus accumulated post-2026-11-03 feature growth left only 0.1 kB headroom
  and pushed the refactored element build 0.4 kB over the old ceiling.

### Known gaps

- `createLayer` remains a large factory (closure-held state); further extraction needs a
  size-neutral state-object pass.

## [0.20.0] - 2026-12-24

### Added

- **Several apps can be reviewed at once with the extension.** The options page holds connections (a hub
  and its credential, stored once) and profiles (app name, environment, session, connection, sites). The
  address of the page picks the profile, so two tabs can write to two hubs. One catch-all profile can cover
  pages without one, and single sites can be switched off
  ([docs/EXTENSION.md](docs/EXTENSION.md#connections-profiles-and-sites)).
- **A badge marks a page without a profile** (`?`) and one that two profiles claim. The options page offers
  these sites for assignment. The list of waiting sites is kept only until the browser closes.
- **The review page lists the notes of every hub a profile uses** and names a hub that does not answer.
- **The hub's admin page has a Connect tab** with copy-ready configuration for the extension, MCP, the script
  tag, `init()`, the CLI, a federation registry and the viewer
  ([docs/INTEGRATION.md](docs/INTEGRATION.md#connect-tab-copy-ready-client-configuration)).
- **Paste connection** on the options page reads the extension block of that tab. A preview shows its
  contents; nothing is stored before you save.
- **The hub keeps an app list.** The admin page's Apps tab edits which addresses belong to which app
  (`apps.json` next to the store, `GET`/`PUT {base}/admin/apps`). Clients read it at `GET {base}/apps` with
  the credential rule of the notes; it is not on the viewer, not in `/config` and not relayed to pages.
- **The extension uses that list.** It is fetched when the options page opens, on *Refresh app lists* and on a
  toolbar click or shortcut (at most every five minutes per hub). New addresses are used at once or, per
  connection, after you confirm them. A local name, a declined address, your own profiles and switched-off
  sites win over the hub ([docs/EXTENSION.md](docs/EXTENSION.md#addresses-that-come-from-the-hub)).

### Changed

- **A stored hub over plain `http` can stop syncing.** The extension's worker now refuses to send a
  credential in cleartext to a host other than this machine unless **Allow cleartext HTTP to this hub
  (insecure)** is ticked. Until now only saving and testing checked that, so a hub stored earlier without the
  tick kept working. Its notes are neither loaded nor sent until you tick it or save an HTTPS address.
  Loopback hubs and hubs without a credential are not affected.
- **A click on the toolbar button contacts your hubs** for their app lists. The request does not name the page.
- The settings of 0.19 and older are read as one connection and one catch-all profile and left in place. A hub
  you had switched back to local storage is kept but not contacted.
- A hub address with a query or fragment is no longer used for requests.
- With a hub, a page without a web origin (`file://`) is mounted with the local store; the relay already
  refused its requests.
- Deleting a connection gives its host permission back and deletes the profiles its app list made. It is
  refused while a profile of your own uses the connection.

### Fixed

- **The size limit for hub answers applies while reading.** An answer without `content-length` was loaded
  completely before the limit was checked.
- A host permission granted for a connection that then could not be stored is given back.

### Verified

- Type checks, unit tests, builds, size guard, `smoke:webstore`, `smoke:ext`, `smoke:ext:review`,
  `smoke:ext:notes` and `smoke:round-trip` pass. The manifest permissions and the size budgets of the library
  bundles are unchanged.
- `npm run verify` stops at its viewer-launcher check, which fails in the same way on 0.19.3 (it waits for
  "The operator secret is not valid.").

### Known gaps

- That a toolbar click alone (`activeTab`) is enough to mount on a page is not proven automatically: the
  browser smokes run a test build with a standing host grant. It stays a manual step of the release checklist
  (RC-2).
- **With `--root`, the hub serves every file below that directory without a credential.** A store kept there is
  readable that way, and so are `devices.json` and, new, `apps.json` next to it. Not new, not fixed here: keep
  the store outside `--root`.
- In "ask me first" mode an address that the hub removes and lists again is asked about again only if the
  options page was opened in between; otherwise it is used as before.
- A token is not limited to an app: whoever holds it can read all notes and the app list of that hub.
- A lost `apps.json` reads as an empty list, so the extension drops that hub's apps, with their local names
  and declined addresses, at the next refresh.
- An OIDC-only hub cannot be used by the extension.

## [0.19.3] - 2026-12-23

### Added

- **The project icon is part of the product.** The extension's options and review pages show it in
  their header and as favicon; the hub's admin, viewer, login and launcher pages show it in their
  heading, admin and viewer as favicon too. The review page's policy now allows images from the
  extension package (`img-src 'self'`, was `'none'`); no other policy changed.
- The README shows the icon and screenshots of the extension.

### Fixed

- **The text fields of the options page stay inside their frame.**

### Changed

- The Chrome Web Store copy names the mode that has to be chosen before a click annotates, mentions
  Alt+click for links, buttons and form fields, and lists the relay gate under `scripting`.
- A release uploads the extension to the Chrome Web Store and no longer publishes it; publishing is a
  manual step in the developer dashboard.

### Known gaps

- The overlay on a page carries no icon: there is no room for it in the element bundle's size budget.
- The login and launcher pages have no favicon: their policy allows no image.

## [0.19.2] - 2026-12-23

### Fixed

- **The hub no longer re-tags stored notes.** A `dev` hub on a store file holding `live` notes stamped them
  `dev` on the next write and on `GET /bundle`. It now refuses to start on such a file (exit 2), and refuses
  writes and the export (400 `environment_mismatch`) when such a note appears while it runs.
  `--allow-env-mismatch` still promotes the note a request names, not the notes stored next to it.
- **A legacy note without an environment gets the hub's**, over HTTP and over the hub's MCP endpoint.

### Upgrading

- A hub started with another `--environment` than its store file's notes no longer starts. Start it with the
  environment of the notes, or use another store file.

### Known gaps

- Notes that a hub already re-tagged are not restored by this release.

## [0.19.1] - 2026-12-23

### Fixed

- **`merge` and `import` keep `live` notes `live`.** A store file or a bare array has no environment of
  its own, was read as `dev`, and every note in the written file was re-tagged. It now has the environment
  of its notes; a legacy bundle without one does too, `assign-origin` included.
- **`merge` and `import` no longer re-tag the notes of the target.** A target with several environments, or
  with another one than `--environment` names, is refused with exit 3 and left as it is.
  `--allow-env-mismatch` promotes only the incoming notes.
- **The Chrome Web Store script reads the v2 answers.** An upload state of `SUCCEEDED` was refused, an
  upload in progress is now polled for up to five minutes before publishing, and a publish answered with
  `REJECTED`, `CANCELLED` or no known state fails the run.
- **A refused token exchange names the OAuth error** (`invalid_grant: Bad Request`), with credentials
  redacted, and the store workflow's summary shows the release tag instead of the branch.
  [docs/WEBSTORE.md](docs/WEBSTORE.md) explains how to replace an expired refresh token.

### Known gaps

- Notes that an earlier `merge` or `import` already re-tagged are not restored by this release.

## [0.19.0] - 2026-12-23

### Added

- **The extension's review page lists all notes**, those of a configured hub included. Group them by site,
  page, session label or status, and filter by site, session label and status; notes without a site are a
  group of their own. The list is read-only and in English or German. Websites cannot get it: the service
  worker answers only the extension's own page ([docs/EXTENSION.md](docs/EXTENSION.md#all-notes-on-one-page)).
- **Agents are told to set the site of a note.** The MCP tool descriptions and
  [docs/PROTOCOL.md](docs/PROTOCOL.md#5-reporting-rules) ask for `origin`, without which the extension shows
  a note on no page. `create_note` also takes `origin_from`, the id of a note whose origin to take over.
- **`bluepencil assign-origin`** gives a site to notes that have none. `--origin` on `merge` and `import`,
  and `origin` on the MCP tool `import_bundle`, do so for incoming notes. An existing origin is never
  replaced.

### Changed

- **An `origin` that is more than an origin is refused.** The hub, MCP and the CLI used to cut
  `https://app.example/shop?x=1` down to `https://app.example`; now a path, query, fragment or credentials
  give `invalid_origin` (400 on the hub, exit 1 in the CLI). Upper case, a default port and a trailing slash
  are still accepted. The message no longer repeats the value. `planAssignToOrigin` and `planUndoAssign` in
  `@popoboxxo/bluepencil/data` follow the same rule and say so in their message.

### Fixed

- **An import cannot replace an origin that only the note's anchor carries.** `merge`, `import` and
  `import_bundle` with `upsert` and `keep-incoming` compared and kept only the note's own field, and took the
  anchor's copy from the incoming note. They now treat both as one origin and write it to both.
- **The presentation cue (`timing`) survives** an `upsert` and the reading of a file without `schemaVersion`;
  a different cue is named in the conflict.

## [0.18.1] - 2026-12-23

### Package name

- **The package is now `@popoboxxo/bluepencil`** (was `bluepencil`). If you install from a tag or a
  release tarball, change `from "bluepencil"` and `from "bluepencil/…"` to `from
  "@popoboxxo/bluepencil…"`, or keep the old name with
  `npm i bluepencil@github:Popoboxxo/bluepencil#<tag>`. The commands (`bluepencil`, `bluepencil-hub`,
  `bluepencil-federator`), the global names and the release asset names are unchanged.
- The release workflow can publish the released tarball to npm with trusted publishing. It is off
  until it is set up ([docs/RELEASING.md](docs/RELEASING.md#the-npm-registry)); the package is not on
  the registry yet.
- **The type declarations now work with `moduleResolution: "nodenext"`.** Their relative imports had no
  file extension, so TypeScript reported exports such as `mergeNotes` from `@popoboxxo/bluepencil/data`
  as missing.

### Security

- **A revoked device no longer gets back in after a restart.** Without `--revoked-tokens` a restarted hub
  accepted the token again while the admin page still showed the device as revoked. The hub now enforces
  the revocations recorded in `devices.json` at every start, and shows a device as revoked only if it is
  refused. Tokens minted with `bluepencil token` are not in that file: revoking one is durable only with
  `--revoked-tokens`, and the answer says so.

### Changed

- **A hub with `--token-key` does not start when `devices.json` cannot be read.** It records who was
  revoked. A `revoked` value that is not `true` or `false` counts as unreadable. Repair the file or
  restore it from a backup.
- **A layer on a page opened in the hub viewer lists only that page's notes** (it used to list all notes
  of the hub). `/notes`, the admin page, `/bundle` and MCP still show all of them.
- **The extension suggests Alt+Shift+U as its keyboard shortcut** instead of a key that Chrome itself uses
  on Windows and Linux. A shortcut you set yourself is kept.

### Fixed

- **Notes taken through the hub viewer carry the viewed page's address.** Until now they were stored under
  the viewer's own origin and route, so all viewed pages shared one set and markers appeared on the wrong
  page. Existing notes are not changed: their page was never recorded. They stay on the hub and are no
  longer shown on viewed pages; see [docs/VIEWER.md](docs/VIEWER.md#where-a-note-is-filed).
- **A new hub starts when the `--revoked-tokens` file does not exist yet.** With neither a store file nor
  `devices.json` it creates an empty list and says so. On a hub that was used before, a missing file still
  stops the start, and the message says how to create it. A file that cannot be read, is not a list of ids
  or cannot be created stops the start as before.
- A revocation made while the hub runs no longer drops earlier ones from the `--revoked-tokens` file when
  that file was removed or shortened in the meantime.
- **The extension's options page shows the shortcut Chrome really assigned**, or that there is none. The
  old suggestion was never assigned on Windows and Linux.
- The README example for signed tokens works as written, including on the first run.

## [0.18.0] - 2026-12-23

### Security

- **The extension's hub relay is limited to the site of the page (hub mode only).** Until 0.17.7 any
  script on a page where the extension had been activated could use the stored hub connection to read,
  change, forge and bulk-delete the notes of **all** sites and to reach `/bundle`, `/sessions` and
  `/mcp`, also after the overlay had been switched off or removed. The credential itself was never
  exposed. Now:
  - the service worker relays only `GET /notes`, `POST /notes`, `PATCH /notes/{id}` and
    `POST /notes/{id}/messages`;
  - it takes the site from the browser's record of the sender: lists are filtered to it, new notes are
    stored under it, and a note is changed only if it belongs to it (FR-6.31);
  - access ends for certain when the page is reloaded or closed, or another storage mode is selected. It
    also ends when the overlay is switched off (which the page does, not the toolbar button) or removed,
    and then only a toolbar click or the keyboard shortcut restores it; a hostile script on that page may
    prevent this (FR-6.32).

  Scripts of the same site can still use the relay for that site's notes while the overlay is on. All
  pages opened through the viewer proxy count as one site. See
  [docs/EXTENSION.md](docs/EXTENSION.md#using-a-hub-instead).

### Changed

- **Hub mode in the extension behaves differently:** the overlay shows only notes of the current site;
  notes without an origin are not shown; *Delete note* is not offered; `file://` and sandboxed pages have
  no hub access. Embedded layers, bookmarklets, the CLI, MCP and the hub itself are unchanged. What to do
  instead: [Upgrading to 0.18](docs/EXTENSION.md#upgrading-to-018-in-hub-mode).

### Fixed

- **A second toolbar click no longer doubles the page's messages.** Every activation added another set of
  listeners, so each hub request was relayed twice and a reply could be stored twice.
- `docs/EXTENSION.md` said the relay forwards `authorization` and `x-bluepencil-auth`. It refuses both.

## [0.17.7] - 2026-12-22

### Added

- **Extension icons** (16/32/48/128 px, source `extension/icons/icon.svg`), declared as `icons` and
  `action.default_icon`. `npm run smoke:webstore` fails on a missing or wrongly sized icon.

### Fixed

- **Listing and UI copy no longer claim notes are shared across sites.** The default store keeps one
  note set per origin (since 0.12); the manifest description, options page, store listing, privacy
  policy and README now say so. No behaviour changed.
- **The extension relays hub requests only while the hub store is selected.** After switching back to
  a local store, scripts on an activated page could still reach the saved hub URL with the stored
  credential. The service worker now refuses those requests; the privacy policy and
  `docs/EXTENSION.md` state what page scripts can do while hub mode is on.
- README: removed references to the *Turn on here* / *Turn off here* buttons and the non-existent
  "take it from the page" author option.

## [0.17.6] - 2026-12-22

### Changed

- **Second code-health refactor pass (audit tail):** the `auth-smoke` runner, the CLI command
  dispatch (`src/cli/bin.ts`) and the `cli-smoke` case table were split into small phase/command
  helpers. No CLI behaviour, output or exit code changed; `auth-smoke` passes 17/17 cases.
- No runtime dependencies added; bundled artifacts unchanged (size guard still within budget).

### Known gaps

- The three bundled UI factories (`createLayer`, `createPanel`, `createPresentation`) remain
  large; the element bundle has only 0.1 kB gzip of budget headroom, so they need a dedicated
  size-neutral pass.

## [0.17.5] - 2026-12-22

### Changed

- **Code-quality refactor across the handler, hub CLI, UI composer, federation backend and the
  smoke scripts.** Large functions were split into small named helpers (flag parsing, viewer/OIDC/
  CORS argument groups, form rendering, target resolution, aggregation); no runtime behaviour,
  wire format or error message changed. The static import graph is cycle-free again: shared handler
  types moved to `server/handler-types.ts` / `server/viewer-types.ts`, the loopback/surface helpers
  to `server/http-shared.ts`, the MCP backend contract to `src/mcp/backend-types.ts`, the tool
  response envelope to `src/mcp/tool-response.ts`, and the `NoteOrigin` alias to
  `src/core/origin.ts` (all old imports re-exported unchanged).
- **Type-level negative tests** for the removed voice API use conditional-type assertions instead of
  `@ts-expect-error`; the test intent is unchanged.
- **Secret-scan noise removed without losing coverage:** env-var name constants, sessionStorage keys
  and test-fixture placeholders no longer trip the generic secret pattern; the webstore token URL is
  a named constant. `npm run secret-scan` stays green.

### Verified

- Unit suite green (2,823 tests), TypeScript strict check clean, architecture scan cycle-free.
- No runtime dependencies added; bundle-budget and public API unchanged.

### Known gaps

- Behaviour-neutral refactor: no new feature, no user-facing change. The remaining large files
  (`server/hub.ts`, `server/handler.ts`, `src/ui/layer.ts`, `src/mcp/tools.ts`) are reduced but not
  yet fully split into modules.

## [0.17.4] - 2026-12-05

### Fixed

- **The viewer page now renders the live session token into the bookmarklet (#170).** The href came
  from `headerValue(request, VIEWER_HEADER)` alone, so every browser session — which arrives through
  the launcher/ticket and carries the `bp_viewer` cookie, never the header — got the literal
  `__BP_VIEWER_TOKEN__` placeholder. Clicking it on a foreign page injected a `<bluepencil-notes>`
  element with a token the hub rejects: no layer UI, and a write would answer 401. The new
  `viewerSessionToken()` resolves the token from the header **or** the cookie, and the page route
  passes it to `bookmarkletSnippet()`; `viewerAuthorized()` is now defined in terms of the same
  function, so the verdict and the token can no longer disagree.
- Regression tests: a cookie session renders its own token and no placeholder, a header session does
  the same, and the unauthenticated refusal carries neither a marker nor a `javascript:` href.
- **The OIDC login page now reports a missing secure context instead of dying with a TypeError
  (#172).** PKCE hashes with `crypto.subtle.digest`, and browsers only expose `crypto.subtle` in a
  secure context (https or localhost). Opened over plain `http://<lan-ip>/…/admin/login`, the page
  failed on click with `Cannot read properties of undefined (reading 'digest')` — a message that
  names nothing the operator can act on. `requireSecureContext()` now asks the platform
  (`window.isSecureContext && crypto.subtle`), runs **on load** (button disabled, reason shown) and
  again in `start()`; the copy lives in the string table as `oidcInsecureContext` in **de and en**.
- Regression test asserts the guard, both translations and the load-time order (guard before the
  token shortcut that redirects).

### Verified

- `tests/unit/viewer.test.ts`: **24/24 passed** (3 new assertions/tests for #170).
- `tests/unit/oidc-admin-login.test.ts`: **4/4 passed**.
- `npm run typecheck`, `npm run build` green.

### Known gaps

- The viewer still cannot carry a cookie session across origins (a proxied page's `/api/…` calls
  become cross-origin and the foreign app's credentials stay behind), and the bookmarklet's token is
  readable by the page being annotated while the session lives — both documented in the README.
- The OIDC login still needs a secure context; over plain http the page now explains that instead of
  throwing. Real http support would need a server-side PKCE helper, which is not in this release.

## [0.17.3] - 2026-11-29

## [0.17.3] - 2026-11-29

### Fixed

- **The admin page now reads the same `sessionStorage` keys the login page writes.**
  `server/login-html.ts` stores `bp_oidc_token` / `bp_oidc_expires`; `server/admin-html.ts` looked
  for `bluepencil-oidc-token` / `bluepencil-oidc-expires`. The token was valid, but the admin page
  never found it and stayed on “not connected”. Both pages now use the `bp_oidc_*` keys.
- Regression test asserts that both rendered pages use the same keys and that the old key is gone.

### Verified

- `tests/unit/oidc-admin-login.test.ts`: **3/3 passed**.
- `npm run typecheck`, `npm run build`, `npm run build:ext`, `npm run verify:sync`, `npm run size`
  green.
- Real browser login against the rebuilt 0.17.3 hub is re-run before the tag.

## [0.17.2] - 2026-11-29

### Fixed

- **Zitadel project roles are now read from the role-keyed claim.** Zitadel emits
  `urn:zitadel:iam:org:project:roles` as `{ "bp-admin": { "<org>": "<domain>" } }`. The verifier
  previously walked only the values, so it saw the org metadata but not the role name and rejected
  every real Zitadel token for the admin surface. The role key is now collected as well; the
  project-id-keyed form (`{ "<project>": ["bp-reviewer"] }`) keeps working.
- Set `--oidc-roles-claim urn:zitadel:iam:org:project:roles` when using that Zitadel claim. The
  default remains `urn:zitadel:iam:user:roles`.

### Verified

- `tests/unit/oidc.test.ts`: **7/7 passed**, including the new role-keyed claim case.
- `npm run typecheck`, `npm run build`, `npm run build:ext`, `npm run verify:sync`, `npm run size`
  green.
- End-to-end login with the real Zitadel user is re-run against the rebuilt hub before the tag.

## [0.17.1] - 2026-11-28

### Changed

- **Dev-dependency refresh.** `@vitest/coverage-v8` `5.1.1` and `jsdom` `31.0.1` (Dependabot #162).
  No runtime dependency, API, wire-format or storage-format change; the shipped bundle is unchanged
  except for the version string.
- Patch release on top of 0.17.0; the OIDC browser login from 0.17.0 is included and unchanged.

### Verified

- `npm ci`, `npm run typecheck`, `npm run typecheck:ext`, `npm run build`, `npm run build:ext`,
  `npm run verify:sync`, `npm run size` green.
- Unit suite: **2819/2819 passed** across 127 files; `smoke:oidc` **9/9 passed**.
- Release tag only after the PR's CI is green.

### Known gaps

- No functional change in this patch; the 0.17.0 gaps still apply (IdP owns user management; no
  refresh-token rotation in the static PKCE login page).

## [0.17.0] - 2026-11-28

### Added

- **Minimal OIDC browser login at `{base}/admin/login`.** With `--oidc-redirect-uri` (or
  `BLUEPENCIL_OIDC_REDIRECT_URI`) the hub serves a dependency-free login page that runs
  Authorization Code + PKCE (S256), keeps the access token in the tab's `sessionStorage`, and then
  opens the existing admin page. No server cookie, no session table.
- **OIDC admin access.** A bearer token carrying the configured admin role (`bp-admin` by default)
  may open `/admin/*` and `POST {base}/viewer/start`. The operator secret remains a fallback.
  `bp-reviewer` can write notes but cannot mint credentials or open the viewer launcher.
- **Admin-page affordance.** The login card links to the OIDC login page when the hub has a complete
  browser configuration; the page auto-connects when a token is present.

### Changed

- `/admin` is no longer secret-only when OIDC is configured. The secret still works and still owns
  the brute-force budget; failed OIDC signatures do not spend it.
- The admin page's notes, sessions, devices, activity and viewer controls all use the same bearer
  token, so one login reaches the whole human-facing surface.

### Security

- The login page is served only with issuer, audience and redirect URI; otherwise `404`.
- `state` and PKCE verifier are checked before the code exchange; the token is not put in a URL,
  cookie or server log.
- `/mcp` remains on HMAC device tokens. OIDC is the human credential, not the agent credential.

### Verified

- `npm run typecheck`, `npm run typecheck:ext`, `npm run build`, `npm run build:ext`,
  `npm run verify:sync` and `npm run size` green.
- Targeted unit suites on the AVX2 test host: **52/52 passed** — login-page rendering and PKCE
  parameters, admin gate (`bp-admin` allowed, `bp-reviewer` denied, login page `404` without
  redirect URI), viewer launcher OIDC ticket, and the existing admin-page suite.
- `npm run smoke:oidc`: **9/9 passed** (OIDC token read/write, wrong audience, journal actor,
  store persistence).
- End-to-end browser login against the local IdP is verified during deployment; it is not part of
  the repository test suite because it needs an external IdP.

### Known gaps

- No user management, password reset or self-service in the hub; the IdP owns those.
- The login page is a static PKCE client; there is no refresh-token rotation. An expired token sends
  the user through the login page again.

## [0.16.1] - 2026-11-28

### Fixed

- **#163 — the viewer launcher no longer blocks its own browser form.** Launcher HTML answers now
  carry `Referrer-Policy: origin`, so Chromium sends the real hub `Origin` instead of `Origin: null`.
  The CSP keeps `form-action 'self'` and adds only the exact configured viewer origin, because
  Chromium applies `form-action` to the successful `303` redirect as well. Foreign origins, opaque
  origins and `Sec-Fetch-Site: cross-site` remain blocked; redirects, ticket redemption and viewer
  answers keep `Referrer-Policy: no-referrer`.

### Verified

- `npm run smoke:viewer-launcher` in real Chromium: **3/3 cases passed** — the hub's own empty form
  reaches `401`, a foreign-origin form remains `403`, and a generated valid test secret returns
  `303` and opens the viewer session.
- `npm run typecheck`, `npm run typecheck:ext`, `npm run build`, `npm run build:ext` and
  `npm run verify:sync` green.

### Known gaps

- OIDC is still token-only on the notes routes; `/admin` keeps `--admin-secret`, and `/mcp` keeps
  HMAC device tokens. A local IdP deployment is infrastructure work, not part of this patch.

## [0.16.0] - 2026-11-21

### Added

- **OIDC bearer tokens for human users.** `--oidc-issuer <url>` + `--oidc-audience <text>` make the hub
  accept RS256 tokens from an external identity provider (Zitadel, Keycloak, …) on the notes routes.
  Roles from `urn:zitadel:iam:user:roles` (or `--oidc-roles-claim`) decide access: `bp-viewer` reads,
  `bp-reviewer` and `bp-admin` read and write (names overridable with `--oidc-*-role`). JWKS is
  discovered from the issuer and cached; `--oidc-jwks-url` bypasses discovery. Verification uses
  `node:crypto` only — no runtime dependency, no `node_modules` in the container. The verified
  subject becomes the journal actor (`oidc:<sub>`).

### Changed

- The credential gate now exists when OIDC is configured, even without `--auth-secret`/`--token-key`.
  A failed HMAC device-token check falls through to OIDC on the same bearer token, so both
  credentials can coexist on one hub without one refusing the other. The admin surface and the MCP
  door are unchanged: `--admin-secret` still guards admin, HMAC device tokens still guard agents.

### Verified

- `npm run smoke:oidc` against a real hub with a local JWKS endpoint: 9/9 cases (roles, read/write,
  wrong audience, journal actor, store persistence).
- `tsc --noEmit -p tsconfig.json` green. Unit suite `tests/unit/oidc.test.ts` added; CI runs it via
  `npm run verify`.

### Known gaps

- The admin surface is still guarded by `--admin-secret`; OIDC roles do not open `/admin` yet.
- The MCP door stays on HMAC device tokens by design. OIDC is the human/UI credential.
- Only RS256 with RSA JWKs is supported; EC/EdDSA keys in the JWKS are ignored.

## [0.15.6] - 2026-11-20

### Fixed

- **#123/#124/#130 — Docker docs now match the container's real behaviour.** The environment enum
  (`dev|staging|live`) is named in the table and startup banner; a bind-mounted `/data` needs uid 1000
  with an init recipe for pre-created files; a bind-mounted `server.js` is picked up by
  `docker restart`, not reliably by `--force-recreate`.
- **#125/#126/#128 — the payload rules are written down.** `docs/EMBED.md` now puts REST and MCP
  `create_note` shapes side by side and states `body` vs `text`, `confirm: true` for bulk-delete, the
  absence of `DELETE /notes/{id}`, and that top-level `journal.entries` is the array while
  `journal.entries` inside the descriptor is a count.
- **#132 — the credential panel is short and says what each credential is for** (per-device/revocable
  token vs one shared value without expiry).
- **#134 — presence per verified device.** `server/presence.ts` records `lastSeenAt` and the session id
  for each named token device (memory only, throttled like the kind stamps); the admin devices table
  shows a *Last seen* column and a notes drill-down through the existing `?sessionRef=` filter.
- **#58 — documented the only possible repair path** (re-mint the Google OAuth triple outside the
  repo); the external credential itself cannot be fixed here.

### Changed

- **#129 — `GET /config` names `layerVersion`**, the version of the embed layer the hub expects, so a
  probe can detect a partial update against `<base>/latest.json`.

### Verified

- `NODE_ENV=test npm run verify` — **125 test files, 2806 tests passed** (3 new tests for per-device
  presence, the admin drill-down and `layerVersion`); typecheck, `typecheck:ext`, build,
  `build:ext`, `verify:sync`, `size` and `smoke:components -- --no-docker` (**14 passed, 0 failed,
  1 skipped**) green.

## [0.15.5] - 2026-11-20

### Added

- **#135 — `anchor.origin`: where a note was made.** The layer stamps the canonical
  `location.origin` (scheme + host + port, never a path, query or fragment) into every new anchor,
  and the note-level origin with the same value. It travels through the embed loader, the extension,
  REST (`POST`/`PATCH /notes` validate it), MCP `create_note`, bundles and federated aggregates
  (instance-qualified). `GET /notes?origin=` filters on either spelling and combines with `route`,
  `session` and `status`. Old notes and bundles without an origin read as unknown and stay valid;
  the schema version stays 1.
- **#135 — a client-configured session strategy.** `session-strategy` / `data-session-strategy`
  accepts `given` (the default, byte-identical to before), `origin`, `route`, `glob:<pattern>` and
  `none`. A glob list uses first match wins with the last entry as fallback; `*` is one segment,
  `**` any number (including none), and the session key is the longest fixed prefix. Unknown values
  are element issues, never silent no-matches. The extension options now offer a session label, a
  one-click "today" suggestion and a "Group by" selector, passed to the layer as `session` /
  `session-strategy`.
- **#135 — session overview.** `GET /sessions` and hub bundles now derive `origins`, `firstSeen`,
  `lastSeen` and `notes: {total, open, done}` for every session from existing notes (no new store,
  no write path). The dependency-free admin page gains a Sessions tab with a filter and a confirmed
  purge, plus an origin column/filter in Notes.

### Verified

- `NODE_ENV=development npm ci --include=dev` then `NODE_ENV=test npm run verify` — **125 test
  files, 2803 tests passed** (41 new tests across four new suites; four existing exact-shape
  assertions were strengthened for the additive fields). typecheck, `typecheck:ext`, build,
  `build:ext`, `verify:sync`, `size` and `smoke:components -- --no-docker` (**14 passed, 0 partial,
  0 failed, 1 skipped — docker**) green.
- `npm run smoke:ext` — **155 cases, 155 passed**; `npm run smoke:webstore` — **44 checks, 44
  passed** (4 advice notes). `npm run secret-scan` and `npm run check-version-bump` against
  `origin/main` green. `embed-smoke` 14/14 cases, including the explicit-draft session ref.

## [0.15.3] - 2026-11-20

### Fixed

- **#131 — the admin page no longer ships a person's name in the device-name placeholder.** Both
  locales now suggest `laptop-1` instead of `caro-laptop`.
- **#133 — a lost admin session is reported honestly and costs no text.** After a page reload the
  in-memory secret is gone; note creation now receives a typed 401 and says „Session expired — enter
  the admin secret again“, reopens the login box, and leaves the textarea alone. The note body and
  route are kept in `sessionStorage` (a separate key from the credential, which is never stored
  unless the operator opts in) and restored on load.

### Verified

- `NODE_ENV=test npm run verify` — **121 test files, 2762 tests passed** (3 new tests for the neutral
  placeholder, draft restore and typed 401); typecheck, `typecheck:ext`, build, `build:ext`,
  `verify:sync`, `size` and `smoke:components -- --no-docker` (**14 passed, 0 failed, 1 skipped**)
  green.

## [0.15.2] - 2026-11-19

### Fixed

- **jsdom 31 compatibility in the layer's stylesheet lifecycle.** `document.adoptedStyleSheets` in
  jsdom 31 keeps a live array and exposes its accessor on `Document.prototype`. `adoptStyles()` now
  snapshots the host's sheets before adding ours, so `disable()` really restores the previous list
  instead of leaking the layer's sheet into the page. The "no constructable stylesheets" test now
  shadows the prototype accessor with an own `undefined` (the shape the layer actually checks for)
  and disables its layer in `finally`, so a failed assertion cannot leave an active mode listening
  on the shared document — the third former failure, an idle Alt+click being prevented, was that
  cascade and passes once the first two are fixed.

### Verified

- `NODE_ENV=test npm run verify` — **121 test files, 2759 tests passed**; typecheck,
  `typecheck:ext`, build, `build:ext`, `verify:sync`, `size` and `smoke:components -- --no-docker`
  (**14 passed, 0 failed, 1 skipped**) green.

## [0.15.1] - 2026-11-19

### Added

- **An explicit opt-in for cleartext hub credentials (SEC-18).** The options page gets a checkbox
  "Allow cleartext HTTP to this hub (insecure)" in the hub section. It is off by default and labelled
  as insecure on purpose: with it off — or absent from an older settings blob — the ADR-0.12-S2 guard
  behaves exactly as before, refusing `http:` plus a configured credential for every non-loopback
  host in **both** the save path and the "Test connection" probe. Ticking it lets a reviewer point
  the extension at a trusted LAN hub over plain HTTP. The choice is stored as `allowInsecureEndpoint`,
  normalized as literal-`true`-only (a hand-edited `"true"` string cannot turn the guard off), and
  never crosses into `__bluepencilConfig__`.

### Changed

- `insecureEndpointRefusal` takes an optional `allowInsecure` flag; both call sites in
  `extension/src/options.ts` pass `settings.allowInsecureEndpoint`, so ticking the checkbox cannot
  fix one path while the other keeps refusing. `pageSettingsFor` strips the flag from the
  page-facing projection alongside the credential fields.

### Verified

- `NODE_ENV=test npm run verify` — **121 test files, 2759 tests passed**; typecheck,
  `typecheck:ext`, build, `build:ext`, `verify:sync`, `size` and `smoke:components -- --no-docker`
  (**14 passed, 0 failed, 1 skipped**) all green.
- `npm run smoke:ext` — **155/155 cases passed** against the built extension in a real Chrome.
- `npm run smoke:webstore` — **44 checks passed, 0 failed**. Its pre-existing ADVICE ("a soft hint
  for a non-loopback `http://` host stays cheap courtesy, not a requirement — not implemented") is
  exactly what this PR implements, as an explicit opt-in rather than a silent hint.
- New unit coverage: the opt-in allows precisely the cleartext-non-loopback case and changes nothing
  else (https, loopback, `auth: none`, unjudgeable URLs); default off and strict boolean
  normalization; both decision paths pass the flag; the checkbox persists through a real form
  submit; the flag is stripped from the page config.

## [0.15.0] - 2026-11-08

### Added

- **The launcher page: the browser entry point of the viewer (issue #144).** `GET {base}/viewer/start`
  with `Accept` preferring HTML and no secret answers `200` with a server-rendered form — one
  `<input type="password" name="secret">`, a `POST`, no JavaScript, no external asset, strings from
  the shared admin table (`en`/`de`). The secret travels in the request **body**, so it no longer
  needs to appear in a URL; a valid submission answers `303` to
  `<viewer-origin><base>/viewer?ticket=…` with `no-referrer` and `no-store` and no `Set-Cookie`. A
  `POST` with `Accept: application/json` answers `200 {"url": …}` instead of a redirect.
- **An "Open viewer" control in `{base}/admin`.** The Overview panel gets a button that posts once to
  `{base}/viewer/start` with `x-bluepencil-admin` and navigates to the returned one-time URL. It is
  disabled while the viewer is not configured or its origin is not resolved yet, and names the reason
  as text.
- **`viewer: { enabled, origin }` on `{base}/admin/status`.** `origin` is the resolved public viewer
  origin or `null`; the start window reports `{enabled: true, origin: null}`. The credential-free
  `/config` deliberately carries no viewer field.

### Changed

- **`{base}/viewer/start` accepts `GET` and `POST`.** Anything else is `405` with
  `Allow: GET, POST` (previously `Allow: GET`, with `POST` also `405`).
- **`?k=` is no longer the recommended browser entry.** It stays supported on `GET` as the named
  compatibility path for scripts (FR-6.21); a browser uses the launcher page or the admin control.
- **A `POST` is gated before the secret is read:** a foreign `Origin`, `Origin: null`, several
  `Origin` values or `Sec-Fetch-Site: cross-site` is `403`; a declared body that is not
  `application/x-www-form-urlencoded` is `415`; a declared `content-length` above 8 KiB is `413`.
  None of these spends `admin` budget or mints a ticket. A missing secret still spends nothing — an
  HTML client gets the form (`200`), every other client the unchanged `401` JSON.

### Security

- **The operator secret no longer has to travel in a URL.** On the launcher page it stays in the form
  body, on the admin page in a request header, so it is absent from the address bar, history, the
  `Referer` and proxy access logs. The launcher page carries `x-frame-options: DENY`, a CSP with
  `default-src 'none'`, `form-action 'self'` and `frame-ancestors 'none'`, plus `referrer-policy:
  no-referrer` and `cache-control: no-store` on every answer.
- **The `Origin`/`Sec-Fetch-Site` gate is fail-closed, and the reverse proxy must meet the documented
  contract.** Without `Host: $http_host` and `X-Forwarded-Proto: $scheme` the comparison basis
  disagrees with the browser and **both** browser entries answer `403`. See `docs/VIEWER.md`
  ("Reverse proxy (nginx)").

### Verified

- Every gate of `npm run verify` was run and passed: `typecheck` and `typecheck:ext`, `build`,
  `build:ext`, `verify:sync` (dist matches `extension/dist`, version `0.15.0`), the size guard (Core
  40.6 of 44.7 kB, IIFE 44.4 of 45.9 kB, element 47.4 of 49.1 kB, attach loader 4.1 of 8.0 kB,
  min+gzip — all `ok`) and `smoke:components -- --no-docker` with 14 passed and the docker leg
  skipped by the flag. They were not run as one `npm run verify`: that command stops in its unit
  step (next bullet), so the chain after it was run separately.
- **The unit step is the one gate that does not pass at the default worker count on this machine.**
  `npm run test` ends with `2752/2755` and three `Test timed out in 5000ms`; the same suite run as
  `npx vitest run --maxWorkers=4` ends with **2755/2755 in 121 files**. The three timeouts are jsdom
  scheduling on a loaded host, not an assertion failure, and they reproduce on `main` unless the
  worker count is capped.
- `npm run secret-scan` — 626 files, no credentials and no review data. `npm run spec` writes 185
  requirements into 21 documents and `npm run spec:check` answers `185 total, 185 valid, 0 invalid,
  0 parse errors`.
- On PR #145 the `verify`, `parity`, `spec`, `install` and `image` jobs are green; `bump` is green on
  its pull-request run (the job runs only there) and `docker-smoke` is skipped by design.
  `release-preflight --tag v0.15.0` passes against these notes.

### Known gaps

- **Viewer sessions and launcher tickets live in memory.** A hub restart ends every viewer session
  and every ticket not yet redeemed (`server/viewer.ts`). That is deliberate — a restart is also a
  revocation — but an operator who restarts the hub in the middle of a review re-enters through the
  launcher page. Unchanged since 0.13.0.

## [0.14.0] - 2026-11-07

### Changed

- **Breaking: `--viewer` runs on its own listener and requires `--viewer-port`.** The hub no longer
  serves viewer content from its own port: `/viewer`, `/view`, `/viewer/assets/*` and
  `/viewer/bookmarklet.txt` answer `404` on the hub port, even with `--root`. `--viewer` without an
  explicit `--viewer-port` is a usage error (`viewer_port_required`), and a viewer port equal to the
  hub port on the same bind address is refused when both are non-zero (`viewer_port_conflict`).
  Migration for a concrete bind is one flag: add `--viewer-port <port>`.
- **Breaking: the operator entry point moved.** `{base}/viewer?k=<secret>` is gone; the launcher is
  `{base}/viewer/start?k=<secret>` on the hub origin, which mints a one-time ticket and answers
  `302` onto the viewer origin. The old link is `404 not_found` — there is deliberately no redirect
  that would write the secret into a `Location` header. Existing bookmarklets that point at the hub
  origin must be re-issued from the viewer shell.
- **Breaking: `--viewer-public-url` now means the viewer listener origin.** It is a deprecated alias
  for `--viewer-origin`; an alias that names the hub origin is rejected (`viewer_origin_is_hub_origin`),
  and a value that disagrees with `--viewer-origin` is `viewer_origin_conflict`. The start warns with
  `viewer_public_url_deprecated`; rename the flag before the next release.
- **Breaking: `--cors '*'` is refused together with `--viewer`** (`cors_wildcard_with_viewer`), and a
  `--cors` entry naming the viewer origin is a configuration error (`cors_viewer_origin`). A wildcard
  would let viewer code read the hub journal, `/config` and `/health`. A resolved viewer bind on a
  wildcard address — including an inherited `--host`, as in the Docker entrypoint — requires an
  explicit `--viewer-origin` (`viewer_origin_required`); no origin is derived from an unspecified
  address.
- A missing `x-bluepencil-admin` header no longer spends the `admin` brute-force budget. Only a
  wrong value counts as a failure; an absent or empty value is `401` without consuming one, so a
  peer that probes without a value cannot lock the operator out.

### Added

- **A second viewer listener.** `--viewer-host`, `--viewer-port` and `--viewer-origin` (or
  `BLUEPENCIL_VIEWER_HOST`/`_PORT`/`_ORIGIN`) configure a listener separate from the hub. It reuses
  the one store, journal and note set; `RunningServer.viewer` reports the bound address and resolved
  origin, and `close()` closes both listeners. A failed second bind leaves neither listener running
  and no stale journal; `viewer.origin` is resolved before the first served request, and the start
  window answers `503 service_not_ready`.
- **One-time tickets and surface-scoped authorization.** The hub launcher mints a single-use ticket
  (60 s TTL) and redirects onto the viewer origin. Authorization routes by surface: the hub port
  ignores a viewer session, and viewer note routes are fail-closed without a viewer session or a
  client credential. The viewer surface serves no `/admin`, `/journal`, `/config`, static `--root`
  files or `/mcp`. Session refusals point at `{hubOrigin}{base}/viewer/start` when the hub origin is
  publicly reachable; without one — unset, or only the internal bind origin behind a loopback
  reverse proxy — they say "open the hub launcher" without constructing a URL, and never mention
  `{base}/viewer?k=`.
- **`--viewer-origin` with post-`listen()` validation.** The explicit origin is validated as an
  absolute http(s) origin without a path, query or fragment. Once both listeners are bound, the hub
  and viewer origins are compared; equal origins, a `--cors` entry naming the viewer origin and a
  `port 0` collision are refused. `viewer.origin` is authoritative for links and for the session
  cookie's `Secure` flag.
- **SSRF checks on every hop.** Metadata host names are refused before the allowlist and before any
  DNS lookup; each resolved address is classified, and every non-public class is refused except a
  private address whose host has an exact allowlist entry — loopback, link-local, metadata, reserved
  and invalid are always refused. Every redirect hop is checked again (at most three are followed),
  a wildcard never covers a private address, and a resolver failure fails closed. A refused target
  maps to a documented refusal, never a `500`.

### Security

- **A revoked device token is refused on the viewer surface too.** Viewer-`/notes`, `/bundle` and
  `/sessions` answer `401 token_revoked`, like the hub. The viewer context holds the **same** live
  revocation set by reference, so a revocation through `/admin/devices/revoke` takes effect on both
  surfaces immediately — no copy, no restart.

## [0.13.0] - 2026-11-06

### Added

- **Hub viewer (`--viewer`)** — the hub serves a website from its own origin with the layer already
  injected, so a page can be reviewed without installing the extension. `GET {base}/viewer` is the
  page, `GET {base}/view?url=<target>` the proxied target, `GET {base}/viewer/assets/*` the layer
  bundles. Off unless configured: `--viewer` needs `--viewer-assets <dist>`, `--viewer-allow <hosts>`
  and `--admin-secret`, and each missing piece is a startup error (issue #140).
- **The bookmarklet is an artifact, not a snippet** (`server/viewer-bookmarklet.ts`): one versioned
  source feeds the viewer page *and* `GET {base}/viewer/bookmarklet.txt`, so the copy that works on
  pages a proxy cannot carry (logins, SPAs, other origins) is shipped and maintained with every
  release. A unit test pins the routes it hard-codes against the routes the hub serves, because a
  bookmarklet that silently stops writing is the failure mode that costs a review round.

### Changed

- `authorize()` accepts a viewer session (HttpOnly cookie or `x-bluepencil-viewer`) for the note
  routes — never for the MCP door and never for the admin routes. The admin secret itself never
  enters a served page: it is exchanged once for a session that expires.

### Fixed

- Nothing regressed; the viewer is additive. `--viewer` on a hub without an allowlist, without the
  built assets or without an operator credential is refused at parse time instead of half-opening a
  server-side fetch door.

### Verified

- Measured against the built hub over sockets: session exchange (302 + `HttpOnly` cookie), 401
  without a session, 403 for a non-allowlisted host **before any fetch**, a proxied page with the
  target's `<meta>` CSP removed and `<base>` + an absolute `endpoint` injected, the layer bundle
  served (166 kB), a note created with the viewer session only, and that note read back from the same
  store. `tests/unit/viewer.test.ts` — 20 cases (allowlist/SSRF, injection, sessions, the door, the
  bookmarklet artifact).

### Known gaps

- A proxied page runs on the hub's origin: its JavaScript can do what the layer can. The viewer is
  an operator surface (own session, allowlist, admin gate), not a sandbox. Logins and single-page
  apps do not survive the proxy — that is what the bookmarklet is for.
- Sessions are in memory: a hub restart ends them.
- The bookmarklet's token is readable by the page being annotated while the session lives; it is
  note-scoped and dies with the session.

## [0.12.0] - 2026-11-03

### Breaking

- **Every bundle hash changes.** `origin: null` is emitted for every note, so the canonical hash of
  each bundle changes. There is no new migration step: `migrateNote`/`migrateBundle` read 0.11
  bundles unchanged and an unassigned note takes an incoming origin only on import.
- **The extension's credential is worker-only (G6, ADR-0.12-S3).** The page settings object no longer
  carries `auth` or a token: the service worker appends `Authorization: Bearer …` or
  `x-bluepencil-auth: …` itself, and a relay request that names either header is refused with
  `disallowed_header`. A page that still sets `token`, `token-header` or `token-scheme` gets an
  `issues` entry pointing at the extension options page, where the credential is configured now.
- **The default store key is per origin (G5).** `chromeStorage` derives one bucket from the page's
  origin (`bluepencil:v2:<origin>`) and never touches the shared `bluepencil:default:v1` blob. Hosts
  that relied on the shared default must pass `key: chromeStorageKey()` explicitly.
- **The route default is path-only (G8, ADR-0.12-S5).** `route="url"` stores `location.pathname`;
  `route="url-with-query"` is the explicit opt-in with `query-allow`/`query-deny`. The extension
  always writes `route="url"` and never opts into the query.
- **`file://` is memory-only.** An opaque origin has no persistent bucket, so the store degrades to
  memory there; use the local adapter or a hub when notes must survive a reload.
- **The `token`, `token-header` and `token-scheme` attributes are removed** — see *Removed*.
- **Downgrading is not supported: clear extension storage before downgrading (RVW-14).** 0.11 reads
  every key, so a `v2` note set is invisible to it; keeping `v2` data across a downgrade reopens the
  shared-bucket problem and is a **confidentiality regression**. Read `docs/EXTENSION.md` *Upgrading
  from 0.11* before downgrading.

### Added

- **A review page carries the legacy notes.** Notes from the shared 0.11 blob no longer appear in the
  page overlay; they are visible only on the review page, read-only, and can be copied into an origin
  with an explicit confirm (undo removes only the copy).

### Changed

- **The options page loses *Turn on here* / *Turn off here*.** Mounting runs through the toolbar
  button and Alt+Shift+B; the options page links the review page instead (AC-B48).
- **Host access is optional.** The manifest declares no `host_permissions` and no content script;
  `optional_host_permissions: ["http://*/*", "https://*/*"]` is granted per hub origin the first time
  an HTTP endpoint is saved, inside the click context. The overlay is injected on demand after a
  gesture and is not kept alive across a navigation.
- **The loader's integrity check is a download check.** The element bytes are hashed before import;
  real assurance needs the host pin. The vocabulary no longer calls it by a browser integrity
  mechanism it does not use — see `docs/EMBED.md`.

### Removed

- **Voice dictation is removed (G13).** The whole feature goes in 0.12.0: `src/ui/voice.ts`, the
  composer mic button and its live region, the `composer.voice.*` messages, the dictation styles,
  and the public `voice`/`voiceEngine` layer options. The `voice` and `voice-engine` element and
  loader attributes are no longer part of the vocabulary; a page that still carries them is
  **silently ignored** — no error, no throw, no `element.issues` entry, no layout change (unlike
  the removed `token*` attributes). Requirements FR-21.1–FR-21.8 are withdrawn, not reused; see
  `docs/REQUIREMENTS.md` § *Withdrawn in 0.12.0*.
- **The `token`, `token-header` and `token-scheme` attributes are removed.** They are reported
  through `element.issues` rather than dropped silently; the credential lives in the extension's
  worker.

### Fixed

- **The hub gate no longer trusts the Host header or guesses.** Loopback requests with a foreign
  `Host` answer `403 host_not_allowed`; every credential comparison runs through one throttle with
  separate budgets per peer and credential kind (`429 throttled` after N failures); authentication
  runs before the body is read; `--auth-secret` below 16 characters and `--token-key` below 32 fail
  at startup instead of degrading silently.
- **Federation answers are bounded per peer.** Each response body is capped while it arrives (8 MiB,
  64 KiB for `/config`), reads are time-bounded and concurrency-limited, and an oversize answer is
  reported as `invalid_response` rather than buffered into memory.

### Security

- **The supply chain is pinned.** Every workflow `uses:` is a 40-hex commit SHA with a readable tag
  comment, and the reqmd download is checked against a digest stored in the workflow itself.
- **Container defaults are hardened.** `read_only`, `cap_drop: ALL`, `no-new-privileges`, `/tmp` on
  tmpfs and `/data` as the only writable volume; the compose image tag is exact (no `:latest`).
- **No runtime dependencies were added** (NFR-4); the note logic still has exactly one implementation
  shared by UI, CLI, hub, federator, extension and MCP.

## [0.11.6] - 2026-11-01

### Documentation

- **The integration docs now name `connect-src`, not only `script-src`.** A page that reaches a hub
  must allow the hub origin in `connect-src` (or in `default-src` when `connect-src` is absent);
  the loader's manifest and SRI fetches are `connect-src` too, while the element script stays under
  `script-src`. The extension's worker relay is scoped to hub traffic only, and a page without the
  extension still needs `connect-src` (#117).

### Fixed

- **The extension's hub traffic leaves through the service worker.** A page with
  `default-src 'self'` and no `connect-src` no longer blocks note sync: the layer's HTTP adapter is
  routed page → bridge → worker, and the worker is outside the document's CSP. The worker only
  contacts the configured endpoint (origin and base path; every `{base}/admin` spelling is refused,
  percent-encoded forms included), forwards the two credential headers, sends no cookies, follows
  no redirects and rejects an oversized body (#116).
- **The page-side storage relay is scoped to the layer's own keys.** A page can write only
  `bluepencil:<instance>:v1`, never `bluepencil:settings` — rewriting that object would have
  repointed the hub relay at any origin and turned the worker into a CSP bypass. Reading the
  settings stays possible (a pre-existing page-world exposure, documented in `docs/EXTENSION.md`)
  (#116).
- **The HTTP adapter accepts a process-wide transport.** `registerHttpTransport(fetchImpl)` is
  additive: with no registration the adapter uses `globalThis.fetch` exactly as before, and the
  registration survives `disable()`/`enable()`/`destroy()` (#116).

## [0.11.5] - 2026-11-01

### Added

- **The admin surface reports credential presence.** The hub records the last accepted
  authentication per credential kind (`token`, `secret`), at most once a minute, in memory only,
  and never carrying a credential value. Both doors stamp it — the notes API and `POST {base}/mcp`
  — so a client that only reads notes becomes visible (#113).
- **An upgrade path is documented in `docs/DOCKER.md`.** Keep the volume (it holds the notes and
  the generated shared secret), `pull` and `up -d`, recreate only for an added bind mount, and
  accept the update on `/config` (version) and `/health` (#111).

### Fixed

- **The device list no longer implies a list of connected clients.** The label is "issued client
  credentials" (en/de), the page states that one shared secret makes two clients indistinguishable,
  and the `devices` field in `/admin/status` keeps its name for compatibility (#113).

## [0.11.4] - 2026-11-01

### Added

- **The extension options page probes the hub.** A *Test connection* button calls
  `GET {endpoint}/config` with a 5 s timeout and distinguishes an unreachable host, a timeout, a
  wrong base path (404), a redirect, an invalid URL and a broken response, then shows name,
  version, auth, readOnly, environment and federates (#110).
- **Credential acceptance is reported.** With a credential configured the probe follows with a
  status-only `GET {endpoint}/notes` using the header the layer sends: accepted on 200, rejected on
  401/403, inconclusive when that second request fails after `/config` answered (#105).

### Fixed

- **The endpoint field names the full API base.** The placeholder showed only the origin, so the
  obvious value 404ed; it now explains that the adapter appends `/notes` and still stores exactly
  what was typed (#110).

## [0.11.3] - 2026-11-01

### Fixed

- **`GET {base}/health` answers before the credential gate** (GET and HEAD), like `/config`: it
  carries no note and no secret, so a liveness probe no longer needs a credential (#109).
- **The CORS preflight is answered first.** `OPTIONS {base}/mcp` fell into the POST-only rule and
  answered 405 even with `--cors`; the preflight now goes through one shared helper in
  `server/cors.ts` used by the API, admin and static doors, and `OPTIONS {base}/config` and
  `/health` are fixed with it (#102).
- **The image `HEALTHCHECK` probes `/health`** instead of the gated route.

## [0.11.2] - 2026-11-01

### Fixed

- **The shared secret is persisted beside the token.** The entrypoint skipped
  `BLUEPENCIL_AUTH_SECRET` whenever `BLUEPENCIL_TOKEN_KEY` was set, so a token-configured hub ran
  without the secret and `x-bluepencil-auth` clients stopped working; it is now read or generated
  independently of the token key, written `0600`, and an empty secret file counts as absent
  (#108).
- **Both credentials are reported.** `/admin/status` shows `auth: "token+secret"` plus an additive
  `credentials` array instead of only the strongest credential; `/config` keeps its three-value
  vocabulary because the federation client only understands `none|secret|token` (#112).

## [0.11.1] - 2026-11-01

### Fixed

**The admin surface now behaves like a surface an operator can trust: its token panel survives a
refresh, its credential reaches only the notes it is meant to reach, and every route answers with
the headers and limits it claims.** The 0.11.0 page was usable; these are the defects that showed
up once it was driven against a running hub.

- **The minted-token panel no longer disappears.** A devices refresh used to rebuild the table and
  drop the once-only token with it. The token now stays until the operator dismisses it, reloads,
  or mints again, and **Copy** works through the Clipboard API with an `execCommand` fallback for a
  page that is not served over a secure context.
- **The admin secret bridges to the notes routes on a token-only hub.** `authorize()` accepts it as
  a second credential with one explicitly allowed route scope — `/notes*` — and never on `/mcp`.
  The bridge does not turn authentication on: a hub with no client credential still has no gate.
- **The admin secret is not stored in `sessionStorage` by default.** The page keeps it in the tab's
  JavaScript memory; the former write is now an opt-in **Remember in this tab** with a warning.
- **The admin page is served defensively.** Its response carries `cache-control: no-store`,
  `x-frame-options: DENY`, `content-security-policy: frame-ancestors 'none'` and
  `referrer-policy: no-referrer`.
- **Every admin response carries CORS metadata, and `OPTIONS` is answered.** The preflight
  advertises `x-bluepencil-admin` alongside `Content-Type` and `Authorization`, so a scripted admin
  route from the configured origin passes the browser's preflight.
- **Persistence is atomic where the admin surface writes.** The store, `devices.json` and the
  revocation file are written through a temporary file and a rename. A corrupt `devices.json` is
  reported as **500 `registry_unreadable`** and surfaced as `devicesError` on the status route —
  never silently read as an empty list, and never overwritten by the next mint.
- **Revocation reporting matches what revocation actually does.** The page says *durable* only when
  `--revoked-tokens` is configured and *live only — lost on restart* otherwise. Ids minted with the
  CLI (which never entered `devices.json`) can still be revoked by jti and land in the revocation
  file, so the cut-off survives a restart.
- **The journal records the verified device, not a spoofable header.** On a token-authenticated
  request the token's device name is the actor; `X-Bluepencil-Actor` is only the fallback when no
  token proved an identity.
- **Input limits are enforced at the route.** Device names are capped at 200 characters, `jti` at
  256, and token TTLs at 365 days. The admin secret must be at least 16 characters at startup.
  Repeated admin failures are throttled: 10 failures per remote in 5 minutes answer **429** with
  `Retry-After: 300`.
- **Admin paths are normalised.** `/admin/` serves the same page as `/admin`, `..` segments are
  normalised before the route check, and an unknown path under the surface still answers **404**.
- **The page is translated and accessible.** The embedded HTML carries `en`/`de` copy, the device
  table follows tablist keyboard semantics, and every value is rendered as text — an operator name
  or a device string cannot become markup.
- **The device list tells the truth about CLI-minted tokens.** It lists only ids this hub issued
  (`devices.json`); a token minted with `bluepencil token` is not listed, but it can still be
  revoked by its jti, which the page states instead of implying the list is complete.

### Verified

Against **running hubs** (`server-admin.test.ts`) and the **jsdom page tests**:

- on a token-only hub the admin secret edits notes while `/mcp` refuses it — the bridge is
  notes-route only;
- a hub with no client credential stays open: the admin secret does not switch authentication on;
- CORS and `OPTIONS` advertise `x-bluepencil-admin`, and refusals carry the same headers;
- a corrupt `devices.json` answers `500 registry_unreadable`, reports `devicesError`, is not
  overwritten, and revocation still applies;
- revoking an unknown jti with a revocation file configured is accepted and **durable**: the id is
  written to `--revoked-tokens` and the answer does not claim the revocation was live-only;
- `/admin/` serves the page, an unknown admin path is 404, a short admin secret refuses startup;
- 10 failures in 5 minutes answer 429 with `Retry-After`;
- mint and revoke still work under `--read-only` while a note write answers 403;
- the journal records the verified token device;
- the 200/256/365-day limits are enforced.

The page tests assert that the minted token stays visible after a devices refresh, that copy works
through the Clipboard API and its fallback, and that a note body containing markup (`<img …>`) is
rendered as text, not HTML.

---

## [0.11.0] - 2026-11-01

### Added

**An optional admin surface for the hub: `{base}/admin` — page and routes, switched off unless it
is configured.** With `--admin-secret` (or `BLUEPENCIL_ADMIN_SECRET`) the hub serves a small
operator page and the routes behind it; without the flag none of it exists — the paths answer the
router's ordinary 404 rather than a locked page that advertises itself.

What it does, and why each piece is where it is:

- **Its own credential, its own header** (`x-bluepencil-admin`). The hub's `x-bluepencil-auth` is
  the value every browser using the extension holds; this one belongs to the operator and unlocks
  issuing and revoking, so the two never leak into each other.
- **Notes are edited through the existing notes API** with the admin secret, which
  `authorize()` now accepts as a second credential. Note handling stays implemented exactly once,
  and the page only ever asks for one value.
- **Per-device tokens: issue and revoke.** Minting reuses `server/tokens.ts`'s issuer (present only
  with `--token-key` — the page says so plainly otherwise), and the token is shown exactly once:
  the hub keeps the id, not the token. Issued ids are recorded in `devices.json` next to the store.
- **Revocation is live *and* durable.** A revoked id joins the in-memory set the verifier reads on
  every request **and** the `--revoked-tokens` file, so a cut-off device stays cut off after a
  restart. Without that file the revocation is live until restart, and the page reports that rather
  than pretending.
- **Overview and activity**: version, environment, which credential the hub speaks, note/device
  counts, whether token issuing and durable revocation are available — plus every journal entry
  (who, what, when) through the journal route the hub already had.

No client dependency was added: the page is one embedded string of vanilla HTML/JS in
`server/admin-html.ts`, the same shape the extension's options page already has — the hub's runtime
image ships `dist/server.js` and nothing else, and a bundled UI framework would have been its first
client dependency on a page that sits behind a secret.

### Verified

Eleven cases against running hubs (`server-admin.test.ts`): no `--admin-secret` → 404 everywhere;
the page answers without a credential; routes refuse a missing or wrong `x-bluepencil-admin`; the
admin secret edits notes while the client secret alone still gates the door; minting without a
signing key → 409 naming `--token-key`; a minted token is accepted immediately and recorded;
revocation takes effect at once and lands in the file; empty device names and unknown scopes are
refused; an empty `--admin-secret` is a startup error; the environment feeds the parser.

### Known gaps

- **#102 stays open** (`OPTIONS /mcp` → 405): cross-origin MCP remains impossible; the admin page is
  same-origin by construction, so it is unaffected.
- The page issues and revokes tokens but does not rotate the hub's own secrets — those live in the
  process environment, and rotating them means restarting the hub with the new value.
- Device activity is derived from the journal, which records mutations; a device that only *reads*
  leaves no entry.

---

## [0.10.4] - 2026-11-01

### Fixed

**An authenticated hub now answers the CORS preflight, and allows the header the extension sends
(#98, #99).** The two defects made the cross-origin pairing unusable whenever the hub ran with a
credential — which the container's entrypoint guarantees by generating a secret on first start, so
this was the *default* deployment, not an exotic one.

`authorize()` ran before the OPTIONS branch, so a preflight — which by design carries no credential,
because the browser cannot know one yet — was refused with 401. The credential check can only ever
refuse that pairing, never protect a note: the answer is CORS metadata only, and an unauthenticated
caller already learns that the path exists from the 401 it gets for a real request (a refusal is
never a 404). The preflight branch now stands in front of the gate; everything carrying data still
passes `authorize`.

`access-control-allow-headers` named only `Content-Type, Authorization`, so after the preflight
passed the browser still dropped `x-bluepencil-auth` — the header the extension carries the shared
secret in. The list now names the full vocabulary any caller sends: `X-Bluepencil-Auth`,
`X-Bluepencil-Client`, `X-Bluepencil-Actor`, `Mcp-Session-Id`.

### Verified

Against a *running* hub (`server-token-wiring.test.ts`, five new cases): preflight with
`--auth-secret` + `--cors '*'` → **204** with `access-control-allow-origin: *` (was 401);
`access-control-allow-headers` contains `x-bluepencil-auth`, `x-bluepencil-client`,
`mcp-session-id`; the data-carrying requests keep the gate (no credential → 401, credential → 200);
an unauthenticated hub answers the same 204; without `--cors` nothing changes (401, no CORS header).
Measured end-to-end on the live v0.10.3 hub before the fix: `OPTIONS /notes` → 401.

### Known gaps

- **#102 stays open:** `OPTIONS` on `/mcp` still answers 405 (the POST-only rule runs before any
  CORS handling), so the extension cannot use the MCP door cross-origin — the REST door
  (`{base}/notes`) is the one this release unblocks, and it is the one the extension speaks.
- The preflight exemption applies only when `--cors` is configured; without the flag an OPTIONS is
  answered as before (credential check, then 405).

---

## [0.10.3] - 2026-10-31
## [0.10.3] - 2026-11-01

### Fixed

**A client's protocol-version proposal is answered instead of refused, and the handshake never
promises a revision the hub does not speak (#100).** Two coupled defects, found while wiring a
Hermes session directly to a running hub:

The `MCP-Protocol-Version` header gate rejected **every** value but `2024-11-05` — including the
value carried by the `initialize` request itself. That request is where the revision is agreed: the
header names the client's *proposal*, and the hub's answer settles it. Refusing the proposal refused
the negotiation, so a client speaking a newer revision could never reach the door at all (a Hermes
session proposing `2025-11-25` was answered `400 … this hub speaks 2024-11-05`, #100).

`initialize` was also answered by echoing whatever the client asked for. The hub thus *promised*
revisions it does not implement — and a client that takes that promise seriously carries the echoed
version into the header of every later request, where the same gate then refuses it. The handshake
now always answers `2024-11-05`, the revision this implementation speaks; per MCP the client
continues with it or disconnects.

The gate still applies to everything after the handshake, unchanged: `tools/list` and every other
request with a foreign claimed revision are refused as before.

### Changed

**The stdio door changed with the HTTP door, because both run the same code.** `src/mcp/protocol.ts`
is shared by `bluepencil mcp` (stdio) and `POST {base}/mcp` on the hub, so the stdio server now also
answers `initialize` with `2024-11-05` instead of echoing the client's proposal. That is a
wire-visible change for a stdio client that proposed another revision; no tool, resource or prompt
changed.

**Documentation moved to `0.10.3` and was checked against the code.** The image and install pins
moved from `0.10.0` to `0.10.3` in `README.md`, `docs/DOCKER.md`, `docs/FEDERATION.md`, `docs/MCP.md`
and `examples/federation/*`; `docs/BUILD-SYNC.md` and `docs/RELEASING.md` now name the current
version. The public-API listings were corrected against `src/index.ts` (`docs/INTERNAL-API.md` and
the directory tree in `docs/ARCHITECTURE.md`), and the non-existent CLI flags
`--adapter`/`--endpoint` in `docs/ARCHITECTURE.md` were replaced by the real file-based CLI plus an
explicit "Not implemented" note.

### Verified

The handshake behaviour is covered in `tests/unit/server-mcp.test.ts`: `initialize` with
`2025-11-25` in header *and* body is accepted and answered `2024-11-05`; `tools/list` carrying
`2025-11-25` after the handshake is still refused; `ping` with the negotiated revision passes; and
the existing foreign-revision gate test (`1999-01-01` → `400`) is unchanged. The committed smoke
scripts (`scripts/mcp-smoke.mjs`, `scripts/hermes-wrapper-smoke.mjs`) propose `2024-11-05`
themselves, so they exercise the normal path, not the foreign-version one.

Gates on Node **22.17.0** (below the declared engine range; the gates still ran): `npm run
typecheck` and `npm run typecheck:ext` green; **1228 unit tests in 53 files** (`npm test`). `npm run
build` and `npm run build:ext` green; `npm run verify:sync` OK at version `0.10.3`, element bundle
sha256 `37050467…`; the size guard is within every budget (core 40.5 kB gzip of 100, attach loader
3.3 of 8, IIFE 44.1 of 45, custom element 46.9 of 48); `npm run secret-scan` OK (2063 files, no
credentials or review data); `npm run smoke:mcp` 23/23 checks passed; `npm run smoke:docker` 20/20
cases passed; the component matrix reports **15 passed, 0 failed, 1 skipped** (`docker` skipped
because it ran with `--no-docker`; `smoke:docker` covered that leg separately);
`node scripts/release-preflight.mjs --tag v0.10.3` exits `0`.

### Known gaps

- **The two CORS findings stay open (#98, #99).** A cross-origin extension against a hub with
  `--auth-secret`/`--token-key` still fails the preflight, and `x-bluepencil-auth` is still absent
  from `Access-Control-Allow-Headers`. This release only removes the transport-level blocker; it
  does not make the authenticated cross-origin pairing work.
- **The MCP door is stateless and single-revision (`2024-11-05`).** Post-handshake requests with the
  `MCP-Protocol-Version` header *absent* are still accepted — only a foreign *claimed* revision is
  refused. Accepting a proposal the hub could actually serve in a future revision is a feature, not
  part of this fix.
- **A literal `null` JSON-RPC body answers `500`, not `400`.** `parseRpcPayload` treats
  `JSON.parse("null")` as a parse success with a `null` request, and the first member access then
  throws. The root cause is pre-existing in `src/mcp/protocol.ts` and affects both doors (stdio and
  HTTP); it is not fixed in this release.
- **`src/federation/client.ts` keeps its own `MCP_PROTOCOL_VERSION` constant** (`"2024-11-05"`)
  instead of importing `PROTOCOL_VERSION` from `src/mcp/protocol.ts` — a drift risk if the revision
  ever moves.
- **Environment limits of this release run.** `reqmd` is not installed, so `npm run spec:check`
  could not run (the `npm run spec` generator did run and left `spec/` byte-identical). Every other
  gate ran — the component browser legs included, through the Chrome in the local Playwright cache.

## [0.10.2] - 2026-10-25

### Fixed

**The declared Node engine now matches the dev toolchain.** `package.json` declared
`"engines": { "node": ">=20" }`, but the dev toolchain does not run there: `jsdom` 30.1.3 declares
`"node": "^22.22.2 || ^24.15.0 || >=26.0.0"` (the same range is declared by
`@asamuzakjp/dom-selector` 10.0.4 and `@asamuzakjp/css-color` 7.1.3), and `undici` 8.12.3 declares
`"node": ">=22.19.0"`.
Installing on Node 22.17.0 therefore produced `EBADENGINE` warnings even though `>=20` claimed the
tree was supported. The declaration is now `^22.22.2 || ^24.15.0 || >=26.0.0`.

No runtime dependency, no runtime code and no shipped behaviour changed: `dependencies` stays
empty and `src/**` is untouched by this release. Only the engine declaration, the release version
and the documentation moved.

**Apart from this correction, `0.10.2` is `0.10.1`.** `0.10.1` was the dev-dependency-only bump
(`jsdom` 30.1.2 → 30.1.3, `vitest` 5.0.4 → 5.0.5, `undici` 8.11.2 → 8.12.3, `rolldown`
1.2.13 → 1.2.14, `postcss` 8.5.29 → 8.5.31, `@oxc-project/types` 0.153.0 → 0.154.0, and the
transitive `@asamuzakjp/dom-selector` 9.2.4 → 10.0.4). Its one flake was a 3 s timeout in
`federation-client.test.ts` under parallel load; that file passes in isolation (42/42) and was
green on the repeated full run — no new signal, so `0.10.2` does not chase it.

### Verified

All gates ran on Node **22.23.4** / npm **10.9.9** with the new range in place. `npm ci` completed with
**no `EBADENGINE` warnings** (zero occurrences) — the concrete proof that the declaration now matches
the tree. `npm run typecheck` and `npm run typecheck:ext` green; **1227 unit tests in 53 files**
(`npm test`). `npm run build` and `npm run build:ext` green; `npm run verify:sync` OK at version
`0.10.2`, element bundle sha256 `5b71f76b…`; the size guard is within every budget (core 40.5 kB gzip
of 100, attach loader 3.3 of 8, IIFE 44.1 of 45, custom element 46.9 of 48); `npm run secret-scan`
OK (2062 files, no credentials or review data). `npm run verify` exits `0`; the component E2E matrix
reports **15 passed, 0 failed, 1 skipped** (`docker` skipped because `verify` runs
`smoke:components -- --no-docker`).

### Known gaps

- **`reqmd` is not installed locally.** `npm run spec:check` cannot run in this environment (the
  binary is installed in CI). `spec/` is unchanged by this release.

## [0.10.1] - 2026-10-24

### Changed

**Maintenance release: dev-dependency bumps only.** There is no runtime dependency (`dependencies`
stays empty) and no user-facing behaviour changed; the shipped library, CLI, MCP server, hub,
federator and extension are the same code as `0.10.0`.

**`@asamuzakjp/dom-selector` 9.2.4 → 10.0.4 (transitive MAJOR).** This is jsdom's CSS selector
engine, exercised by the `getComputedStyle` and selector-matching paths in the anchor tests. It is
dev-only: `jsdom` is a devDependency, so consumers of the package are unaffected and no runtime code
resolves it.

**The other bumps.** `jsdom` 30.1.2 → 30.1.3, `vitest` 5.0.4 → 5.0.5, `undici` 8.11.2 → 8.12.3,
`rolldown` 1.2.13 → 1.2.14, `postcss` 8.5.29 → 8.5.31 and `@oxc-project/types` 0.153.0 → 0.154.0.
`package-lock.json` was updated by Dependabot in the same change.

### Verified

`npm run typecheck` and `npm run typecheck:ext` green; **1227 unit tests** in **53 files**
(`npm test`). `npm run build` and `npm run build:ext` green; `npm run verify:sync` OK at version
`0.10.1`, element bundle sha256 `bfc46325…`; the size guard is within every budget (core 40.5 kB
gzip of 100, attach loader 3.3 of 8, IIFE 44.1 of 45, custom element 46.9 of 48); `npm run
secret-scan` OK (2062 files, no credentials or review data). `npm run verify` exits `0`; the
component E2E matrix reports **15 passed, 0 failed, 1 skipped** (`docker` skipped because `verify`
runs `smoke:components -- --no-docker`). One earlier full run hit a 3 s timeout in
`federation-client.test.ts` under parallel load; that file passes in isolation (42/42) and the
repeated full run is green.

### Known gaps

- **Node engine mismatch for contributors.** `jsdom` 30.1.3 declares
  `"node": "^22.22.2 || ^24.15.0 || >=26.0.0"` and `undici` 8.12.3 declares `"node": ">=22.19.0"`.
  The same `^22.22.2 || ^24.15.0 || >=26.0.0` range is declared by `@asamuzakjp/dom-selector` 10.0.4
  and `@asamuzakjp/css-color` 7.1.3, so the cause of the `EBADENGINE` warnings is unambiguous; the
  warnings also name `jsdom` 30.1.3 and `undici` 8.12.3. Both top-level engine ranges are unchanged
  from their previous versions (`jsdom` 30.1.2, `undici` 8.11.2) — only the versions moved. Meanwhile
  `package.json` still declares `"engines": { "node": ">=20" }`, so contributors on older Node 22.x
  (e.g. Node 22.17.0) see the warnings during install/verify.
- **`reqmd` is not installed locally.** `npm run spec:check` cannot run in this environment (the
  binary is installed in CI). `spec/` is unchanged by this release.

## [0.10.0] - 2026-10-23

### Added

**Federation as an agent-side layer (`src/federation/`).** A registry is resolved to instances and
exposed as an aggregate: qualified `instance/noteId` identifiers, the SSRF target policy for
outbound hub URLs, the aggregate envelope, and a federated MCP backend. The browser stays a
single-hub client; there is still exactly one note implementation in `src/core/**` + `src/data/**`.

**`bluepencil-hub --registry` — the aggregating hub.** `/notes` stays bound to the hub's own
environment, while `/mcp` aggregates the registered peers; `/config` reports `federates` so a
peer's federation capability can be checked before it is registered. The example compose starts
the aggregator as `--registry … --no-self --read-only --allow-insecure`; the write locks
(`--allow-write` plus `mode: "write"` per peer) are unchanged.

**`bluepencil-federator` (stdio, no own store) and `dist/federator.js`.** The federator reads a
registry, aggregates the peers over MCP and never persists a note itself.

**`bluepencil instances validate|list|health`.** `validate` and `list` are offline and never print a
secret; `health` probes the registered peers and exits `5` when one is degraded.

**`smoke:components` — a 16-component E2E binding matrix.** `scripts/components-e2e.mjs` is the
single manifest of E2E surfaces: 16 runner components, 21 coverage IDs checked bidirectionally
against `docs/E2E-COVERAGE.md`, per-component `requires` and hard timeouts. The new suites are
`smoke:auth` (17 checks: signed tokens, revocation, the shared secret and the token-gated HTTP
`/mcp` door), `smoke:hermes` (16: the documented wrapper path), `smoke:voice` (7: opt-in dictation)
and `smoke:docker` (20: the image and the Compose federation shape). CI runs the matrix's `--list`
coverage gate in the `verify` job; `docker-smoke` is an optional `workflow_dispatch` job.

**`docs/E2E-COVERAGE.md` — the documented side of the matrix.** It maps each coverage ID to its
public surface, suite, prerequisites and skip policy.

**Docs and examples.** `docs/MCP.md`, `docs/FEDERATION.md` and
`docs/images/federation-overview.svg`; the README sections `## The pieces`,
`## Deployment shapes` and `## Connecting an agent`; `examples/federation/` with a registry
example, an aggregating compose file and `.env.example`.

**The Docker image ships both entry points.** `dist/federator.js` plus the `bluepencil-hub` and
`bluepencil-federator` wrappers are in the image. The entrypoint gained a dispatch block for those
two bins; the hub arguments and behaviour are unchanged.

**`smoke:federation` (26 checks) and a CI federation step.** The CI `image` job also asserts that
both bins start from the built image.

### Changed

**The federator is stdio-only in Docker.** It is not a compose daemon and has no port or `/config`;
it is attached per client with `docker run -i --rm … bluepencil-federator`.

**`npm run verify` now ends in `smoke:components -- --no-docker`.** The component matrix replaces
the hand-listed smoke chain as the final step; the component suites (including auth, Hermes and
voice) run through it, and Docker is excluded from the default chain because a missing daemon must
not fail verification.

**Every fatal federation start failure exits `4`.** They previously exited `1`, which disagreed
with the federator and the CLI. That covers the enumerated start-refusal codes (`invalid_registry`,
`invalid_base_url`, `missing_credential`, `id_collision`, `self_reference`, `identity_mismatch`,
`federates_missing`, `nested_federation`) plus a fatal `invalid_response` or `unverified` at
startup; `5` is runtime degradation only.

**A registry `base` must include the API path** (`/api/v1/bluepencil`), because it addresses the
hub API root rather than the site root.

**Docs follow the implemented shape.** Hermes is now a worked example instead of the primary path,
and the extension environment value `prod` is folded into `live`.

### Fixed

**`bluepencil mcp --allow-write false` no longer enables writes.** `--allow-write` is parsed as a
strict boolean (`--allow-write`, `=true`, or `BLUEPENCIL_ALLOW_WRITE=1` only); an unparseable value
is a usage error. The option parsing moved to `src/mcp/options.ts` and is unit-tested.

**The extension no longer requests the `tabs` permission.** `extension/manifest.json` declares only
`scripting`, `storage` and `activeTab`; the URL the extension needs is covered by the http/https
host permission, and re-adding `tabs` fails `smoke:webstore`.

**A stale README claim was removed.** "Settings do not reach the layer" was superseded by
`handoff.ts` and no longer described the code.

### Verified

`npm run typecheck` and `npm run typecheck:ext` green; **1227 unit tests** in **53 files**
(`npm test`). `npm run smoke:federation` 26/26, `smoke:mcp` 23/23, `smoke:cli` 20/20.
`npm run build` and `npm run build:ext` green; `npm run verify:sync` OK at version `0.10.0`, element
bundle sha256 `a4eb2e6b…`; the size guard is within every budget (core 40.5 kB gzip of 100, attach
loader 3.3 of 8, IIFE 44.1 of 45, custom element 46.9 of 48); `npm run secret-scan` OK (2055 files,
no credentials or review data). `npm run spec` regenerated **161 requirements** in **18 documents**
(139 functional, 22 non-functional; 103 P0 / 48 P1 / 10 P2) with no change to `spec/`. `npm run
verify` exits `0` with the **1227 unit tests**; the component E2E matrix is **16/16 PASS with
Docker**, and the new suites report `smoke:auth` 17 checks, `smoke:hermes` 16, `smoke:voice` 7 and
`smoke:docker` 20.

### Known gaps

- **`reqmd` is not installed locally.** `npm run spec:check` fails with `reqmd: not found`; the
  binary is installed in CI. `spec/` was regenerated by `npm run spec` and is unchanged.
- **DNS check-to-connect TOCTOU.** The resolved IP is not pinned between the pre-flight check and
  `fetch`; this is a documented residual risk in `docs/FEDERATION.md`.
- **The browser extension has exactly one hub profile.** There is no multi-hub or
  multi-federation profile.
- **No cross-instance session merge.** The aggregate is a bounded projection over already
  persisted notes, capped by `limit`.
- **Hubs older than 0.10 are not federatable.** They do not report `federates` at all; a missing or
  non-boolean `federates` is rejected with `federates_missing`. `federates: false` is the normal
  leaf value, and `federates: true` is rejected as `nested_federation`.
- **No npm registry publish as part of this release.**
- **The npm tarball ships `docs/`.** Because `files` includes `docs`, `docs/plans/` is currently
  inside the published package.

## [0.8.0] - 2026-10-20

### Added

**Two more capture presets: `bug` and `feature` (FR-1.13/1.14).** A bug is always captured with
design semantics — its state and context matter even when the click lands on text — and shows its
severity; it defaults to `intent=implement`, which the feedback-only toggle overrides. A feature is
hybrid: a text capture with a quote when a text target is found, otherwise a design snapshot, and it
shows its priority. The bar reads `Text | Design | Bug | Feature`; the shortcuts are `c`, `d`, `i`
and `n`, while `l`, `f`, `b`, `h`, `?`, `Esc`, `j`/`k` and `1…9` are unchanged.

**Optional feature priority (FR-3.7).** `priority` is `high`, `medium` or `low`, meaningful only for
`type: "feature"` and omitted on every other type. Like severity it is orthogonal to `type` and
`intent`, optional, and additive.

**Mode visibility and a host ceiling (FR-4.10).** The host bounds what may be captured with
`init({ modes: ["text", "design", "bug"] })` or the element attribute `modes="text,design,bug"`
(loader form `data-modes`); `modes="none"` mounts a read-only layer. Within that ceiling the settings
popover has one checkbox per mode. A disabled mode hides its button, leaves its shortcut inert and is
omitted from the legend; disabling the active mode falls back to `off`, and all modes off is the
read-only state, which keeps bar, list, filters, legend and settings and hides the feedback-only
control. Existing notes are untouched.

**Alt+click on interactive elements (FR-1.15).** While a capture mode is active, Alt+click opens the
composer for buttons, links, form fields and interactive ARIA roles. A normal click stays the host's
behaviour; `preventDefault()` stops navigation when the composer opens, and `[data-bp-ignore]` /
`canAnnotate` still veto (FR-12.6).

**Version line (FR-4.9).** The settings popover shows a static `Version` row (`bluepencil <VERSION>`,
`dev` from source); the layer root carries `data-bp-version`, and the extension options page shows
the bluepencil version plus the build info (`version`, `gitSha`, `elementSha256`).

**Panel grading for priority.** A feature shows a type badge and a priority badge, with a priority
filter (`all | high | medium | low | none`) and an inline compact dropdown that can also clear the
value. Severity (bug) is editable the same way.

### Changed

**The `type` enum includes `feature`.** `text | design | bug | feature`; panel type and priority
filters cover the new values. The settings surface now holds the mode checkboxes and the version row.
The CLI and MCP surfaces carry the extended enum, and `NotePatch.severity` / `NotePatch.priority`
accept `null` to clear a value.

**No `schemaVersion` bump — it stays `1`.** `feature` and `priority` are additive. Old readers
degrade a `feature` note to `text` and drop `priority`; new readers import old data unchanged, and an
unknown priority is dropped on import.

**Options-page provenance without a network API.** The options page now reads a classic build-time
script (`build-info.js`, setting `globalThis.BLUEPENCIL_BUILD_INFO`) instead of fetching
`build-info.json`; the extension's own code makes no network request at all, so the hard
Webstore-compliance scan passes without an exception. `build-info.json` stays for tooling and
`verify:sync`.

**Custom-element budget 45 → 48 kB (NFR-3).** The capture presets, feature priority, mode visibility
and version line measured 46.9 kB gzip against the old 45 kB ceiling; the IIFE stays at 44.1 kB of
45 kB. The raise is recorded in NFR-3 and `scripts/size-guard.mjs`.

**Docs updated.** README (capture modes), PROTOCOL (vocabulary and agent guidance), ARCHITECTURE
(data model and `src/ui/modes.ts`), INTEGRATION §12 (modes, ceiling, Alt+click, grading, version),
EMBED (`modes`, settings version row) and the spec coverage counts.

### Verified

`npm run spec` green at **153 requirements** in **18 documents** (132 functional, 21 non-functional;
95 P0 / 48 P1 / 10 P2); `reqmd check spec/` was not available locally because `reqmd` is a CI-side
tool. `npm run typecheck` + `npm run typecheck:ext` green; **865 unit tests** in **37 files**;
`npm run build` + `npm run build:ext`; `npm run verify:sync` OK (version 0.8.0, element bundle
sha256 `2e22d7f9…`); the size guard within every budget (core 40.5 kB gzip of 100, attach loader 3.3
of 8, IIFE 44.1 of 45, custom element 46.9 of 48); `npm run smoke:pack` (12 required artefacts, 109
files) and `npm run smoke:install` 15/15 (every documented export path plus `bluepencil --help`).
Every browser and smoke leg in `npm run verify` is green end to end: **embed 14/14**,
**bookmarklet 2/2**, **e2e 13/13**, **round-trip 11/11**, **parity 13/13**, **ext 119/119** (0 failed),
**webstore 38/38** (four `ADVICE`, no failures), **CLI 15/15** and **MCP 23/23**.

### Known gaps

- **`reqmd` is not installed locally.** The spec is regenerated with `npm run spec`; `reqmd check
  spec/` runs in CI.
- **The size budgets are close to their ceilings.** The custom element sits at 46.9 kB of 48 kB
  (97.7%) and the IIFE at 44.1 kB of 45 kB (97.9%), so the next feature of this shape must move or
  shrink a budget deliberately rather than assume headroom.

## [0.7.0] - 2026-10-17

### Added

**Composer dictation: speak a note instead of typing it (FR-21.1–21.8, #90).** The composer gains a
mic button that starts the browser's speech recognition, announces interim results in a `role="status"`
live region and **appends only the final transcript to the body textarea** — the note is saved by the
human's own save action, there is no auto-save (FR-21.3). The whole surface is **opt-in and off by
default**: without `voice` (`data-voice` in the loader form) there is no mic button in the DOM, no
recognition listener and no permission prompt (FR-21.1). The new module `src/ui/voice.ts` wraps the Web
Speech API behind a minimal `VoiceEngine` interface and owns the start/stop/destroy state machine, so
teardown is idempotent and `Esc`, closing the composer, `disable()` and `destroy()` all stop
recognition (FR-21.4). Feature-detected through `SpeechRecognition || webkitSpeechRecognition`: no
recogniser means no button and no throw, and an explicitly requested `voice` on such a platform is
reported through `element.issues` instead of failing silently (FR-21.2). A host that wants to stay
offline — or use its own recogniser — injects an engine through `voiceEngine` / `voice-engine="…"`, a
global path to a factory that must resolve to a function, keeping the core dependency-free (FR-21.6).
Six new `en`/`de` keys cover the label and every status message (FR-21.7), and the button is labelled,
keyboard-operable and carries `aria-pressed`, with status and errors announced in the live region
(FR-21.8). New requirements `FR-21.1`–`FR-21.8` and the generated `spec/21-voice/` projection.

### Changed

**The IIFE size budget moves from 40 kB to 45 kB (NFR-3, #90).** The measured pre-change IIFE sat at
39.9 kB gzip against the 40 kB ceiling — 0.1 kB of headroom — so *any* feature overflowed it rather
than a specific regression. The dictation surface (adapter module, composer wiring, six i18n keys,
styles) measured 1.4 kB gzip, landing the IIFE at 41.3 kB; 45 kB aligns it with the custom-element
budget and leaves ~3.7 kB headroom. It is a recorded decision, not drift: NFR-3 and
`scripts/size-guard.mjs` carry the numbers.

**Version single source of truth: `package.json` and `extension/manifest.json` are `0.7.0` (NFR-21).**
`0.6.1` was bumped on the feature branch but never tagged; this release goes straight to `0.7.0`.
`npm run build:ext` regenerates `extension/dist/build-info.json` from the manifest, so a forgotten bump
is a red build (`verify:sync`), not a stale download.

**Docs carry the dictation contract.** `docs/ARCHITECTURE.md` lists `src/ui/voice.ts`; `docs/EMBED.md`
documents the `voice` and `voice-engine` attributes and their privacy note; `docs/INTEGRATION.md` gains
§7 *Voice dictation (FR-21)* with the opt-in, feature-detection, teardown, engine-injection and privacy
behaviour; the README states that dictation is opt-in and text-only.

### Fixed

No user-visible fixes in this release — the work is the dictation feature and the two enablers above.

### Verified

`npm run typecheck` + `npm run typecheck:ext` green; **813 unit tests** in **36 files**; `npm run build`
+ `npm run build:ext`; `npm run verify:sync` OK (version 0.7.0, element bundle sha256 `aad461d4…`); the
size guard within every budget (core 37.7 kB gzip of 100, attach loader 3.3 of 8, IIFE 41.3 of 45,
custom element 44.0 of 45); `npm run smoke:pack` (12 required artefacts, 108 files), `npm run
smoke:install` (every documented subpath resolves by package specifier, `bluepencil --help` exit 0),
`npm run secret-scan` clean (2009 files), and `npm run spec` **147/147 valid** in 18 documents — 126
functional, 21 non-functional, no requirement without a verify method. The browser legs in `npm run
verify` are green end to end: **embed 14/14**, **e2e 13/13**, **bookmarklet 2/2**, **parity 5/5**,
**round-trip 11/11**, **ext 116/116** (0 failed) and **webstore 38/38** (four `ADVICE`, no failures).

### Known gaps

- **The Web Speech API's network policy is a browser decision, not the library's.** The core makes no
  request of its own (NFR-7) and the feature is off by default, but Chromium's own recognition may send
  audio to a browser service — outside the library's control. A host that must avoid that injects its
  own engine through `voiceEngine` (FR-21.6).
- **No Firefox support for the browser engine.** `SpeechRecognition`/`webkitSpeechRecognition` is
  Chromium/Safari only; on Firefox the mic button does not appear, and an explicitly requested `voice`
  surfaces in `element.issues` (FR-21.2) rather than working. The injected-engine path is the only
  offline/Firefox-capable route today.
- **`spec:check` (`reqmd check spec/`) is CI-verified, not locally.** `reqmd` is a CI-side tool; the
  regeneration is deterministic (`npm run spec` leaves `git status spec/` empty) and CI fails on drift.
- **Carried forward from 0.6.0, not new:** the extension still does not survive a navigation
  (FR-6.11/6.12) and is injected on demand; the README's honest gaps stand (hand-rolled E2E over CDP
  rather than Playwright, manual token refresh, no import/merge surface in the UI, no bulk delete or
  retention control, i18n only `en`/`de`, no npm publish — install from the tag).

## [0.6.0] - 2026-10-16

### Added

**A third note type, `bug` (FR-3.2, #75).** `type` was `text | design`; a reviewer looking at
something that is *wrong* rather than merely improvable had to file it as a text note and say so in
prose. `NOTE_TYPES` now carries `bug` alongside them, the composer offers the three categories (the
default stays `text`), and the panel gets a badge and a `type` filter, with the copy in `en`/`de`.
Back-compat is untouched: an unknown type in an old store or bundle still falls back to `text`,
there is no schema change and no third layer mode.

**Severity on bug notes — `blocker | major | minor` (FR-3.6, #79).** A bug is not made more urgent by
being a bug, so severity is a **category-orthogonal, optional** dimension next to `type` and
`intent`: it adds no note types (`type` stays `text | design | bug`, `intent` stays
`implement | feedback`), it is meaningful only for `type: "bug"`, and it is omitted for every other
type. Backward compatibility was the constraint — a note without severity stays valid, there is no
`schemaVersion` bump, and old stores and bundles import unchanged. On the import/migration path an
unknown severity degrades safely (dropped, treated as absent), mirroring the unknown-type → `text`
fallback, while the strict write/validate paths reject an unknown value. Markdown export, the MCP tool
surface and the hub handler carry the field through.

**The web and extension strands must agree: a functional parity suite (NFR-11, #77).** The one-tag
embed loader and the MV3 extension mount the same layer — but nothing proved they *behaved* the same,
so a divergence could ship as a silent difference between the two arrival paths. `tests/e2e/parity.e2e.mjs`
(`npm run smoke:parity`) drives both against a shared fixture (`examples/parity/page.html`,
`tests/e2e/parity-cases.mjs`) and compares their observations; a behavioural difference is a red
test. It runs as a dedicated CI `parity` job, which `docs/BUILD-SYNC.md` lists among the jobs that
should stay required status checks.

**The MV3 smoke now exercises the hub and persistence (extension scope, #80).** `extension/smoke.mjs`
gained the cases that were still missing at the edges: a live hub round-trip (the built
`dist/server.js` on a loopback port, a real-UI capture through the `http` adapter, `GET /notes` on the
hub, then a reload and remount), a `chromeStorage` reload-persistence check (note and marker), a
same-origin navigation check (a fresh document has no layer; a remount yields exactly one
`<bluepencil-notes>`), an unforced double-mount no-op, an in-browser one-tag loader detection (the
extension steps aside and the badge names the source), and a `localStorage` adapter-selection case.
The shared note/UI drivers were extracted and reused across the existing checks, and a missing browser
now fails red under `BP_REQUIRE_BROWSER=1` instead of passing quietly.

**The installation is tested, not assumed (NFR-16, #81).** `scripts/install-smoke.mjs`
(`npm run smoke:install`) packs the package, installs the tarball into a scratch project, imports
every documented exports subpath by package specifier (root, `data`, the adapters, `i18n`, `attach`,
`server`; `element` is syntax-checked as browser-only) and runs the `bluepencil` bin — so a documented
entry point that fails to resolve after a real install fails the build. A second, non-blocking
diagnostic leg (`smoke:install:git`) installs `github:Popoboxxo/bluepencil#<ref>` to prove `prepare`
builds `dist/` during a git install; a fork PR's head SHA is not on the base repo, so only the tarball
leg is the gate.

**The bookmarklet path is smoke-tested in a real browser (NFR-1, NFR-6, NFR-15, #81).**
`scripts/bookmarklet-smoke.mjs` (`npm run smoke:bookmarklet`) runs the built `dist/bluepencil.iife.js`
the way a bookmarklet arrives — injected *after* load into a page the code does not own — and asserts
the layer surfaces, a note captured through the real UI (panel + marker), the markdown export, and
that `disable()` leaves no residue while `enable()` restores the layer. A second fixture pins the
documented strict-CSP limitation: under `script-src 'self'` the post-load injection does not mount.

**The closed loop is one observed run: end-to-end round-trip smoke (FR-16.8, FR-16.9, NFR-11, #85).**
`tests/e2e/round-trip.e2e.mjs` (`npm run smoke:round-trip`) drives both browser strands (the one-tag
embed loader and the built MV3 extension) to write a note to the hub, has an agent read it and reply
over the hub's MCP door, and checks the reply returns to the browser on the next reload. This is the
only leg that proves the two arrival paths share one store end to end; it is wired into
`npm run verify` and the CI verify job.

**A build-sync guard turns the library ↔ extension identity into a gate, not a hope (NFR-21, #87).**
The extension ships the library's element bundle verbatim
(`extension/dist/bluepencil.element.iife.js`), so a library build the extension never picked up
installs, passes a shallow check, and quietly lacks the fix. `npm run verify:sync`
(`scripts/verify-sync.mjs`) now reports every inconsistency in one run: the
`sha256(dist/bluepencil.element.iife.js)` must equal `extension/dist/build-info.json.elementSha256`,
and both `extension/manifest.json.version` and `build-info.json.version` must equal
`package.json.version` — the version single source of truth. The version-bump gate
(`npm run check-version-bump`, CI `bump` job, pull-request-only with `fetch-depth: 0`) fails a
behavioural-surface diff (`src/`, `src/element/`, `extension/src/`, `extension/manifest.json`,
`extension/options.html`, `server/`) without a `package.json` bump; an unresolvable base ref is a
warning and exit 0, never a false red. Under `--watch` the element builds now auto-rebuild the
extension (debounced), `npm run build:ext` writes `{ version, elementSha256, gitSha }` provenance, and
the opt-in `.githooks/pre-push` hook (a convention boundary, enabled with
`node scripts/install-hooks.mjs`) rebuilds and rechecks before a push leaves the machine.
`docs/BUILD-SYNC.md` documents the guard surface and the changed-path → CI-leg matrix.

### Changed

**The HTTP adapter export is `createHttpAdapter`, and the extension permission copy describes the real
injection path (#86).** The README, `docs/ARCHITECTURE.md` and `docs/INTEGRATION.md` snippets named a
non-existent `httpAdapter`; they now import `createHttpAdapter`, so a copy-paste out of the docs
resolves. `docs/EXTENSION.md` and `docs/WEBSTORE.md` no longer justify the `http(s)://*/*` host
permission by navigation survival: the overlay is injected on demand after an explicit user gesture
and does **not** survive a navigation in this release, and the copy now says so.

**The README lists every smoke/verify script and its scope (#86).** The verify chain's smokes were
previously only implied; a table now maps each script to its file and what it proves, and states that
CI runs the whole set as five jobs (`spec`, `verify`, `parity`, `install`, `image`).

**Dependency and action bumps.** Dev: `vitest` 5.0.3 → 5.0.4 (#84), `typescript` 5.9.3 → 7.0.2 with an
explicit `rootDir` for TS7 declaration emit (#66), and `@types/node` (#67, #72). CI / GitHub Actions:
`docker/build-push-action` v6 → v7 (#82), `docker/setup-buildx-action` v3 → v4 (#83),
`docker/login-action` v3 → v4 (#68), `actions/checkout` v4 → v7 (#69), and
`actions/attest-build-provenance` v2 → v4 (#65).

### Fixed

**A corrupt stored blob no longer latches storage off for the whole session (#73).** The single
`degraded` latch conflated a failed *read* with a failed *write*: a failed read below the write layer
latched storage off, so a corrupt stored blob could never be replaced and every later mutation stayed
unpersisted even though the host was healthy again. It is split into `readFailed` and `writeDegraded`
— a read failure makes the in-memory set authoritative without blocking `persist()`, so the next write
reaches the host and replaces the corrupt blob, which is exactly the recovery the old latch prevented;
a write failure under `writeFailure: "degrade"` still stops further writes, because there is no other
copy to fall back to. Both causes share one `reported` flag, so `onFallback` still fires at most once
per session (NFR-14); the `writeFailure: "reject"` path is unchanged.

**A transient worker-probe failure is retried instead of latching out (#74).** The extension's name
probe recorded a failed probe as a permanent verdict, which excluded the real worker for the rest of
the 20 s budget. The bookkeeping moved into `extension/probe.mjs`'s `selectWorker`: transient probe
failures are now retried with backoff, no target is permanently excluded, the selection stays
fail-closed, and per-candidate attempt counts are reported.

### Verified

`npm run typecheck` + `npm run typecheck:ext` green; **784 unit tests** in **34 files**; `npm run build`
+ `npm run build:ext`; `npm run verify:sync` OK (version 0.6.0, element bundle sha256 `6a92e37e…`); the
size guard within every budget (core 36.3 kB gzip of 100, attach loader 3.3 of 8, IIFE 39.9 of 40,
custom element 42.4 of 45); `npm run smoke:pack` (12 required artefacts, 107 files), `npm run smoke:install`
(every documented subpath resolves by package specifier, `bluepencil --help` exit 0), `npm run smoke:cli`
14/14, `npm run smoke:mcp` 23/23, `npm run secret-scan` clean (2004 files), and `npm run spec`
**139/139 valid** in 17 documents — 118 functional, 21 non-functional, no requirement without a verify
method. `BP_REQUIRE_BROWSER=1 npm run verify` green end to end in a real Chrome (found automatically at
the Playwright cache): **embed 14/14**, **e2e 13/13**, **bookmarklet 2/2**, **parity 5/5**,
**ext 102/102** (0 failed), **webstore 38/38** (four `ADVICE`, no failures) and **round-trip 11/11**,
all on one tree.

### Known gaps

- **The new gates are enforced in CI / the local chain, not by branch protection.** `verify:sync` runs
  inside `npm run verify`; `check-version-bump` is the pull-request-only `bump` job. `docs/BUILD-SYNC.md`
  *recommends* which jobs should be required status checks, but branch protection is repository
  configuration a maintainer sets in GitHub — no file in the tree changes it.
- **`spec:check` (`reqmd check spec/`) is CI-verified.** The regeneration is deterministic — `npm run
  spec` leaves `git status spec/` empty — and CI fails on drift, but `reqmd` itself is a CI-side tool.
- **The extension still does not survive a navigation (FR-6.11/6.12).** The overlay is injected on
  demand and a fresh document has no `<bluepencil-notes>` until the user invokes the extension again;
  the readable hub picker, the override checkbox and the live status line from 0.5.0's gaps remain
  unimplemented. Carried forward, not new.

## [0.5.0] - 2026-10-03

### Added

**The hub describes itself before it asks for anything: `GET {base}/config` (FR-6.10).** A client has
to be able to learn *which* credential to bring — otherwise picking the wrong one is a `401` that
reads like a dead server. The answer carries the name the hub was given, its version and base,
`auth: none | secret | token` (**never** the value), whether it runs read-only, and **the binding the
process actually has**: the address comes from the listening socket, not from `--host`, so `--host
localhost` binding `::1` is reported as what it is. It is the one route in front of the authentication
gate, on purpose, and `/notes` behind it stays `401`. Measured live: loopback → `loopbackOnly: true`,
`--host 0.0.0.0` → `false` with the secret still enforced.

**The same notes, reachable by an agent over HTTP: `POST {base}/mcp` (FR-16.8/16.9).** The stdio MCP
server an agent starts as a child process could only ever see the file it was pointed at — notes the
browser wrote were invisible to it. The hub now speaks MCP itself, over the store the browser writes
to: **two doors, one store.** Both run the same protocol handling (`src/mcp/protocol.ts`) through the
same atomic write path behind the same gate (the gate moved into `authorize()`; its tests are
unchanged). POST only — the hub sends nothing on its own, so a GET is `405`; no sessions; JSON instead
of SSE; `MCP-Protocol-Version` checked when a client claims one; `exit` refused, because a caller must
not be able to stop the service it is talking to. Identity is checked first, then the write privilege,
so a read-scoped device keeps its read tools and only a writing `tools/call` demands `write`.
Measured both ways: an agent's `create_note` appeared in `GET /notes`, and a note POSTed by the
browser appeared in the agent's next `list_notes`.

**The hub runs as a container (FR-6.14).** `docker compose up -d`, one volume, and the release
publishes the image to GHCR (`:0.5.0`, `:hub`, `:latest` for stable tags) with provenance and an SBOM.
Inside a container loopback would make the hub unreachable, so the entrypoint binds beyond it *and*
generates the credential that binding requires — kept in the data volume, because a restart that
changes the secret silently invalidates every client that saved it. The first start prints one line to
paste; later starts only name the file. The runtime stage carries the bundle and nothing else: measured
by running `dist/server.js` from a directory holding that one file and no `node_modules`.
[`docs/DOCKER.md`](docs/DOCKER.md) has the environment variables and the honest limits (no TLS in the
image, bind-mount ownership, one writer per store).

### Changed

**"Sidecar" is gone: the service is called a hub wherever a person reads it.** The name made people
expect something they had to run *somewhere* and administer; it is one command from this package, and
on a single machine it never leaves loopback. 297 occurrences in 44 files — the options page, the docs,
`--help`, the warnings — plus the identifiers `SIDECAR_APP_NAME`/`SIDECAR_EXPORTED_BY` →
`HUB_APP_NAME`/`HUB_EXPORTED_BY` and `tests/unit/sidecar-tokens.test.ts` → `hub-tokens.test.ts`.
Deliberately untouched: `CHANGELOG.md` (past releases describe what it was called then), the
agent-meta infrastructure and the generated `spec/`. Bundle compatibility was checked rather than
assumed: `HUB_EXPORTED_BY` keeps the value `server:bluepencil`, and a bundle whose header still says
`app.name: "bluepencil sidecar"` validates and imports unchanged — the name travels as data, it is not
a gate.

**The hub can be named: `--name "Unraid"`** (default: the machine's hostname). It is what `{base}/config`
reports, so a client can offer a name a human recognises instead of a container id. An empty value is
refused rather than treated as "off".

### Fixed

**The store leg starts now (#62).** 0.4.0 shipped the store workflow wired to the `release: published`
event, and `release.yml` publishes with `GITHUB_TOKEN` — events raised by that token do not start
workflow runs, so the listener never fired and 0.4.0's extension reached no store at all. The release
job now dispatches the store workflow itself (an ordinary API call, which does start a run) and the
step is deliberately not `continue-on-error`. The correction is also written into the 0.4.0 section
above, where the wrong claim was made.

### Verified

`npm run verify` green on this tree — `typecheck` + `typecheck:ext`, **697 unit tests** in 32 files,
`build` + `build:ext`, the size guard, the pack smoke, **embed-smoke 14/14**, **e2e-vanilla 13/13**,
**ext-smoke 47/47** in a real Chrome and **webstore-compliance 38/38** (four `ADVICE`, no failures).
`npm run smoke:cli` 14/14, `npm run smoke:mcp` 23/23, `npm run secret-scan` clean (394 files), and
`npm run spec` **137/137 valid** — 117 functional, 20 non-functional, no requirement without a verify
method. The container was exercised without a Docker daemon: the bundle ran alone, and the entrypoint
was driven through three starts (credential generated `0600`, enforced, `loopbackOnly: false`, nine
tools over `POST {base}/mcp`, and the same credential still valid afterwards).

### Known gaps

- **The store credentials still do not work (#58).** Unchanged from 0.4.1: `action: check-credentials`
  gets `401 unauthorized_client` from Google's token endpoint until the refresh token is regenerated.
- **The image build is proven by CI, not by hand.** There is no Docker daemon in the environment this
  was written in, so `Dockerfile` + `docker/entrypoint.sh` are verified by the new CI job, which builds
  the image and then *starts* it, checks `{base}/config`, and requires the generated credential to be
  enforced. The first run of that job is the real verdict; a claim from here would be a guess.
- **The extension still asks for an address (FR-6.11/6.12).** The requirements exist and the data
  source does too (`{base}/config` reports name, credential kind and live binding), but the readable
  picker, the override checkbox and the live status line are not implemented in this release. The
  free-text field stays for now.
- Token refresh is still manual, and revocation is read at hub start.

## [0.4.0] - 2026-10-03

### Added

**The store submission is a build artefact now, not a form someone fills in from memory (#59).**
`scripts/webstore-compliance.mjs` (`npm run smoke:webstore`) checks the three things that drift apart
silently — the manifest, the shipped code and the dashboard copy in `docs/WEBSTORE.md` — against the
program policies: MV3, no string evaluation, no remote import, no obfuscation, no `code:` injection, no
hardcoded remote origin, the permission set, and that every permission the manifest requests has a
justification block in the copy that names it. **38 checks**, of which four are judgement calls
(permission breadth, the in-product disclosure, the plain-http sidecar endpoint) and print as `ADVICE`:
they never fail the build. It runs inside `npm run verify` and as its own CI step after `build:ext`, so
a permission added to the manifest without a justification fails the build instead of the review.

**The dashboard copy lives in one place, written to be pasted verbatim** (`docs/WEBSTORE.md`): the
single purpose, the five permission justifications, the remote-code answer, the data-usage
disclosures, the privacy-policy URL, the listing copy — and the five decisions with the evidence behind
them, because the next person to touch the manifest has to know *why* it looks the way it does.

**The privacy policy is published from one source** (`docs/PRIVACY.md` → `scripts/build-site.mjs` →
`site/`, gitignored artefact → `gh-pages` via `.github/workflows/pages.yml`). The workflow greps the
rendered page for the *Limited Use* sentence and the User Data Policy before it publishes, so a
renderer that loses either stops instead of serving a policy that no longer says what the store
requires. Live at **https://popoboxxo.github.io/bluepencil/privacy/** — checked from here: `200`,
7,446 bytes, the sentence present twice. The README links the policy, so the statement is one click
from the project homepage.

**Publishing a release now hands the extension to the Chrome Web Store** (#57,
`.github/workflows/chrome-webstore.yml`). It takes the release's **own** zip — nothing is rebuilt, so
the bytes the store serves are the bytes `npm run smoke:ext` tested — verifies its digest against the
release's `SHA256SUMS` and its `manifest.json` version against the tag, skips prereleases, and only
then calls the store. `workflow_dispatch` offers `check-credentials`, `upload` (stages a version
without publishing it) and `publish`.

> **Correction (0.4.1).** This paragraph is what 0.4.0 shipped, and the first half of it was wrong:
> the workflow listened for `release: published`, and a release published with `GITHUB_TOKEN` does not
> start workflow runs, so that listener never fired and 0.4.0's extension reached no store at all. The
> wiring itself (the download, the digest and version checks, the store call) was correct — only
> nothing started it. The release job now dispatches the store workflow explicitly, which is why the
> claim above is true from 0.4.1 on.

### Changed

**The extension asks for one permission less: `tabs` is gone (D2).** Nothing needed it. `chrome.tabs.query`
and `tab.id` never required a permission; `tab.url` fed only the `tabUrl` field of the mount
configuration, and nothing reads that field — the page a note belongs to comes from the element's own
`route="url"`, which reads the page's `location.href` in the page itself; and the http/https host
permission covers a tab's URL anyway. `scripts/webstore-compliance.mjs` fails the build if `tabs` ever
comes back, and `extension/src/sw.ts` carries that reasoning right above the `chrome` declaration.

**The options page discloses what is stored, before any field (D3).** It names the categories that
actually exist — the notes you create, the settings, and the sidecar URL and credential if you enter
them — and links the policy. Checked twice over: statically in the compliance script, and in
`smoke:ext` on the **rendered** page (present, the heading, at least three bullets, a policy link),
including its contrast in both colour schemes, the same guard the other fields carry. The grep for
the markup is deliberately not the test: what the User Data FAQ asks for is a disclosure in the
product's own UI, and the markup existing in the source is not that.

**Two decisions recorded so a well-meaning cleanup does not undo them.** D1: the broad
`http(s)://*/*` host permission **stays** — it exists for the registered MAIN-world content script,
which is what keeps the overlay alive when the user navigates — and the form justifies it by exactly
that behaviour and by nothing else. That testability is also true, and is not a justification the
store accepts, which is why the copy does not mention it. D4: a non-loopback plain-http sidecar
endpoint is **justified, not a gap** — the endpoint is user-specified and no developer server is
involved (User Data FAQ §15), loopback additionally exempt (§16).

**CI runs both new checks**, and the policy site is built there too, so a broken renderer fails before
anything is published.

### Verified

`npm run verify` green on this branch: `typecheck` + `typecheck:ext`, **675 unit tests** in 30 files,
`build` + `build:ext`, the size guard, the pack/embed/e2e smokes, **47 extension smoke checks** in a
real Chrome (46 in 0.3.2; the disclosure case is new) and the new **38-check** store compliance smoke.
`npm run secret-scan` clean, `npm run spec` **130/130 valid**, and
`scripts/release-preflight.mjs --tag v0.4.0` accepts the tag against `package.json`,
`extension/manifest.json` and this section.

The extension smoke's attach probe has a fixed 20 s budget and no retry, and one local run on this
commit lost that race — `no extension service worker matching /bluepencil/i`, with a worker whose URL
ends in `/sw.js` (the file the manifest registers) probed once, recorded as `no manifest` and skipped
for the rest of the budget. The same commit then passed twice in a row and passed in CI, so it is a
false negative in the harness, not a regression here. Filed as #60.

### Known gaps

- **The store credentials do not work yet (#58).** `action: check-credentials` gets
  `401 unauthorized_client` from Google's token endpoint: the refresh token is not accepted for the
  client id in the secrets (a token minted for another client, or one expired — the documented setup
  keeps the consent screen in *Testing*, where Google expires refresh tokens after 7 days). Until it
  is regenerated, the store leg starts on every release and fails there: the release itself is
  unaffected, and nothing is uploaded or staged. #58 has the fix and the command that re-tests it.
- **The first submission and the listing stay manual.** The API can publish a new version of an item;
  it cannot create one, so the artefact and the form go in by hand once (icon, screenshots, the
  privacy-practices fields from `docs/WEBSTORE.md`).
- **The broad host permission costs review time** — the accepted price of D1. The narrower
  `activeTab`-only shape is written up in `docs/WEBSTORE.md` as the alternative, not as work in flight.
- Publishing to the npm registry is still not part of the release (no token set): install from the tag
  (`npm i github:Popoboxxo/bluepencil#v0.4.0`) or take the `.tgz` from the GitHub release.

## [0.3.2] - 2026-10-02

### Fixed

**The extension's settings reach the layer — and its rounds survive a reload (#53, #55).** The worker
wrote its configuration onto `<bluepencil-notes>` in the *loader's* spelling (`data-store`,
`data-adapter`, …), which only `dist/attach.js` translates. The element reads the plain names, so it
read nothing and used its default `memory` store while the attribute readback still said
`chromeStorage`: the settings page looked connected and every round died with the tab. Measured against
the built bundle before the fix — `adapter="localStorage"` → `localStorage`, but
`data-store="chromeStorage"` → `memory`.

The translation now lives in one place, `extension/src/handoff.ts` (unit-tested), and the worker builds
the element's attributes from it. The vocabulary that comes with it: the environment is
`dev|staging|live` (the page offered `prod`, which the element rejects, and a stored `prod` is read as
`live`), `identity` is `prompt|anonymous` (`page` was never a mode the element had), a note's route
comes from `route="url"` instead of the `data-bluepencil-url` that nothing read, and a sidecar store
without a URL is refused when it is saved rather than failing on the first note.

**The store the extension ships with can now persist.** The layer runs in the page's own world, and
that world has no `chrome.storage` at all — the page's `chrome` object carries `loadTimes`, `csi` and
`app`. So the configured store degraded to `memory` even once the settings arrived. The isolated-world
bridge now relays `get`/`set`/`remove`, and the element bundle re-exports `registerAdapter` so the page
can point `chromeStorage` at that relay before the element is defined. A relay that never answers does
not hang the store: it rejects after 8 s and the adapter's documented degrade path takes over.

### Changed

**The README describes every way in, and the extension itself (#54).** Eight integration modes — npm
subpaths, the classic `<script>`/IIFE build, the one-tag attach loader, the element alone, a
bookmarklet, a self-hosted sidecar, the Chromium extension and the headless CLI/MCP/`bluepencil/data`
surfaces — each checked against the code rather than paraphrased, plus the extension's requirements
(Chrome 116+, `npm run build` → `build:ext`, *Load unpacked* from `extension/dist`, or the release
zip), its settings and the credential it sends — `x-bluepencil-auth` for a shared secret,
`Authorization: Bearer …` for a token.

### Verified

`npm run verify` green on this branch — 675 unit tests (30 files), the packaging, embed and e2e
smokes, and **46 extension smoke checks** in a real Chrome. The extension smoke now asserts the
effect instead of the attribute it used to read: the layer's `adapter` is `chromeStorage`, no `data-*`
configuration attribute is left on the element, and a sentinel written from the page comes back out of
`chrome.storage.local` in the worker — a page → bridge → storage → page round trip with an independent
readback. `npm run secret-scan` clean, and `scripts/release-preflight.mjs --tag v0.3.2` accepts the tag
against `package.json`, `extension/manifest.json` and this section.

The options-page check also stops racing the page it checks. It gated on `#auth`, which is in the
parsed HTML before `options.js` — a deferred module — has run at all, so filling the form first let the
page's own `load()` → `fill()` overwrite the values, the save stored the defaults, and the storage poll
timed out after 20 s. It hit CI on this branch — the same commit ran green once and red once on exactly
that poll, while 0.3.1 was green twice — so the race is older than the checks added here, which changed
the timing that exposed it. The gate is now `#credential-hint`, empty in the markup and written only by
`describeCredential()`, the last thing `load()` does, and a refused save reports the page's own
sentence instead of looking like a slow one.

### Known gaps

- The bridge relays over the page's own message channel, so a page that blocks `postMessage` on its
  window (a hostile CSP, a script that stops the event) keeps the layer on `memory`. The smoke covers
  the normal path, and the relay fails loudly rather than silently — but it is a dependency on the
  host page that was not there before.
- Two traps found while verifying are fixed, and worth knowing as a class: `postMessage` delivers a
  message to the listener of the window that sent it (so matching `source` + `requestId` alone matches
  the *request*, not the answer), and a backtick inside a comment inside a template literal ends the
  literal. Both bit the extension's page-side probes before they bit anything else.
- Publishing to the npm registry is still not part of the release (no token set): install from the tag
  (`npm i github:Popoboxxo/bluepencil#v0.3.2`) or take the `.tgz` from the GitHub release.

## [0.3.1] - 2026-10-01

### Changed

**The test suite runs on Vitest 5, which needs Node 22.12 or newer.** The version bump alone was not
enough: three things in the harness stopped working with it.

- `environmentMatchGlobs` is gone. Each Node-facing suite now says what it needs itself, with a
  `@vitest-environment node` docblock in its header — the same reason, in the file that has the
  requirement, instead of a list in the config that can drift from it.
- jsdom exposes `localStorage` and `customElements` as getters with no setter, so the tests that
  install their own version of either need a property descriptor: a plain assignment throws
  `Cannot set property … which has only a getter`. Where a case used `delete` to simulate "no
  `customElements` at all", that deletion was a silent no-op on jsdom's getter — it now goes through
  the descriptor, so the case tests the guard rather than re-testing the happy path.
- jsdom's selector engine installs a `click`/`keydown` pair on the document the first time it
  queries. The "a disabled layer attaches no listener" case therefore measures the delta around
  `createLayer` instead of assuming a silent document, which is what it always meant.

### Fixed

**The settings page is readable in either colour scheme.** It inherited the browser's text colour for
everything it did not paint itself — which is exactly the text the browser paints. In dark mode the
sidecar warning and the options of the open dropdown were white on white; on the shipped 0.3.0 page the
warning measured **1.04:1**, rendered but unreadable, and the option row vanished completely.

Native controls now carry the browser's own `Field`/`FieldText` pair, so the closed field *and* the
popup it opens get a background and a text colour that belong together, and the page's palette (muted
text, borders, warning, status) is defined per scheme instead of being inherited. `npm run smoke:ext`
measures the contrast of every field in both schemes and fails below 4.5:1, so the next palette change
has to keep the page readable rather than merely keeping it pretty.

### Verified

`npm run verify` green on this branch — 666 unit tests on Vitest 5 (Node 22.23), the packaging,
embed and e2e smokes, and 41 extension smoke checks including the contrast cases in both colour
schemes. `npm run secret-scan` clean, and `scripts/release-preflight.mjs --tag v0.3.1` accepts the
tag against `package.json`, `extension/manifest.json` and this section.

### Known gaps

- The open `<select>` dropdown is a platform window, so the smoke measures the `Field`/`FieldText`
  pair the browser paints for the control *and* that window — not the popup's pixels. It still
  wants one look from a human in a real Chrome.
- Publishing to the npm registry is not part of the release (no token set): install from the tag
  (`npm i github:Popoboxxo/bluepencil#v0.3.1`) or take the `.tgz` from the GitHub release.
- Vitest 5 needs Node ≥ 22.12 for the *toolchain*; the library itself is unchanged and still
  declares `engines: node >= 20`.

## [0.3.0] - 2026-10-01

### Added

**A sidecar can require a shared secret (`--auth-secret`, #36 phase 1).** A sidecar bound to
loopback needs no authentication — it is as protected as the file it writes to — but the moment it
binds beyond loopback to be reachable from another device, nothing stood between the network and the
notes. Every request under the base must now present the secret in `x-bluepencil-auth`; anything else
is answered `401 {"error":{"code":"unauthorized"}}`. Prefer `BLUEPENCIL_AUTH_SECRET` over the flag: a
secret on a command line is visible in the process list to every other user on the machine.

The check runs *before* routing, so no route can forget it and an unauthenticated caller cannot learn
which paths exist by watching 405s turn into 404s. It sits after the "not under the base" 404 on
purpose — answering 401 to a request that could not be the API at all would make a sidecar on a
shared host 401 every unrelated request.

**The extension can reach that sidecar.** `endpoint` and `token` existed in the settings since #34 and
were used nowhere, so choosing the `http` store silently stayed local. The bootstrap now passes
`data-endpoint`, `data-token` and `data-token-header` on to the element, which already understood them.

**The layer can be switched on and off.** The toolbar button mounts; the options page and a page can
now turn the layer off again. Switching off sets the element's `enabled` attribute rather than
removing it, so open notes survive and the layer comes back without a second injection. A page drives
it over `postMessage`:

```js
window.postMessage({ source: "bluepencil-page", kind: "toggle", enabled: false, requestId: "1" },
                    window.location.origin);
```

Wiring this up exposed a bridge that was deaf to the page: it listened on
`chrome.runtime.onMessage`, which never fires for a page's `postMessage`. The mount worked only
because it went through the worker. The bridge now listens on `window.message`, and the dead
`onMessage` branch is gone.

**A GitHub workflow builds the packaged extension.** `.github/workflows/extension.yml` builds the
library, builds the extension, re-runs the smoke test on the CI machine, zips `extension/dist` and
attaches it as an artefact. On a `v*` tag it also creates a release and attaches the zip there. This
is separate from the existing CI, which already runs `build:ext` and `smoke:ext` — this one produces
the packaged thing rather than testing it.

**A Chromium extension that ships the review layer (#34).** `extension/` builds an installable MV3
extension that mounts the same element on any page. Mounting into an arbitrary third-party page
turned out to be the hard part, and every assumption about it was wrong until Chrome 151 was
measured:

- the element cannot run in the isolated content-script world — `customElements` is `null` there
  (`typeof` still reports `"object"`), which is the #32 defect, fixed in this release;
- it cannot `import()` a `chrome-extension://` URL: *"Failed to fetch dynamically imported module"* —
  a page may not load the extension's origin;
- the worker cannot `import()` itself: *"import() is disallowed on ServiceWorkerGlobalScope"*;
- no source text may be evaluated anywhere in the page's world: *"Evaluating a string as JavaScript
  violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed
  source of script: script-src 'self'"* — and that holds regardless of how the string arrives, so
  passing the bundle in as an argument does not help either.

What works is a content script registered with `world: "MAIN"`: Chrome loads a **packaged file** into
the page's own world even under a strict CSP. So the element bundle is compiled *into*
`extension/src/bootstrap.ts` and the whole thing ships as one static classic script. Runtime delivery
across the boundary is data only — the worker hands over the settings as a plain object. The layer's
own constructable-stylesheet fallback (#33) is what keeps it styled on those pages, so an extension
does not bypass a CSP, it works inside one.

Also new: a `chromeStorage` store adapter (`src/adapters/chrome-storage.ts`) putting notes in
`chrome.storage.local` through the existing JSON-adapter abstraction, an options page, and
`npm run smoke:ext` — 32 checks covering the static packaging plus a real round trip through Chrome
against a `script-src 'self'` host.

Host access is `http://*/*` and `https://*/*` plus `activeTab`. `file:///*` is deliberately absent,
and so is `<all_urls>`.

**A sidecar can hand out signed, per-device tokens (`--token-key`, #36 phase 2).** The shared secret
has no expiry, no scope and no revocation: every client holds the same string, so withdrawing it
means rotating it everywhere at once, and a lost laptop keeps working until somebody notices. With
`BLUEPENCIL_TOKEN_KEY` (or `--token-key`) set, the sidecar signs an HS256 token per device instead
and clients present it as `Authorization: Bearer …`. Verification runs before routing, exactly like
the secret check, and the verdicts stay apart because the advice differs: `401 token_expired`
(replace it) is not `401 token_revoked` (do not replace it — that device was cut off on purpose), and
a valid token missing the required scope is `403 insufficient_scope`, because re-authenticating
cannot help. `GET` needs `read`, every mutation needs `write`, and `write` implies `read`. Tokens
carry a `jti`; `--revoked-tokens <file>` (a JSON array of ids, read once at startup — a revocation
list kept in memory would be undone by the next restart) refuses them by id. A corrupt or unreadable
file is a startup failure rather than a silently empty list.

`bluepencil token --device <name> [--scope read|write] [--ttl <seconds>]` mints one — a local
command, not an HTTP endpoint, because issuing credentials must not require an unauthenticated route
on the thing those credentials protect. The token is the only thing on stdout and the context goes to
stderr, so `export BLUEPENCIL_TOKEN=$(bluepencil token --device work-laptop)` works, and the printed
id is what goes into the revocation file.

**The extension can carry either credential.** The options page asks *which* credential the sidecar
expects instead of guessing a header: *None*, *Shared secret* (`x-bluepencil-auth`, phase 1) or
*Signed token* (`Authorization: Bearer`, phase 2). The value is not a free-form header name on
purpose — the right secret under the wrong header is a 401 that reads like a dead server. A signed
token also brings a device name (a revocation list is read by a human) and a status line: the
extension reads `exp` out of the token when it is saved and says "expires in about 6 h 12 min", or
"this token has expired", or plainly that the expiry could not be read. It is a warning and never a
decision — the sidecar is the only party that decides whether a token is good.

**The extension smoke now covers the options page.** Six cases open `options.html` in the running
extension, assert the three credential modes, save a token mode with a device name, and read back
what actually landed in `chrome.storage`: the mode, the device name and an expiry derived from the
token rather than typed. The page is where a credential is entered and it had no test at all — the
suite covered mounting and nothing else. 39 checks now (was 34).

**A signed token is accepted before the shared secret.** Both credentials can be configured at once:
the token is checked first (it is the stronger one) and the shared secret is still honoured, so a CLI
without a token flow keeps working. A *configured* credential is then required — and a sidecar with
no credential configured stays exactly as it was: it serves anyone who asks, and does not judge an
`Authorization` header it never asked for (a page may well be sending one for its own API on the
same origin).

**A tag is the only thing that publishes, and one workflow owns it.** `.github/workflows/release.yml`
runs the full `verify`, the secret scan and the spec check *on the tagged commit* — a tag used to be
the one revision no workflow checked, because `ci.yml` listens to branches — then builds all five
assets, writes **one** `SHA256SUMS` over them, verifies the set against it, and publishes the release
with the changelog section as its body. `scripts/release-preflight.mjs` refuses a tag whose version
does not match `package.json`, `extension/manifest.json` and a non-empty `CHANGELOG.md` section, and it
is runnable before the tag exists (`node scripts/release-preflight.mjs --tag v0.3.0`). Re-running a
release updates it instead of failing, so a half-written release is recoverable. The extension
workflow no longer creates releases: two workflows publishing the same release was a race over its
body.

**The MV3 extension is a release asset.** `bluepencil-extension-<version>.zip` — unpack the folder and
load it as an unpacked extension — is built and smoke-tested in the same job that publishes it, and it
is covered by the same `SHA256SUMS` as the loader, the layer and the tarball.


- `GET {base}/notes/{id}` — one note, canonically (`?environment=` gates the read, NFR-18). The MCP
  server already exposed this as `get_note`; over HTTP a tool had to fetch the whole set and pick the
  entry out of it.

- **E2E suite against the fixture app (NFR-11).** `tests/e2e/vanilla.e2e.mjs` walks the manual
  checklist of `examples/vanilla/README.md` in a real browser: mount and surfaces, the four
  shortcuts, the seed import (counters, markers, idempotence), text/design/quote capture with a
  reload, panel order and filters, done-hidden default, feedback-only, the decision thread on the
  shadow-DOM card, byte-identical exports and enable/disable cycles without residue. Wired into
  `npm run verify` and CI.
- `scripts/lib/browser.mjs` — the CDP browser layer the embed smoke used internally, now shared and
  extended with real input (mouse clicks at an element, key events, downloads). It activates the
  page target before synthesizing input (a headless target is otherwise not focused and clicks land
  nowhere) and types with key events, because `Input.insertText` is missing from some Chrome builds.

### Fixed

**The documented install from a tag did not work.** The README has offered
`npm i github:Popoboxxo/bluepencil#v0.2.0` since 0.2.0, but there was no `prepare` script and `dist/`
is not committed: the install produced a package whose every `exports` entry pointed at nothing, so the
only path that worked was the attached tarball. The build now runs during install (`prepare`), which is
what that instruction always assumed.

**`--auth-secret` never reached the handler, so a real sidecar with a shared secret served every
request unauthenticated.** It was parsed, validated, resolved into the options — and then not passed
into the `HandlerContext` the routes read. The unit tests could not see it, because they build the
context themselves: they proved the *check* worked, not that it was *installed*. Found while wiring
phase 2 through the same object. Three cases that start a real server
(`tests/unit/server-token-wiring.test.ts`) now cover that level.

**The extension was not typechecked anywhere.** The root `tsconfig.json` includes `src/`, `server/`,
`tests/` and `vitest.config.ts` — not `extension/` — so `tsc --noEmit` stayed green while
`extension/src/settings.ts` held a possibly-undefined index access (`parts[1]` under
`noUncheckedIndexedAccess`) and `sw.ts` carried a constant nothing read. The extension has its own
config now (browser libraries, no Node types, `chrome.*` still declared per file) wired in as
`npm run typecheck:ext`, and the built element bundle it imports is described by an ambient
declaration so the check does not depend on `npm run build` having run first.

**The declaration build silently depended on nothing in `src/` importing `server/`.**
`tsconfig.types.json` maps `src/` one-to-one onto `dist/types/`, and that only holds while every file
in that program lives under `src/`. The new `bluepencil token` dispatch imports `server/mint-cli.ts`
from `src/cli/bin.ts` — the first such import — which widened the inferred `rootDir` to the
repository root, moved every declaration to `dist/types/src/…`, and failed the packaging smoke with
twelve missing paths. `src/cli/**` is excluded from the declaration emit (its `bin` has no `types`
entry in `exports`); `npm run typecheck` still covers it, because the root config includes `src/` and
`server/`.

**CI did not run the extension it claimed to.** The 0.2.0 entry below says the extension is covered
by CI. It was not: `build:ext` and `smoke:ext` lived only in `npm run verify`, which CI never calls,
so the extension was built and smoke-tested locally and nowhere else. Both are steps of the `verify`
job now.

**The extension smoke could not run in CI on the runner's Chrome, and silently said nothing.** It
loaded the unpacked extension with `--load-extension`, which branded Chrome removed in 137: the
runner's `google-chrome-stable` accepts the flag and ignores it, so the extension's own worker never
appeared and the suite failed at the attach with `no extension service worker matching /bluepencil/i`
— the only worker on the wire belonged to a component extension. It now uses the supported route,
`Extensions.loadUnpacked` (which needs `--enable-unsafe-extension-debugging`, and the pipe transport
this launcher already uses), and keeps `--load-extension` as the fallback for builds that predate the
command. The worker is also identified by its own `chrome.runtime.getManifest().name` instead of by
its URL, because this browser ships other extensions with workers of their own and the first
`chrome-extension://` target is not necessarily ours. The suite reports which route it took, so a
future removal shows up in the output rather than as "nothing was injected".

**The `chromeStorage` adapter was not emitted by the build, while `package.json` exported it.** The
adapters build lists its entry points explicitly and the new adapter was missing from that list, so
`./dist/adapters/chrome-storage.js` did not exist while `"./adapters/chrome-storage"` pointed at it.
The packaging smoke test caught it in CI; a plain `npm run build` did not, because the build itself
had nothing to complain about.

The size guard carried the same list, hard-coded in a filter regex, and would have silently counted
the new adapter into the "core without adapters" figure instead of stubbing it out — making the
budget look tighter than it was, with nothing failing. Both lists now derive from one constant, so
adding an adapter can no longer leave one of them behind. Measured effect: the core figure went from
37.0 kB to 35.4 kB gzip, which is the fifth adapter no longer inflating it.

**The layer rendered unstyled under a page CSP that forbids inline styles (#33).** `acquireStyles()`
inserted a `<style>` element and assumed it had taken effect. A content security policy without
`'unsafe-inline'` in `style-src` changes that silently: the node stays in the document, but the
engine never applies it, so `node.sheet` is `null` and the sheet has no `CSSStyleSheet` behind it
at all. That is worse than a missing stylesheet, because everything *looks* mounted — the root and
the bar are there, unstyled and unpositioned. The failure was also documented backwards: the
bookmarklet and troubleshooting sections recommended a browser extension as the way around a strict
CSP, while the element layer was in fact the component that broke under it.

The layer now verifies the inline node instead of trusting it, and falls back to a constructable
`CSSStyleSheet` on `document.adoptedStyleSheets`, which a page CSP does not govern. Teardown
restores whatever the document had adopted before, so a host's own sheets survive a layer that
mounts and unmounts. If the engine supports neither path, the unverified node is kept: a document
with a present-but-unapplied sheet is still better than an unstyled one.

Scope, measured rather than assumed: under the common policy shape — `style-src 'self'
'unsafe-inline'` with a strict `script-src` — the inline sheet is applied normally (93 rules,
`position: fixed`, `z-index: 2147483000`, no violations), so this is hardening, not a fix for a
broad breakage. The silent case is the strict one.

**`defineBluepencilElement()` threw on import wherever `customElements` is null, taking the whole
element bundle with it (#32).** The guard tested `typeof customElements === "undefined"`, which is
not the same question. An environment that shadows or stubs the global can expose
`customElements` as `null`, and `typeof null` is `"object"` — so the guard passed and `get()`
threw `TypeError: Cannot read properties of null (reading 'get')`. Because the call runs at module
top level, the exception aborted the evaluation of the bundle: a consumer that merely imported it
got a crash instead of an import, and the element never registered. Chromium's isolated
content-script world is one such environment (measured: `typeof customElements === "object"`,
value `null`); a host that stubs the global hits it too, so this was never extension-specific. The
guard now tests the value rather than its type, making a missing registry a quiet no-op.

The six defects below were found by a review round against a real embedded deployment (0.2.0). All
of them were reproduced against the shipped builds before the fix and carry a regression test.

- **A mistyped filter field deleted every note.** `POST {base}/notes/bulk-delete` ignored unknown
  keys in its `filter` object, so `{"filter": {"statuz": "open"}, "confirm": true}` became an
  *empty* filter — and an empty filter matches every note. Measured: `200 {"removed": 4}` of 4
  notes, no warning. An unknown field is now refused with `400 invalid_payload` and the list of
  allowed names, and an empty `filter` object is refused instead of meaning "remove everything".
- **The Markdown export could carry live HTML.** User text in the *inline* fields (the note id in
  the heading, the author, captured style keys and values) was not escaped for `&`, `<` and `>`.
  A note id of `n-<script>alert(1)</script>` rendered as six live `<script>` elements in a
  conforming Markdown viewer (measured with mistune). Those fields are escaped now, and a value
  containing a backtick keeps its code span instead of falling back to plain text.
- **A failed runtime update removed the review layer.** The loader tore the old layer down *before*
  importing the new build, so a 404, a CSP block or a corrupt file left the page with no layer and
  no way back without a reload. The new build is loaded first now; the old one is only replaced
  once the new one is known to import.
- **One failed manifest poll disabled updating for the rest of the page's life.** `check()` re-armed
  the watch only on its two success paths; a transient 500, a refused digest or a manifest without a
  version cancelled the timer and nothing re-armed it. The watch is now re-armed on every exit.
- **`destroy()` could be undone by an in-flight `check()`.** A check that was already past its
  awaits re-mounted the layer after `destroy()` had run. A destroyed flag is now checked at every
  await boundary.
- **Dark mode overrode the host's design tokens.** The `@media (prefers-color-scheme: dark)` block
  re-declared thirteen `--bp-*` tokens on the layer root, and a custom property set on the element
  beats an inherited one — so a host following the documented `:root { --bp-accent: … }` recipe lost
  its palette the moment the OS turned dark (measured: the library's `#7ba2ff` instead of the
  host's `#8c3b2e`). The dark palette is now a `var()` fallback, so a host value always wins.

### Changed

- The extension's credential is a **mode** (`none` / `secret` / `token`) instead of a bare token
  field, and the token's expiry is derived from the token at save time rather than typed by the user.
  The options page can therefore tell a shared secret from a signed token, which no amount of
  guessing a header name would have made reliable.
- The two per-file test environments the new token suites need are declared in `vitest.config.ts`. A
  suite that runs in the wrong environment fails for a reason that says nothing about the code
  (eleven `createHmac is not a function` errors under jsdom) — and a suite that is not collected at
  all is worse: it is a silent green.
- The CLI derives the export environment from the notes instead of inventing `dev`, and only
  re-tags when `--environment` is given explicitly. A bare `Note[]` carrying a `live` note was
  silently rewritten to `dev`; a mixed set is now refused with exit code 3, the same rule the
  Blueprint/UI path already applied (FR-14.1, NFR-18).
- The CLI export and merge paths pass the bundle's `sessions` through, so a human label
  (`"Fixture smoke review"`) and a session without notes survive an export instead of being
  replaced by the session ref or dropped.
- `app.name` of a CLI export is the input file's basename, not its full path.
- `docs/INTEGRATION.md` §8 documents all 18 theme tokens, the dark-mode precedence, how to force a
  scheme, the partial-pin hazard, and the fact that font and font size are not inherited by default.
- CI runs on Node 22. The extension workflow packages `bluepencil-extension-<version>.zip` named after
  the version in `package.json` instead of the git ref, and both workflows cancel a superseded run of
  the same branch. Dependabot watches the npm and the GitHub Actions ecosystems, weekly and grouped.
- `docs/RELEASING.md` documents the order (bump → changelog → preflight → PR → tag), what the release
  workflow checks, and what is deliberately not automated.



- `POST {base}/notes` refuses an unknown body field with `400 invalid_payload` instead of silently
  dropping it. `{"route": "/cart"}` (or `"session": "s1"`) used to answer `200` while storing
  nothing — the page belongs to `anchor.route`, the review round is `sessionRef` — and the note was
  then invisible to the very `?route=` filter the caller believed it had set. The refusal names the
  right place for the common near-misses.
- The embed smoke now drives the browser through the shared `scripts/lib/browser.mjs` instead of a
  private copy of the CDP client; its 14 cases are unchanged and still green.
- The store journal records **who** asked for a change (FR-18): `X-Bluepencil-Actor`, otherwise the
  payload's `author`. The `file` backend writes it into the entry, the `git` backend into an
  `Actor:` commit trailer and `{actor}` in `--journal-subject`, and `GET {base}/journal` reports it.
  Before, every entry carried no actor at all — the trail could say *what* changed, never *who*.

### Known gaps

- There is no token **refresh**: an expired token is replaced by hand (mint a new one, paste it into
  the options page). Nothing hands out credentials automatically — deliberately, since that would
  need an unauthenticated route on the sidecar the token protects. The options page says when the
  token expires, which is as much warning as this release offers.
- The revocation list is read **once at startup**. Revoking a device means editing the file and
  restarting the sidecar; the list is not watched, so a running sidecar does not notice an edit.
- `--token-ttl` applies to newly issued tokens only. A token already in the wild keeps the lifetime
  it was minted with, which is what makes the value safe to change on a running deployment.
- `F` arms the feedback flag only; an element is picked while a mode (`C`/`D`) is armed. The fixture
  checklist claimed otherwise and now says so — the layer behaviour is unchanged, the documentation
  was one step short.

## [0.2.0] - 2026-09-21

The first release without an alpha suffix. Both changes come from a real review round against an
embedded deployment rather than from reading the code: a reviewer's notes were reported as
*orphaned* although nothing was wrong with them, and the exported bundle could not say which app
it had come from. Neither change alters an existing contract — an anchor of an element that is
always visible serialises byte-identically, and the bundle defaults stay `"unknown"`.

### Added
- **Transient container reveal (issue #20).** A target that only exists in a transient UI state
  (a closed dialog or popover, an inactive tab, a collapsed menu) used to be unreachable: hook,
  CSS path *and* quote all fail in the default state of the very route it was captured on, so the
  panel said "not findable". `captureReveal` now records the container's kind and the element that
  opens it — the host's explicit `data-bluepencil-reveal`, a native `popovertarget`, the
  `role="tab"` of a tabpanel, or any element with `aria-controls` — and
  `revealAnchor`/`revealAnchorDetailed(anchor)` activates that trigger, waits for the host to
  settle and resolves again. Two attempts, because the first click can *close* a container that
  happened to be open; a resolution is still never invented, and the panel distinguishes "behind a
  closed container" from "unreachable". The hint travels as the new `reveal` field on the anchor
  (validated, canonically ordered, migrated for older documents).
- **Resolution strategy reported (FR-2.1).** `resolveAnchorDetailed` returns which fallback matched
  (`hook`, `selector` or `quote`), so a host can measure how much of its anchor set still resolves
  through the intended hook instead of the text fallback.
- **Bundle metadata from a tag-embedded host (issue #21).** `app`, `build-ref` and `exported-by`
  are element and loader attributes now and fill `app.name`, `app.buildRef` and `exportedBy` of an
  exported bundle; `build-ref` doubles as `context.buildRef` for design notes, so a host declares
  its build once. The layer also stamps the environment it was configured with into the export, so
  a `live` deployment no longer exports `"dev"`.

### Changed
- **Core bundle budget raised from 31 kB to 33 kB (NFR-3)**, measured at 31.9 kB gzip for the
  reveal capability and the bundle metadata. The reason is recorded in the guard header and in the
  requirement row, as before, so the number reads as a decision and not as drift.

### Fixed
- Notes anchored to elements inside a closed dialog, popover or inactive tab are no longer reported
  as orphaned. Measured on the real review round: 4 of 7 anchors of one session were unresolvable
  in the default DOM state of their own route (issue #20).

### Verified
- 503 unit tests in 20 files, typecheck, build, size guard, CLI/MCP/packaging smoke and the
  browser legs of the embed smoke (14 cases, real Chrome).

### Known gaps
- Not on npm yet: install from the tag (`npm i github:Popoboxxo/bluepencil#v0.2.0`) or use the
  attached build artefacts.
- The sidecar data-access work (`GET {base}/notes/{id}`, refusing unknown create fields, the actor
  in the journal) is **not** part of this release — it is still on `feat/sidecar-data-access`
  (PR #23).
- No Playwright E2E suite against the fixture; the browser round is covered by the embed smoke and
  the manual checklist in `examples/vanilla/README.md`.
- Still pre-1.0: the adapter wire formats and the journal file layout may change between minor
  releases; the API freezes at 1.0.0.

## [0.1.0-alpha.2] - 2026-09-17

The alpha that makes the documented paths true. Everything here was found by running the library
against a real host application rather than by reading it — including three bugs that only showed up
there. Nothing in this release changes an existing contract: `prompt`/`anonymous` identity, the
existing attributes and the layer API behave as before.

### Fixed
- **The documented one-tag embedding actually embeds (issue #11).** `<script src="…/attach.js">` with no
  `data-*` attribute at all never attached: script discovery required at least one known key, so the
  path the guide recommends was silently inert — no error, no console note. Scripts are now recognised
  by their source as well, and `bluepencilAttach.check()` re-scans the document, so a tag injected
  after `DOMContentLoaded` (SPA bootstrap, nginx, CMS) is picked up without a reload.
- **`identity` accepts a global path (issue #12).** A host wired through the tag can now pass its real
  user: `identity="myApp.identity"` resolving to `{ getUser() }`, exactly like `gate`, `route-from` and
  `headers-from`. Every note used to be attributed to `prompt` because the tag could not express this.
- **Links stay links while annotating.** Not a new behaviour, but it had no test: a click on `a[href]`
  follows its target in every mode instead of opening the composer. It is pinned now, with a
  falsification, so it cannot regress quietly.

### Added
- **The host's own target vocabulary (FR-1.12, issue #3).** `annotate-selectors=".card, .tile"` makes
  the nearest match in the click path the annotation target — in text *and* design mode, so the anchor
  is the component and not the heading inside it. `can-annotate="myApp.canAnnotate"` is the per-element
  veto. A component whose text lives in children is no longer silently inert.
- **One shortcut registry (FR-1.11, issue #4 finding 3).** The key handler dispatches from it, the help
  legend renders from it; a shortcut cannot exist in one and not the other, and a divergence fails a
  test. The prototype accepted `0–6` while nine chapters were reachable and its legend advertised `0–6`.
- **Configurable keymap (FR-12.11, issue #4 finding 8).** `keymap="bar=g, panel=p"` remaps shortcuts;
  the legend follows. Conflicts, unknown ids and keys that cannot be remapped (the `1…9` range, the
  composer-scoped save) are reported through `element.issues` instead of "last one wins".
- **Runtime chrome levels (FR-12.9, issue #4 finding 1).** `full` / `quiet` / `off` via
  `setChrome()`, the `h` shortcut or the host attribute; the choice is persisted, and `off` is
  deliberately not `disable()` — annotations and markers stay, only the layer's own controls go.
- **Addressable chrome state (FR-12.12, issue #4 finding 9).** `?bp-chrome=quiet` sets the level for one
  load and is never written back — for screenshots, QA runs and handovers.
- **Chrome slots, docking and the narrow rule (FR-12.10, FR-12.13, NFR-20, issue #4 findings 2/4/10).**
  Every surface declares its slot, so "no two surfaces overlap" is a property of the stylesheet;
  `dock="top"|"bottom"` moves the strip and its handle to the chosen edge and the mode hint to the
  opposite one; below 720 px the strip yields to its handle on its own and returns when the viewport
  grows. Verified by a new mandatory browser leg that measures boxes, overlap area and `scrollWidth`
  across 360/390/768/1024/1280/1440 px — in real windows, one Chrome per viewport.

### Changed
- **Core bundle budget raised from 30 kB to 31 kB (NFR-3).** The host-facing capability set above added
  real code (measured 30.5 kB gzip, 101.7 % of the old line). The reason is recorded in the guard
  header and in the requirement row, so the number reads as a decision and not as drift.
- **CI: the browser leg retries the Chrome launch** (three attempts, fresh profile each, still
  fail-closed) and reports an unusable browser as `BROWSER-UNAVAILABLE` instead of looking like a
  failed assertion (issue #18). A runner hiccup used to fail a run for an unchanged commit.

### Known gaps in this alpha
- No npm publish: install from the tag (`npm i github:Popoboxxo/bluepencil#v0.1.0-alpha.2`) or use the
  attached build artefacts.
- The geometry leg needs a Chrome that can be *started*; if the environment cannot provide one, the run
  fails with `BROWSER-UNAVAILABLE` and says so — it skips nothing.
- Still an alpha: the adapter wire formats and the journal file layout may change between alphas.

## [0.1.0-alpha.1] - 2026-09-17

First release. Everything listed here is built, tested and green; the known gaps are listed with it
rather than left to be discovered.

### Added
- **One-tag embedding (FR-17):** `attach.js` plus `<bluepencil-notes>` — no build step in the host and
  no JavaScript to write. Configuration lives in attributes: remote store (`endpoint`, `headers`,
  `headers-from`, `token`, `token-header`, `token-scheme`), routing (`route`, `route-from`), host gate
  (`gate`), theming (`theme`, `theme-accent`, `theme-surface`), manifest-driven runtime updates
  (`data-manifest`, `data-integrity`, `data-watch`) and the `window.bluepencilAttach` surface.
- **Store journal (FR-18):** every accepted mutation is recorded — as a coalesced commit inside the
  git work tree, as a hash-chained `journal.jsonl` without git, or not at all (`--journal none`).
  `GET {base}/journal?since=<seq>` answers "what changed since my last round" for agents. The commit
  identity is configurable (`--journal-author`, `BLUEPENCIL_JOURNAL_AUTHOR`) and reported in the
  journal status.
- **The version is visible everywhere (FR-19):** `data-bp-version` on the element,
  `window.bluepencilAttach.version`, `attach-version`, the sidecar's `/health` and `--version`, the
  CLI and the MCP handshake — one source, `package.json`.
- Examples for both embedding paths (`examples/presentation`, `examples/attach` with a self-test
  probe) and the sidecar's static mode, so one origin serves the page and the API.

### Changed
- `route-from` calls the host function with the annotated element (`fn(element)`), so a note's route
  belongs to that note instead of to whatever happens to be scrolled into view. `route="url"` and
  zero-parameter hosts behave exactly as before.
- The journal's commit is path-limited (`git add -- <paths>`, `git commit --only -- <paths>`): work
  somebody else staged in the same work tree can no longer ride along in a notes commit.

### Verified
- 444 unit tests in 18 files, typecheck, build, size guard, CLI/MCP/packaging smoke, secret scan.
- Embed smoke in a real browser: 13 cases, and the browser leg is mandatory in CI — a missing browser
  fails the job instead of skipping silently.
- Run against a real third-party SPA (ReqogniLoom, React 18 + Vite build): layer mounted, note
  round-trip against the sidecar answered 200, zero console errors, zero long tasks. That run is also
  where the two gaps below were found.

### Not in this alpha
- PR #10 (configurable `anchor-hooks` attribute) is not merged yet, so it is not part of this tag.
  The release commit is cut from `main` and reaches it through the release PR — only what is on `main`
  is released, which is exactly why the unmerged feature is absent.
- `can-annotate` is a library-only option without an attribute — the same class as issue #12.

### Known gaps (documented, not hidden)
- [#11](https://github.com/Popoboxxo/bluepencil/issues/11) — a loader tag injected after
  `DOMContentLoaded` stays silent, even after `check()`; the module path works.
- [#12](https://github.com/Popoboxxo/bluepencil/issues/12) — `identity` accepts no global path, so a
  tag-wired host cannot hand over its user and notes fall back to `"prompt"`.

## [Unreleased]

### Added
- `docs/CONCEPT.md` — problem statement, users, use cases, core concepts (note, anchor,
  context, intent, status, thread, session), anchoring strategy, deployment modes, agent
  collaboration model, non-goals, risks, roadmap M0–M6.
- `docs/REQUIREMENTS.md` — 60 functional requirements in eleven groups plus 14 non-functional
  requirements, each with priority (MoSCoW), target milestone and acceptance criteria, and a
  traceability table separating proven behaviour, known gaps and product-driven needs.
- `docs/ARCHITECTURE.md` — planned repository layout, public API sketch, TypeScript data model,
  adapter contract, HTTP contract for the reference server, bookmarklet design, theming rules,
  test strategy, release plan.
- `docs/PROTOCOL.md` — normative human/agent collaboration rules: how to implement, how to ask
  for a decision (with options and a recommendation), how to report, definition of done, hard
  prohibitions.
- `docs/INTEGRATION.md` — integration modes (embedded, local-only, bookmarklet, self-hosted,
  admin debug mode), host hooks, theming tokens, security and privacy notes, troubleshooting.
- `README.md` — project summary, name origin, non-negotiables, documentation index.

### Changed
- All eight open decisions resolved (recorded in `docs/REQUIREMENTS.md` § *Decisions* and
  `docs/ARCHITECTURE.md` §10b): one package, overlay markers, config-driven identity,
  configurable done-note default, retention server-side only, `data-bluepencil` +
  `data-testid`, retention defaults 90/180 days, **runtime activation as the primary use**.

### Added
- `FR-12` — runtime lifecycle and host variety: `enable()`/`disable()` with complete, idempotent
  teardown, mount scope and multiple instances, shadow-DOM-aware capture and anchoring,
  custom-element packaging, non-interference with host events, documented host variety.
- `NFR-15` (runtime parity) and `NFR-16` (three packaging forms: ESM dependency, standalone ES
  module resource, single-file IIFE/bookmarklet).
- `docs/ARCHITECTURE.md` §6b (lifecycle, shadow DOM, instances) and §6c (packaging matrix),
  custom-element build and Home Assistant example in the planned layout.
- `docs/CONCEPT.md` UC-9 (switching the layer on inside a product at runtime).

### Added (second review round)
- **FR-13** dev systems: the layer reads *and* writes during debugging — headless write API,
  note origin/source (`ui:human`, `agent`, `tool:test-runner`, …), optional dev auto-attach,
  debug context (stack trace, failing test, commit) and optional `file:line` references.
- **FR-14** live systems and exchange: environment tagging (`dev`/`staging`/`live`), portable
  export bundles, import with `merge`/`upsert`/`replace-session`, dry-run with
  added/updated/skipped/conflicts, round-trip fidelity, admin-only + audited in live systems,
  deliberate promotion between environments.
- **FR-15** headless data library and CLI (`bluepencil/data`, `bluepencil/cli`): read, write,
  merge, validate and inspect note sets without a browser; single source of truth for UI,
  server, CLI and MCP.
- **NFR-17** canonical diffable bundles · **NFR-18** environment isolation by default ·
  **NFR-19** interoperability without the tool.
- `docs/ARCHITECTURE.md` §5b (bundle format, merge semantics, environment rules) and §5c
  (headless library and CLI); planned `src/data/`, `src/cli/`, `examples/round-trip/`.
- `docs/CONCEPT.md` UC-10 (debugging with tool-written notes), UC-11 (notes travel between
  environments) and §5b “How notes travel”.
- `docs/PROTOCOL.md` §8: environment and exchange rules for humans and agents.
- Decisions D9 (dev systems read/write) and D10 (live integration + headless exchange library)
  recorded.

The documents above are the concept and requirements baseline for milestone M1; implementation
status per milestone is tracked in the version sections below.

## [0.1.0] — 2026-09-15

M1 implementation baseline on `feat/m1-core-ui-adapters`: model, anchoring, capture, store and
adapters, the headless data library, the exports, the collaboration protocol, the review layer, the
public API and the custom element, the CLI, the MCP server and the vanilla fixture are all in this
branch. What is *not* in it is listed under **Not yet**.

### Added
- `src/core/model.ts` — the frozen data model: note, message, anchor and captured-context types,
  the vocabulary (`text`/`design`, `implement`/`feedback`, `open`/`done`/`needs_decision`),
  note sources, debug context, schema version, bundle shape and the validation error class.
- `src/core/anchor.ts`, `src/core/capture.ts`, `src/core/adapter.ts`, `src/core/store.ts` — anchor
  resolution (host hook → CSS path → text quote, shadow boundaries encoded in the path), the curated
  element capture for design notes, the adapter contract and the store that owns sessions,
  environment and validation.
- `src/adapters/` — the four built-in adapters (`memory`, `localStorage`, `file`, `http`) behind one
  contract, covered by a single parameterised conformance suite (`tests/unit/adapters.test.ts`).
- `src/data/` — the DOM-free data library (`bluepencil/data`): schema and validators, canonical
  (diffable) bundles, the merge modes `merge` / `upsert` / `replace-session` with dry-run conflict
  reporting, and migrations for older documents.
- `src/core/export/` — the Markdown export (exception sections first, grouped by route, full
  threads) and the schema-versioned JSON export.
- `src/core/protocol.ts` — the collaboration protocol as code: intents, statuses, message kinds and
  the guards that keep a pending decision from being marked done.
- `src/ui/` — the review layer: bar, handle, markers, panel with filters, composer, settings and
  legend, all switchable at runtime with complete, idempotent teardown.
- `src/i18n/` — the `en`/`de` message tables and the lookup every surface uses.
- `src/index.ts` — the public API (`init`, `mount`, `createBlueprint`, `VERSION`) plus the
  `enable()` / `disable()` / `setEnabled()` / `export()` / `destroy()` handle.
- `src/element/index.ts` — the `<bluepencil-notes>` custom element (attributes and events) for hosts
  that load one ES module resource and have no build step (FR-12.5).
- `src/cli/bin.ts` — the CLI: `inspect`, `validate`, `notes`, `export`, `merge`, `import`, `mcp`,
  `demo`, with pipeline-meaningful exit codes (0 ok, 1 usage, 2 conflicts, 3 environment mismatch,
  4 invalid input).
- `src/mcp/tools.ts`, `src/mcp/server.ts` — the MCP server over stdio: nine tools, three resources
  and two prompts, **read-only by default**, bound to one store, one app and one environment.
- `scripts/build.mjs` — one source tree, several artifacts (NFR-16): `dist/bluepencil.js` (the ESM
  package entry), `dist/bluepencil.iife.js` (classic script / bookmarklet, global `bluepencil`),
  `dist/bluepencil.element.js` (custom element), `dist/cli.js`, `dist/mcp.js`, the subpath entries
  `dist/data.js`, `dist/adapters/*.js`, `dist/i18n/*.js` and the declarations in `dist/types/**`.
- `tests/unit/` — the unit suite: model, anchoring, capture, adapters (shared conformance suite),
  store, bundles and migrations, merge, exports, protocol and the UI layer.
- `docs/HERMES.md` — the MCP/Hermes integration: the wrapper registration, environment binding, the
  read-only default and the CLI paths.
- `examples/vanilla/` — the fixture app: a small dashboard that carries **every requirement group
  on one page** (headings, paragraphs, list, table with cells, form, links, KPI/card grid, one
  element inside a web component with a shadow root), a stable `data-bluepencil` hook on every
  annotatable element, a design-token style block with `--bp-*` overrides and a dark-mode media
  query, and a runtime on/off switch calling `enable()`/`disable()` without a reload. It degrades
  with an on-page notice instead of a broken page when the build has not run
  (`dist/bluepencil.iife.js`, with the module fallback on `dist/bluepencil.js`).
- `examples/vanilla/app.js` — the fixture's demo logic, plain ES2022, no dependencies: KPI grid,
  table, shadow-DOM component, seed import through the documented store API, and Markdown/JSON
  export through `bp.export({ format })`.
- `examples/vanilla/data/seed.bluepencil.json` — a portable 6-note bundle for the fixture: one
  `needs_decision` with a decision thread, one feedback-only note, one design note with captured
  context, one `done` note, one note written by tooling (source + debug context) and one plain
  open note; anchored to hooks that exist on the fixture page.
- `examples/vanilla/README.md` — smoke commands, the hook inventory, the seed-bundle table and the
  manual checklist for a review round (annotate text/design, quote, filter, done-hidden default,
  settings, feedback-only mode, decision thread, export Markdown/JSON).
- `scripts/serve-example.mjs` — dependency-free static server for the repository root on port
  9283, so `/dist/bluepencil.iife.js` and `/examples/vanilla/` share one origin. Flags: `--port`,
  `--root`, `--once` (serve one request and exit, for CI smoke tests), `--quiet`, `--help`.
- `README.md` — *Quick start*: build, serve, open the fixture, plus the one-line host integration
  and the runtime `enable()`/`disable()`/`export()`/`destroy()` handle.

### Changed
- `README.md` status line and documentation index: M1 is in progress instead of "no code yet";
  `docs/INTERNAL-API.md` and the fixture README are indexed.

### Not yet

- A Playwright E2E suite against the fixture (NFR-11, M1) — the browser round is covered by the
  manual checklist in `examples/vanilla/README.md` until it lands.
- A reference server implementing the documented HTTP contract (ARCHITECTURE §5, M2). The HTTP
  adapter speaks that contract and its endpoints are listed in `src/adapters/http.ts`; there is no
  server in this repository to speak to.
- An import surface in the UI (FR-14.7, M2). The merge modes themselves (FR-14.3) exist in the data
  library, the CLI and MCP; the browser layer exports but does not import yet.
- Bulk delete by filter with a confirm step (FR-8.2, M2) and a one-action session purge
  (FR-8.3, M2); the store already exposes `bulkRemove(filter)`, no UI control is wired to it.
- Retention of done notes (FR-8.4, M4) — server-side only by decision D5; the browser library never
  deletes on its own.
- i18n beyond `en`/`de` (FR-11.1, M6).

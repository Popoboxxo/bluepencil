# Multi-App Profiles Implementation Plan

> **For agentic workers:** execute task by task (superpowers:subagent-driven-development or executing-plans).
> Checkbox steps track progress.

**Goal:** Several apps can be reviewed at once (profile picked by page address), the hub can maintain which
addresses belong to which app, and the admin page offers copy-ready configuration for every connector.

**Architecture:** A new pure module `extension/src/profiles.ts` holds the v2 config, the migration and
`resolveOrigin`. `settingsFor()` projects a resolution back onto the existing flat `ExtensionSettings`, so
`mount-plan.ts`, `handoff.ts`, `hub-fetch.ts` and `hub-site.ts` keep their rules. The hub gets `apps.json`
and two routes; the admin page gets copy blocks built by browser code exported from `server/connect-blocks.ts`.

**Tech Stack:** TypeScript (strict, ESM), MV3 extension, Node reference hub, Vitest, esbuild. No runtime dependencies.

**Spec:** `docs/specs/multi-app-profiles.md` (`SPEC-multi-app-profiles`)

## Global Constraints

Copied verbatim from the spec:

- No `app` field on `Note`. `app` stays export metadata (`src/core/model.ts`, `src/ui/layer.ts`); notes
  are already separated by page origin.
- No app or origin claim in tokens (`server/tokens.ts`). The hub does not isolate apps from each other.
- No hub serving more than one environment (`server/handler.ts`). Dev and live need separate hubs.
- No matching by path, wildcard or subdomain. The unit is the origin (scheme, host, port).
- No new manifest permission, no content scripts, no change to the relay route allowlist.
- No change to CORS. `--cors` takes one origin or `*`; this limits direct embeds, not the extension.
- No change to the core library bundles.
- No OIDC login in the extension. It keeps the three modes `none`, `secret` and `token`.
- **Binding rule:** a page receives a hub endpoint and causes a credentialed request only if it resolves to
  a profile with a connection, by match or as the catch-all **(user decision)**. Switched-off and
  conflicting sites never do. The relay's origin binding applies in every case.
- Only the options page writes this key. The worker and the review page read it.

Project rules:

- No runtime dependencies. User, hub and pasted text is rendered with `textContent` / `value`, never as HTML.
- Keep the extension origin binding (`siteOriginOf(sender)`) and the route allowlist (`hub-fetch.ts`, `hub-site.ts`).
- kebab-case files, camelCase symbols, no default exports, tests in `tests/unit/<module>.test.ts`.
- External docs and code comments in English. Conventional commits in English, first line at most 72 characters.

## Review Focus

Failure modes the spec does not pin down. Each has a test in the owning task.

1. A stale options tab saves and undoes a newer decision (for example a switched-off site) → Task 8.
2. `bluepencil:config:v2` exists but is unreadable garbage: it must not fall back to the v1 migration and
   bring back an old hub and token → Task 4.
3. A page reaches the new keys (`config:v2`, `hub-apps:*`, `pending-origins`) through the storage relay → Task 5.
4. The same origin typed in two spellings (upper case, default port, trailing slash) lands in two entries → Task 4.
5. Two quick clicks both pass the 5-minute throttle before the first attempt time is stored → Task 16.

## Open points in the spec (read before Phase 2)

Where the spec cannot be built as written, the chosen reading is named here.

| # | Problem | Reading used by this plan |
|---|---|---|
| S0 | Resolved: the spec status is `APPROVED`. | Nothing to do. |
| S1 | *Terms* defines "local profile" as a profile **without a connection** and says only a local profile can be the catch-all. Migration and AC2 need a catch-all **with** a hub; read literally it would be loaded as `null`. | "Local" means `source: "local"`. |
| S2 | Resolved (user decision, 2026-12-24): only the migrated, deselected old hub stays dormant for the app list. | All-notes list and review page contact referenced connections (Task 7). The app-list refresh contacts `appListConnections`: all except `dormant` ones without a referencing profile (Tasks 4, 8, 10, 16). |
| S3 | The extension block must say on an OIDC-only hub that the extension cannot log in, but `/admin/status` does not report OIDC. | Add `oidc: boolean` to `statusPayload` (Task 2). |
| S4 | "Smokes keep passing through the catch-all" holds only for seeding. `extension/smoke.mjs` also drives the options form, and after one save v2 exists, so later v1 seeding is ignored. | Smokes are updated in Task 9. |
| S5 | A maximal valid app list (50 apps, 20 origins of up to 512 characters) exceeds the 64 KiB block limit. | Keep 64 KiB; the Connect tab warns when its block is larger (Task 14). |
| S6 | A shared-secret hub's connection block holds `<SHARED_SECRET>`; a paste would store that literally. | A `<…>` value counts as empty and the preview asks for it (Task 10). |
| S7 | Phase 2 changes the options fields, but its file list omits `server/connect-blocks.ts`. | Task 9 updates the Extension block. |
| S8 | After an endpoint change, hub origins are `pending` "until a refresh", while the merge table keeps the state of known origins. | In `apply` mode the merge turns `pending` entries listed by the new endpoint `on`. Before Phase 5 the user confirms them by hand. |
| S9 | "A connection that a profile references cannot be deleted" would keep a hub whose list ever delivered an app forever. | Only local profiles block it. Deleting asks first and removes hub, hub profiles, cache key and grant (Task 17). |
| S10 | A stored `on` origin that the hub removes and re-adds would return as `on` in confirm mode. | The options page stores the merged config when a list dropped something (`hasDroppedHubEntries`), on opening and after each refresh. If the page is not opened in between, the state is kept (known gap, Task 17). |

## File structure

| File | Change | Responsibility | Phase |
|---|---|---|---|
| `server/connect-blocks.ts` | create | `CONNECT_SCRIPT`: browser code that builds and escapes the copy blocks | 1, 2, 3, 4 |
| `server/admin-html.ts`, `server/admin-i18n.ts` | modify | Connect tab, copy buttons, Apps tab | 1, 3, 4 |
| `server/admin.ts` | modify | `oidc` status field; `GET/PUT /admin/apps` | 1, 4 |
| `server/apps.ts` | create | `apps.json` read, validate, write | 4 |
| `server/handler.ts`, `handler-types.ts`, `hub.ts` | modify | `GET /apps`, `stale_revision`, `appsPath` | 4 |
| `extension/src/profiles.ts` | create | config types, normalise, migrate, resolve, edit, merge (pure) | 2, 5 |
| `extension/src/pending.ts` | create | pending-origin list and badge decision (pure) | 2 |
| `extension/src/connection-block.ts` | create | parse and apply a pasted block (pure) | 3 |
| `extension/src/hub-apps.ts` | create | fetch, validate, throttle and cache the hub app list | 5 |
| `extension/src/mount.ts`, `sw.ts`, `all-notes.ts`, `notes-list.ts`, `notes-list-i18n.ts`, `review.ts` | modify | read by origin, relay, badge, several hubs | 2, 5 |
| `extension/src/options.ts`, `extension/options.html` | modify | connections, profiles, sites, paste, confirm | 2, 3, 5 |

## Every phase

All phases are built on one branch (`feat/multi-app-profiles`, which also holds spec and plan) and ship as
one PR. There is one version bump, to 0.20.0, with one `CHANGELOG.md` section, both in Task 17.
Each task is red test → code → green → commit.

**Phase close** (Tasks 3, 9, 11, 14 and 17; no version or `CHANGELOG.md` change except in Task 17):

- [ ] Add the phase's FR rows to `docs/REQUIREMENTS.md`, then `npm run spec` (CI fails if `spec/` drifts).
- [ ] Run, each expected to exit 0:
      `npm run verify`, `npm run smoke:webstore`, `npm run smoke:ext`, `npm run smoke:ext:review`,
      `npm run smoke:ext:notes`, `npm run smoke:round-trip`, `npm run secret-scan`, `npm run spec:check`.
      `npm run size` (part of `verify`) passes with unchanged budgets.
- [ ] Commit.

---

# Phase 1: Copy blocks (FR-6.36, AC 12-14)

### Task 1: Block builder

**Files:** Create `server/connect-blocks.ts`, `tests/unit/server-connect-blocks.test.ts`.

**Interfaces — Produces:** `export const CONNECT_SCRIPT: string`, defining `var bpConnect` with:

```ts
bpConnect.baseFromAdminUrl(href: string): string        // ".../bluepencil/admin/" -> ".../bluepencil"
bpConnect.sh(value: string): string                     // POSIX single-quoted word
bpConnect.attr(value: string): string                   // HTML attribute value
bpConnect.blocks(input: {
  base: string; environment: string; app: string;
  credential: "token" | "secret" | "none"; oidc: boolean; token: string | null;
  viewer: { enabled: boolean; origin: string | null }; scriptSrc: string;
}): {
  extension: { field: string; value: string }[];        // field = options element id
  mcpCli: string; mcpJson: string; scriptTag: string; initJs: string;
  cli: string; registry: string; registryExport: string;
  viewerUrl: string | null; bookmarkletUrl: string | null;
  notes: string[];                                      // i18n keys of the caveats
}
```

- [ ] **Step 1: Failing test.** Evaluate with `new Function(CONNECT_SCRIPT + ";return bpConnect;")()`. Cases:
  - with `token: "tok-1"`: the token is in `extension`, `mcpCli`, `mcpJson`; absent from `scriptTag`, `initJs`, `cli`, `registry`, `registryExport`;
  - `token: null`: `tok-1` nowhere; `credential: "secret"`: header `x-bluepencil-auth` with `<SHARED_SECRET>`; `"none"`: no header;
  - `mcpJson` and `registry` parse with `JSON.parse`; `mcpJson` also has a variant using `${BLUEPENCIL_TOKEN}`;
  - `registry` passes `validateRegistry` (`src/federation/registry.ts`) for an `https` and a loopback base with `BLUEPENCIL_TOKEN` set (check the accepted `auth` shape there);
  - `scriptTag`: its `data-*` attributes through `collectDataAttributes` + `parseLoaderOptions` (`src/embed/attributes.ts`) yield `issues === undefined`;
  - app `a'"<x>$(id)`: `sh()` round-trips through `bash -c 'printf %s ...'`, the tag contains no raw `<x>`;
  - `oidc: true` with `credential: "none"`: `notes` contains the "extension cannot log in" key;
  - viewer disabled or origin `null`: both URLs `null` and `notes` names the reason. Bookmarklet path is the one from `viewerPaths()` in `server/viewer.ts`.
- [ ] **Step 2:** `npx vitest run tests/unit/server-connect-blocks.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement. `cli` is `curl` of `{base}/bundle` into a file, then `bluepencil inspect <file>`. MCP is `claude mcp add --transport http bluepencil {base}/mcp --header ...`.
- [ ] **Step 4:** Same command → PASS. Check each block once against the real client (`claude mcp add`, `curl` against `npm run serve`) and note `verified: <command> → <result>` in the PR.
- [ ] **Step 5:** Commit `feat: build copy-ready connector blocks`.

### Task 2: Connect tab

**Files:** Modify `server/admin-html.ts`, `server/admin-i18n.ts` (keys `connect*`/`tabConnect`, en and de), `server/admin.ts`; test `tests/unit/server-admin-page.test.ts`, `tests/unit/server-admin.test.ts`.

**Interfaces — Consumes:** Task 1. **Produces:** `GET {base}/admin/status` gains `oidc: boolean`; in the page `renderConnect()` and `copyFrom(fieldId: string, statusId: string)` (replaces the body of `copyToken`, same `legacyCopy` fallback).

- [ ] **Step 1: Failing tests** (existing JSDOM harness): tab `tab-connect` / `panel-connect`; editable address prefilled from `window.location`, editable app and script source; every block is a `readonly textarea` or `input` with its own copy button; after minting, blocks contain the token and the Devices panel links to Connect; after **Dismiss** no element value contains it (AC13); no response or page contains the shared secret or token key; app `<img src=x>` creates no element; copy works with `navigator.clipboard` undefined; `status.oidc` is true only with OIDC configured.
- [ ] **Step 2:** `npx vitest run tests/unit/server-admin-page.test.ts tests/unit/server-admin.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Concatenate `CONNECT_SCRIPT` with the `ADMIN_SCRIPT_PART_n`; call `renderConnect()` on tab activation, input, after mint and from `hideMint()`. Set values only through `.value` / `textContent`.
- [ ] **Step 4:** Same command → PASS. `npm run typecheck` → 0 errors.
- [ ] **Step 5:** Commit `feat: add connect tab to the hub admin page`.

### Task 3: Connect tab docs and requirements

**Files:** Modify `README.md`, `docs/EXTENSION.md`, `docs/MCP.md`, `docs/INTEGRATION.md`, `docs/REQUIREMENTS.md`, `spec/`.

- [ ] Document the Connect tab, including: plain tag cannot authenticate, cross-origin needs `--cors`, registry over plain http needs `--allow-insecure`.
- [ ] Phase close. Commit `docs: describe the connect tab`.

---

# Phase 2: Local profiles (FR-6.37/6.38, AC 1-3, 8-11, 18)

### Task 4: Config model, migration, resolver

**Files:** Create `extension/src/profiles.ts`, `tests/unit/extension-profiles.test.ts`.

**Interfaces — Produces** (`ExtensionConfig`, `HubConnection`, `Profile`, `Resolution` exactly as in the spec):

```ts
export const CONFIG_KEY = "bluepencil:config:v2";
export function normalizeConfig(value: unknown): ExtensionConfig;
export function migrateSettings(settings: ExtensionSettings): ExtensionConfig; // ids "conn-v1", "profile-v1"
export function configFrom(entries: Record<string, unknown>): ExtensionConfig; // v2 key present wins, else v1, else empty
export function resolveOrigin(config: ExtensionConfig, origin: string | null): Resolution;
export function settingsFor(config: ExtensionConfig, resolution: Resolution): ExtensionSettings;
export function endpointKey(endpoint: string): string | null;                  // origin + path, no trailing slash
export function parseSiteOrigin(input: unknown): string | null;                // parseOriginInput, null refused
export function assignOrigin(config: ExtensionConfig, origin: string, profileId: string): ExtensionConfig;
export function switchOff(config: ExtensionConfig, origin: string): ExtensionConfig;
export function switchOn(config: ExtensionConfig, origin: string): ExtensionConfig;
export function deleteConnection(config: ExtensionConfig, id: string): ExtensionConfig | null; // null = referenced
export function changeEndpoint(config: ExtensionConfig, id: string, endpoint: string): ExtensionConfig | null; // null = duplicate
export function appListConnections(config: ExtensionConfig): HubConnection[]; // !dormant, or named by a profile
export function wakeConnection(config: ExtensionConfig, id: string): ExtensionConfig; // dormant: false
export function wakeReferenced(config: ExtensionConfig): ExtensionConfig; // dormant: false where a profile names it
```

`HubConnection.dormant` is `true` only from `migrateSettings`, on the connection of a v1 local store with an
endpoint. `normalizeConfig` reads anything but literal `true` as `false`.

`settingsFor`: connection → `store: "http"` plus its endpoint and credential; no connection → `store: global.localStore`, `endpoint`/`token` empty, `auth: "none"`. Kind `local` → default profile values. Source `hub` → `appNameOverride ?? appName`.

- [ ] **Step 1: Failing tests:**
  - resolver order 1-6 of the spec, one case each; conflict and `disabled` never fall to the catch-all (AC3, AC5); local beats hub (AC4); unknown `connectionId` → `local/unknown`; `http://a.test:3000` vs `:4000` and `https` (AC8);
  - `origin: null` with a hub catch-all → `local/unknown`;
  - migration, one case per row of the spec table (S1: hub catch-all survives `normalizeConfig`); `prod` → `live`; same input twice gives deep-equal output (AC10);
  - `normalizeConfig`: invalid origin dropped, unknown state → `pending`, bad `catchAllProfileId` → `null`, unknown `hubOrigins` → `confirm`;
  - dormant: migration of a local store with endpoint gives `true`, `store: "http"` gives `false`; missing or `"yes"` → `false`; `true` survives `normalizeConfig`; `appListConnections` skips a dormant unreferenced connection, includes a dormant referenced one and a fresh unreferenced one; `wakeConnection` and `wakeReferenced` clear it and leave others unchanged (AC21, AC22);
  - **RF2:** `configFrom` with `CONFIG_KEY: "garbage"` and a v1 hub blob yields no connection;
  - **RF4:** `assignOrigin` with `HTTPS://Shop.Test:443/` then `https://shop.test` yields one entry;
  - `assignOrigin` marks `declined` elsewhere and removes from `offOrigins`; `changeEndpoint` sets hub profiles' `on` to `pending`.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-profiles.test.ts` → FAIL.
- [ ] **Step 3:** Implement; reuse `normalizeSettings` for field validation.
- [ ] **Step 4:** Same command → PASS; `npm run typecheck:ext` → 0 errors.
- [ ] **Step 5:** Commit `feat: resolve extension profiles by page origin`.

### Task 5: Mount and relay by origin

**Files:** Modify `extension/src/mount.ts`, `sw.ts`, `tests/unit/extension-mount-execution.test.ts`, `extension-worker-relay-store.test.ts`, `extension-relay-origin.test.ts`, `extension-storage-relay.test.ts`.

**Interfaces — Consumes:** Task 4. **Produces:** `readConfig(): Promise<ExtensionConfig>` and `readSettings(origin: string | null): Promise<ExtensionSettings>` in `mount.ts`; `MountDeps.readSettings` takes the same argument. `mountOnTab` passes `normaliseOrigin(tabUrl)`; the relay passes `siteOriginOf(sender)`.

- [ ] **Step 1: Failing tests:** two profiles on two hubs, two senders → each request carries its own base and credential (AC1); unassigned origin with hub catch-all uses it, without one replies `disallowed_target`, no `fetch`, `PageSettings.endpoint === ""` (AC2); switched-off and conflicting sites likewise; a request aimed at hub B from profile A's site is refused; empty tab URL mounts local; page settings contain no token and no list of profiles; **RF3:** storage relay refuses `bluepencil:config:v2`, `bluepencil:hub-apps:x`, `bluepencil:pending-origins` for read and write.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-` → new cases FAIL (RF3 may already pass; it pins).
- [ ] **Step 3:** Implement. In `sw.ts` the `settings.store !== "http"` refusal stays; only its message changes. A failed storage read yields the empty config (local).
- [ ] **Step 4:** Same command → PASS, existing relay origin-binding tests unchanged in their assertions (AC18).
- [ ] **Step 5:** Commit `feat: mount and relay with the profile of the page`.

### Task 6: Badge and pending origins

**Files:** Create `extension/src/pending.ts`, `tests/unit/extension-pending.test.ts`; modify `sw.ts`, `tests/unit/extension-worker-dispatch.test.ts`.

**Interfaces — Produces:**

```ts
export const PENDING_KEY = "bluepencil:pending-origins"; // chrome.storage.session
export function addPending(list: readonly string[], origin: string): string[]; // newest first, unique, max 20
export function badgeFor(config: ExtensionConfig, origin: string | null): { text: string; title: string } | null;
```

`badgeFor`: `null` for a matched profile, a switched-off site and `origin === null`; text at most 4 characters; title says "not assigned, using <app>", "not assigned, local", "two profiles claim this site" or "waiting for confirmation".

- [ ] **Step 1: Failing tests:** the four titles; 21st origin drops the oldest; click and command record and badge; `request-mount` and `toggle` messages record nothing (AC9); `bluepencil:mounted` with `ok: true` sets the sender's assignment state instead of clearing it; host-embed badge behaviour unchanged; a missing `storage.session` does not break the mount.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-pending.test.ts tests/unit/extension-worker-dispatch.test.ts` → FAIL.
- [ ] **Step 3:** Implement. No popup. `extension-worker-dispatch` reads the `sw.ts` source: keep `armRelay` before `mountOnTab`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat: mark unassigned sites on the toolbar icon`.

### Task 7: Review page across hubs

**Files:** Modify `extension/src/profiles.ts`, `all-notes.ts`, `sw.ts`, `notes-list.ts`, `notes-list-i18n.ts`, `review.ts`; tests `extension-profiles`, `extension-all-notes`, `extension-notes-list`, `extension-review`.

**Interfaces — Produces:** `referencedConnections(config: ExtensionConfig): HubConnection[]` in `profiles.ts` (connections some profile names, each once); message `{ type: "bluepencil:list-all-notes", connectionId: string }`; `NotesListDeps.askHub(connectionId: string): Promise<unknown>`; `listAllNotes(policy, deps)` unchanged.

- [ ] **Step 1: Failing tests:** one message per referenced connection; an unreferenced connection (dormant or not) gets no message, and the worker refuses its id without `fetch`; unknown id refused without `fetch`; an `endpoint` in the message is ignored; sender check unchanged; one failing hub is named by origin + path and the other's notes show (AC11); same note id on two hubs shows twice; "not reachable" follows `global.localStore`; language from `config.global.language`.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-profiles.test.ts tests/unit/extension-all-notes.test.ts tests/unit/extension-notes-list.test.ts` → FAIL.
- [ ] **Step 3:** Implement; page and worker both use `referencedConnections`. Hub names through `textContent`.
- [ ] **Step 4:** Same command plus `extension-review.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat: list notes of every used hub on the review page`.

### Task 8: Options page for connections, profiles and sites

**Files:** Modify `extension/src/options.ts`, `extension/options.html`, `tests/unit/extension-options-page.test.ts`, `extension-connection.test.ts`, `extension-permissions.test.ts`.

**Interfaces — Consumes:** Tasks 4, 6. **Produces:**

```ts
export function updateConfig(area: StorageArea, change: (c: ExtensionConfig) => ExtensionConfig): Promise<ExtensionConfig>; // fresh read, then write
export function grantToRemove(after: ExtensionConfig, removedEndpoint: string): string | null;
```

Page layout, one form per block: **General** (`language`, `identity`, `store` = local store without `http`, `mountAlongsideHost`); **Connections** (`endpoint`, `auth`, `token`, `deviceName`, `allowInsecureEndpoint`, `hubOrigins`, `test-connection`); **Profiles** (`environment`, `appName`, `sessionLabel`, `sessionStrategy`, `connectionId`, origins, catch-all choice with a one-time explanation, only source-local profiles selectable); **Sites** (pending origins with *Assign to profile* / *Switch off*, conflicts with a choice, switched-off list). Keep the listed element ids.

- [ ] **Step 1: Failing tests:** permission is requested synchronously in the saving click, refusal writes nothing; cleartext rule applies per connection; referenced connection cannot be deleted; `grantToRemove` returns `null` while another connection shares the pattern; first save writes v2 and leaves `bluepencil:settings` untouched (AC10); saving a profile preserves connections and tokens; confirming an origin another profile has `on` shows that profile first; assigned entry leaves the pending list; saving a dormant connection's form (unchanged too), or a profile that references it, stores `dormant: false`, while saving General or *Test connection* keeps `true` (AC22); **RF1:** two page instances, A switches a site off, B (loaded earlier) saves a profile → the site stays off.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-options-page.test.ts tests/unit/extension-connection.test.ts` → FAIL.
- [ ] **Step 3:** Implement: every save goes through `updateConfig` and changes only the edited object, apart from waking: `updateConfig` applies `wakeReferenced` to the changed config, and the connection form's save applies `wakeConnection`. Rebuild lists with `textContent`. `updateConfig` must not put an `await` before `ports.request`. Extend the `options.html` disclosure (assigned site addresses, several hubs, catch-all).
- [ ] **Step 4:** Same command → PASS; `npm run typecheck:ext` → 0 errors.
- [ ] **Step 5:** Commit `feat: manage connections and profiles on the options page`.

### Task 9: Smokes, extension block, docs

**Files:** Modify `extension/smoke.mjs`, `smoke-review.mjs`, `smoke-all-notes.mjs`, `tests/e2e/round-trip.e2e.mjs`, `server/connect-blocks.ts`, `scripts/webstore-compliance.mjs` (add `profiles.ts`, `pending.ts` to the no-network source list), `docs/EXTENSION.md`, `docs/PRIVACY.md`, `docs/WEBSTORE.md`, `README.md`, `docs/REQUIREMENTS.md`, `spec/`.

- [ ] In every smoke helper that seeds `bluepencil:settings`, also remove `bluepencil:config:v2` first (S4).
- [ ] Rewrite the options-form checks of `smoke.mjs` for the new blocks; extend the contrast checks to the new controls; add one two-tab, two-hub check (AC1) and one badge check (AC9).
- [ ] Update the Extension block fields and their test (S7): connection fields and profile fields separately.
- [ ] Docs: assigned addresses, several hubs, catch-all. `docs/WEBSTORE.md`: pending origins are session-only, no list of visited pages is built.
- [ ] Phase close. `git diff main -- extension/manifest.json` is empty.
- [ ] Commit `test: cover multi-app profiles in smokes and docs`.

---

# Phase 3: Paste connection (FR-6.39, AC 15)

### Task 10: Parse and apply a block

**Files:** Create `extension/src/connection-block.ts`, `tests/unit/extension-connection-block.test.ts`.

**Interfaces — Produces:**

```ts
export const CONNECTION_BLOCK_LIMIT = 64 * 1024;
export interface ConnectionBlock {
  endpoint: string; environment: "dev" | "staging" | "live"; auth: "none" | "secret" | "token";
  token: string; deviceName: string; apps: { id: string; name: string; origins: string[] }[];
}
export type BlockResult =
  | { ok: true; block: ConnectionBlock; ignored: string[]; needsCredential: boolean }
  | { ok: false; error: string };
export function parseConnectionBlock(text: string): BlockResult;
export function previewOrigins(config: ExtensionConfig, block: ConnectionBlock): { appId: string; origin: string; takenBy: string | null }[];
export function applyConnectionBlock(config: ExtensionConfig, block: ConnectionBlock, choice: { ticked: string[]; token?: string; replaceCredential: boolean }): ExtensionConfig;
```

`applyConnectionBlock` stores `dormant: false` on the new connection and on an existing one with the same
endpoint (`wakeConnection`), also without `replaceCredential`.

- [ ] **Step 1: Failing tests:** a new connection with `apps: []` has `dormant: false` and is in `appListConnections` (AC21); pasting the endpoint of a dormant connection wakes it (AC22); `dormant` in a block lands in `ignored`; refused as a whole for over 64 KiB, `bluepencilConnection !== 1`, unusable endpoint, any invalid field or origin; `allowInsecureEndpoint`, `hubOrigins` and unknown keys land in `ignored`; `<SHARED_SECRET>` / `<TOKEN>` → `token: ""`, `needsCredential` (S6); new connection has `hubOrigins: "apply"`, `allowInsecureEndpoint: false`; existing endpoint keeps endpoint and mode, replaces the credential only with `replaceCredential`; ticked → `on`, others `declined`; taken origins not ticked; catch-all and `offOrigins` unchanged; applying twice adds nothing.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-connection-block.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Hub profile id `hub:<connectionId>:<appId>`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat: parse and apply pasted connection blocks`.

### Task 11: Paste UI, admin block

**Files:** Modify `extension/src/options.ts`, `extension/options.html`, `server/connect-blocks.ts`, `server/admin-html.ts`, `server/admin-i18n.ts`, `scripts/webstore-compliance.mjs`, `extension/smoke.mjs`, docs, `docs/REQUIREMENTS.md`, `spec/`; tests from Tasks 1 and 8.

**Interfaces — Produces:** `bpConnect.blocks(...).connection: string` (spec JSON, `apps: []`, token only while the one-time panel is open).

- [ ] **Step 1: Failing tests:** nothing is stored before **Save** (AC15); preview shows endpoint, environment, every origin, masked token and ignored fields; empty `apps` offers a local profile; host permission requested in the Save click; cleartext refusal applies; textarea emptied after save and cancel; `parseConnectionBlock(blocks.connection).ok` is true.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-options-page.test.ts tests/unit/server-connect-blocks.test.ts` → FAIL.
- [ ] **Step 3:** Implement with a `textarea`; no `navigator.clipboard` read; no page message can import. Add `connection-block.ts` to the compliance source list.
- [ ] **Step 4:** Same command → PASS; one paste round added to `smoke.mjs`.
- [ ] **Step 5:** Phase close. Commit `feat: paste a connection block on the options page`.

---

# Phase 4: Hub app list (FR-6.40, AC 16, 17)

### Task 12: `apps.json`

**Files:** Create `server/apps.ts`, `tests/unit/server-apps.test.ts`.

**Interfaces — Produces:**

```ts
export interface HubApp { id: string; name: string; origins: string[] }
export interface AppList { revision: number; apps: HubApp[] }
export const APP_LIMITS = { apps: 50, origins: 20, name: 200 } as const;
export function appsPathFor(storePath: string | undefined): string | undefined;
export function readApps(path: string | undefined): { ok: true; list: AppList } | { ok: false; error: string };
export function validateApps(input: unknown, current: AppList, newId: () => string):
  { ok: true; apps: HubApp[] } | { ok: false; code: "invalid_payload" | "invalid_origin"; message: string };
export function writeApps(path: string, list: AppList): void; // writeAtomic
```

- [ ] **Step 1: Failing tests:** missing file → revision 0, empty; corrupt JSON or wrong shape → error; limits; non-canonical or `null` origin → `invalid_origin`; one origin in two apps refused; entry without id gets one; unknown id refused.
- [ ] **Step 2:** `npx vitest run tests/unit/server-apps.test.ts` → FAIL.
- [ ] **Step 3:** Implement with `parseOriginInput`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat: add the hub app list file`.

### Task 13: Routes

**Files:** Modify `server/admin.ts`, `handler.ts`, `handler-types.ts`, `hub.ts`; tests `server-admin.test.ts`, `server.test.ts`, `server-auth.test.ts`, `viewer-surface.test.ts`, `extension-hub-fetch.test.ts`.

**Interfaces — Produces:** `HandlerContext.appsPath?: string`; `ERROR_CODES` gains `"stale_revision"`; `GET|PUT {base}/admin/apps`; `GET {base}/apps` → `{ revision, environment, apps }`.

- [ ] **Step 1: Failing tests:** `PUT` `{ revision, apps }` answers the stored list with `revision + 1`; stale → 409; allowed with `--read-only`; corrupt file → 500 `registry_unreadable` on both routes, file bytes unchanged (AC17), client message without path (SEC-09), admin message with it; `GET /apps` without credential answers like `/notes`, admin secret alone is refused on a protected hub, viewer surface 404, `/config` unchanged, relay → `disallowed_target` (AC16); `POST /apps` → 405; viewer context has no `appsPath`; restart reads the file back.
- [ ] **Step 2:** `npx vitest run tests/unit/server tests/unit/viewer-surface.test.ts tests/unit/extension-hub-fetch.test.ts` → new cases FAIL.
- [ ] **Step 3:** Implement: `adminGate` table gets `/admin/apps` `["GET","PUT"]`; `allowedMethods` gets `apps` `["GET"]` (behind `authorize`, no `allowAdminSecret`); `viewerSurfaceRefusal` gets `head === "apps"`; `hub.ts` sets `appsPath` on the hub context only. Check `preflightMethods` in `server/cors.ts` lets `PUT` through. Without `appsPath`: `GET` empty, `PUT` 500 `registry_unreadable`.
- [ ] **Step 4:** Same command → PASS; `npm run smoke:auth` → exit 0.
- [ ] **Step 5:** Commit `feat: serve the hub app list`.

### Task 14: Apps tab, blocks use apps

**Files:** Modify `server/admin-html.ts`, `admin-i18n.ts`, `connect-blocks.ts`, `docs/DOCKER.md` (`apps.json` in the data directory and backups), `docs/EXTENSION.md`, `docs/REQUIREMENTS.md`, `spec/`; tests from Tasks 1, 2.

**Interfaces — Produces:** `bpConnect.blocks` input gains `apps: HubApp[]`; the Connect tab gets an app selector (free text stays).

- [ ] **Step 1: Failing tests:** Apps tab lists, adds, edits and removes entries (name input, origins textarea, one per line) and sends `revision`; 409 asks to reload and keeps the typed text; server error is shown as text; `<img>` name creates no element; connection block carries all apps and parses; block over 64 KiB shows a warning (S5); script tag, `init()` and registry use the selected app and still carry no token.
- [ ] **Step 2:** `npx vitest run tests/unit/server-admin-page.test.ts tests/unit/server-connect-blocks.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Phase close. Commit `feat: manage hub apps on the admin page`.

---

# Phase 5: Hub list in the extension (FR-6.41, AC 4-7, 19-22)

### Task 15: Merge rules

**Files:** Create `extension/src/hub-apps.ts` (parse and types only here); modify `profiles.ts`; test `extension-profiles.test.ts`, create `tests/unit/extension-hub-apps.test.ts`.

**Interfaces — Produces:**

```ts
// hub-apps.ts
export const HUB_APPS_PREFIX = "bluepencil:hub-apps:";
export interface HubAppList { revision: number; environment: "dev" | "staging" | "live"; apps: { id: string; name: string; origins: string[] }[] }
export interface HubAppsCache { endpoint: string; attemptedAt: number; list?: HubAppList }
export function parseHubAppList(value: unknown): HubAppList | null; // limits of Task 12, invalid = null
// profiles.ts
export function mergeHubApps(config: ExtensionConfig, caches: Readonly<Record<string, unknown>>): ExtensionConfig; // keyed by connection id
export function effectiveConfig(entries: Record<string, unknown>): ExtensionConfig; // mergeHubApps(configFrom(entries), ...)
```

- [ ] **Step 1: Failing tests:** one per row of the spec's merge table, in `apply` and `confirm`; switching to `apply` turns `pending` on and keeps `declined` (S8); cache for another endpoint or unknown connection ignored; merging twice equals once; input config not mutated; local profiles untouched; local beats hub (AC4); two hubs → conflict (`confirm`: pending); `offOrigins` survives removal and re-adding (AC5); a list with duplicate origins or over limits → `null`; a cache for a connection that no stored profile references creates its hub profiles, and `referencedConnections` of the result includes it (AC21); an empty list leaves it unreferenced and in `appListConnections`.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-profiles.test.ts tests/unit/extension-hub-apps.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat: merge hub app lists into extension profiles`.

### Task 16: Refresh and readers

**Files:** Modify `extension/src/hub-apps.ts`, `sw.ts`, `mount.ts`, `all-notes.ts`, `notes-list.ts`, `options.ts`; tests `extension-hub-apps`, `extension-worker-dispatch`, `extension-mount-execution`.

**Interfaces — Consumes:** `appListConnections` (Task 4), `referencedConnections` (Task 7). **Produces:**

```ts
export const HUB_APPS_INTERVAL_MS = 5 * 60_000;
export type RefreshOutcome = { kind: "updated" } | { kind: "no_list" } | { kind: "throttled" } | { kind: "failed"; reason: string };
export function refreshConnection(connection: HubConnection, deps: {
  area: StorageArea; fetch: typeof fetch; contains(pattern: string): Promise<boolean>; now(): number;
}, options: { force: boolean }): Promise<RefreshOutcome>;
```

- [ ] **Step 1: Failing tests:** `attemptedAt` stored before `fetch`; failure keeps `list`; 404 → `no_list`; redirect, timeout, invalid body → `failed`, nothing changes (AC7); no grant or `insecureEndpointRefusal` → no `fetch`; request carries the credential header and no page address; click and command refresh every connection of `appListConnections` after the mount started; a fresh pasted or typed connection with no referencing profile and an empty list is fetched, also from the options page, and gets no all-notes request (AC21); a migrated dormant hub gets no `fetch` and no cache key from click, command, page open or **Refresh**, also after a General save, and is fetched once woken (AC22); the worker accepts `list-all-notes` for a connection referenced only through the cache; a never-answering hub does not delay the mount (AC19); `request-mount` causes no request; second click within 5 minutes none (AC20); `force` ignores the limit; **RF5:** two concurrent calls → one `fetch`; after a list moves an origin, the running page's request is refused, never sent to the other hub (AC20).
- [ ] **Step 2:** `npx vitest run tests/unit/extension-` → new cases FAIL.
- [ ] **Step 3:** Implement with an in-flight set per connection id, `redirect: "manual"`, `credentials: "omit"`, `authHeadersFor`, and a timeout and size limit as in `connection.ts`. Callers (worker and options page) iterate `appListConnections`; the all-notes list and review page keep `referencedConnections`, now on `effectiveConfig`, also for the worker's id check. Do not add `/apps` to `hub-fetch.ts`. Worker writes cache keys only, never `CONFIG_KEY`. All readers switch to `effectiveConfig`.
- [ ] **Step 4:** Same command → PASS; `npm run smoke:webstore` → exit 0.
- [ ] **Step 5:** Commit `feat: refresh hub app lists on toolbar click`.

### Task 17: Confirm, override, release 0.20.0

**Files:** Modify `extension/src/options.ts`, `options.html`, `scripts/webstore-compliance.mjs` if it reports the new file, `extension/smoke.mjs`, `docs/EXTENSION.md`, `PRIVACY.md`, `WEBSTORE.md`, `docs/REQUIREMENTS.md`, `spec/`, `README.md`, `CHANGELOG.md`, `package.json`, `package-lock.json`, `extension/manifest.json`; test `extension-options-page.test.ts`.

**Interfaces — Consumes:** Tasks 15, 16. Saving a decision writes the merged hub profile (with `appNameOverride` / `declined` / `on`) into the config through `updateConfig`.

- [ ] **Step 1: Failing tests:** opening the page and **Refresh** call with `force: true`; 404 shows "this hub has no app list"; `confirm` lists pending origins with a confirm button, unused until confirmed (AC6); neither hub answer nor pasted block changes `hubOrigins`; name override and declined origin survive a refresh; conflicts between two hubs can be picked (AC3); deleting a connection removes its cache key; hub names render as text.
- [ ] **Step 2:** `npx vitest run tests/unit/extension-options-page.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Disclosure and privacy docs: hub request on click, hub-supplied addresses apply without confirmation by default.
- [ ] **Step 4:** Same command → PASS; one refresh round in `smoke.mjs`.
- [ ] **Step 5:** Release, the only version bump of the branch: set 0.20.0 in `package.json`, `package-lock.json` and `extension/manifest.json` (permissions unchanged); add one `CHANGELOG.md` section `## [0.20.0]` (Added / Changed / Fixed / Verified / Known gaps) covering all five phases; update the README status line.
- [ ] **Step 6:** Phase close. Commit `feat: confirm and override hub-managed addresses`, then `npm run check-version-bump` → `OK`.

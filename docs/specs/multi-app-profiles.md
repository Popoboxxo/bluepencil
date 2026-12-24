# Several apps at once: extension profiles, hub app list, copy-and-paste setup

> Status: APPROVED (approved by the user 2026-12-24)
> Items marked **(proposal)** have not been confirmed by the user.
> Items marked **(settled in review)** are gaps the reviewer closed against the code on 2026-12-23. The
> user has not confirmed them either.
> Items marked **(user decision)** were decided by the user (D1, D2, D5, D6, D7, D8). Items marked
> **(settled in revision)** are consequences filled in while applying those decisions, not confirmed.
> Trace anchor: `spec-id: SPEC-multi-app-profiles`
> Builds on: [extension-relay-origin-binding.md](extension-relay-origin-binding.md) (stays in force)

## Problem

1. To connect the extension or any other client, the operator has to collect URL, credential,
   environment and syntax from several places. The hub admin page hands out a token and nothing else.
2. The extension has one flat settings object (`chrome.storage.local["bluepencil:settings"]`,
   `extension/src/settings.ts`): one app name, one hub, one credential, one environment, applied to every
   page. Reviewing several apps means rewriting the options each time.

## Intent and goals

- The admin page offers everything needed to configure the extension and every other connector, ready to
  copy.
- Several apps can be reviewed at the same time. The extension picks app, hub, credential and environment
  from the **address of the page**.
- The hub can maintain which addresses belong to which app. Local settings override the hub.

## Non-goals

- No `app` field on `Note`. `app` stays export metadata (`src/core/model.ts`, `src/ui/layer.ts`); notes
  are already separated by page origin.
- No app or origin claim in tokens (`server/tokens.ts`). The hub does not isolate apps from each other.
- No hub serving more than one environment (`server/handler.ts`). Dev and live need separate hubs.
- No matching by path, wildcard or subdomain. The unit is the origin (scheme, host, port).
- No new manifest permission, no content scripts, no change to the relay route allowlist.
- No change to CORS. `--cors` takes one origin or `*`; this limits direct embeds, not the extension.
- No change to the core library bundles.
- No OIDC login in the extension. It keeps the three modes `none`, `secret` and `token`.

This replaces the v1 decision in `docs/plans/federation-0.10.md` to have exactly one endpoint profile in
the extension.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| Local profiles by page address only | small, no hub change, user in full control | every browser and every colleague types the same addresses |
| Manual choice per tab | no mapping to maintain | a wrong choice sends one app's notes and credential to another; extra click on every page; needs a popup |
| Hub-managed addresses only | maintained once | the hub decides where the extension sends its credential; useless without a hub or for private addresses (`localhost`) |
| **Mix: local profiles plus hub-managed addresses, local wins** (chosen by the user) | maintained once, user keeps control, works without a hub | two sources, so precedence rules are needed |

## Design

### Terms

- **Profile:** app name, hub endpoint, credential, environment, list of page origins.
- **Connection** **(proposal)**: endpoint plus credential, stored once and referenced by profiles. Several
  apps on one hub then share one token, and renewing it is one paste. A profile without a connection is a
  local profile (own app name and session label, notes stay in the browser).
- **Catch-all profile** **(user decision)**: one profile that applies to every activated page no other
  profile matches. The migrated old settings become it, so existing users keep today's behaviour.
  **(settled in revision)** Only a local profile can be the catch-all, because a refresh can remove hub
  profiles. The user can choose another or none. A new installation has none, and pasting a connection
  does not set one.
- **Dormant connection** **(user decision)**: the old hub that the migration kept although it was
  deselected (v1 had a hub endpoint and a local store). It carries `dormant: true` and is not asked for its
  app list while no profile references it. No other connection is ever dormant: one the user adds (pasted or
  typed) is asked for its app list even before any profile references it.

### Stored shape (extension)

New key `bluepencil:config:v2`:

```ts
interface ExtensionConfig {
  version: 2;
  global: {
    language: "auto" | "en" | "de";
    identity: "prompt" | "anonymous";
    localStore: "chromeStorage" | "localStorage" | "memory"; // every page without a connection
    mountAlongsideHost: boolean;
  };
  connections: HubConnection[];
  profiles: Profile[];
  catchAllProfileId: string | null;
  offOrigins: string[];                   // sites switched off locally
}
interface HubConnection {
  hubOrigins: "apply" | "confirm";        // default "apply"; set only on the options page
  id: string;
  endpoint: string;
  auth: "none" | "secret" | "token";
  token: string;
  tokenExpiresAt: string;
  deviceName: string;
  allowInsecureEndpoint: boolean;
  dormant: boolean;                        // true only when set by the migration
}
interface Profile {
  id: string;
  appName: string;
  appNameOverride?: string;               // source "hub": local name, wins over appName
  connectionId: string | null;            // null = local profile
  environment: "dev" | "staging" | "live";
  sessionLabel: string;                   // always local, never from the hub
  sessionStrategy: "given" | "origin" | "route" | "none";
  source: "local" | "hub";
  hubAppId?: string;                      // source "hub"
  origins: { origin: string; state: "on" | "declined" | "pending" }[];
}
```

Rules **(settled in review)**:

- Only the options page writes this key. The worker and the review page read it. Hub lists fetched by
  either writer go to a separate cache (see *Refresh from the hub*).
- A read is normalised field by field like `normalizeSettings` does today. An invalid origin entry is
  dropped; an unknown `state` becomes `pending`. A `catchAllProfileId` that names no local profile is
  read as `null`; an unknown `hubOrigins` value as `confirm`. `dormant` is read as `true` only if it is
  literally `true`, otherwise `false`.
- **Waking** **(user decision)**: the options page stores `dormant: false` on a connection when a config it
  saves has a profile that references it, or when the user saves that connection's form or saves a pasted
  block for its endpoint (changed or not, with or without replacing the credential). Nothing sets it back.
  *Test connection*, a hub answer and a pasted field cannot change it.
- There is at most one connection per endpoint, compared as origin plus path without trailing slash.
- A connection that a local profile references cannot be deleted. **(gap fill, Task 17)** Its hub profiles do
  not block it: they come back with every refresh and the user cannot delete them, so a hub that ever
  listed an app could never be deleted. After a confirmation that names them, deleting removes the
  connection, its hub profiles, its cache key and its host grant. `offOrigins` stays. If a stored `connectionId` matches no
  connection, the profile resolves to `local/unknown`, never to another connection and not to the
  catch-all.
- Changing a connection's endpoint sets the `on` origins of its hub profiles back to `pending` until a
  refresh of the new endpoint: they came from another hub.

### Resolution

One pure function in a new `extension/src/profiles.ts`, used by mount, relay and review page:

```ts
type Resolution =
  | { kind: "profile"; profile: Profile; connection: HubConnection | null;
      via: "local" | "hub" | "catch-all" }
  | { kind: "local"; reason: "unknown" | "disabled" | "conflict" };
function resolveOrigin(config: ExtensionConfig, origin: string | null): Resolution;
```

Order, first match wins **(settled in revision)**:

1. `origin === null`: the catch-all if it has no connection, otherwise `local/unknown`.
2. The origin is in `offOrigins`: `local/disabled`. It never falls through to the catch-all.
3. Exactly one local profile has it `on`: that profile. Two or more: `local/conflict`.
4. Exactly one hub profile has it `on`: that profile. Two or more: `local/conflict`.
5. Otherwise the catch-all, if one is set. A `pending` or `declined` entry does not count as a match.
6. Otherwise: `local/unknown`.

A conflict never falls through to the catch-all. Two different states exist on purpose: **switching a
site off** puts it into `offOrigins`, which no refresh or paste changes. A `declined` entry only says that
this one profile does not claim the origin (lost a conflict, or not confirmed).

Origins are compared as the canonical string of `normaliseOrigin` (`src/core/origin.ts`). Typed, pasted
and hub-supplied origins go through `parseOriginInput`, and its "unassigned" result (`null`) is refused
too. A local change to a hub profile (name, declined origin) is stored as a local override and survives
refreshes while the hub still lists the entry.

**Binding rule:** a page receives a hub endpoint and causes a credentialed request only if it resolves to
a profile with a connection, by match or as the catch-all **(user decision)**. Switched-off and
conflicting sites never do. The relay's origin binding applies in every case.

### Mount

`mountOnTab` resolves the origin of the tab URL and builds the `PageSettings` from the result
(`mount-plan.ts`, `handoff.ts`). The page receives the non-secret values of the resolved profile only
(for an unassigned page, the catch-all's). An empty or unreadable tab URL resolves like
`origin === null`. A profile change takes effect after a reload.

With a connection, `store` is `http`; without one it is `global.localStore` and `endpoint` is empty. The
page never receives the list of profiles, connections or other origins.

### Relay

In `sw.ts`, for `bluepencil:fetch`, the site still comes from `siteOriginOf(sender)` only. The worker
resolves it and builds `HubFetchDeps` from that profile's connection. No profile or no connection:
refused with `disallowed_target`. `hub-fetch.ts` and `hub-site.ts` keep their rules, so a request aimed at
another hub than the resolved one is refused as outside the configured base. The mount decision is never
trusted here; resolution runs again on every message.

### Unassigned sites and conflicts

**(user decision)** A badge on the toolbar icon, and assignment on the options page. No popup.

An unassigned site uses the catch-all (local mode without one); a conflicting site is local. The badge
and title say which ("not assigned, using <catch-all>", "not assigned, local", "two profiles claim this
site"; in `confirm` mode also "waiting for confirmation"). The worker records the origin in
`bluepencil:pending-origins` (at most 20, newest first). The options page lists them with **Assign to
profile** and **Switch off**, and lists conflicts with a choice. Nothing in the web page can assign. Assigning a site moves
no notes: those already written stay in the browser or on the hub they were sent to.

Details **(settled in review)**:

- `bluepencil:pending-origins` lives in `chrome.storage.session`, not in `local`. `docs/WEBSTORE.md`
  declares that the extension builds no list of visited pages; the origins are therefore kept only until
  the browser closes, and only for the assignment. The existing `storage` permission covers it.
- An origin is recorded only on a toolbar click or shortcut, never on a page's `request-mount`. An entry
  is removed when it is assigned or dismissed.
- Badge text is at most four characters; the title carries the sentence. Today a successful
  `bluepencil:mounted` clears the badge (`clearHostEmbed` in `sw.ts`). It must set the assignment state of
  `sender` instead, or the new badge disappears right after the mount.
- Choosing one side of a conflict marks the origin `declined` in the others. Confirming a hub origin that
  another profile already has `on` shows that profile first and moves the origin only on confirmation.

### Review page

`all-notes.ts` asks every distinct connection that a profile references, and `notes-list.ts` shows which
hub a note came from. A failing hub is reported by name and does not hide the others. The sender check
stays unchanged.

**(user decision)** A connection that no profile references is not contacted for the all-notes list or
the review page. The app list has its own rule (see *Refresh from the hub*).

Details **(settled in review)**: `review.html` sends one `bluepencil:list-all-notes` message per
referenced connection, with the connection id as its only parameter. The worker looks the id up in the
stored config merged with the hub cache **(settled in revision)**, because a newly added hub may be
referenced only by profiles from its app list, and refuses an unknown or unreferenced one; an endpoint is never taken from the message. One message per hub keeps the
8 MiB response limit per hub and below Chrome's message limit. A hub is named by its endpoint (origin and
base path). Notes are not merged across hubs; the same id on two hubs is shown twice. The "not reachable"
hint for `localStorage` and `memory` follows `global.localStore`.

### Host permissions **(settled in review)**

- Only hub hosts are requested, one optional grant per connection, inside the click that saves it
  (`saveInGesture`). Page origins never need a grant: mounting uses `activeTab`.
- A Chrome match pattern has no port (`permissions.ts`), so a grant covers every port of the hub's host.
  The configured endpoint in `hub-fetch.ts` is what limits the target.
- A missing grant affects its own connection only (`permission_missing`).
- Deleting a connection removes its grant unless another connection uses the same pattern.

### Hub: app list

- File `apps.json` next to the store, like `devices.json`: written with `writeAtomic`, and a corrupt file
  is reported and never overwritten.
- `interface HubApp { id: string; name: string; origins: string[] }`. Name 1..200 characters, origins
  canonical `http(s)`, one origin in at most one app, at most 50 apps with 20 origins each **(proposal)**.
- `GET {base}/admin/apps` and `PUT {base}/admin/apps` `{ revision, apps }` behind the existing admin gate.
  Stale revision: `409`. Invalid entry: `400 invalid_payload` / `invalid_origin`. Unreadable file:
  `500 registry_unreadable`. Allowed with `--read-only`, like device management.
- `GET {base}/apps` returns `{ revision, environment, apps }` to authenticated clients with read scope.
  It follows the same credential rule as the notes routes. It is not part of `/config`, answers `404` on
  the viewer surface, and is not on the relay's route table, so no page can read it.

Details **(settled in review)**:

- The file holds `{ revision, apps }`. `revision` is an integer that starts at 0 (no file, empty list)
  and grows by one per accepted `PUT`. `PUT` replaces the list and answers with the stored result.
- The hub assigns the id of an entry sent without one. An id that is not in the current list is refused.
- The `409` needs a new entry `stale_revision` in `ERROR_CODES` (`server/handler-types.ts`).
- `adminGate` has a fixed table of paths and methods; `/admin/apps` has to be added with `GET, PUT`.
- The viewer shares the router table, so `apps` has to be added to `viewerSurfaceRefusal` explicitly.
- A new `HandlerContext.appsPath` names the file. The viewer's context does not get it.
- On `GET {base}/apps` an unreadable file is reported without its path (SEC-09); the admin route names it.
- `GET {base}/apps` accepts the client credentials only, not the admin secret. On a hub without any client
  credential it is open, exactly like the notes.

### Extension: refresh from the hub

`{base}/apps` is fetched per connection, referenced or not, except a dormant one that no profile
references **(user decision, D8)**, when the options page opens, on **Refresh**, and on a toolbar click or
shortcut **(user decision, D7)**. A skipped connection gets no request and no cache key. No timer or polling, no new permission. The hub can never
change an endpoint or a credential. A `404` (older hub) is shown as "this hub has no app list".

Refresh on click **(settled in revision)**:

- The worker starts it for every such connection **(user decision)** after it has
  started the mount, and the mount never waits for it. Only a click or shortcut starts it, never a page message such as `request-mount`.
- At most one attempt per connection every 5 minutes. The attempt time is stored before the request, so
  failures are throttled too and a restarted worker keeps the limit. The options page ignores the limit.
- Cache: one key per connection, `bluepencil:hub-apps:<connectionId>`, holding
  `{ endpoint, attemptedAt, list? }`. A failed attempt keeps `list`. A cache for another endpoint or an
  unknown connection is ignored.
- Every reader of the config (mount, relay, review and options page) applies the merge rules below to
  `bluepencil:config:v2` plus the cache, as a pure and repeatable function. `resolveOrigin` receives that
  result. The worker never writes the config, so it cannot overwrite a user's decision.
- A new list takes effect **from the next start**: the running layer keeps its app name and endpoint until
  the page is reloaded and activated again. The relay resolves per message, so a running page whose origin
  now belongs to another hub, or to none, has its requests refused until then. They are never sent to
  another hub.

**(user decision)** Both modes exist for new hub-supplied addresses:

- **Apply immediately** (default): used without confirmation, from the refresh that receives them.
- **Confirm first:** they arrive as `pending` and are not used until confirmed.

**(settled in revision)** The setting is `hubOrigins` on each connection, changed only on the options
page. Neither `GET {base}/apps` nor a connection block can set it. Switching to apply turns `pending`
entries `on`; `declined` entries stay. In both modes local profiles and `offOrigins` win, and an origin
claimed by two hubs is a conflict that the user decides.

Origins removed on the hub are dropped without asking. Their pages are then unassigned, so they use the
catch-all if one is set.

**(gap fill, Task 17)** An origin that the hub removes and lists again is new, so in confirm mode it is
`pending` again. The worker does not write the config, so the stored `on` would survive a gap without an
options save. The options page therefore stores the merged config whenever a cached list no longer names a
stored hub origin or profile: on opening (before it fetches) and after each refresh. This also forgets local
names and declined entries of what was removed. Remaining gap: if the hub removes and re-adds the origin
while the options page is not opened in between, the state is kept.

Merge rules **(settled in review)**, per connection:

| Hub answer | Effect on the hub profiles of this connection |
|---|---|
| known app id | `appName` and `environment` are updated; `appNameOverride`, session values and the state of known origins stay |
| new app id, or a new origin on a known app | added as `on` (apply) or `pending` (confirm) |
| origin moved to another app | dropped from the old one, added to the new one as above |
| origin or app missing from a valid list | the entry or profile is removed; `offOrigins` stays |
| any error, timeout, redirect or invalid list | nothing changes, the last good copy stays in use |

The rules apply to every connection with a cached list, referenced or not; hub profiles created this way
make their connection referenced. Local profiles are never changed by a refresh. The request uses the rules of *Test connection*: no
redirects, a timeout, `insecureEndpointRefusal`, and only with an existing host grant. The answer is
validated against the limits of the app list before it is merged.

### Admin page: copy and paste

A new **Connect** tab. The hub has no public-URL setting (`--viewer-public-url` is the viewer's), so the
page pre-fills the address from `window.location` in an editable field (behind a proxy, or opened as
`localhost`, the value may be wrong for other machines). Every block has a copy button and is rendered as
text.

After minting a token, the one-time panel fills the token into the blocks that may carry it. It disappears
with the panel. The shared secret and the token key are never displayed; blocks show `<SHARED_SECRET>`.

Details **(settled in review)**:

- The panel stays in the Devices tab and gets a link to Connect. The blocks read the token from the open
  panel, and `hideMint()` clears them. The token is stored nowhere else in the page.
- `server/connect-blocks.ts` exports the templates and the browser code that fills and escapes them, as a
  string constant like the existing `ADMIN_SCRIPT_PART_n`. Address and token exist only in the browser, so
  the filling cannot run on the server. The test evaluates that constant.
- Copying falls back to `legacyCopy`, because `navigator.clipboard` does not exist on plain-http addresses
  other than loopback. A multi-line block needs a `textarea`; an `input` drops line breaks.
- On a hub without `--token-key` the blocks use the shared-secret header, or none if there is no
  credential. On a hub with OIDC only, the extension block says that the extension cannot log in there.

| Block | Content | Token |
|---|---|---|
| Extension | each options field with its own copy button; from phase 3 one block for **Paste connection** | yes, one-time panel only |
| MCP (Claude) | `claude mcp add --transport http …{base}/mcp` with header; `.mcp.json` variant using an environment variable | yes, or variable |
| Script tag | loader tag with endpoint, environment, app | never (`data-token*` is dropped by the loader) |
| `init()` | `createHttpAdapter` with `headers: () => …getToken()` | never, placeholder function |
| CLI | the CLI has no hub client: `curl` of `{base}/bundle` into a file, then `bluepencil inspect` | `$BLUEPENCIL_TOKEN` |
| Federation registry | `{ schemaVersion: 1, instances: [{ id, base, app, mode: "read", auth: { env } }] }` | never (`literal_secret`); separate `export` line with placeholder |
| Bookmarklet | link to the viewer and its `viewer/bookmarklet.txt` when the viewer is enabled, otherwise the reason it is unavailable | never from the admin page |

The script tag block states that a plain tag cannot authenticate against a protected hub, and that a
cross-origin embed needs `--cors`. The script source is an editable placeholder unless the hub is known to
serve it. The registry block states that plain http outside loopback and private addresses need
`--allow-insecure`. The bookmarklet text needs a viewer session, so the block uses **Open viewer** first.
The implementer checks each block against the real client; a test parses each one.

Connection block format **(proposal)**, plain JSON so it can be read before pasting:

```json
{ "bluepencilConnection": 1, "endpoint": "…", "environment": "dev", "auth": "token",
  "token": "…", "deviceName": "…", "apps": [{ "id": "…", "name": "…", "origins": ["…"] }] }
```

**Paste connection** exists only in the options page. It shows endpoint, environment and every origin,
the user ticks origins and saves. The host permission is requested in that click, and the cleartext rule
(SEC-18) applies. A block cannot set `allowInsecureEndpoint`. No web page message can import anything.

Details **(settled in review)**:

- The user pastes into a `textarea`; the extension never reads the clipboard itself (that would need a
  permission). The field is emptied after save or cancel, and the preview shows the token masked.
- A block over 64 KiB, with another format version, an unusable endpoint or an invalid field is refused as
  a whole. Unknown fields, `allowInsecureEndpoint` included, are ignored and named in the preview.
- If a connection with the same endpoint exists, the preview offers to replace its credential. Otherwise a
  new connection is added. A paste never changes the endpoint of an existing connection.
- Apps in a block become hub profiles: ticked origins are `on`, the others `declined`. An origin another
  profile already has `on` is shown as such and not ticked. A new connection starts with the default
  `apply`.
- `apps` is empty until phase 4. The preview then offers to create a local profile by hand.

## Data flow

```
admin page --PUT /admin/apps--> apps.json --GET /apps--> options page | worker on click --> cache
config v2 + cache --merge (apply | confirm)--> effective profiles
admin page --mint + copy--> clipboard --paste in options--> config v2
click on a page --> resolveOrigin(tab origin) --> PageSettings without secrets --> element
page request --> bridge --> worker: resolveOrigin(sender.origin) --> connection --> hub
```

## Security

### What is being built

A mapping from page address to hub and credential, a hub-served app list, and blocks that carry a token
through the clipboard. Users are reviewers and hub operators. Data: notes, tokens, app addresses.

### What can go wrong, countermeasure, impact

| Risk | Countermeasure | Impact if it happens |
|---|---|---|
| Any activated unassigned page uses the catch-all credential (accepted, **user decision**) | only after a click; origin binding and route allowlist; badge; switch the site off, or set no catch-all | that site's scripts can read and write the notes of that site on the catch-all hub |
| Whoever administers a hub routes origins to it, such as `https://bank.example` (default **apply immediately**) | local profiles and `offOrigins` win; **confirm first** per connection; still needs a click on the page; endpoint and credential never come from the hub | review notes of a sensitive page reach that hub without the reviewer being asked |
| Refresh on click tells every saved hub, except a dormant unreferenced one, when the extension is used | the request carries no page address; only on click or shortcut; at most every 5 minutes per hub | a hub operator sees times of use, also for pages of other apps |
| A hub claims an origin that already belongs to another hub's app | conflict, local until the user decides (in confirm mode it stays `pending`) | the other app's pages stay local until decided |
| Profile A's page reaches hub B | deps come from the resolved connection only; `hub-fetch.ts` refuses other bases | cross-app leak of notes |
| A forged connection block is pasted | preview of endpoint and origins, explicit save, permission prompt, cleartext rule; an existing endpoint is never changed | notes go to an attacker's hub |
| Token leaks via clipboard, shell history, screen | shown once; short TTL and revocation exist; blocks prefer environment variables | read/write of **all** notes of that hub until expiry or revocation |
| App list discloses internal addresses | same credential rule as the notes, not in `/config`, not relayed, not on the viewer | a token holder learns other apps' origins; on a hub without a credential, everyone who can reach it |
| Stored XSS through app name or origin | validation on write; `textContent` in admin and options pages; blocks escape per target syntax (shell, JSON, HTML attribute) | admin secret theft, or a command run by the operator |
| Corrupt or lost `apps.json` | atomic write, never overwrite an unreadable file | extension keeps its last good copy |

### Residual risk

- A token is not limited to an app. Whoever holds it can read every note and, with the app list, every
  app of that hub. Accepted for now (**user decision**). Apps that must be isolated need separate hubs.
- Scripts on a site that uses a hub (assigned or catch-all) can read and change that site's notes while the overlay is on (unchanged).
- Different projects served in turn on the same origin, such as `http://localhost:3000`, look identical.
- A lost `apps.json` reads as an empty list, because a missing file is the normal start. The next refresh
  then removes that hub's profiles. Its pages then use the catch-all, which may be another hub, or are
  local without one, until the list is restored.

## Migration

`bluepencil:config:v2` is derived from `bluepencil:settings` while it is absent. Same input, same result;
running it again changes nothing.

**(settled in review)** The migration is a pure function with fixed ids. Worker, options and review page
apply it in memory on read; the first save in the options page writes v2. No context writes v2 in the
background, so two of them cannot race. Once v2 exists, v1 is ignored.

| Old field | New place |
|---|---|
| (stored v1 settings) | always one local-source profile without origins, set as the catch-all (**user decision**) |
| `language`, `identity`, `mountAlongsideHost` | `global` |
| `store` other than `http` | `global.localStore`; the catch-all has no connection |
| `store` other than `http`, but an `endpoint` is stored | additionally one connection that no profile references, so URL and credential are not lost; it is stored with `dormant: true` (**user decision**), every other connection with `false` |
| `store: "http"` with `endpoint` | one connection (endpoint, auth, token, expiry, device name, insecure opt-in, `hubOrigins: "apply"`) used by the catch-all; `global.localStore` is `chromeStorage` |
| `store: "http"` without `endpoint` | as a local store with `chromeStorage` |
| `appName`, `environment`, `sessionLabel`, `sessionStrategy` | the catch-all |

- Behaviour for existing users is unchanged: the old settings apply to every activated page until a
  profile matches. One difference: a page without a web origin (`file://`) is local instead of in a hub
  mode whose requests the relay already refuses. The options page explains the catch-all once.
- Invalid old values are normalised by the existing `normalizeSettings` first (`prod` becomes `live`).
- The old key is left untouched for one release so a downgrade still works, then deleted **(proposal)**.
  It keeps a copy of the token for that time. The release that deletes it writes v2 first.
- Notes are not moved.

## Acceptance criteria

1. Given two profiles on two hubs, when both apps are activated in two tabs, then each page's notes go to
   its own hub with its own credential, without opening the options in between.
2. Given an unassigned origin and a catch-all with a hub, then its relay requests use the catch-all
   credential and see that origin's notes only. Given no catch-all, then no request carries a credential,
   the reply is `disallowed_target`, and the page holds no hub endpoint.
3. Given an origin claimed by two local profiles or two hubs, then it is local, even with a catch-all,
   until the user picks one, and uses the picked one afterwards.
4. Given a hub profile and a local profile with the same origin, then the local one applies.
5. Given a site switched off locally, then it is local, even with a catch-all, and stays so after a
   refresh, a paste, and the hub removing or re-adding the origin.
6. Given a new origin on the hub, when the extension refreshes, then with `apply` (default) it is used
   without confirmation, and with `confirm` it is `pending` and not used by that hub until confirmed.
   Neither the hub's answer nor a pasted block changes the mode.
7. Given an origin removed on the hub, when refreshed, then it no longer resolves to that profile; given
   a failed refresh, then nothing changes.
8. Given `http://a.test:3000` assigned, then `http://a.test:4000` and `https://a.test:3000` are unknown.
9. Given an unassigned page activated by click, then the icon shows a badge, the options page offers the
   origin for assignment, no popup opens, and no page message can assign or add an entry.
10. Given v1 settings with a hub, when they are read twice and then saved, then there is exactly one
    connection and one catch-all profile with identical values, any activated page uses that hub as
    before, and the old key is unchanged.
11. Given two connections of which one is down, then the review page lists the other's notes and names the
    failing hub.
12. Given a minted token, then the Connect tab offers every block in the table; script tag, `init()` and
    registry blocks contain no token; no response or page contains the shared secret or token key.
13. Given the one-time panel is dismissed, then no block contains the token.
14. Given each copied block with placeholders filled, then its client accepts it (registry passes
    `validateRegistry` with an https or loopback base and the named variable set, JSON parses, the loader
    reports no issues).
15. Given a pasted block, then nothing is saved before the user confirms, and it cannot enable cleartext
    or change the endpoint of an existing connection.
16. Given no credential, then `GET {base}/apps` answers like the notes routes (401 on a protected hub);
    on the viewer surface it is 404; through the relay it is `disallowed_target`; `/config` is unchanged.
17. Given a corrupt `apps.json`, then admin and client routes report it and the file is not overwritten.
18. All existing relay origin-binding tests pass, `manifest.json` permissions are unchanged, and
    `scripts/size-guard.mjs` passes without a budget change (it measures library bundles only).

19. Given a hub that does not answer, when the icon is clicked, then the layer starts without waiting, and
    the cached list is unchanged.
20. Given several clicks within 5 minutes, then each hub gets at most one request; a page message causes
    none. A new address applies after the page is reloaded and activated again, and until then no request
    of a running page goes to another hub.
21. Given a freshly pasted or typed connection that no profile references and whose app list was empty, when
    the options page opens or the icon is clicked (outside the 5-minute limit), then its app list is
    fetched again, and it gets no all-notes request.
22. Given v1 settings with a hub endpoint and a local store, when the options page opens, on Refresh and on
    a click, then that hub gets no request and has no cache key, before and after the first save of other
    settings. Once a profile references it, or the user saves or pastes that connection, it is fetched, and
    it stays awake.

### Proposed requirement ids

`docs/REQUIREMENTS.md` is not edited here; the highest existing id in group 6 is FR-6.35.

| Id | Requirement | Criteria |
|---|---|---|
| FR-6.36 | Admin page offers copy-ready connector configuration | 12-14 |
| FR-6.37 | Extension profiles resolved by page origin, with catch-all and migration | 1, 3, 4, 8-11 |
| FR-6.38 | Credential only through a matched or catch-all profile, never for switched-off or conflicting sites | 2, 3, 5, 18 |
| FR-6.39 | Import of a connection block on the options page | 15 |
| FR-6.40 | Hub-maintained app list | 16, 17 |
| FR-6.41 | Hub list in the extension: apply or confirm, local override | 5-7, 19-22 |

## Phases

The phases are built in this order and ship together in one branch and one pull request, as version 0.20.0. Tests go to `tests/unit/`; docs (README, extension and admin
pages, privacy text) change with the phase that changes behaviour. The resolver supports both sources from
phase 2 on, so phases 3 and 5 only add data.

| Phase | Delivers | Files | Criteria |
|---|---|---|---|
| 1. Copy blocks | Connect tab; usable with today's extension field by field | `server/admin-html.ts`, `server/admin-i18n.ts`, new `server/connect-blocks.ts` | 12-14 |
| 2. Local profiles | several apps at once, catch-all, migration, badge and assignment, review across hubs | `extension/src/` `settings.ts`, new `profiles.ts`, `options.ts`, `mount.ts`, `mount-plan.ts`, `handoff.ts`, `sw.ts`, `all-notes.ts`, `notes-list.ts`, `notes-list-i18n.ts`, `review.ts`; `extension/options.html` | 1-3, 8-11, 18 |
| 3. Paste connection | one paste instead of field by field | `server/connect-blocks.ts`, `server/admin-html.ts`, `extension/src/options.ts`, new `extension/src/connection-block.ts`, `extension/options.html` | 15 |
| 4. Hub app list | admin maintains apps and origins; `GET /apps`; blocks use them | new `server/apps.ts`, `server/admin.ts`, `server/handler.ts`, `server/handler-types.ts`, `server/hub.ts`, `server/admin-html.ts`, `server/admin-i18n.ts` | 16, 17 |
| 5. Hub list in extension | refresh (also on click), both modes, local override | `extension/src/profiles.ts`, `options.ts`, `sw.ts`, `mount.ts`, `all-notes.ts`, new `hub-apps.ts`; `extension/options.html` | 4-7, 19-22 |

In phase 2, what seeds `bluepencil:settings` with a hub (`extension/smoke.mjs`, `smoke-all-notes.mjs`,
`smoke-review.mjs`, `tests/e2e/round-trip.e2e.mjs`) should keep passing through the catch-all; the
`tests/unit/extension-*` suites change with the new shape. `docs/EXTENSION.md`, `docs/PRIVACY.md`,
`docs/WEBSTORE.md` and the disclosure in `options.html` have to mention the assigned site addresses,
several hubs, the catch-all, the hub request on click and hub-supplied addresses applying without
confirmation.

## Decisions

| # | Decided by the user |
|---|---|
| D1 | Keep a catch-all profile made from the old settings; a matching profile wins. |
| D2 | Badge on the icon, assignment on the options page, no popup. |
| D5 | One token sees all apps and notes of its hub, for now. |
| D6 | Both modes for hub-supplied addresses; default is apply immediately. |
| D7 | A click on the extension icon also refreshes the hub app list. |
| D8 | 2026-12-24: only the migrated, deselected old hub stays dormant for the app list; hubs the user adds are asked even without a profile. |

Settled in review, following the recommendation: D3, origins removed on the hub are dropped without asking
(it only narrows access). D4, the extension block may carry the token, in the one-time panel only (the
panel already has a copy button for the token, and the user asked for one-step copying).

## Trace anchor

`spec-id: SPEC-multi-app-profiles`

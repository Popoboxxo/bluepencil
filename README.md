# <img src="docs/images/icon.png" alt="bluepencil icon: a blue pencil" width="40" height="40" align="top"> bluepencil

> **Annotate any web app — text and design notes, anchored to the element, readable by humans *and* agents.**

bluepencil injects a review layer into a running web application: click any element, leave a note
about its **content** or its **appearance**, and hand the whole set to a developer or an AI agent —
no screenshots, no prose descriptions, no "the second badge in the header". It is a
framework-agnostic TypeScript library with **no runtime dependencies** and one headless data layer
shared by UI, CLI, hub and MCP.

![The review layer on the vanilla fixture: five notes from a review round, the bar with its counters, the marker on the annotated element and the note list](docs/images/fixture-review.png)

## Contents

| Section | What you find |
|---|---|
| [Status](#status) | What `0.21.0` contains — and what it honestly does not |
| [Which way do I need?](#which-way-do-i-need) | **Start here:** one row per usage mode × what it requires |
| [Why the name](#why-the-name) | Where the metaphor comes from |
| [Quick start](#quick-start) | Build, artifact table, one `init()` call, the runtime handle |
| [The pieces](#the-pieces) | Browser layer, five adapters, store, hub, two agent doors |
| [Deployment shapes](#deployment-shapes) | Five ways to run it, from solo to hub of hubs |
| [Ways to put it on a page](#ways-to-put-it-on-a-page) | Loader options and the adapter switch |
| [Credentials](#credentials--which-door-does-which-key-open) | Which key opens which door, and what each one can do |
| [The hub viewer](#the-hub-viewer) | Review a page you do not build, without the extension |
| [The admin surface](#the-admin-surface) | Mint and revoke credentials, read status and devices |
| [Connecting an agent](#connecting-an-agent) | MCP clients, 9-vs-10 tools, write locks |
| [Capture modes](#capture-modes) | `c` / `d` / `i` / `n`, the host ceiling, Alt+click |
| [The browser extension](#the-browser-extension) | MV3 on pages you do not build |
| [Verify and release](#verify-and-release) | Gates, smoke matrix, how a release is cut |
| [Documentation](#documentation) | Where the detail lives |
| [What it will be](#what-it-will-be) | The design in one page |
| [Non-negotiables](#non-negotiables) | The promises the code keeps |
| [Privacy and secrets](#privacy-and-secrets) | What leaves the page, and what never does |
| [License](#license) | MIT |

## Status

**`0.21.0`** — the review layer, the headless data library and the CLI/MCP surfaces are on `main`.
0.21.0 adds an app-registration token capability (`apps` scope): a token may register one app
atomically via `POST {base}/apps` (same origin rules/limits as the admin Apps tab), while the
default stays operator-managed (`/admin/apps`). The extension reports unregistered origins and can
self-register them when the connection uses such a token.
0.20.0 lets the extension review several apps on several hubs at once: the page address picks the profile,
a hub can list the addresses of its apps, and its admin page builds copy-ready configuration for every
client. Read [Upgrading to 0.20](docs/EXTENSION.md#upgrading-to-020) if your hub runs over plain `http`.
0.19.3 puts the project icon on the extension's own pages and on the pages the hub serves, and keeps
the text fields of the options page inside their frame.
0.19.2 stops the hub from re-tagging stored notes: a store file holding notes of another environment is
refused instead of rewritten.
0.19.1 fixes `merge` and `import`, which could re-tag `live` notes and the notes of the target as another
environment.
0.19.0 lists all notes on the extension's review page, by site, page, session label or status, and lets
agents, the CLI and imports say which site a note belongs to.
0.18.1 fixes three hub defects (revoked devices stay revoked after a restart, viewer notes carry the
address of the viewed page, `--revoked-tokens` works on the first run) and gives the extension a keyboard
shortcut that Chrome can assign.
0.18.0 limits what the extension passes on to a hub: only the notes of the site you are on, and no
deletes. A page's hub access ends for certain when you reload or close it or select another storage mode.
0.17.7 prepares the extension for the Chrome Web Store (icons, listing copy that matches per-site
storage). 0.17.5 and 0.17.6 were internal refactors.
0.17.4 fixes two operator-facing defects: the viewer page now puts the live session token into the
bookmarklet (#170), and the OIDC login page names a missing secure context instead of failing with
`Cannot read properties of undefined (reading 'digest')` (#172). 0.17.3 fixed the OIDC admin page
reading the login page's sessionStorage keys. 0.17.2 fixed Zitadel
role-keyed project claims for the OIDC admin surface. 0.17.1 was a patch release on top of 0.17.0
(dev-dependency refresh; no runtime change).
0.17.0 adds a minimal OIDC browser login at `{base}/admin/login` (Authorization Code + PKCE), so a
user signs in through the local IdP and reaches the admin page, notes, sessions, devices and the
viewer launcher with one credential. An OIDC token with the admin role may open `/admin`; the
operator secret stays as the fallback. `/mcp` remains on HMAC device tokens.
0.16.1 fixes the viewer launcher's native browser form (#163): launcher HTML now carries
`Referrer-Policy: origin`, so the POST sends the real hub origin instead of `Origin: null`; the CSP
allows only that hub plus the exact configured viewer origin for the `303` redirect. Foreign origins
remain blocked. 0.16.0 accepts RS256 OIDC bearer tokens from an external provider (Zitadel,
Keycloak, …) on the notes routes, with read/write decided by roles — while agents, MCP and CLI keep
their HMAC device tokens. See [docs/OIDC.md](docs/OIDC.md). 0.15.6 documents the REST/MCP payload
rules, reports the expected `layerVersion` in `/config`, and shows per-device presence with a notes
drill-down in the admin page; 0.15.5 added `anchor.origin` (the site,
automatic and never a full URL), a client-configured session strategy
(`given | origin | route | glob:<pattern> | none`) and a derived session overview in `GET /sessions`
and the admin page's Sessions tab. Existing notes, bundles and hosts keep their behaviour — the
schema stays at version 1.
The **hub viewer** (`--viewer`, issue #140 AC 5) serves a website from its **own dedicated origin** —
a second listener next to the hub — with the layer already injected, so a page can be reviewed
without installing the extension. Viewer content (`/viewer`, `/view`, the assets and the bookmarklet)
is not reachable on the hub port, even with `--root`; the browser entry point is the hub launcher page
`{base}/viewer/start` (a script-free form, secret in the body, issue #144), or the "Open viewer"
control on `{base}/admin`; `{base}/viewer/start?k=` and the `x-bluepencil-admin` header stay the paths
for scripts. The bookmarklet becomes a versioned artifact
(`GET {base}/viewer/bookmarklet.txt`) for the pages a proxy cannot carry, not a pasted snippet.
Viewer note routes accept a viewer session (an HttpOnly cookie, or `x-bluepencil-viewer` for the
bookmarklet); the hub port ignores it, and the MCP door and the admin routes never accept it.
What is in the tree:

- **The layer** — core model, anchoring (now including **transient container reveal**), capture,
  store and the five adapters (with a conformance suite); Markdown/JSON export; the collaboration
  protocol; the review layer with i18n and **four capture presets** (`text`, `design`, `bug`,
  `feature`), optional feature **priority**, per-mode visibility with a host ceiling (`modes`),
  Alt+click annotation of interactive elements and a visible version line; the public API and the
  `<bluepencil-notes>` element.
- **The headless core** — canonical, diffable bundles with `merge` / `upsert` /
  `replace-session` and migrations, plus the CLI, so CI and agents use the same data and
  validators as the UI.
- **The agent doors** — the MCP server (read-only by default) and the **hub**: one command, static
  site and notes API on one port, **MCP over HTTP** so an agent reaches the same notes the browser
  writes, per-device signed tokens (shared secret or token, per-environment and revocable), a
  `GET {base}/config` that describes the running process without a credential, and a container
  image (`docker compose up -d`) that generates its own credential.
- **The admin surface (optional)** — `{base}/admin` with `--admin-secret` (or
  `BLUEPENCIL_ADMIN_SECRET`): mint and revoke per-device tokens, read status and devices, and edit
  notes through a notes-only bridge. It is off by default and answers the ordinary 404 without the
  flag.
- **The hub viewer** — `--viewer` serves a site from its own dedicated origin (a second listener),
  not the hub port, with the layer injected, so a review needs no extension; it stays off unless
  `--viewer-assets`, `--viewer-allow` and `--admin-secret` are all set, and `--viewer` needs an
  explicit `--viewer-port`. A browser enters through the launcher page `{base}/viewer/start` or the
  "Open viewer" control on `{base}/admin`; both trade the secret for a one-time ticket, the header and
  `?k=` remain for scripts. The bookmarklet ships as a versioned artifact at
  `GET {base}/viewer/bookmarklet.txt`, for the pages a proxy cannot carry.
- **The extension** — a **Chromium MV3 extension** that mounts the layer in pages you do not build
  yourself, with its settings reaching the layer and its rounds kept in the extension's own storage.
- **Federation (`0.10.0`)** — federation as an **agent-side layer**: a registry, an aggregating hub
  (`--registry`) and a separate stdio **federator** for one agent over several hubs. Browsers never
  federate — a page still writes to exactly one hub.
- **Proof in the tree** — the vanilla fixture app, the unit suite and the browser legs of the embed,
  end-to-end, round-trip, bookmarklet, parity, extension and federation smokes; `smoke:components`
  binds those surfaces into one matrix, while `smoke:auth`, `smoke:hermes` and `smoke:docker`
  cover the auth gate, the Hermes wrapper and the container/Compose shape.

### Known gaps

- **The viewer.** A proxied page runs on the viewer's origin, so its JavaScript can use the viewer
  session same-origin — the viewer is an operator surface (own session, allowlist, admin gate), not
  a sandbox: it can also write notes under any address. The session cookie is not port-isolated: a viewer that shares the hub's host name warns
  (`viewer_cookie_shared_host`), and true cookie isolation needs a separate host name. Viewer
  sessions live in memory and end on restart, and the bookmarklet's token is readable by the page
  being annotated while the session lives. The viewer page itself carries the live session token in
  the bookmarklet href — a foreign origin never sends the `SameSite=Lax` cookie, so that href is the
  only place the token can travel; the page is served only to an authorized session and with
  `no-store`. The launcher form keeps the secret out of the URL, but the
  page itself carries a password field, so it is only as private as the transport; `?k=` still writes
  the secret into browser history and proxy logs (it is the named exception for scripts). Behind a TLS
  proxy the `Origin` gate requires `Host: $http_host` and `X-Forwarded-Proto: $scheme` — without them
  both browser entries answer `403`.
- **Federation.** There is **no cross-instance session merge** (each note keeps its own session);
  the aggregate is always bounded by `limit`; the extension picks **one hub per page**, from the profile of its address;
  hubs older than `0.10` are not federatable and are refused with `federates_missing`, never
  silently reported as "no notes"; and `unverified` appears only when a peer's `/config` omits
  `app` — a missing `federates` is a start error, not a warning.
- **Distribution.** The package is named `@popoboxxo/bluepencil` and is not on the npm registry
  yet — install from the tag
  (`npm i @popoboxxo/bluepencil@github:Popoboxxo/bluepencil#v0.21.0`; the `prepare` script builds
  `dist/` during install; tags up to v0.17.x carry the old name `bluepencil`, which the
  `@popoboxxo/bluepencil@` prefix overrides) or use the release artifacts: loader, layer, package tarball, the MV3 browser
  extension, one `SHA256SUMS` over all of them, and the hub image on
  `ghcr.io/popoboxxo/bluepencil` ([docs/DOCKER.md](docs/DOCKER.md)).
- **Operations.** Revoking through the admin surface is live and survives a restart for the devices minted
  there; a token from `bluepencil token` stays revoked after a restart only with `--revoked-tokens`.
  Token refresh remains manual.
- **Testing.** The E2E suite is hand-rolled over the CDP pipe rather than Playwright (NFR-4 says no
  test framework).
- **UI.** No import/merge surface; no bulk delete or retention control; i18n only `en`/`de`.

How a release is cut: [docs/RELEASING.md](docs/RELEASING.md). Milestones and their state are
tracked in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md), the history in
[CHANGELOG.md](CHANGELOG.md). This repository is the home of the library; the interaction model
itself is already proven in a production-used prototype (see
[docs/CONCEPT.md](docs/CONCEPT.md#7-proven-prior-art)).

## Which way do I need?

bluepencil is one library with several *usage modes*, and the mode decides what you have to install,
where the notes live, and who can read them. Find your row first; the sections below then only fill
in the detail for that row.

| # | Usage mode | What you need | Where the notes live | An agent sees them | Credential |
|---|---|---|---|---|---|
| 1 | **Review your own page**, no server | `npm i` or `dist/bluepencil.js`, one `init()` call | `memory` (lost on reload) or `localStorage` | no — after an export | none |
| 2 | **One tag, no build step** | `dist/attach.js` + `data-*` attributes | the adapter the tag names (default `memory`) | same as above | none |
| 3 | **Review a page you do not own**, no deploy | bookmarklet → `dist/bluepencil.iife.js` (page's CSP must allow it) | `localStorage` of that site | no — after an export | none |
| 4 | **Review a page you do not own**, no bookmarklet | MV3 extension, **Chrome 116+**, load `extension/dist` unpacked | `chromeStorage`, or the hub of the page's profile | only when it writes a hub | hub-side, see row 5 |
| 5 | **Shared store + agent on the same notes** | `bluepencil-hub` or the container, `--store` | one JSON file on the hub | **yes**, `POST {base}/mcp` | `--auth-secret` or `--token-key` as soon as `--host` leaves loopback |
| 6 | **Several environments, one agent session** | two leaf hubs + `--registry` (aggregating hub) or `bluepencil-federator` | one file per leaf hub | **yes**, 10 tools instead of 9 | one credential per leaf hub |
| 7 | **A page reviewed without touching it or installing anything** | hub with `--viewer` **plus all four** of `--viewer-port`, `--viewer-assets`, `--viewer-allow`, `--admin-secret` | the hub's store | yes, as row 5 | operator secret → one-time ticket → viewer session |
| 8 | **Operate the hub** (mint/revoke, see devices) | hub with `--admin-secret` (≥ 16 characters), `--revoked-tokens` to make revoking CLI-minted tokens durable | the hub's store | no (admin is notes-only, never `/mcp`) | `x-bluepencil-admin` |
| 9 | **Agent over one store file**, no server | `bluepencil mcp --store …` (stdio) | that file | it *is* the agent surface | none; read-only until `--allow-write` |
| 10 | **CI, scripts, offline exchange** | the `bluepencil` CLI (`export`, `merge`, `import`, `validate`, `inspect`) | a file or a portable bundle | after you hand the bundle over | none |

Two things the table hides on purpose, because they bite:

- **Row 7 is not "the hub with one more flag".** The viewer is a *second listener on its own origin*.
  Content under `/viewer`, `/view` and the assets is **not** reachable on the hub port, and a viewer
  session (an HttpOnly cookie) is accepted only there — never on `/mcp`, never on `/admin`. A page
  proxied by the viewer also runs on the *viewer's* origin, so its own JavaScript has to get past
  your browser's cross-origin rules; see [The hub viewer](#the-hub-viewer).
- **Rows 4 and 5 use different keys.** The extension speaks `x-bluepencil-auth` (shared secret) or
  `Authorization: Bearer` (signed device token). The viewer uses the operator secret and a session
  cookie, the admin page uses `x-bluepencil-admin`. Picking the wrong one answers `401` and reads
  like a dead server — the full matrix is in [Credentials](#credentials--which-door-does-which-key-open).

### What each mode actually costs you

| Mode | Install effort | Service to run | Works offline |
|---|---|---|---|
| 1, 2, 3 | a script tag | none | yes |
| 4 | unpack once in the browser | none | yes (local store only) |
| 5, 8 | one container | hub | no |
| 6 | two leaf hubs + a registry file | hub(s) + federator or `--registry` | no |
| 7 | row 5 **plus** a built `dist/` mounted into the hub and an allowlist | hub + viewer listener | no |
| 9, 10 | nothing | none | yes |

## Why the name

To *blue-pencil* something means to edit it — marking up a draft with corrections and suggestions.
That is exactly what this overlay does: it is the blue pencil you hold against a running
application instead of a screenshot.

## Quick start

There is no npm release yet — build it from the repository. The library itself has **no runtime
dependencies**; the dev dependencies are for the build and the tests only.

The toolchain needs **Node 22.22.2+, 24.15+ or 26+** — that is the range `jsdom` 31 declares
(`^22.22.2 || ^24.15.0 || >=26.0.0`). On an older release `npm ci` prints `EBADENGINE` warnings for
the test dependencies, and the suite may die inside one of them with a message that names neither
Node nor Vitest.

```bash
npm install              # dev dependencies; the `prepare` script then builds dist/
npm run build            # re-run it after changing src/
node scripts/serve-example.mjs
# open http://localhost:9283/examples/vanilla/
```

### Artifacts

`npm run build` writes the artifacts below; which one a host needs depends on how it loads code:

| Artifact | Host type | Entry |
|---|---|---|
| `dist/bluepencil.js` (with `dist/data.js`, `dist/adapters/*.js`, `dist/i18n/*.js`) | npm dependency / bundler | the package entry — `import { init } from "@popoboxxo/bluepencil"` |
| `dist/bluepencil.iife.js` | classic `<script>` tag, bookmarklet | global `bluepencil` |
| `dist/bluepencil.element.js` and `.min.js` | no-build host: one ES module resource (static page, CMS, Home Assistant) | defines `<bluepencil-notes>` |
| `dist/bluepencil.element.iife.js` | classic script — the browser extension's MAIN world | global `bluepencilElement` |
| `dist/attach.js` (classic) and `dist/attach.esm.js` (bundler) | the one-tag attach loader | `window.bluepencilAttach` |
| `dist/cli.js` | CLI in CI, scripts and offline exchange | `bluepencil …` (or `node dist/cli.js …`) |
| `dist/mcp.js` | MCP server over stdio, one store, read-only by default | `node dist/mcp.js --store …` |
| `dist/server.js` | the reference hub: static site *and* notes API on one port | `node dist/server.js --store …`, bin `bluepencil-hub` |
| `dist/federator.js` | MCP server over stdio across several hubs; **no store of its own** | `bluepencil-federator --registry …` |
| bin `bluepencil-hub` → `dist/server.js` | the hub under its installed name | `bluepencil-hub --store …` |
| bin `bluepencil-federator` → `dist/federator.js` | the federator under its installed name | `bluepencil-federator --registry …` |

`dist/bluepencil.js` is the code-split ES module build — the `chunk-*.js` files next to it are its
internals, not entry points. `dist/bluepencil.core.js` is the NFR-3 size measurement (the built-in
adapters aliased away), not something a host loads. `dist/types/**` holds the `.d.ts` declarations
for every entry. The package declares three bins: `bluepencil`, `bluepencil-hub` and
`bluepencil-federator`.

### The fixture app

The fixture page is a small dashboard that carries every requirement group — annotate text and
design, select a quote, filter, reveal done notes, switch feedback-only mode, answer a decision
thread, export Markdown/JSON. Bulk delete (FR-8.2) and session purge (FR-8.3) are M2 work and have
no control in the fixture. The checklist for a manual round is in
[examples/vanilla/README.md](examples/vanilla/README.md).

### Put it on your page

On your own page it is one call — with the classic build from the table above (a bundler host uses
`import { init } from "@popoboxxo/bluepencil"` instead and has no global):

```html
<script src="/dist/bluepencil.iife.js"></script>
<script>
  bluepencil.init({
    enabled: () => me.roles.includes("admin"),   // re-checked on every enable(); fail closed
    autoEnable: true,                             // with a gate, init() alone does not mount
    adapter: "localStorage",                     // or createHttpAdapter({ endpoint: "/api/v1/bluepencil" })
    getRoute: () => location.pathname + location.search,
  });
</script>
```

Under a strict Content-Security-Policy the page needs the script URL in `script-src` **and** the hub
origin in `connect-src`: `script-src` alone does not govern `fetch()`, and `default-src 'self'` with
no `connect-src` mounts the layer and then blocks every hub call. Recipes for both the explicit and
the `default-src`-only form are in
[EMBED.md §2](docs/EMBED.md#csp-script-src-and-connect-src).

### The runtime handle

`init()` returns a handle the host can switch at runtime, without a reload:

```ts
const bp = init({ enabled: () => flags.uiNotes, adapter: "localStorage" });

bp.enable();                        // attach the layer
bp.disable();                       // remove nodes, listeners, styles — idempotent
bp.export({ format: "markdown" });  // the agent-facing export
await bp.destroy();                 // final cleanup
```

Next stops: [docs/INTEGRATION.md](docs/INTEGRATION.md) for the modes, host hooks, theming and the
admin debug pattern; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#2-public-api-sketch) and
[docs/INTERNAL-API.md](docs/INTERNAL-API.md) §9 for the full API.

## The pieces

bluepencil is not one program. It is a browser layer, a headless data library, a CLI, an MCP stdio
server, a hub and a federator — and the piece you pick decides where the notes live and who can
read them.

<img src="docs/images/federation-overview.svg" alt="bluepencil clients, hub and federator overview" width="100%">

The diagram below is the adapter cut: the browser clients all plug into the same five adapters, and
the agent surfaces split into exactly two kinds — one store (9 tools) or a federation (10 tools).

```mermaid
flowchart LR
  subgraph inPage["In the page"]
    page["page init()"]
    attach["attach.js<br/>one tag"]
    element["bluepencil-notes element"]
    bookmark["bookmarklet / IIFE build"]
    extension["MV3 extension"]
  end

  subgraph adapterChoice["One adapter per client"]
    memory["memory"]
    local["localStorage"]
    chrome["chromeStorage"]
    fileA["file<br/>injected I/O"]
    httpA["http"]
  end

  subgraph targets["Store targets"]
    bmem["browser memory or storage"]
    fs["a JSON file"]
    own["your own backend"]
    hubA["hub A<br/>/notes · /mcp · /config"]
    hubB["hub B<br/>/notes · /mcp · /config"]
  end

  subgraph doors["Agent surfaces"]
    mcp["bluepencil mcp<br/>stdio · 9 tools"]
    hubmcp["hub /mcp<br/>9 tools, 10 with --registry"]
    fed["bluepencil-federator<br/>stdio · 10 tools"]
  end

  agent["MCP client / agent"]

  attach -->|defines and mounts| element
  page --> memory
  page --> local
  page --> httpA
  element --> local
  element --> httpA
  bookmark --> local
  extension --> chrome
  extension --> httpA

  memory --> bmem
  local --> bmem
  chrome --> bmem
  fileA --> fs
  httpA --> own
  httpA -->|"exactly one hub"| hubA

  hubA -.->|"persists"| devFile["dev.json"]
  hubB -.->|"persists"| stagingFile["staging.json"]

  mcp -->|"one store file"| devFile
  hubmcp --> hubA
  fed -->|"several hubs"| hubA
  fed -->|"several hubs"| hubB

  agent --> mcp
  agent --> hubmcp
  agent --> fed
```

| Client | Store | Network | Visible to agents |
|---|---|---|---|
| `init()` in your page script | the adapter you pass (`memory` by default) | none, or the one endpoint that adapter names | only when that store is a hub, or a file an agent can read |
| `<bluepencil-notes>` element | the same adapters, selected by attributes | same as above | same as above |
| `attach.js` (one tag) | the element it creates, so the same adapters | same as above | same as above |
| bookmarklet / IIFE build | `localStorage` with the documented loader (`memory` if none is passed) | none by default | only after an export |
| MV3 extension | `chromeStorage`, the page, the tab, or the hub of the page's profile | a hub only for a page whose profile has one | the hub, yes; the local stores, no |
| `bluepencil mcp` (stdio) | one store file | none | it *is* the agent surface |
| `bluepencil` CLI | a store file or a bundle | none | writes the file or bundle an agent later reads |
| `bluepencil-hub` | one store file (optionally a registry) | one HTTP port: `/notes`, `/mcp`, `/config` | yes, over `/mcp` |
| hub **viewer** (`--viewer`) | the hub's store | a **second** port: `/viewer`, `/view`, the assets | yes, through the hub's `/mcp` |
| hub **admin** (`--admin-secret`) | the hub's store | `/admin`, notes-only bridge | no — never on `/mcp` |
| `bluepencil-federator` | none — reads its peers | HTTP to every registry peer | yes, over stdio |
| your own backend | your database | your HTTP API | yes, if it serves the store contract or you export from it |

A **store** is one note set: a JSON file, a browser storage area, or your database. A **hub** adds
one HTTP door in front of one store, so a browser and an agent read and write the same notes.
**Federation** adds nothing to the browser: a separate agent-side process reads several hubs and
presents them as one session. Browsers never join a registry, and `instance` is never a browser
attribute — `environment` is.

## Deployment shapes

The five shapes below cover the range from "one reviewer, no server" to "one agent, several
environments". Every snippet is meant to be copied; the deeper document has the full contract.

| # | Shape | You need | Who reads the notes |
|---|---|---|---|
| 1 | Solo, no backend | nothing beyond the page | the browser; export by hand |
| 2 | Embedded with your own backend | an HTTP API that serves the store contract | your app, and any agent you hand a bundle or an `/mcp` door to |
| 3 | Self-hosted hub, one store | Docker (or `bluepencil-hub`) | a browser and an agent, same store |
| 4 | Hub of hubs | two leaf hubs plus a registry | an agent; each browser still writes one leaf |
| 5 | Offline exchange | the CLI | whoever receives the bundle |

```mermaid
flowchart TB
  subgraph shape1["1 · Solo, no backend"]
    p1["your page + layer"] --> a1["memory / localStorage"]
  end

  subgraph shape2["2 · Embedded, own backend"]
    p2["your page + http adapter"] --> b2["your backend"]
    b2 --> db2["your database"]
    ag2["agent"] -.->|"bundle, or an /mcp door you add"| b2
  end

  subgraph shape3["3 · Self-hosted hub"]
    p3["browser"] -->|"/notes"| h3["bluepencil-hub"]
    p3 -.->|"/config · /health"| h3
    ag3["agent"] -->|"/mcp"| h3
    h3 --> st3["dev.json"]
  end

  subgraph shape4["4 · Hub of hubs"]
    p4["browser"] -->|"/notes"| hd4["hub-dev"]
    p5["browser"] -->|"/notes"| hs4["hub-staging"]
    hd4 --> d4["dev.json"]
    hs4 --> s4st["staging.json"]
    ag4["agent"] -->|"stdio"| f4["federator"]
    ag5["agent"] -->|"/mcp"| agg4["aggregating hub"]
    f4 -->|"/config · /mcp"| hd4
    f4 -->|"/config · /mcp"| hs4
    agg4 -->|"/mcp"| hd4
    agg4 -->|"/mcp"| hs4
  end

  subgraph shape5["5 · Offline exchange"]
    p6["browser or hub"] -->|"export"| bd5["bundle JSON"]
    bd5 -->|"merge / import"| cl5["bluepencil CLI"]
    cl5 --> st5["store file"]
  end
```

### 1. Solo, no backend

The smallest round: no server, no account, and nothing leaves the browser. `memory` is the default
and loses the round on reload, so choose `localStorage` when it must survive one.

```html
<script src="/dist/bluepencil.iife.js"></script>
<script>
  bluepencil.init({
    adapter: "localStorage",             // "memory" is the default: gone on reload
    getRoute: () => location.pathname + location.search,
  });
</script>
```

A `localStorage` round is namespaced per origin and can be exported as Markdown or a bundle. It is
invisible to every agent until you export it. Deeper:
[docs/INTEGRATION.md §3](docs/INTEGRATION.md#3-embedded-local-only).

### 2. Embedded with your own backend

You keep the data; bluepencil only speaks the documented store contract. Any backend that implements
`{base}/notes`, `{base}/notes/{id}`, `{base}/notes/{id}/messages`, `{base}/sessions` and
`{base}/health` works — the adapter maps transport only and adds no business logic.

```ts
import { init } from "@popoboxxo/bluepencil";
import { createHttpAdapter } from "@popoboxxo/bluepencil/adapters/http";

const bp = init({
  enabled: () => currentUser.roles.includes("admin"),
  adapter: createHttpAdapter({
    endpoint: "/api/bluepencil",                        // the base, not the /notes path
    headers: () => ({ Authorization: `Bearer ${getToken()}` }),
  }),
  identity: { getUser: () => ({ id: currentUser.id, name: currentUser.displayName }) },
  getRoute: () => location.pathname + location.search,
});
bp.enable();
```

The endpoint is the base URL: the adapter appends `/notes`, `/notes/{id}`, `/notes/{id}/messages`,
`/sessions` and `/health`. Deeper:
[docs/INTEGRATION.md §2](docs/INTEGRATION.md#2-embedded-http-adapter) and
[docs/EMBED.md §4](docs/EMBED.md#4-the-store-contract).

### 3. Self-hosted hub, one store

One container, one store, one environment. The browser and the agent use different doors of the same
process: `/notes` for the page, `/mcp` for the agent, `/config` to describe it without a credential
(name, app, environment, federates).

```yaml
services:
  hub:
    image: ghcr.io/popoboxxo/bluepencil:0.21.0
    ports: ["127.0.0.1:8787:8787"]
    volumes: ["bluepencil-notes:/data"]
    environment:
      BLUEPENCIL_NAME: dev-hub
      BLUEPENCIL_STORE: /data/dev.json
      BLUEPENCIL_APP: my-web-tool
      BLUEPENCIL_ENVIRONMENT: dev
      BLUEPENCIL_AUTH_SECRET: "${BLUEPENCIL_AUTH_SECRET:?set one}"
volumes:
  bluepencil-notes:
```

```bash
export BLUEPENCIL_AUTH_SECRET="$(openssl rand -hex 32)"
docker compose up -d
curl -s http://127.0.0.1:8787/api/v1/bluepencil/config
```

```html
<bluepencil-notes
  endpoint="http://127.0.0.1:8787/api/v1/bluepencil"
  environment="dev"
  app="my-web-tool"
  session="review-2026-10-23"></bluepencil-notes>
```

The same process without Docker is `bluepencil-hub --store ./dev.json --app my-web-tool
--environment dev --host 127.0.0.1 --port 8787`. Deeper: [docs/DOCKER.md](docs/DOCKER.md).

Started with `--admin-secret`, the hub's admin page has a **Connect** tab with copy-ready
configuration for the extension (one block for **Paste connection** on its options page), MCP, the
script tag, `init()`, the CLI, a federation registry and the viewer. A plain script tag cannot authenticate against a protected hub; a page on another origin
needs `--cors`; a registry base over plain `http` beyond loopback needs `--allow-insecure`; the
extension sends a credential over plain `http` beyond this machine only with **Allow cleartext HTTP
to this hub (insecure)** ticked. Details:
[docs/INTEGRATION.md](docs/INTEGRATION.md#connect-tab-copy-ready-client-configuration).

### 4. Hub of hubs

Federation here is one level: leaf hubs stay exactly as in shape 3, and one aggregator makes their
`/mcp` doors look like one session. The browser never talks to the aggregator; it keeps writing to
its own leaf.

```bash
cd examples/federation
cp .env.example .env
printf 'BP_DEV_TOKEN=%s\nBP_STAGING_TOKEN=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >> .env
chmod 600 .env
chmod 600 instances.json      # any group/world bit is invalid_registry
# host uid != 1000: set BLUEPENCIL_UID/BLUEPENCIL_GID in .env and let that user own instances.json
docker compose up -d
docker compose logs -f hub-aggregator
```

The registry is the whole configuration. Bases are **API bases**, including `/api/v1/bluepencil`:

```json
{
  "schemaVersion": 1,
  "defaults": { "includeSelf": false, "timeoutMs": 3000, "concurrency": 4, "limit": 200 },
  "instances": [
    { "id": "dev",     "base": "http://hub-dev:8787/api/v1/bluepencil",
      "mode": "read", "auth": { "env": "BP_DEV_TOKEN" } },
    { "id": "staging", "base": "http://hub-staging:8787/api/v1/bluepencil",
      "mode": "read", "auth": { "env": "BP_STAGING_TOKEN" } }
  ]
}
```

The full file, with the container names this compose project uses, is
[examples/federation/instances.json](examples/federation/instances.json).

```yaml
# hub-aggregator, from examples/federation/docker-compose.yml
entrypoint: ["/usr/local/bin/bluepencil-hub"]
command: ["--store", "/tmp/aggregator.json", "--host", "0.0.0.0", "--port", "8787",
          "--base", "/api/v1/bluepencil", "--name", "hub-aggregator", "--app", "my-web-tool",
          "--registry", "/etc/bluepencil/instances.json",
          "--no-self", "--read-only", "--allow-insecure"]
```

`--allow-insecure` is required because the peers are plain `http` on a private Docker network; it
still blocks link-local and cloud-metadata targets. The aggregator publishes only
`127.0.0.1:8790`, and its own store is intentionally empty, so `--no-self` keeps `self` out of the
aggregate. A refused start exits `4` (`invalid_registry`, `invalid_base_url`, `federates_missing`,
`self_reference`, `nested_federation`, `identity_mismatch`, `missing_credential`); an unreachable
peer does not stop the session — the aggregate is `partial: true` and `bluepencil instances health`
exits `5`. Check a registry before starting anything with
`bluepencil instances validate --registry ./instances.json --allow-insecure`.

The federator is **stdio only** and is not a compose service. A client starts it per session:

```bash
docker run -i --rm --network bluepencil-federation \
  --user "$(id -u):$(id -g)" \
  --env-file .env \
  --no-healthcheck \
  -v "$PWD/instances.json:/etc/bluepencil/instances.json:ro" \
  ghcr.io/popoboxxo/bluepencil:0.21.0 bluepencil-federator \
  --registry /etc/bluepencil/instances.json --read-only --allow-insecure
```

`--env-file .env` reads the registry credentials from the Compose `.env` file (uncomment and fill the
token lines in `.env.example`); `--no-healthcheck` turns off the image's `HEALTHCHECK`, which probes
the hub's `/health` — a federator has no HTTP endpoint and would otherwise sit at `unhealthy`
forever.

Deeper: [docs/FEDERATION.md §14](docs/FEDERATION.md#14-deployment-shapes).

### 5. Offline exchange

A bundle is the exchange format: schema-versioned JSON with an environment tag, validated and
merged by the same code the UI and MCP use. Rehearse first; a conflict refuses the write instead of
overwriting.

```bash
# 1. take a dev set out of a store as a portable bundle
bluepencil export dev.bluepencil.json --format json --out review.bundle.json

# 2. rehearse against the target: report conflicts, write nothing
bluepencil merge team.bluepencil.json review.bundle.json --dry-run --json

# 3. apply only after the report is clean (both sides are dev)
bluepencil import review.bundle.json team.bluepencil.json --mode upsert --on-conflict keep-incoming

# 4. promote dev → live deliberately: --environment re-tags the incoming notes
bluepencil merge live.bluepencil.json dev.bluepencil.json \
  --environment live --allow-env-mismatch --out live.promoted.json
```

`--mode` is `merge`, `upsert` or `replace-session`; an unresolved conflict exits `2` and writes
nothing. Deeper:
[docs/PROTOCOL.md §8](docs/PROTOCOL.md#8-environments-and-exchange-fr-14).

## Ways to put it on a page

Getting the layer *in* and deciding where the notes *live* are two separate choices, and the second
one is what makes a round local to one browser or shared with a server.

| How it gets in | What you add | Works when |
|---|---|---|
| **npm dependency** | `import { init } from "@popoboxxo/bluepencil"`, with `@popoboxxo/bluepencil/data`, `@popoboxxo/bluepencil/element`, `@popoboxxo/bluepencil/attach` and `@popoboxxo/bluepencil/adapters/*` as subpaths | you own the app and build it: tree-shaken, and a host pays only for the adapter it uses |
| **Classic `<script>`** | `dist/bluepencil.iife.js` → global `bluepencil` | a page with no build step of its own |
| **One tag, any host** | `dist/attach.js` plus `data-*` attributes; it defines `<bluepencil-notes>` and mounts it | static page, CMS, Home Assistant resource — nothing to build, nothing to call |
| **The element alone** | `dist/bluepencil.element.min.js` and a `<bluepencil-notes …>` tag you place yourself | you want to control when and where it mounts, and to read its events |
| **Bookmarklet** | a bookmark pointing at the IIFE build | the page is not yours and you cannot deploy it — see the CSP notes in [INTEGRATION §4](docs/INTEGRATION.md#4-bookmarklet-no-deploy) |
| **Self-hosted hub** | `bluepencil-hub --store notes.json --root <dir>` | you want persistence and one shared store without writing a backend |
| **Hub viewer** | `--viewer --viewer-port … --viewer-assets … --viewer-allow … --admin-secret …` on that hub | the page is not yours, you cannot deploy it, and you cannot install an extension either |
| **Hub with a registry** | `bluepencil-hub --store … --registry ./instances.json` | one hub whose `/mcp` door also reads leaf hubs — see [Deployment shapes](#deployment-shapes) |
| **Chromium extension** | load `extension/dist` unpacked — see [the next section](#the-browser-extension) | any page, without editing it |
| **Headless** | the `bluepencil` CLI, `node dist/mcp.js`, `@popoboxxo/bluepencil/data` | CI, scripts and agents, against the same data and validators as the UI |
| **Agent over several hubs** | `bluepencil-federator --registry ./instances.json` | one agent session must read and write several hubs; no browser involved |

Where the notes land is a separate switch, the adapter:

| Adapter | Survives | Notes |
|---|---|---|
| `memory` | nothing — it is the default | the layer is an overlay, not a store |
| `localStorage` | a reload, in that browser | namespaced `bluepencil:<host>:<instance>:v1` (`<instance>` is a store key, not a browser attribute); the bookmarklet's default; partitioned per origin |
| `chromeStorage` | a reload, in that browser profile | the extension's default; one note set per origin, all listed on the extension's review page |
| `file` | whatever the host's I/O does | needs an injected `{ read, write }` — `createFileAdapter({ … })`, because there is no sensible default file to write to |
| `http` | a server | speaks the documented contract, so *any* backend works; `bluepencil-hub` implements it |

An HTTP store is also what makes a round visible to the MCP server, and the contract is small on
purpose — ten endpoints, listed in [docs/EMBED.md](docs/EMBED.md#4-the-store-contract), which is also
where the attribute table, the loader API and the update manifest live.

## Credentials — which door does which key open

Four credentials with four headers, and they are **not** interchangeable. This is the single most
expensive confusion in the product: every wrong pick answers `401`, which reads like a dead server.

| Credential | Sent as | Where it opens | Cannot do | Lifetime |
|---|---|---|---|---|
| **Shared secret** | `x-bluepencil-auth: <secret>` | `/notes*`, `/sessions`, `/bundle`, `/mcp` | be revoked per client — rotating it hits every client at once | forever |
| **Signed device token** | `Authorization: Bearer <token>` | the same routes | nothing beyond its scope; `--token-key` required on the hub | expires (`--ttl`), revocable by `jti` in `--revoked-tokens` |
| **Operator/admin secret** | `x-bluepencil-admin: <secret>` | only `{base}/notes*` and `{base}/admin*` | never `/mcp`, never `/sessions`, never `/bundle`; it is **not** a client credential and does **not** turn authentication on | forever; the viewer session it mints is a separate random token, not derived from it |
| **Viewer session** | `bp_viewer` cookie (HttpOnly), or `x-bluepencil-viewer` for the bookmarklet | only the viewer listener's note routes | nothing on the hub port, nothing on `/mcp`, nothing on `/admin` | in memory, in-process: default 8 h (`--viewer-ttl`), and a restart also revokes |

`GET {base}/health` and `GET {base}/config` are deliberately credential-free — they carry no note and
no secret, which is why they are the right first probe. `{base}/journal` is also unauthenticated but
is an **audit read** (it names `noteId`, `actor` and a summary), so treat it as data, not as a probe.

A hub on loopback needs no credential at all: it is exactly as protected as the file it writes. The
moment `--host` leaves loopback, one client credential is mandatory, and the hub warns
(`no_auth_configured`) if you skip it. Prefer the environment variable over the flag — an argument
is visible in the process list to every other user on the machine.

Pick like this: **one person, one browser** → shared secret. **More than one device, or you want to cut
one off** → `--token-key` plus `bluepencil token --device … --scope … --ttl …` per device. **You want
the admin page or the viewer** → `--admin-secret`, in addition to (not instead of) the client gate.

Token scopes are `read`, `write` (implies `read`) and `apps`: a token with `apps` may register one
app at a time through `POST {base}/apps` (`{name, origins}`), using the same origin rules and
limits as the admin Apps tab, and may still list apps at `GET {base}/apps`. `apps` grants no note
access and is not implied by `read`/`write`; the default stays the operator editing `/admin/apps`.

## The hub viewer

The viewer answers a different question than the extension: *"review this page without editing it and
without installing anything."* It is a **second HTTP listener** next to the hub, serving the target
page with the layer already injected.

**What it needs — all four, or it refuses to start:**

```sh
bluepencil-hub --store /data/notes.json \
  --port 8787 --host 0.0.0.0 \
  --auth-secret "$BLUEPENCIL_AUTH_SECRET" \
  --viewer \
  --viewer-port 8788 \
  --viewer-assets /viewer-assets \
  --viewer-allow 172.20.5.64,app.internal,*.example.com \
  --viewer-origin http://172.20.5.120:8788 \
  --admin-secret "$BLUEPENCIL_ADMIN_SECRET"
```

| Flag | Why it is required | Typical mistake |
|---|---|---|
| `--viewer-port` | the viewer must not share the hub port | omitting it fails the start (`viewer_port_required`) |
| `--viewer-assets` | a directory holding `bluepencil.element.min.js` — the layer the viewer injects | pointing it at `src/` instead of a built `dist/` |
| `--viewer-allow` | comma list of hosts the hub may fetch. This is an **SSRF gate**, checked again on every redirect hop | expecting a wildcard; anything not listed answers `403 host … is not in --viewer-allow` |
| `--admin-secret` | the viewer is an operator surface: entry goes through a one-time ticket minted from it | reusing the client secret (a `403`, not a `401`) |
| `--viewer-origin` | the origin users type; needed whenever the bind address is a wildcard | leaving it unset behind a wildcard bind → derived from the bind and wrong |

**How a browser gets in.** `{base}/viewer/start` on the hub serves a form; posting the operator secret
trades it for a one-time ticket and a `303` to the viewer origin, where the ticket becomes an HttpOnly
session cookie. The script paths are `{base}/viewer/start?k=<secret>` (writes the secret into shell
history and proxy logs — scripts only) and the `x-bluepencil-admin` header. `{base}/admin` carries an
"Open viewer" control that does the same.

**What the viewer gives you.** `/view?url=<target>` fetches a page from an allowed host, strips its CSP
`<meta>` policies, inserts `<base href>` so relative assets still resolve against the target, and
injects `<bluepencil-notes endpoint=… environment=…>` with **absolute** URLs. The bookmarklet is a
versioned artifact (`GET {base}/viewer/bookmarklet.txt`) and carries the live session token — that is
what lets you annotate a page the proxy cannot carry.

**Three limits to know before you build on it:**

1. The proxied page runs on the **viewer's** origin, not its own. Its JavaScript can reach the store
   same-origin, but only for pages that are happy under a different origin. A single-page app that
   fetches its API with `credentials: "same-origin"` from a different host will not carry its session —
   cross-origin cookies are never sent. Serving it *inside* the viewer then needs CORS on that app's
   own API, not on bluepencil.
2. The session cookie is **not port-isolated**: a viewer sharing the hub's host name warns
   (`viewer_cookie_shared_host`). True isolation needs a separate host name.
3. Sessions live **in memory** and expire after `--viewer-ttl` (default 8 h). Restart the hub and every
   open viewer tab needs a new ticket.

The normative detail — routes, the ticket lifecycle, the injection contract — is
[docs/VIEWER.md](docs/VIEWER.md).

## The admin surface

`{base}/admin`, enabled only by `--admin-secret` (or `BLUEPENCIL_ADMIN_SECRET`); without it the route
answers the ordinary 404. It is the operator's console, not a second client.

| It can | It cannot |
|---|---|
| mint and revoke per-device tokens (`--token-key` required) | reach `/mcp`, `/sessions` or `/bundle` with the admin secret |
| show status, devices and the last accepted credential per door | act as a client credential — its presence does not enable authentication |
| edit notes through a notes-only bridge | see *which* browser wrote a note through a shared secret (indistinguishable) |
| open the viewer with a one-time ticket | survive a hub restart with its state: presence is kept in memory. Revoked devices stay revoked |

The secret must be **at least 16 characters**. Failed attempts are rate-limited (10 per remote per 5
minutes → `429` with `Retry-After: 300`). The page is served `no-store`, `x-frame-options: DENY`,
`frame-ancestors 'none'` and `referrer-policy: no-referrer`; *Remember in this tab* is opt-in and warns
about that tab's storage. A revocation survives a restart: the hub records it in `devices.json` next to
the store and enforces it from there at the next start. Tokens minted with `bluepencil token` are not in
that file, so revoking one of them is durable only with `--revoked-tokens <file>`; without it the answer
says *live only*. If `devices.json` cannot be read, a hub with `--token-key` does not start.

Deeper: [INTEGRATION §5](docs/INTEGRATION.md#authentication--and-when-it-is-needed).

## Connecting an agent

Any MCP client works. Read the two paths as "one store" and "several hubs": `bluepencil mcp` serves
one file, `bluepencil-federator` serves a registry, and a hub with `--registry` serves the same
aggregate over HTTP. The full contract — tools, arguments, errors, strict flags — is
[docs/MCP.md](docs/MCP.md).

| Client | How to attach | Notes |
|---|---|---|
| **Any MCP client (stdio)** | spawn `bluepencil mcp --store … --environment dev --app …`, or `bluepencil-federator --registry …`, with an argv array | the normative shape; read-only by default |
| **Claude Desktop** | an entry in `claude_desktop_config.json` | restart the app after editing |
| **opencode** | an `mcp` entry in `opencode.json` or the global config | `"type": "local"`, `command` as an array |
| **Hermes** (one example) | the wrapper plus `BLUEPENCIL_*` environment variables | nothing in bluepencil requires Hermes; worked example in [docs/HERMES.md](docs/HERMES.md) |
| **Custom / HTTP hub** | `POST {base}/mcp` with JSON-RPC 2.0 | no sessions, no SSE; one JSON answer per request |

A single-store stdio session exposes **9** tools. A federation surface exposes **10** — the same set
plus `list_instances`; a federation exposes **no resources**. A hub without `--registry` exposes the
same 9 tools; a hub with `--registry` aggregates only on `/mcp`, while `/notes` stays local.

A single-store session also publishes two **prompts** — canned entry points an MCP client can offer its
user — and three **resources**:

| Kind | Name | What it is |
|---|---|---|
| prompt | `work-off-open-notes` | work list of implementable notes, exception sections first (PROTOCOL §7) |
| prompt | `summarise-decisions` | every note waiting for a human decision, with the recommendation |
| resource | `bluepencil://notes` | the whole set rendered as Markdown (`text/markdown`) |
| resource | `bluepencil://notes.json` | the same set as JSON (`application/json`) |
| resource | `bluepencil://bundle` | a portable bundle (`application/json`) |

A federated session has no resources by design — it answers `bluepencil://` with an explicit refusal
rather than inventing an aggregate.

```json
{
  "mcpServers": {
    "bluepencil": {
      "command": "bluepencil",
      "args": ["mcp", "--store", "/srv/reviews/dev.bluepencil.json",
               "--environment", "dev", "--app", "my-web-tool"]
    },
    "bluepencil-federation": {
      "command": "bluepencil-federator",
      "args": ["--registry", "/srv/reviews/instances.json"]
    }
  }
}
```

Both are **read-only by default**. A write needs `--allow-write`, and only three spellings enable it:
`--allow-write`, `--allow-write=true`, or `BLUEPENCIL_ALLOW_WRITE=1` for the stdio single store.
`--allow-write=false` (or `--allow-write false`) leaves writes off; an unparsable value —
`--allow-write 1`, `--allow-write 0`, `--allow-write=yes` — is a usage error (exit `1`). A federated
write needs **two** locks: `mode: "write"` on the target instance **and** `--allow-write` on the
session. `--read-only` wins over both.

### The CLI at a glance

Twelve verbs; the first five are the ones an integration actually uses.

| Command | What it does |
|---|---|
| `bluepencil export <store> --out <bundle>` | write a store out as a portable bundle |
| `bluepencil merge <store> <bundle>` | merge into a store; `--dry-run` reports conflicts and writes nothing |
| `bluepencil import <incoming> <target>` | import a set into a target file (note the order), mode and environment rules applied; `--origin` gives a site to incoming notes that have none |
| `bluepencil assign-origin <file> --origin <origin>` | give a site to the notes that have none, all or a selection (`--ids`, `--session`, …); never replaces an origin. Stop a hub that serves the file first |
| `bluepencil validate <file…>` | schema-validate stores and bundles, no write |
| `bluepencil inspect <file…>` | summarise what a file contains: counts, environments, routes, sessions |
| `bluepencil token --device … --scope … --ttl …` | mint a signed per-device token (token on stdout, context on stderr) |
| `bluepencil mcp --store …` | the stdio MCP server over one store |
| `bluepencil instances …` | registry checks; `instances health` reports peer reachability |
| `bluepencil health <base-url>` | probe a running hub's `/health` and `/config` |
| `bluepencil version` / `bluepencil help` | what is installed, and the full flag list |

Every failure is a single `bluepencil: …` line on stderr plus a documented exit code; a stack trace
only appears with `--debug`.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Success. The stdio servers also exit `0` on stdin EOF. |
| `1` | Usage error: unknown flag, malformed boolean, missing `--store` or `--registry`. |
| `2` | Unreadable or invalid store (stdio and hub); a CLI `merge` conflict refuses with `2` and writes nothing. |
| `4` | Start or refused operation: invalid registry or base URL, identity/start failure, `mode_denied`, `read_only`, `unknown_instance`, `instance_required`, `fanout_denied`, `environment_mismatch`, `not_found`. |
| `5` | Partial or degraded: `timeout`, `instance_unreachable`, `partial`, `invalid_response`, `not_persisted`; `instances health` also uses `5` for an unhealthy or unverified instance. |

`unverified` is the documented exception: health `5`, but runtime `0` — the instance is usable and
the warning does not fail the command.

## Capture modes

A capture mode says what a click *means*. The bar offers four, each with its own shortcut:

| Mode | Key | What is captured |
|---|---|---|
| **Text** | `c` | text capture — the selection quote, no captured state |
| **Design** | `d` | design snapshot — computed styles, box, theme, viewport |
| **Bug** | `i` | design snapshot **plus severity** (`blocker`, `major`, `minor`); always design, even on a text element |
| **Feature** | `n` | hybrid — text capture with a quote when a text target is found, otherwise a design snapshot; **plus priority** |

`priority` is optional and meaningful only on a `feature` note (`high`, `medium`, `low`); it is
omitted on every other type. A bug defaults to `intent=implement` like any work item, and the
feedback-only toggle overrides that as usual.

```mermaid
flowchart LR
  el["clicked element"] --> mode["capture mode<br/>c · d · i · n"]
  mode --> hook["anchor 1<br/>data-* hook"]
  hook -.->|fallback| cssp["anchor 2<br/>CSS path"]
  cssp -.->|fallback| quoteT["anchor 3<br/>text quote"]
  mode --> ctx["captured state<br/>styles · box · theme · viewport"]
  hook --> note["note<br/>intent · status · thread"]
  quoteT --> note
  ctx --> note
  note --> md["Markdown export"]
  note --> bun["JSON bundle"]
  note --> tools["MCP tools / CLI"]
```

The host sets the ceiling: `init({ modes: ["text", "design", "bug"] })` or the element attribute
`modes="text,design,bug"`. An absent `modes` means all four; `modes="none"` mounts a read-only layer
that still shows the bar, list, filters, legend and settings but offers no capture. Inside that
ceiling the user can switch each mode off in the settings popover — a disabled mode hides its button,
inerts its shortcut and leaves existing notes untouched. Disabling the active mode falls back to
`off`; with every mode off the layer is read-only. **Alt+click** on an interactive element (button,
link, form field, interactive ARIA role) opens the composer in any active mode while a normal click
stays the host's own behaviour; `[data-bp-ignore]` and `canAnnotate` still veto.

## The browser extension

The MV3 extension mounts the same layer the attach tag does, on any page, without editing that page.
It is the only mode whose configuration is a UI instead of markup.

<img src="docs/images/extension-new-note.png" alt="A demo page with the layer's bar at the top and the dialog for a new text note on the headline, with topic, intent and note text" width="49%"> <img src="docs/images/extension-note-list.png" alt="The note list opened beside the demo page: two open notes with their filters, export buttons and reply field" width="49%">
<img src="docs/images/extension-options.png" alt="The extension's options page: the disclosure of what is stored, then the settings for environment, app name and session label" width="49%"> <img src="docs/images/extension-review-list.png" alt="The extension's review page listing all notes of a browser profile, grouped by site, with filters for site, session label and status" width="49%">

### What you need

* A Chromium-based browser, **Chrome 116 or newer** — `minimum_chrome_version` in
  `extension/manifest.json`.
* A built library first: the extension loads `dist/bluepencil.element.iife.js` verbatim, so
  `npm run build:ext` refuses to run without it.

```sh
npm run build && npm run build:ext     # writes extension/dist/
```

Then `chrome://extensions` → *Developer mode* → *Load unpacked* → `extension/dist`.

From a release you build nothing: every push to `main` attaches the packaged extension as a workflow
artefact, and a `v*` tag attaches `bluepencil-extension-<version>.zip` to the release. That zip is the
content of `extension/dist`, which is exactly what *Load unpacked* takes — see
[docs/RELEASING.md](docs/RELEASING.md).

### What it does

* The toolbar button mounts the layer on the tab you are looking at. Nothing runs on a page you did not
  ask for. There is a keyboard shortcut too: the extension suggests Alt+Shift+U, but Chrome decides
  whether it is assigned. The options page shows the real one; `chrome://extensions/shortcuts` changes it.
* The options page has no on/off buttons. A page can switch a mounted layer off and on again with the
  `toggle` message below; switching off sets the element's `enabled="false"` rather than removing it,
  so open notes survive and the layer comes back without a second injection.
* On a tab where the extension has already been activated (its relay script is only injected by that
  first toolbar or shortcut mount), a page can drive the same path over `postMessage`:

```js
window.postMessage({ source: "bluepencil-page", kind: "request-mount" }, window.location.origin);
// kind: "toggle" with { enabled: false, requestId: "1" } switches it; the reply arrives on the same
// channel tagged with your requestId — read it in a later turn, never by awaiting inside the same one.
```

* The layer mounts in the page's **MAIN world**, because an isolated content-script world has no usable
  `customElements` to register the element in. That is also why the extension does **not** get around
  a page's CSP: the layer works *inside* the policy (falling back to constructable stylesheets when
  `style-src` forbids inline styles), it does not bypass it. One exception: **hub
  traffic** is relayed through the extension's service worker and is outside the document's
  `connect-src`. The loader's own manifest/asset fetches are still subject to the policy, and a page
  that runs without the extension always needs `connect-src` for the hub — see
  [docs/EXTENSION.md](docs/EXTENSION.md#an-extension-does-not-bypass-a-csp).

### Settings

The options page writes one object into `chrome.storage.local` (key `bluepencil:config:v2`), which the
service worker reads on every mount and hub request. Every field is validated on reading, so a
hand-edited blob cannot put the layer into a state the worker would reject. Settings of 0.19 and older
are read as one connection and one catch-all profile and are left untouched.

Several apps can be reviewed at once: the **address of the page** picks the profile.

| Block | Fields | What it decides |
|---|---|---|
| General | Language, Author, where notes are kept on pages without a hub | applies to every page |
| Connections | Hub URL, Authentication, credential, Device name | a hub and its credential, saved once for all apps that use it |
| Profiles | App name, Environment (`dev`, `staging`, `live`), Session label, Connection, assigned addresses | what a page of these origins (scheme, host, port) is called and where its notes go |
| Sites | waiting, claimed twice, switched off | decisions about single addresses |

A hub can also list the addresses of its apps; the extension fetches that list and uses new addresses at
once, or after you confirm them
([docs/EXTENSION.md](docs/EXTENSION.md#addresses-that-come-from-the-hub)).
One profile can be the **catch-all** for activated pages that no profile lists. A switched-off or
doubly claimed site never uses a hub. An unassigned page gets a `?` badge and is offered on the options
page. The page describes what you selected as you select it — including, for a signed token, whether it
has already expired.

### Which connections you can point it at

Four stores, and for the hub three credential modes. Those modes are the point of the page: they
are *different headers*, so picking the wrong one produces a `401` that reads like a dead server.

| Authentication | Header sent | The hub needs | Trade-off |
|---|---|---|---|
| **None** | – | nothing at all | right **only on loopback**; from the moment `--host` leaves it, the credential is the only thing between the network and your notes |
| **Shared secret** | `x-bluepencil-auth: <secret>` | `--auth-secret` / `BLUEPENCIL_AUTH_SECRET` | one string every client shares: no expiry, and withdrawing it means rotating it everywhere at once |
| **Signed token** | `Authorization: Bearer <token>` | `--token-key` / `BLUEPENCIL_TOKEN_KEY` | per device, expiring, revocable on its own — the right choice as soon as more than one device is involved |

```sh
# once: the signing key, in a file only you can read. The hub and the minting command need the same one
(umask 077; echo "export BLUEPENCIL_TOKEN_KEY=$(openssl rand -hex 32)" > .env.hub)

# terminal 1: the hub, reachable from another device
. ./.env.hub
node dist/server.js --store notes.json --host 0.0.0.0 --revoked-tokens revoked.json

# terminal 2: one credential per device — minted locally, never over the wire
. ./.env.hub
node dist/cli.js token --device work-laptop --scope read --ttl 43200
```

On a new hub (no store file and no `devices.json` yet) `revoked.json` does not have to exist: the first
start creates an empty list and says so. On a hub that was used before, a missing file stops the start,
because it usually means a wrong path or a missing volume; if nothing was revoked, create it with
`echo '[]' > revoked.json`. A file that cannot be read or is not a JSON array of ids stops the start too.

`bluepencil token` (`dist/cli.js token` in a checkout) prints the token on stdout and everything else on stderr (device, scope, expiry,
and the **id** that belongs in `--revoked-tokens`), so `export TOKEN=$(bluepencil token --device
laptop)` works. Paste the token into the options page and keep the device name: it is recorded in the
token, and it is what keeps a revocation list readable by a human. The page then reads the expiry out
of the token and says *"Expires in about 6 h 12 min"*, that the token has expired, or plainly that the
expiry could not be read — a warning, not a decision, because only the hub decides whether a token
is good. The refusals come back as themselves: `401 unauthorized`, `401 token_expired` (mint a new
one), `401 token_revoked` (**do not** — the device was deliberately cut off), `403 insufficient_scope`
(the token is valid but read-only).

The full credential story is in [docs/EXTENSION.md](docs/EXTENSION.md), and the hub side — both
phases, the revocation file and why the environment variable beats the flag — in
[INTEGRATION §5](docs/INTEGRATION.md#authentication--and-when-it-is-needed).

### Permissions

| Permission | Why |
|---|---|
| `activeTab` | inject only into the tab you asked for; the grant expires when you leave |
| `scripting` | inject the layer and the bridge |
| `storage` | `chrome.storage.local` |
| `http://*/*`, `https://*/*` | optional host access: not granted at install, requested only for the hub origins you configure |

`file:///*` is deliberately **not** requested, and `<all_urls>` is not used.

The worker converts the options into the element's own attribute vocabulary in one place
(`extension/src/handoff.ts`), so the settings reach the layer: environment, app name, language,
author identity, route, store and credential. A hub that reports `federates: true` is still **one
write target** — `federates` describes the hub's `/mcp` door and does not change where the extension
writes. Each page writes to the hub of its own profile.

## Verify and release

`npm run verify` is the local umbrella: typecheck, typecheck:ext, unit tests, both builds,
`verify:sync`, the size guard and the component matrix (`smoke:components -- --no-docker`). The
secret scan, the spec regeneration/check and the release preflight sit around it, and CI adds its own
jobs.

```mermaid
flowchart LR
  subgraph local["npm run verify"]
    tc["npm run typecheck"] --> tce["npm run typecheck:ext"]
    tce --> test["npm test"]
    test --> build["npm run build"]
    build --> be["npm run build:ext"]
    be --> vs["npm run verify:sync"]
    vs --> sz["npm run size"]
    sz --> comp["smoke:components -- --no-docker"]
  end

  subgraph beforeTag["before the tag"]
    scan["npm run secret-scan"] --> spec["npm run spec / spec:check"]
    spec --> pre["release-preflight --tag vX.Y.Z"]
  end

  subgraph cut["release.yml"]
    tag["tag vX.Y.Z"] --> rel["verify on the tagged commit"]
    rel --> assets["4 assets + one SHA256SUMS"]
    assets --> pub["publish + attest"]
    pub --> store["dispatch chrome-webstore.yml"]
  end

  comp --> scan
  pre --> tag
```

| Script | File | Scope |
| --- | --- | --- |
| `smoke:cli` | `scripts/cli-smoke.mjs` | exit codes, conflict refusal, environment isolation, atomic writes |
| `smoke:mcp` | `scripts/mcp-smoke.mjs` | JSON-RPC handshake, read-only default, environment binding, import fidelity |
| `smoke:federation` | `scripts/federation-smoke.mjs` | the aggregating hub and the stdio federator: registry 0600/identity gates, degraded peers, 9-vs-10 tools |
| `smoke:pack` | `scripts/pack-smoke.mjs` | every path of the exports map exists, imports and is published |
| `smoke:install` | `scripts/install-smoke.mjs` | the package installs from a tarball and every documented subpath resolves by package specifier (`smoke:install:git` is a non-blocking diagnostic) |
| `smoke:embed` | `scripts/embed-smoke.mjs` | the hub HTTP contract, the element against a running API, and the one-tag attach loader in a real browser |
| `smoke:e2e` | `tests/e2e/vanilla.e2e.mjs` | the fixture app itself (annotate, filter, thread, export, lifecycle) in a real browser |
| `smoke:bookmarklet` | `scripts/bookmarklet-smoke.mjs` | the IIFE arriving after load, in a real browser, including a strict-CSP page that must block it |
| `smoke:round-trip` | `tests/e2e/round-trip.e2e.mjs` | browser → hub → MCP agent → browser, both arrival strands |
| `smoke:ext` | `extension/smoke.mjs` | the built MV3 extension in a real Chrome (MAIN-world injection, strict CSP, chromeStorage persistence, same-origin navigation, hub round-trip, options page) |
| `smoke:ext:notes` | `extension/smoke-all-notes.mjs` | notes from MCP, the CLI and imports with and without an origin, against a real hub: the overlay shows its own site, the review page lists all, a website cannot get that list |
| `smoke:parity` | `tests/e2e/parity.e2e.mjs` | the same layer via the one-tag loader and via the MV3 extension must produce identical observations |
| `smoke:webstore` | `scripts/webstore-compliance.mjs` | manifest ↔ shipped code ↔ dashboard copy against the Chrome Web Store policies |
| `smoke:components` | `scripts/components-e2e.mjs` | the binding matrix over every component; `--list` runs the coverage gate, `--no-browser`/`--no-docker` skip prerequisites |
| `smoke:auth` | `scripts/auth-smoke.mjs` | signed tokens, revocation, the shared secret and the token-gated HTTP `/mcp` door |
| `smoke:hermes` | `scripts/hermes-wrapper-smoke.mjs` | the documented Hermes wrapper path over stdio, including the read-only default and the write opt-in |
| `smoke:docker` | `scripts/docker-smoke.mjs` | the container image and the Compose federation shape (requires a Docker daemon) |
| `secret-scan` | `scripts/secret-scan.mjs` | scans the tree for committed secrets |
| `spec` | `scripts/build-reqmd-spec.py` | regenerate `spec/` from `docs/REQUIREMENTS.md` |
| `spec:check` | `reqmd check spec/` | validate the generated spec; CI also fails on drift (`git status spec/`) |
| `verify` | — | `typecheck` (root + extension), unit tests, `build` (library + extension), `verify:sync`, the size guard, then `smoke:components -- --no-docker` — the component matrix, which includes the auth and Hermes suites; Docker is excluded by `--no-docker` |

CI (`.github/workflows/ci.yml`) runs the whole set as seven jobs: `spec`, `bump`, `verify`,
`parity`, `install`, `image` and `docker-smoke`; `docker-smoke` is `workflow_dispatch`-only and not a
pull-request gate.

The CI `verify` job first runs `smoke:components -- --list` as a coverage gate (the documented
matrix and the runner manifest must agree), then runs the individual steps: typechecks, unit tests,
build, size guard and the CLI, MCP, auth, Hermes, federation, pack, embed, e2e, bookmarklet,
webstore, extension and round-trip smokes. It is not the same one-line `npm run verify` chain — the
matrix gate and the individual steps are separate, `parity`, `install` and `image` are separate
jobs, and `docker-smoke` runs only on `workflow_dispatch`. The `image` job builds the image and
starts each wrapper bin, asserting each bin's **own** banner (`bluepencil-hub --version`,
`bluepencil-federator --version`) — an image that ships only the hub fails there.

### Cutting a release

A release is a tag. Pushing `v<version>` runs `.github/workflows/release.yml`, which verifies the
tagged commit, builds the assets and publishes them — no manual upload steps.

- **Verified on the tagged commit:** `npm run verify` (with `BP_REQUIRE_BROWSER=1`, so a missing
  browser fails instead of skipping), then the secret scan and the spec check; the preflight runs
  again so a tag that disagrees with the versions stops before anything is published.
- **Assets:** `attach.js`, `bluepencil.element.min.js`, `bluepencil-<version>.tgz`,
  `bluepencil-extension-<version>.zip`, and **one** `SHA256SUMS` over all of them. The federator is
  deliberately **not** a release asset — it ships in the container image and through the installed
  package's bins.
- **Publish, then attest:** the release is published with the changelog section as its body, then
  build provenance is attested; an attestation failure is reported without costing the release.
- **Store leg:** the job dispatches `.github/workflows/chrome-webstore.yml`, which hands the
  release's own extension zip to the Chrome Web Store and sends one publish request (a release
  published with `GITHUB_TOKEN` does not start workflow runs, so the dispatch is explicit).
- **npm leg:** off until the repository variable `NPM_PUBLISH_ENABLED` is `true`; then a separate
  job publishes the digest-checked release tarball with trusted publishing
  ([docs/RELEASING.md](docs/RELEASING.md#the-npm-registry)).

Install without the npm registry: `npm i @popoboxxo/bluepencil@github:Popoboxxo/bluepencil#v0.21.0`. The full procedure, failure modes
and the store workflow are in [docs/RELEASING.md](docs/RELEASING.md).

## Documentation

| Document | Content |
|---|---|
| [docs/CONCEPT.md](docs/CONCEPT.md) | Problem, users, use cases, core concepts, anchoring, deployment modes, non-goals, roadmap |
| [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) | Functional and non-functional requirements with priorities and acceptance criteria |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Module layout, data model, storage adapters, HTTP contract, bookmarklet, test strategy |
| [docs/E2E-COVERAGE.md](docs/E2E-COVERAGE.md) | The machine-checked map of component E2E coverage: runner manifest, coverage IDs, prerequisites and skip policy |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | Normative rules for human + agent collaboration (implement / feedback / decision requests) |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | Integration modes, host hooks, theming, security notes, admin debug mode |
| [docs/EMBED.md](docs/EMBED.md) | One-tag attach: attribute reference, loader/update API, the store's endpoint table, the gate recipe |
| [docs/MCP.md](docs/MCP.md) | The agent contract: stdio and HTTP `/mcp`, the 9-vs-10 tools, read-only default and the strict `--allow-write`, exit codes, client recipes |
| [docs/FEDERATION.md](docs/FEDERATION.md) | Topology, registry schema, URL/secret policy, write semantics, startup, threat model and deployment shapes |
| [docs/HERMES.md](docs/HERMES.md) | **Worked example:** Hermes Agent as one MCP client — the contract itself is in `docs/MCP.md` |
| [docs/plans/federation-0.10.md](docs/plans/federation-0.10.md) | The 0.10 federation plan: PR sequence, test mapping, deployment shapes, rollback |
| [docs/INTERNAL-API.md](docs/INTERNAL-API.md) | Frozen module boundaries and the public API sketch for M1 (`0.1.0`) |
| [docs/EXTENSION.md](docs/EXTENSION.md) | The Chromium MV3 extension: build, install, and how it gets past a page's CSP |
| [docs/DOCKER.md](docs/DOCKER.md) | Running the hub as a container: compose, environment variables, the generated credential, honest limits |
| [docs/RELEASING.md](docs/RELEASING.md) | How a release is cut: preflight, the tag-triggered workflow, the assets |
| [examples/vanilla/README.md](examples/vanilla/README.md) | The fixture app: smoke commands, hook inventory, seed bundle, manual checklist |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) §8 | Environment tagging, bundle exchange rules, promotion between dev and live |

## What it will be

`bluepencil` is a small, framework-agnostic library (TypeScript, no runtime dependencies) that
injects a review layer into any web page. It resolves a stable anchor for every note
(`data-*` hook → CSS path → text quote), captures the element's *current* state for design notes
(computed styles, box, theme, viewport, build reference), and stores notes behind a swappable
transport adapter (memory, `localStorage`, `chromeStorage`, file, HTTP, and through HTTP an MCP
server). Notes carry an **intent** (`implement` or `feedback`) and a **status** (`open`, `done`,
`needs_decision`) plus a **thread** of human and agent messages — so an AI agent can read the set,
implement what is unambiguous, ask for a decision where it is not, and report back in the same
thread.

### Work where the code runs

On a developer system the layer reads *and* writes: a test runner, build script or agent can drop
notes into the running app (with their origin attached), while a human reads them in the UI. In a
live system it is admin-only and invisible to everyone else.

### Be readable by agents

An **MCP interface** is a required part of the final tool (not a nice-to-have): an agent can list
open notes, answer one, mark it done, and move bundles — read-only by default, writes on explicit
opt-in, always bound to one app *and* one environment. When one environment is not enough, the agent
attaches a **federator**: the same tools over several hubs, with each note tagged by the instance it
came from. Browser clients never take part in that.

### Let notes travel

Sets of notes move between environments as portable bundles — `schema`-versioned JSON with an
environment tag, importable with `merge` / `upsert` / `replace-session`, a dry run that reports
conflicts instead of overwriting, and a deliberate *promotion* path from `dev` to `live` and back.
The reading and writing logic lives in a DOM-free data library with a CLI (`@popoboxxo/bluepencil/data` when
imported, the `bluepencil` binary in a shell) so CI, scripts and agents use exactly the same data
and validators as the UI.

## Non-negotiables

* **Zero layout impact** when disabled — no payload, no listeners, no polling.
* **Never enabled for normal end users.** The host decides via `enabled()` (admin role, flag) —
  and that decision is re-checked on every runtime activation.
* **Switchable at runtime.** `enable()` / `disable()` work in a running product; disabling leaves
  no DOM, no listeners, no data behind.
* **The anchor survives a text edit** — otherwise the notes are worthless after the first revision.
* **Agent-readable by design**: the Markdown export *is* the interface; the headless data library
  lets agents and CI read and write the same note sets without a browser.
* **No lock-in**: no hosted service, no account, self-hostable in a few lines.

## Privacy and secrets

* **No credentials of its own.** The library stores and transmits none — no account, no token, no
  session. The only requests that leave the page are the ones the host configured through an
  adapter (FR-9.1, NFR-7), and note text is rendered as text, never as HTML (FR-9.3). A credential a
  *hub* needs arrives the same way any other host setting does: through the adapter's headers or
  the element's `token`/`token-header`/`token-scheme` attributes, or through the extension's options
  page. The hub is where that credential is checked — one shared secret (`--auth-secret`) or
  signed, expiring, revocable per-device tokens (`--token-key`, minted with `bluepencil token`);
  [docs/INTEGRATION.md](docs/INTEGRATION.md) §5 has both.
* **The registry holds references, not secrets.** A federation registry names an environment
  variable (`auth: { "env": "BP_DEV_TOKEN" }`), never a token, and must be mode `0600`; any
  group/world bit refuses the start with `invalid_registry`. The federator never presents a browser
  endpoint and is stdio-only.
* **Notes may contain internal wording.** A note is a review artefact, not a data store; treat it as
  if it names internal features, customers or drafts. The policy is **"no personal data in notes"**:
  purge a round once it is worked off, and prefer the local (`localStorage`) or file adapter when in
  doubt (NFR-13).
* **Review data is never committed.** `.gitignore` excludes `*.bluepencil.json`; the fixture's seed
  bundle is the single deliberate exception (`!examples/vanilla/data/seed.bluepencil.json`). The same
  rule applies to bundles handed to CI or checked into a repo.
* **No self-deletion.** The browser library never deletes notes on its own (D5): bulk delete
  (FR-8.2, M2) and retention (FR-8.4, M4) are not part of M1.
* **The store-facing policy is [docs/PRIVACY.md](docs/PRIVACY.md).** It is the privacy policy
  published with the extension, and it carries the required Limited Use statement: *the use of
  information received from Google APIs will adhere to the Chrome Web Store User Data Policy,
  including the Limited Use requirements.* The dashboard copy lives in
  [docs/WEBSTORE.md](docs/WEBSTORE.md), and `npm run smoke:webstore` keeps the manifest, the shipped
  code and that copy in step.

The pipeline keeps these claims checkable — the gates behind them are in
[Verify and release](#verify-and-release).

## License

MIT — see [LICENSE](LICENSE).

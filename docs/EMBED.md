# Embed / attach reference

> One script tag to drop the review layer on any page — with or without a backend.
> Store contract: [ARCHITECTURE.md §5](ARCHITECTURE.md#5-http-contract-reference-server).
> Host-side recipe: [INTEGRATION.md §6](INTEGRATION.md#6-admin-debug-mode-in-a-product-fr-104).

---

## 1. Choosing a mode

| Mode | When | Effort |
|---|---|---|
| **Whole system, own backend** | You already have (or will build) an endpoint that implements the store contract (§4 below) | Implement the 10 endpoints, then add the loader snippet |
| **Whole system, no backend** / **single-file deck** | A quick review round, no server wanted; or a self-contained presentation file | One `<script>` tag; notes persist in `localStorage` |
| **Bundled hub** | Static sites, quick demos, teams that want persistence without writing a backend | One command: `node dist/server.js …` (see §4) |

Pick the row that matches your host. The rest of this document covers the
details.

**Pages on `file://` are memory-only.** A `file:///…` document has an opaque origin, so there is no
persistent bucket and the store degrades to memory: notes survive while the tab is open and are gone
after a reload. Use the `localStorage` adapter (or a hub) when notes taken on a local file must
survive.

## 2. The one-line attachment

### Script-tag form (auto mode)

```html
<script src="../../dist/attach.js"
        data-endpoint="/api/v1/bluepencil"
        data-adapter="localStorage"
        data-language="de"
        data-environment="dev"
        data-gate="myApp.canReview"></script>
```

The loader defines the `<bluepencil-notes>` custom element and, when
`data-auto` is `true` (the default), appends the element to
`document.body`. No other code is required.

### Element form (manual mount)

```html
<bluepencil-notes adapter="localStorage"
                  language="de"
                  environment="dev"
                  enabled="true"
                  mount="#review-slot">
</bluepencil-notes>
<script src="../../dist/bluepencil.element.min.js"></script>
```

The host provides a `<div id="review-slot">` and appends the element
itself; `data-auto="false"` (or a plain element tag) gives full
control over when and where the layer mounts.

### Attribute reference

The table below lists every element attribute and its loader
equivalent (`data-*`). The loader mirrors every element attribute
1:1 — drop the attribute name, add the `data-` prefix.

#### Element attributes (on `<bluepencil-notes>`)

| Attribute | Default | Meaning |
|---|---|---|
| `enabled` | unset → the host's own `init()` call is the opt-in | `"false"` disables the layer; any other value enables it. |
| `adapter` | unset → `"memory"` | Storage backend: `"memory"`, `"localStorage"`, `"file"`, or `"http"`. Presence of `endpoint` implies `"http"`. |
| `language` | `"en"` | UI language (`"en"`, `"de"`). |
| `identity` | `"prompt"` | Author identity: a global path resolving to `{ getUser() }`, the literal JSON `{ getUser }` is not needed, `"prompt"` (author field) or `"anonymous"`. A path is the only way a statically wired host can pass its user — since issue #12. |
| `session` | – | Session label (round name), forwarded to the store. |
| `session-strategy` | `"given"` | How the label is combined with the automatic place: `given` (label verbatim), `origin` (`label@origin`), `route` (`label@origin+route`), `glob:<pattern>` (fixed prefix of a matching path pattern) or `none` (no session ref). A comma-separated list uses the first match and the last entry as fallback; an unknown value is reported as an element issue. |
| `environment` | – | Environment name; notes are scoped per environment (NFR-18) and an exported bundle records it. |
| `app` | – | Name of the embedding application; stamped into an exported bundle as `app.name`. Without it the export says `"unknown"` — since issue #21. |
| `build-ref` | – | Build identifier of the host (commit, version, release). Stamped as `app.buildRef` in an exported bundle and as `context.buildRef` on a design note. |
| `exported-by` | – | Name recorded as the exporter of an exported bundle (`exportedBy`). Without it the export says `"unknown"`. |
| `show-done` | `"false"` | `"true"` to start with done notes visible. |
| `theme-accent` | – | Accent colour override. |
| `theme-surface` | – | Surface colour override. |
| `theme` | – | JSON object of theme tokens: `{"accent":"…","surface":"…","ink":"…","muted":"…","line":"…"}`. `theme-accent`/`theme-surface` win over `theme`. |
| `mount` | – | CSS selector for the element's mount target. Absent → the host mounts the element itself. |
| `endpoint` | – | Base URL of the notes API, absolute or root-relative (e.g. `"/api/v1/bluepencil"`). Presence implies `adapter="http"`. |
| `headers` | – | JSON object with extra request headers, e.g. `{"X-Workspace":"7"}`. |
| `headers-from` | – | Global path to a function returning headers, evaluated on every request (refreshed tokens), e.g. `"window.__bpHeaders"`. Wins over `headers`. |
| `origin` | automatic | Every new anchor carries `location.origin` (scheme + host + port, never a path, query or fragment), independent of the strategy. Old notes without it read as unknown. |
| `route` | `"url"` (path-only) | `"url"` stores `location.pathname` only, so a deep-link token in the query never reaches a note. `"url-with-query"` is the explicit opt-in; combine it with `query-allow`/`query-deny`. |
| `query-allow` | – | Comma-separated query parameters to keep under `route="url-with-query"` (e.g. `"utm_*"`). A name in `allow` overrides the default deny list. |
| `query-deny` | – | Comma-separated query parameters to drop under `route="url-with-query"`. Deny wins over allow. Without either list, `url-with-query` stores `pathname + search` verbatim. |
| `route-from` | – | Global path to a function returning the route (router-aware hosts). It is called as `fn(element)` with the annotated element, so the route belongs to *that* note; a zero-parameter host keeps working. Wins over `route`. |
| `anchor-hooks` | `"data-bluepencil,data-testid"` | Comma-separated attribute names used as the primary anchor, in priority order. For hosts with *other* stable hooks or a different priority, e.g. `"id,data-testid"` — `data-testid` is already a default, so a host with test hooks needs no configuration. |
| `gate` | – | Global path to a function (or boolean) that decides whether the layer may exist; ANDed with `enabled != "false"`. Re-evaluated on every `enable()`. |
| `can-annotate` | – | Global path to a function that decides per element whether it may be annotated (FR-1.10): `fn(element)` returning `false` rejects it. The extension point for a host's own component vocabulary. |
| `annotate-selectors` | – | Comma-separated CSS selectors the host declares as annotation targets (FR-1.12): the nearest match in the click path becomes the target, so the anchor is the component and not the text node inside it. Applies in text *and* design mode; a selector the DOM rejects is reported through `element.issues`. |
| `dock` | `"top"` | The edge the strip and its handle dock to (FR-12.13): `"top"` or `"bottom"`. The mode hint moves to the opposite edge, so a docked layer cannot collide with itself. |
| `keymap` | – | Remap the layer's shortcuts: `"bar=g, panel=p"` (FR-12.11). A conflict, an unknown id or a key that cannot be remapped (the `1…9` range, the composer-scoped save) is reported through `element.issues` — never resolved silently. The help legend shows the effective keys. |
| `modes` | absent → all four | The host's capture-mode ceiling (FR-4.10): `text`, `design`, `bug`, `feature`, in any comma-separated order, e.g. `modes="text,design,bug"`. `modes="none"` mounts a read-only layer (list, filters, legend and settings still work). Unknown values are reported through `element.issues`; if no valid mode remains the layer fails closed to read-only rather than widening the ceiling. Loader form `data-modes="…"`. |

The `token`, `token-header` and `token-scheme` attributes are **removed** in 0.12: the credential is
worker-only, so the page has no attribute that accepts one. A host that still sets them gets an
`issues` entry that names the removal and points at the extension instead of silently sending an
unauthenticated request.

`headers-from`, `route-from` and `gate` resolve a dotted path into the host's global scope and
**execute host code** (a function on every request, every note, or every enable). They are a
host-owned extension point, not data: they must never come from untrusted markup or from a value a
page can inject, because whatever they resolve to runs with the page's privileges. A path that does
not resolve is reported through `element.issues`; an unresolvable path is never evaluated and never
silently ignored. This behaviour is unchanged in 0.12.

A note's route comes from the element that was annotated, not from the scroll position: with
`route-from` the host is asked as `fn(element)`. That is not a cosmetic detail — on a scroll-animated
one-pager a `nav a.is-active` style hook was **measured** to lag a whole chapter behind, while a host
that answers from the clicked element cannot. Zero-parameter hosts are unaffected, so existing
integrations keep working.

#### Loader keys (`data-*` attributes on the `<script>` tag)

Every element attribute above has a `data-*` mirror. The loader also
recognises these additional keys:

| Key | Default | Meaning |
|---|---|---|
| `data-src` | `<dir of attach.js>/bluepencil.element.min.js` | Where the element build is loaded from. May contain `{version}`, which is replaced by `data-version`. |
| `data-version` | – | Version label the loader reports (and the value substituted into `{version}` in `data-src`). With `data-manifest` the version comes from the manifest and this key is only informational. |
| `data-manifest` | – | URL of a JSON manifest for runtime updates: `{"version":"…","element":"…","sha256":"…"}`. |
| `data-integrity` | `"false"` | `"true"` turns on the loader's **download check**: the element bytes are hashed with WebCrypto before the module is imported. Without a digest (`data-sha256` or `manifest.sha256`) this is an error (`integrity_missing`), never a silent pass. |
| `data-sha256` | – | Optional **host pin**: the 64-character hex SHA-256 the host itself vouches for. It wins over `manifest.sha256`, and a mismatch refuses the build. Only a pin is a trust anchor a compromised manifest or CDN cannot rewrite. Used when `data-integrity="true"` is set. |
| `data-watch` | `"0"` | Seconds between manifest polls; `0` = off. On a version change the old layer is torn down and the new version mounted. |
| `data-tag` | `"bluepencil-notes"` | Element tag name to create. |
| `data-auto` | `"true"` | `"false"` = only define the custom element; the host mounts the element itself. |

#### Header resolution order

1. `headers` (static object) → merged
2. `headers-from()` result → merged on top

There is no third step: a credential is never built in the page. The extension's service worker is
the only place that adds an auth header, and a plain embed authenticates through `headers` /
`headers-from` supplied by the host.

### CSP: `script-src` and `connect-src`

An embedding page performs two kinds of network access, and a Content-Security-Policy has to allow
both. `script-src` alone is not enough for a page that talks to a hub.

| What the page fetches | Example | Directive |
|---|---|---|
| the loader script | `attach.js` | `script-src` |
| the element build as a script | `bluepencil.element.min.js` — the sibling build, `data-src`, or the manifest's `element` | `script-src` |
| the manifest, and the file the digest is checked against | `latest.json`; with `data-integrity="true"` the element file again | `connect-src` |
| the hub API | `{base}/health`, `{base}/notes…`, `{base}/sessions` | `connect-src` |

The loader's manifest read (`data-manifest`, `data-watch`, `reload()`) and the digest check are
`fetch()` calls in the page, so `connect-src` governs them; the element build is a script load, so
`script-src` governs it (both the dynamic `import()` and the script-tag fallback). The mounted layer
then talks to the hub through its HTTP adapter, whose requests are `connect-src` as well. The hub
routes named in the table are the ones the adapter uses; `{base}/config` belongs to the extension's
*Test connection* probe and `{base}/mcp` is the agent door — the browser layer calls neither.

`connect-src` governs the page's scripted network access — `fetch()`, XHR, WebSocket and
EventSource — and it does not inherit from `script-src`. When `connect-src` is absent, `default-src`
is its fallback, so a policy of `default-src 'self'` with no `connect-src` mounts the layer and then
blocks every hub call.

A strict page with the loader and the hub on other origins:

```
Content-Security-Policy: default-src 'self'; script-src 'self' https://cdn.example; connect-src 'self' https://hub.example
```

The same policy written with `default-src` only — it governs scripts and connections alike, so both
origins go there (and it also becomes the fallback for images, styles and fonts):

```
Content-Security-Policy: default-src 'self' https://cdn.example https://hub.example
```

`https://cdn.example` and `https://hub.example` stand for your loader and hub origins; the same values
work in a `<meta http-equiv="Content-Security-Policy" content="…">` tag.

The extension is the one exception, and only for hub traffic: with the Bluepencil extension
installed, the layer's hub requests are relayed through the extension's service worker, so the
page's `connect-src` no longer governs them. The loader's own manifest and asset fetches still do
when you use the loader, and a page without the extension always needs `connect-src` for the hub.
See [EXTENSION.md — An extension does not bypass a CSP](EXTENSION.md#an-extension-does-not-bypass-a-csp).

## 3. Updates at runtime (optional)

The tag needs **no** `data-*` attribute at all: `<script src="/bluepencil/attach.js"></script>` already
attaches with the documented defaults. Before issue #11 a script was only recognised when it carried at
least one known key, which made exactly that default path silently inert. A tag added **after**
`DOMContentLoaded` — an SPA bootstrap, an nginx injection, a CMS — is picked up by
`window.bluepencilAttach.check()`, which re-scans the document instead of only re-checking what it
already attached.

Bluepencil supports a **manifest-driven update path**: the loader polls a
JSON manifest, compares versions, tears down the old layer, and mounts
the new one — all without a page reload.

### Manifest contract

The manifest is a JSON file with three required keys:

```json
{
  "version": "0.2.1",
  "element": "https://cdn.example/bluepencil/0.2.1/bluepencil.element.min.js",
  "sha256": "a1b2c3d4…"
}
```

| Field | Type | Meaning |
|---|---|---|
| `version` | string | Version label; any difference from the running version triggers the swap (it is compared for equality, never ordered). |
| `element` | string | URL of the `bluepencil.element.min.js` build for this version, resolved against the manifest URL. It may point at another origin (a CDN); with `data-integrity="true"` and no host pin the loader warns, but does not block. |
| `sha256` | string | Hex-encoded SHA-256 hash of the element file; used for the download check when `data-integrity="true"` is set **and** no `data-sha256` pin is given. |

### Loader attributes for runtime updates

| Attribute | Behaviour |
|---|---|
| `data-manifest` | URL of the manifest (enables polling). |
| `data-version` | Set to `"latest"` (the default when `data-manifest` is present) to always follow the manifest. |
| `data-watch` | Polling interval in seconds; `0` = off. |
| `data-integrity` | `"true"` turns on the download check: the fetched element bytes are hashed with WebCrypto before the module is imported. Opting in without a digest is an error. |
| `data-sha256` | Host pin (64 hex characters). Wins over the manifest digest; a mismatch refuses the build and the module is not imported. |

### `window.bluepencilAttach` API

After the loader runs, `window.bluepencilAttach` exposes:

| Property / Method | Type | Meaning |
|---|---|---|
| `version` | `string` | Version of the element build the loader mounted last (`"unknown"` when it used the sibling build). |
| `src` | `string` | URL the element build was loaded from. |
| `instances` | `Element[]` | The `<bluepencil-notes>` elements the loader mounted, in attach order. |
| `destroy()` | `() => void` | Removes every mounted element and its layer. |
| `reload()` | `() => Promise<number>` | Explicit runtime update: re-reads the manifest and mounts the new version when it changed. Resolves with the number of swapped instances (`0` = already current). |
| `check()` | `() => Promise<number>` | The same read without the round trip — what `data-watch` calls on its interval. |

Those six keys are the documented surface. A host that needs the per-script view has two more:

| Member | Type | Meaning |
|---|---|---|
| `handles` | `AttachHandle[]` | One handle per loader script tag on the page. |
| `attach(options)` | `(options) => Promise<AttachHandle>` | Programmatic attach (for hosts that import the loader from a bundler instead of using a script tag). |

Each `AttachHandle` (also the return value of `attach()`):

| Member | Type | Meaning |
|---|---|---|
| `version` | string | Version the handle believes it mounted (`"unknown"` when it used the sibling build). |
| `src` | string | URL the element module was loaded from. |
| `element` | `Element \| null` | The mounted `<bluepencil-notes>`, or `null` with `data-auto="false"`. |
| `check()` | `() => Promise<boolean>` | Re-reads the manifest and swaps the layer when the version changed; `true` when it swapped. |
| `reload()` | `() => Promise<void>` | Explicit runtime update — an alias of `check()`. |
| `destroy()` | `() => void` | Tears down the element, the layer and the watch timer. |

```js
// Runtime update on demand, e.g. from a "check for a new review build" button:
await window.bluepencilAttach.reload();          // documented surface
await window.bluepencilAttach.handles[0]?.reload(); // same thing, per script tag
```

### Document events

| Event | `detail` | Meaning |
|---|---|---|
| `bp-attach-ready` | `{ version, src }` | Loader finished; element is mounted. |
| `bp-attach-error` | error object | Loader or element mount failed (also emitted to `console`). |
| `bp-attach-updated` | `{ from, to }` | Runtime update completed; `from`/`to` are version strings. |

### Verifying the attach in a host

The attach is observable from the host, so a host can assert it instead of trusting it:

```js
document.addEventListener("bp-attach-ready", (event) => {
  console.log(event.detail.version, event.detail.src); // what was mounted
});
document.addEventListener("bp-attach-error", (event) => console.error(event.detail));
document.addEventListener("bp-attach-updated", (event) => console.log(event.detail.from, "→", event.detail.to));
```

`examples/attach` is a fixture host app that does exactly this. Open it with `?selftest=1` and it
probes the host-visible facts — the mounted element and its breadcrumbs, the layer styles, an HTTP
round trip through the store, the per-request header function, `check()` without a manifest — and
writes a machine-readable result block into the page:

```html
<pre id="bp-selftest" data-status="pass" data-count="8/8">selftest: PASS attach-ready …</pre>
```

`npm run smoke:embed` serves that page with the hub and drives it in a real browser — including
a live version swap of the shipped `attach.js` — so the contract is verified end to end and not
only in unit tests. See [examples/attach/README.md](../examples/attach/README.md).

### Recommended hosting layout

```
/bluepencil/
  latest.json                         ← no-store, revalidated every request
  <version>/
    attach.js                         ← immutable, version-pinned URL
    bluepencil.element.min.js         ← immutable
```

| Path | Cache header | Rationale |
|---|---|---|
| `/bluepencil/<version>/*` | `Cache-Control: immutable` | Content-addressed by version; never changes. |
| `/bluepencil/latest.json` | `Cache-Control: no-store` | Must be revalidated every request so new versions are discovered. |

### Caveats

* **One script slot per page is the intended setup.** Several loader
  scripts are supported (one handle and one mount each), but they share
  the page — do not point them at different stores.
* **CSP `script-src` must allow the loader origin, and `connect-src` the hub.** A strict
  `script-src` CSP needs an explicit allowlist entry for the URL of `attach.js` (and for the element
  build); a page that talks to a hub also needs the hub origin in `connect-src` — `script-src`
  alone does not cover `fetch()`. See [CSP: `script-src` and `connect-src`](#csp-script-src-and-connect-src).
* **Download check, not an execution-time integrity check.** With `data-integrity="true"` the
  loader hashes the fetched element bytes with WebCrypto before it imports the module. That is a
  download check: the browser does not enforce a digest at execution time, and the module is imported
  normally afterwards. The expected digest comes from `data-sha256` (the **host pin**) or, if that is
  absent, from `manifest.sha256`. Real assurance needs the host pin — a manifest served from the same
  mutable location can be rewritten by whoever compromises it, together with its digest. Pin the
  build with `data-sha256` when you need assurance. `manifest.element` may point at another origin (a
  CDN); that is allowed, and with `data-integrity="true"` and no host pin the loader logs a warning
  instead of blocking. A cross-origin build must be fetchable (CORS) so the digest check can read the
  bytes.

## 4. The store contract

Any backend — Django, Rails, Express, Go, Node — that implements these
endpoints can serve as the notes store for an HTTP-attached
bluepencil layer. The bundled hub (`dist/server.js`) implements
them out of the box.

### Endpoint table

| Method | Path | Request | Response |
|---|---|---|---|
| `GET`, `HEAD` | `{base}/health` | – | `{ ok: true, status, version }` — `HEAD` answers the same status with an empty body, for probes and proxies. |
| `GET` | `{base}/notes` | Query params: `route`, `origin` (canonical origin or `null`, combinable with `route`/`session`), `intent`, `type`, `session`, `source`, `environment`, `includeDone`, `since`, repeated `status` | `{ notes: Note[] }` |
| `POST` | `{base}/notes` | `NoteDraft` JSON — an unknown key is refused (`400`), never dropped | `{ note: Note }` |
| `GET` | `{base}/notes/{id}` | optional `?environment=` | `{ note: Note }` — one note, so a tool does not fetch the whole set to read it. |
| `PATCH` | `{base}/notes/{id}` | Note patch (fields only) | `{ note: Note }` |
| `POST` | `{base}/notes/{id}/messages` | `{ id, ts, text, author, author_type, kind }` | `{ note: Note }` |
| `POST` | `{base}/notes/bulk-delete` | `{ ids?: string[], filter?: NoteFilter, confirm: boolean }` | `{ removed: number }` |
| `GET` | `{base}/sessions` | – | `{ sessions: Session[] }` with derived `origins`, `firstSeen`, `lastSeen` and `notes: { total, open, done }` per session (issue #135). |
| `GET` | `{base}/bundle` | – | Canonical bundle (`src/data`) — for agents and exports. |
| `GET` | `{base}/journal` | optional `?since=<seq>` | `{ journal: { backend, location, entries, lastSeq }, entries }` — the mutation history (FR-18). |

**Payload rules that cost a round trip if you guess wrong:**

| Rule | REST `{base}/notes*`/`{base}/journal` | MCP `tools/call` |
|---|---|---|
| Create a note | `{ type, body, anchor: { selector \| hook \| quote, route? }, author?, authorType?, sessionRef? }` | `{ body, type, selector \| hook \| quote, session }` — anchor fields are **flat**, and the session key is `session`, not `sessionRef`. Sending the REST shape yields *„an anchor needs at least one of hook, selector or quote“*. |
| Reply in a thread | `POST {base}/notes/{id}/messages` takes **`text`**, not the note's `body` | `reply` likewise takes `text` |
| Delete notes | `POST {base}/notes/bulk-delete` with `ids` or `filter` **plus `confirm: true`**; without it `400 confirm_required` and nothing is removed. No `DELETE /notes/{id}` route exists (`405`). | `bulk_delete` carries the same explicit confirmation |
| Read the journal | top-level `entries` is the **array**; `journal.entries` is its **count** (a number). `data.journal.entries` is deliberately not the list. | `journal` tool returns the same audit shape |

See [MCP.md](MCP.md) for the tool schemas; the two create shapes are intentionally different and are
not interchangeable. An additive `anchor.origin` may appear on notes from newer clients; readers
treat a missing origin as *unknown*, not as an empty string.

`GET {base}/health` needs no credential: a probe or a status display can ask whether the store is
alive before it has one. `/health` carries `{ ok, status, version }` only — no note and no secret — and
`HEAD` answers it too (same status, empty body). The same is true of `GET {base}/config`. The CORS
`OPTIONS` preflight is answered without a credential on every known API route (`/config`, `/health`,
`/notes*`, `/sessions`, `/bundle`, `/admin*`, `/mcp`) and for statically served files when CORS is
enabled. `GET {base}/journal` is public as well, but it is an audit read: its entries carry the
audited `noteId`, the `actor` and a `summary`. `OPTIONS {base}/journal` is not a preflight — the
journal is `GET`-only and answers `405`.

Who asked for a change: `X-Bluepencil-Actor` (or the payload's `author`) becomes the
journal entry's `actor` and the `Actor:` trailer of a `git`-journal commit (FR-18).

`{base}` defaults to `/api/v1/bluepencil`. Error conventions: `confirm:
true` required for bulk-delete (else `400`); unknown note id → `404`;
malformed JSON → `400`; wrong content type → `415`; wrong method →
`405`.

Federation does not change this surface. The browser and the embed/attach layer never federate and
never carry an `instance` attribute: every note call goes to exactly one `endpoint` and one
`environment`. A hub started with `--registry` serves the aggregate on `/mcp` (the agent door),
while `/notes` stays bound to that hub's single environment — an embedded page sees no change. See
[FEDERATION.md](FEDERATION.md).

Full HTTP contract reference: [ARCHITECTURE.md §5](ARCHITECTURE.md#5-http-contract-reference-server).

### What the hub adds

The bundled hub (`node dist/server.js`) implements the above
endpoints **plus**:

* **Environment isolation (NFR-18):** writing a note in another
  environment returns `400` unless `--allow-env-mismatch` is passed. Stored
  notes are never re-tagged: a store file holding notes of another environment
  refuses the start.
* **Persistence:** canonical bundle JSON on disk (atomic write: temp
  file + rename, temp removed in `finally`).
* **Markdown mirror:** optional `--mirror notes.md` generates a
  Markdown file alongside the JSON store.
* **Static mode:** `--root <dir>` serves files with an `index.html`
  fallback, so one origin serves both the presentation page and the
  API.
* **Store journal (FR-18):** every accepted mutation is recorded — in
  the surrounding git work tree when there is one, otherwise in a
  hash-chained file next to the store; `--journal none` switches the
  history off. See below.

```bash
node dist/server.js \
  --store notes.json \
  --port 8787 \
  --root examples/attach \
  --environment dev \
  --cors 'http://localhost:9283'
```

### The store journal (FR-18)

`--journal auto` (the default) decides from the infrastructure the deployment already has:

| Backend | Chosen when | What it writes |
|---|---|---|
| `git` | the store lives inside a git work tree | stages `--store` (and `--mirror`), skips an empty diff and commits — batched over `--journal-coalesce` ms (default 2000), so a review round is not one commit per click. `--journal-author "Name <mail>"` and `--journal-subject "…"` (`{count}`, `{op}`, `{app}`) shape the commit. |
| `file` | no work tree (the fallback) | appends one line per mutation to `journal.jsonl` next to the store: `{ seq, ts, op, noteId, actor, summary, prevHash, hash }`, every line hashing the one before it |
| `none` | `--journal none`, or a backend that cannot be created | nothing — notes are served as usual, the reason is reported |

```bash
# history inside the repository the store lives in
node dist/server.js --store notes.json --journal auto \
  --journal-author "Daniel Duchrow <Popoboxxo@users.noreply.github.com>"

# no git around: hash-chained file, still auditable
node dist/server.js --store notes.json --journal file --journal-dir /var/lib/bluepencil

# an explicitly unrecorded deployment
node dist/server.js --store notes.json --journal none
```

A journal failure never fails a request: the note is on disk before the journal is written, so a
failure is reported once on `stderr` and stays visible in `GET {base}/journal`. A backend that was
requested but cannot be provided degrades to `none` **with a reason** (`--journal git` outside a work
tree) instead of silently doing nothing.

**Careful with tests and fixtures:** inside a work tree `auto` really commits. Any suite that points
its store into the repository must pass `--journal none`, or it will write commits into the project.

**Where the commit lands — read this before pointing `--journal git` at a real repository:** the
commit goes onto **the branch that is checked out in that work tree**, whatever that branch happens
to be. The hub only runs `git add` and `git commit`; it never runs `git switch`, never stashes and
never rebases. Pointed at a repository whose working tree sits on a feature branch, every note edit
becomes a commit on that feature branch: inside its diff, inside its history, and absent from the
branch whose review you were preparing. That is not something to fix by guessing branches — it is a
deployment decision:

* give the hub its **own work tree** — a dedicated clone, or `git worktree add` for the notes
  branch — so the branch it commits to is fixed by construction instead of by whatever a human left
  checked out. Where the working tree is a coincidence rather than a decision, run `--journal file`
  and leave git out of it.
* the commit is **path-limited**: `git add -- <store> <mirror>` and `git commit --only -- <store>
  <mirror>`. Work that somebody else staged in that tree stays untouched. Before this, the hub
  committed the whole index, so a colleague's staged changes could ride along in a notes commit.
* the coalescing window belongs to the hub, not to a user: two reviewers clicking inside the same
  window produce **one** commit, and the journal keeps both mutations behind it.

**Whose name is on the commit:** without configuration the commits carry **the identity of the
repository** the work tree uses — on a shared host that is often not the identity you want, and the
result is a history that nobody recognizes as their own. Set it once per deployment:

```bash
# the flag wins over the environment
node dist/server.js --store notes.json --journal git \
  --journal-author "hermes <hermes@duchrow.local>"

# or pinned in the unit's environment (start script, systemd unit, compose file)
BLUEPENCIL_JOURNAL_AUTHOR="hermes <hermes@duchrow.local>" \
BLUEPENCIL_JOURNAL_SUBJECT="chore(notes): {count} change(s) in {app}" \
  node dist/server.js --store notes.json --journal git
```

Author **and** committer are set, so `git log` shows one identity instead of two. Which identity is in
use is reported by `GET {base}/journal` (`journal.author`) — no guessing and no reading it out of the
log afterwards.

### Which version is running (FR-19)

`package.json` is the single source. esbuild stamps it into every bundle, so the same string answers
"which build is this" everywhere a host, an operator or a bug report looks:

| Where | How |
|---|---|
| On the element | `<bluepencil-notes data-bp-version="0.1.0">` — written on connect, so devtools answers the question on the page itself |
| In the layer settings | a static `Version` row reading `bluepencil <VERSION>` (`dev` when running from source) |
| On the loader API | `window.bluepencilAttach.version` — the manifest's version when there is a manifest, otherwise the version of the build that was actually loaded (it used to report `unknown`) |
| On the mounting | `attach-version="…"` set by the loader, plus `event.detail.version` of `bp-attach-ready` / `bp-attach-updated` |
| On the hub | `GET {base}/health` and `node dist/server.js --version` |
| On CLI / MCP | `bluepencil --version`, the MCP `initialize` handshake |

The library exports the same value as `VERSION`. A unit test keeps stray version literals out of the
sources, so the numbers cannot drift apart again; running straight from the sources (unit tests,
`tsx`) reports `"dev"`, which is honest — there is no release yet.

## 5. Gate it (never load it for end users)

The review layer is a developer/admin tool. It must never appear for
end users. Two gates are required — **UI gate** and **server gate** —
and they must be enforced independently.

### Recipe (FR-10.4 pattern)

```html
<!-- Gate: only load for admins AND a feature flag -->
<script src="../../dist/attach.js"
        data-gate="myApp.reviewNotesAllowed"
        data-endpoint="/api/v1/bluepencil"
        data-environment="dev"></script>
```

```js
// The gate is a *path to a function*, evaluated on every enable() — the decision itself lives in
// the host, where flags and roles are known:
window.myApp.reviewNotesAllowed = () => myApp.features.reviewNotes && myApp.user.isAdmin;
```

`gate` resolves a dotted global path (an optional `window.` prefix is stripped) and accepts **a
function or a boolean**. An expression like `"myApp.features.reviewNotes && user.isAdmin"` is not
evaluated — it is a path, not code, and an unresolvable path is reported (`bp-error`) instead of
being ignored. The loader ANDs the gate's result with `enabled != "false"`, and the path is
re-resolved on every `enable()` — so a plain boolean flag in the host's global scope works and a
flag flipped at runtime reaches the next `enable()`.

### Server-side enforcement (mandatory)

The UI gate is not enough. The **backend must enforce the same check**:

1. **Only admins may read, write, or delete notes.** Unauthorised
   callers get `403` / `404` without leaking note existence
   ([PROTOCOL.md](PROTOCOL.md), FR-9.2).
2. **Scope by tenancy.** Notes belong to a workspace; cross-tenant
   reads must be impossible.
3. **Audit every deletion** with actor, filter, and count (FR-8.5).
4. **Purge by session** after a review round; offer retention for done
   notes older than N days.
5. **Prove the gate with a test** that asserts the layer is absent
   when the flag is off.

Full host-side checklist: [INTEGRATION.md §6](INTEGRATION.md#6-admin-debug-mode-in-a-product-fr-104).

## 6. Security & privacy

* Notes are **review artefacts**, not a data store. The rule is "no
  personal data in notes" — keep the policy explicit and enforce it.
* **Tenant scoping:** notes belong to a workspace/tenant. Cross-tenant
  reads are forbidden at the API level.
* **Audit deletions:** every `bulk-delete` carries actor, filter, and
  count (FR-8.5).
* **Purge after a round:** offer session-scoped retention, then clean
  up; notes older than N days may be archived or deleted.
* **CSP / TLS:** the loader must be served from the same origin or a
  trusted CORS origin. The API endpoint must be HTTPS in production.
  A strict `script-src` CSP needs an explicit allowlist entry for the
  loader URL, and `connect-src` needs the hub origin (or `default-src`,
  when `connect-src` is absent) — `script-src` does not govern `fetch()`.
  See [CSP: `script-src` and `connect-src`](#csp-script-src-and-connect-src).
* **Never load for production end users:** the gate is enforced in the
  UI (see §5) **and** on the server. Treat any unauthorised access to
  the API as a security incident.
* The library stores no credentials and performs no request the host has
  not configured. All user-provided text is rendered as **text**; HTML
  in a note is displayed literally (FR-9.3). Full security notes:
  [INTEGRATION.md §9](INTEGRATION.md#9-security--privacy-notes).

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Nothing appears | `gate` returned false, or `enabled="false"` was set. | Check the `gate` global path resolves to a function or a boolean. Listen for `bp-error` and read `element.issues` — an unresolvable path is reported there. |
| Clicks do nothing | Adapter failed on first load (buttons disabled). | Listen for `bp-error` events; check `window.bluepencilAttach` exists. |
| `endpoint` returned HTML instead of JSON | Wrong origin, or the SPA does not proxy the API path. | Verify the endpoint URL returns `Content-Type: application/json`. Use `curl` to test. |
| Layer mounts, but nothing reaches the hub | The page's `connect-src` does not allow the hub origin — a `default-src 'self'` with no `connect-src` does not. The console says `Refused to connect … violates the following Content Security Policy directive: "connect-src …"` (or `"default-src …"` when `connect-src` is absent). | Confirm in DevTools: the console violation names the URL and the directive, and Network shows the request as blocked. Allow the hub origin in `connect-src`, or run the layer through the extension — its hub traffic leaves through the service worker. See [CSP: `script-src` and `connect-src`](#csp-script-src-and-connect-src). |
| Loader never updates / `bp-attach-error` on a manifest page | `connect-src` blocks `latest.json` (or the `data-integrity` fetch); `script-src` alone does not cover it. | Allow the loader origin in `connect-src`, then confirm the blocked request in DevTools → Network (the console error names both the URL and the directive). |
| `401` / `403` from the API | The credential is missing or expired. | Configure it in the extension options page (worker-only); a plain embed supplies `headers`/`headers-from` itself. `data-token*` was removed in 0.12 and is reported through `element.issues`. |
| Notes lose their element (marker drift) | Anchor resolved to an unstable path. | Add a stable `data-testid` or `data-bluepencil` hook to the target element. |
| Version not updating (manifest cache) | Browser cached `latest.json`. | Ensure `latest.json` is served with `Cache-Control: no-store`. |
| Element unknown / not defined | The element script loaded **after** the host tried to use `<bluepencil-notes>`. | Ensure `attach.js` or `bluepencil.element.min.js` loads before the element is placed in the DOM. |

---

## Cross-references

* Store contract: [ARCHITECTURE.md §5](ARCHITECTURE.md#5-http-contract-reference-server)
* Host-side integration: [INTEGRATION.md §2](INTEGRATION.md#2-embedded-http-adapter)
* Admin debug mode recipe: [INTEGRATION.md §6](INTEGRATION.md#6-admin-debug-mode-in-a-product-fr-104)
* Security & privacy: [INTEGRATION.md §9](INTEGRATION.md#9-security--privacy-notes)
* Agent protocol: [PROTOCOL.md](PROTOCOL.md)
* Requirements: [REQUIREMENTS.md](REQUIREMENTS.md) (FR-10.4, FR-9.x, FR-14, NFR-18)

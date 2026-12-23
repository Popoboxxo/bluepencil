# Extension hub relay: route allowlist and origin binding

> Status: APPROVED (2026-12-23), for the scope in "Decision"
> Approval: user decision E7 = b on 2026-12-23 ("route allowlist **and** binding to the current site").
> The items under "Detail choices" were made during implementation. They follow from that decision but
> were not individually put to the user.
> Version: 0.18.0
> Plan: `docs/plans/usage-paths-simplification.md`, task-13 and task-14 (finding K13)

## Problem

In hub mode the page's layer reaches the hub through page → bridge → service worker, and the worker
attaches the stored credential. Every script on an activated page can post the same envelope. Up to
0.17.7 such a script could read, change, forge and bulk-delete the notes of **all** sites and reach
`/bundle`, `/sessions` and `/mcp`, and it could still do so after the overlay was switched off or
removed.

## Decision

1. **Route allowlist.** The worker performs only the requests the layer needs.
2. **Origin binding.** The worker binds each of them to the site the message came from.

No new manifest permission, no `host_permissions`, no `content_scripts`.

## Routes

| Page request | Relayed | Worker behaviour |
|---|---|---|
| `GET {base}/notes` | yes | `origin=<site>` is set; the answer is filtered again |
| `POST {base}/notes` | yes | `origin` and `anchor.origin` are set to the site |
| `PATCH {base}/notes/{id}` | yes | only after the note was read and belongs to the site |
| `POST {base}/notes/{id}/messages` | yes | same check |
| `POST {base}/notes/bulk-delete` | **no** | `disallowed_target` |
| `/sessions`, `/config`, `/health`, `GET /notes/{id}`, `/bundle`, `/journal`, `/mcp`, `/admin`, `/view*`, anything else | **no** | `disallowed_target` |

- `/sessions` lists labels, counts and origins of every site. No code path of the layer calls it, so it
  is refused, not filtered. `/config` and `/health` are not called by the layer either; *Test
  connection* in the options page asks them directly, without the relay.
- The path is matched exactly after URL parsing. Percent-encoding, a trailing or doubled slash, an id
  outside `[A-Za-z0-9._~:@+-]` and the reserved id `bulk-delete` are refused. The worker then builds
  the outgoing URL itself; the page's string is never forwarded.
- A query is accepted on the list only, and only with the adapter's own filter names.
- Methods are compared case-sensitively; redirects are refused, as before.

## Where the site comes from

`MessageSender.origin`, which the browser fills in. Never the envelope, never `sender.tab.url` (the tab
may already show the next document). `sender.url`, when present, must have the same origin. The value
must be a canonical `http(s)` origin (`normaliseOrigin`). Its 512-character limit applies to the origin,
not to the page's whole address.

It is read once per message and used for the check and for the write, so a navigation in between cannot
change it. An answer goes to the document that asked, or nowhere.

| Case | Behaviour |
|---|---|
| `file://`, CSP-sandboxed or otherwise opaque page (`"null"`) | every relay request is refused with `origin_unavailable`; hub mode does not work there |
| `sender.origin` missing or contradicting `sender.url` | refused, `origin_unavailable` |

## Which notes belong to a site

`placeOriginOf(note)` equals the site: the note's `origin`, or `anchor.origin` when `origin` is unset.
This is the hub's own `?origin=` predicate.

- **Notes without any origin** (agents, CLI, imports, old versions) belong to no site. They are neither
  listed nor changeable through the relay. They stay on the hub and remain visible there and over MCP.
- **Notes taken through the viewer proxy** carry the target's origin since 0.18.1 (K14, task-16,
  [VIEWER.md](../VIEWER.md#where-a-note-is-filed)). They are visible on the target's real site like any
  note taken there, and not on the viewer's origin. Older ones carry the viewer's origin and are visible
  there only.
- **Federation:** a federator has no HTTP endpoint, and on an aggregating hub only `/mcp` aggregates;
  `/notes` stays local ([FEDERATION.md](../FEDERATION.md)). The relay therefore only ever sees one hub's
  own notes. The qualified ids of an aggregate (they contain `/`) do not occur there and would be refused.

## Rules per operation

- **List:** a page-supplied `origin` other than the site is refused (`origin_mismatch`). The answer is
  rebuilt as `{ "notes": [...] }` with the site's notes only, so counts, cursors or other fields of a
  response cannot leak.
- **Create:** an absent or `null` origin is filled in; a different one, in `origin` or `anchor.origin`,
  is refused.
- **Patch:** a body with a top-level `origin` is refused. A replaced `anchor` gets the site as
  `anchor.origin`, so a note cannot be moved.
- **Patch and message:** the worker reads `GET {base}/notes/{id}` first. An unknown id and a note of
  another site get the same `404 not_found`. If the check fails for another reason, nothing is written.
  Check and write share one 30 s budget.
- **Answers:** note answers are rebuilt as `{ "note": ... }` and checked again; error answers are reduced
  to `{ "error": { "code", "message" } }`; `content-type` remains the only relayed header.

## End of access

The bridge (isolated world) keeps a gate per document:

- **Armed** by the first injection and by every toolbar click or keyboard shortcut.
- **Open** while an enabled `<bluepencil-notes>` and its overlay (`.bp-root`) are in the document. All
  elements are looked up again on every request, and once when a mount is reported.
- **Closed** as soon as **any** of them is switched off (`enabled="false"`, even briefly, also before the
  first request), removed, or loses its overlay. The last case is `blueprint.disable()` or `destroy()`,
  which change no attribute. Also closed when the extension stepped aside for a host embed. Requests are
  then answered with `relay_closed`.
- **Closed by the worker**, in the isolated world and without looking at the DOM, when the layer is
  switched off through the extension (`toggle` with `enabled: false`).

"Any" is deliberate: the isolated world cannot tell which of several elements is the extension's own. An
element that was off from the start is ignored as long as another one is on.

Only a toolbar click or shortcut arms it again, and only for a layer that is on by then. A page message
(`toggle`, `request-mount`) does not, because every page script can send one.

**Who can switch off.** The toolbar button and the shortcut mount; they do not switch off. Switching off
is a page action: the `toggle` message, the element's attribute or its API. For the user, access ends for
certain when the page is reloaded or closed, or when another storage mode is selected in the options.

## Deleting

The layer offers "Delete note", which uses `bulk-delete`. The relay refuses it, so in hub mode the
extension hides that button on its own layer. A note can be set to done in the overlay, or deleted
outside the extension: `bulk_delete` over MCP, `POST {base}/notes/bulk-delete`, or a whole session on the
hub's admin page.

## Detail choices

1. Delete is refused completely instead of allowing an origin-checked single delete.
2. A forged origin is refused instead of silently overwritten: the layer never sends one.
3. Opaque pages are refused instead of sharing the "unassigned" notes.
4. `/sessions`, `/config` and `/health` are refused because nothing in the layer uses them.
5. After switching off, the hub connection needs a new toolbar click or shortcut.

## Residual risk

- **Scripts on the same site** keep reading, creating and changing the notes of that site while the
  overlay is on. Layer and page scripts share one JavaScript world; the extension cannot tell them apart.
- **A hostile script on the page can keep the relay open after a switch-off** that does not go through the
  extension. It runs in the same world as the element, so it can hold back the attribute change, keep a
  look-alike element and overlay in the document, or put the same element back in one step. The gate sees
  the DOM, not the truth behind it. Only a reload, closing the page or another storage mode is certain.
- `blueprint.disable()` followed by `enable()` in the same task looks like a move or a rebuild of the
  overlay from the isolated world and does not close the relay. The overlay is on again at that point.
- **Viewer proxy.** The viewer (`/view`) serves every proxied page from the viewer's own origin and lets
  that page's JavaScript run there. All of them are one site for the relay: the sender is the viewer, and
  the worker does not take the target from the page. If the extension is activated in hub mode on a proxied
  page, a hostile target can read and change the notes stored under the viewer's origin (those from before
  0.18.1 and those the extension took there). Use the layer the viewer injects, and do not activate the
  extension there for targets you do not trust.
- **The viewer session is not bound to a site.** A proxied page can use it without the extension: read,
  change and delete every note on that hub, and write notes under any `origin`. Such a note then appears
  in the overlay of that site. The target recorded by the viewer is where a note is filed, not proof of
  who wrote it.
- `sessionRef`, `author`, `body` and `anchor.route` are free text. A script can write another site's name
  into them, and an agent reading notes over MCP must treat note text as untrusted. `origin` is reliable
  only for what came in through this relay; other hub clients set it freely.
- A create that reuses an existing note id gets the hub's `duplicate_id` error, whoever owns that note.
  It writes nothing, but it confirms that a guessed id exists. The layer's ids are random.
- On a page that embeds Bluepencil itself, the gate cannot tell the two layers apart. If the page switches
  its own layer off, the extension's loses the hub too, until the next click.
- The binding protects the relay, not the hub. A page can still contact a hub without a credential
  directly, if CORS and the page's policy allow it.
- The review page lists all notes of the hub (FR-6.35). That is a second message to the worker, not a
  route of this relay: only the extension's own `review.html` gets an answer, and no page message leads to it.
- A hub that ignores the documented contract (for example by overwriting on a duplicate id) is outside
  this guarantee.

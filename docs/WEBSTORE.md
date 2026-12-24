# Submitting to the Chrome Web Store

This page is the **only** place the dashboard copy lives, and it exists for one reason: the
*Privacy practices* form, the manifest and the shipped code have to say the same thing. A
justification that describes a permission the manifest no longer requests — or a permission with no
justification at all — is a rejection, and both are silent failures when the three are maintained
apart. `npm run smoke:webstore` checks the three against each other.

Everything in the blocks below is written to be pasted **verbatim**. The character budgets are the
form's own (1,000 per field, 2,048 for the privacy-policy URL) and each block stays well under.

> **Status: submittable.** The decisions below are taken — host access is **optional** and granted
> per hub origin, `tabs` is gone, the in-product disclosure is in the options page, and the plain-http
> hub endpoint is justified rather than a gap. The privacy policy is published (see **D5**). What is
> left is mechanical: fill the form from the blocks below.

## How to use this page

1. `npm run smoke:webstore` — it fails if the copy, the manifest and the shipped code have drifted
   apart.
2. `npm run build:ext` and upload `extension/dist` (zipped) in the
   [developer dashboard](https://chrome.google.com/webstore/devconsole) as a new item. The upload
   creates a **draft**; nothing is submitted or published yet. If the draft already exists, check that
   its package version is the one you mean to submit.
3. Fill in every tab as listed in [Dashboard walkthrough](#dashboard-walkthrough) and save the draft.
4. Only then click *Submit for review*. To publish by hand after the review, untick automatic
   publishing in the submit dialog.

GitHub Pages is already set up for this repository (source: branch `gh-pages`, folder `/`, published
by `.github/workflows/pages.yml`). A fork has to enable it once before the privacy-policy URL works.

## Dashboard walkthrough

The tabs in the order the form is filled in. Dashboard labels depend on the dashboard language. Field
texts live only in the sections linked here.

**Before the first tab (account settings, publisher only):**

- Enable 2-Step Verification on the publisher's Google account.
- Enter the contact e-mail address under *Account* and confirm it through the verification mail.
  Nothing can be published before that.
- If the dashboard asks for an EU trader/non-trader declaration, answer it yourself; this page does
  not decide it.

| Tab | Field | Source |
| --- | --- | --- |
| Package | Version | check only; comes from `extension/manifest.json` |
| Store listing | Title, short description | come from the manifest; see [Listing copy](#listing-copy) |
| Store listing | Detailed description | [Listing copy](#listing-copy) |
| Store listing | Category, language, URLs, mature content | [Other listing fields](#other-listing-fields) |
| Store listing | Icon, screenshots, promo tile | [Graphic assets](#graphic-assets) |
| Privacy practices | Single purpose | [Single purpose description](#single-purpose-description) |
| Privacy practices | `activeTab`, `scripting`, `storage`, host permission | [Permission justifications](#permission-justifications) |
| Privacy practices | Remote code | [Remote code](#remote-code) |
| Privacy practices | Data usage and the three certifications | [Data usage](#data-usage) |
| Privacy practices | Privacy policy URL | [Privacy policy URL](#privacy-policy-url) |
| Distribution | Payment, visibility, regions | [Distribution](#distribution) |
| Test instructions | Credentials, instructions | [Test instructions](#test-instructions) |

## Compliance at a glance

Checked against the [Program Policies](https://developer.chrome.com/docs/webstore/program-policies/policies)
(read 2026-10-02). Every row is enforced by a `PASS`/`FAIL` in `scripts/webstore-compliance.mjs`
unless it is marked *manual*.

| Policy | Requirement | Status |
| --- | --- | --- |
| Technical → MV3 | Manifest V3, logic self-contained | ✅ `manifest_version: 3` |
| Technical → MV3 §1 | No remote code, no string evaluation | ✅ no `eval`, no `new Function`, no dynamic `import()`, CSP `script-src 'self'` |
| Technical → Code Readability | Not obfuscated | ✅ no packer artefacts; minification only |
| Technical → API Use | Chrome APIs used for their purpose | ✅ `scripting`/`storage`/`activeTab` only |
| Privacy → Use of Permissions | Narrowest permission set | ✅ `tabs` dropped (D2), host access optional and granted per hub origin (D1) |
| Privacy → Disclosure | In-product disclosure + consent | ✅ options page, before any field; checked + contrast-measured |
| Privacy → Privacy Policy | Accurate policy, posted in the dashboard | ✅ `docs/PRIVACY.md`, published at `/privacy/` (live) |
| Privacy → Limited Use | Affirmative statement on a project page | ✅ live at `/privacy/` + linked from the README |
| Privacy → Handling | Secure transmission of user data | ✅ hub endpoint is user-specified (FAQ §15), loopback exempt (§16) |
| Quality → Single purpose | One narrow purpose | ✅ annotation layer, one sentence, nothing else |
| Quality → Minimum Functionality | Real, working functionality | ✅ the extension smoke in a real Chrome |
| Marketing → Ads / Affiliate | No ads, no affiliate injection | ✅ none, and no permission that could inject |
| Marketing → Impersonation | No Chrome/OS mimicry, no fake badges | ✅ name and listing copy avoid both |
| Listing → Requirements | Icon, screenshots, accurate metadata | ✅ 16/32/48/128 icons in the package; screenshots and category are *manual* dashboard uploads |
| Technical → 2-Step Verification | 2SV enabled on the publisher account | *manual* — account setting |

## Decisions taken

All four are settled. Each names the evidence, because the next person to touch the manifest or the
options page has to know *why* it looks the way it does — otherwise the first well-meaning cleanup
undoes it.

### D1 — host access is optional, granted per hub origin

**Decision: optional, never install-time.** The manifest declares

```json
"optional_host_permissions": ["http://*/*", "https://*/*"]
```

and **no** `host_permissions`. Both patterns are the only optional host access; `<all_urls>` is
absent, and `file://`, `ftp://` and `chrome://` are never requested.

**When the grant happens.** The options page asks for a hub's origin the **first time an HTTP
endpoint is saved**, inside the click that pressed Save — `chrome.permissions.request` only answers
while the user gesture is live. The pattern is the endpoint's origin (`scheme://host/*`, no port,
because Chrome patterns have no port), and the request is per origin: a second hub asks for its own
origin and a granted origin is not prompted again. A refusal is reported as `permission_denied` and
the settings are not written.

**What is injected, and when.** The manifest declares no `content_scripts` and no
`web_accessible_resources`; the overlay is injected on demand through `chrome.scripting` after an
explicit gesture — the toolbar click or the keyboard shortcut — or a mount request from the page of a tab the
extension can already access. Two packaged files are injected as files (the isolated-world bridge and
the MAIN-world bootstrap) and the element is mounted in the page's own world. There is no persistent content-script registration to survive a navigation, and no string
evaluation.

**What the permission does not buy.** The overlay is **not** kept alive across a navigation in this
release. The hand-off writes the page global `__bluepencilConfig__` onto the *current* document only,
and there is no `tabs.onUpdated` / `webNavigation` listener to re-hand it one, so a fresh document has
zero `<bluepencil-notes>` until the user invokes the extension again. `extension/smoke.mjs` case 3
measures exactly this.

**What must not be written in the form.** Testability never justifies the grant.
`extension/smoke.mjs` mounts with a test-only build (`extension/dist-test`) that adds
`host_permissions`; the shipped manifest does not. The justification block below justifies the
optional grant by the hub feature instead, because "Use of Permissions" is about the feature, not the
test.

### D2 — `tabs` is gone

**Decision: removed from the manifest.** It was needed by nothing:

- `chrome.tabs.query` and `tab.id` never required a permission.
- `tab.url` only ever fed the `tabUrl` field of the mount configuration, and nothing reads that field:
  the page a note belongs to comes from the element's own `route="url"`, which reads the page's
  `location.href` **in the page itself**.
- The hub origin's optional grant already covers the URL of every tab that matters; nothing reads a
  tab URL outside it.

It is not needed by mounting or by the on/off message either: the toolbar button and the keyboard shortcut go
through the worker, and the options page never touches `chrome.tabs`. `npm run smoke:webstore` fails if `tabs` comes back,
and `sw.ts` records the reasoning next to the `chrome.tabs` declaration, so the decision is visible
where a future reader would look.

### D3 — the in-product disclosure is in the options page

**Decision: implemented.** `extension/options.html` opens with a *What Bluepencil stores* section,
before any field: it names the categories that are actually stored (the notes, the settings, and — only
in hub mode — the URL plus credential), says what is *not* touched, and links the policy. The
compliance check fails if the block or its link disappears, and `npm run smoke:ext` measures its
contrast in both colour schemes.

The residual, stated rather than hidden: the options page is not shown automatically, so a notice at the
first mount would be the stronger form of "before user data is handled". Judged sufficient, because a
note only ever exists after the user's own explicit annotate action.

### D4 — the plain-http hub endpoint is justified, not a gap

**Decision: keep.** The hub is a **user-specified** server: the user types the URL, the developer
operates no server, and no data reaches the developer. The User Data FAQ answers exactly that shape
(§15, a client for an internet protocol with user-specified servers) — the Limited Use section and the
secure-transmission requirement do not apply to traffic with the user's own server — and §16 additionally
exempts same-machine traffic, which is where the default `http://127.0.0.1:8787` lives. So
"Handling Requirements" §2 does not bite. A soft hint for a non-loopback `http://` host would still be
cheap courtesy; it is not a requirement, and is not implemented.

### D5 — the policy is published, from one source

`docs/PRIVACY.md` is the single source. `scripts/build-site.mjs` (`npm run build:site`) renders it into
`site/privacy/index.html` plus a one-screen landing page, and `.github/workflows/pages.yml` publishes
`site/` to the `gh-pages` branch — so there is no second prose copy of the policy that can drift away
from the dashboard fields. The workflow greps the rendered page for the *Limited Use* sentence before
publishing, so a render that lost the paragraph stops instead of being served.

**It is live, not a plan:** Pages is enabled on this repository with source `gh-pages`, and

    https://popoboxxo.github.io/bluepencil/privacy/

returns the policy (verified: 200, and the Limited Use sentence is in the page).

## Copy for the *Privacy practices* tab

### **Data usage**

Recommended, with the reasoning — this is the one place where under-ticking is the dangerous
direction (the FAQ treats a dashboard/policy/behaviour mismatch as a violation):

| Category | Tick? | Why |
| --- | --- | --- |
| **Website content** | ✅ yes | A note stores the annotated element's text, its CSS selector/classes and computed styles, and the page URL. This is the *content* of a page the user explicitly annotated. |
| **Personally identifiable information** | ✅ yes | With the default *"ask me once, then remember"* author mode a note carries the name the user typed. |
| **Authentication information** | ✅ yes | If the user configures a hub, the credential they paste is kept in `chrome.storage.local`. |
| **Web history** | ❌ no | The extension builds no list of visited pages. It records one URL per note the user chose to create, which is covered by *Website content*. Pending origins (sites clicked but not yet assigned to a profile, at most 20) are kept in `chrome.storage.session` only, until the browser closes; no list of visited pages is built. Assigned site addresses are settings the user chose. If a reviewer reads `route: "url"` strictly, ticking this too is the safe over-disclosure — but it is not what the code does. |
| Personal communications | ❌ no | No mail, SMS or chat. |
| Health, Financial, Location | ❌ no | Never touched. |
| User activity | ❌ no | No clicks/keystrokes/scroll telemetry. The annotation is user-initiated, not measured. |

**The three certifications** — all three are true and all three must be ticked:

- *"I do not sell or transfer user data to third parties, outside of the approved use cases"* — there
  are no third parties. The only outbound path is the hub URL the **user** configured, and it is
  optional and off by default.
- *"I do not use or transfer user data for purposes that are unrelated to my item's single purpose"* —
  the single purpose is taking review notes; nothing else reads the data.
- *"I do not use or transfer user data to determine creditworthiness or for lending purposes"* — not
  applicable in any way.

### **Single purpose description**

```
Bluepencil adds a review layer to a web page so that a reviewer can point at any element and leave a
note about its content or its appearance.

When you click the toolbar button (or press its keyboard shortcut) on a page, the extension injects an
annotation overlay into that page only. You choose a mode in its bar (Text, Design, Bug or Feature),
click an element and type a note; for links, buttons and form fields you use Alt+click. The note is
anchored to that element and kept in your browser profile, separately per site, so a set of notes can later be exported as Markdown or
JSON and handed to a developer or an AI agent to work off.

That is the extension's entire purpose: taking and organising review notes on a page you are already
looking at. It has no other feature — it does not block ads, manage tabs, change your search engine,
track your browsing or collect analytics. It runs only on the tab you invoke it on, and only while you
are looking at that page.
```

### Permission justifications

Each block answers: *why this permission and not a narrower one.* Keep the permission names visible —
`npm run smoke:webstore` fails if a permission in the manifest has no block that names it.

#### **Justification — `scripting`**

```
chrome.scripting injects the extension's annotation overlay into the page the user chose to annotate.
Two files and three small functions are injected, all into that one tab only:

1. the review layer itself, into the page's own JavaScript world (a custom element can only be
   registered there — in an isolated world the customElements registry is null);
2. a small relay script that carries messages between the page and the extension's service worker;
3. a function that hands the layer the user's settings;
4. a function that switches a mounted overlay off and on again, when the page asks for it;
5. a function that closes the relay's access to the user's hub when the overlay is switched off, and
   allows it again on the next toolbar click or keyboard shortcut.

The overlay is injected only after the toolbar button, the keyboard
shortcut, or a mount request from the page of a tab the extension can already access. No other tab and
no other page is touched.
```

#### **Justification — `storage`**

```
chrome.storage.local holds two things, both inside the user's own browser profile and never synced:

1. the extension's settings — interface language, which notes store to use, the user's profiles (app
   names, environment badges, the site addresses assigned or switched off) and, only if the user adds a
   connection, the hub URLs and credentials the user entered and the list of apps and site addresses
   each of those hubs supplies;
2. the review notes the user creates, in the default store mode, so that notes taken on a page are
   still there on the next visit. They are stored separately per site (origin) and shared across that
   site's tabs; the extension's own review page lists all of them. If the user has configured a hub,
   that page also shows the hubs' notes; they are read from the hubs and not stored.

chrome.storage.session holds the addresses of up to 20 sites where the user clicked the button and which
have no profile yet, until the browser closes, so they can be assigned on the options page.

Nothing is transmitted anywhere unless the user adds a connection to a hub URL they supply themselves.
There is no server, no account and no telemetry.
```

#### **Justification — `activeTab`**

```
activeTab is the extension's core privacy property. The annotation overlay is injected only into the
tab the user invoked it on: after a toolbar click, the keyboard shortcut, or a mount
request from the page of a tab the extension can already access. The grant expires when the user
navigates away.

Without activeTab the extension would have to hold standing access to every tab in order to decide on
its own when to annotate. It deliberately does not work that way: access is per-tab, granted by the
user, and temporary.
```

#### **Justification — `tabs`**

Not requested. The manifest no longer contains it, so the form will not show a field for it, and
`npm run smoke:webstore` fails if anyone adds it back. Kept here because the *reason* is the part that
gets lost: nothing reads a tab URL. The worker's `chrome.tabs.query` and `tab.id` never needed a
permission, `tab.url` fed only a configuration field nothing consumes (the note's page comes from the
element's own `route="url"` in the page), and the optional hub-origin grant covers the URL of every
tab that matters anyway. See **D2**.

#### **Justification — host permission**

```
http://*/* and https://*/* are optional host permissions, not an install-time grant. Nothing is
requested at install. The browser asks for a hub's origin the first time the user saves that HTTP
endpoint in the options page, inside the click that pressed Save; the grant is per origin and is
remembered. The grant alone never puts the extension on a page.

Injection runs through chrome.scripting on demand — only after the toolbar button, the keyboard shortcut, or a
mount request from the page of a tab the extension can already access, and only into that tab. Two
packaged files are injected (a bridge in the isolated world and the bootstrap in the page's own
world); no code is fetched or evaluated at runtime. The overlay does not survive a navigation.

Access is limited to http and https — file://, ftp:// and chrome:// are never requested, and
<all_urls> is not used.
```

### **Remote code**

Select **"No, I am not using remote code."** This is verifiable and verified: the shipped JavaScript
contains no `eval`, no `new Function`, no dynamic `import()`, and the extension pages run under
`script-src 'self'`. Everything the overlay executes is bundled into the package; the only thing that
crosses a process boundary at runtime is the user's settings object, which is data.

The justification field is not required for a "No" answer. If a reviewer asks, the one line is:

```
All logic ships inside the package. The extension's own build inlines the review layer into the
bootstrap file injected into the page's world; no code is fetched or evaluated at runtime. The only
network call in the package belongs to the optional hub adapter, which the user configures themselves,
and it exchanges note data and the hub's list of app addresses — never code.
```

### **In-product disclosure** (not a dashboard field)

Required by "Disclosure Requirements" §2 and User Data FAQ §10: the prominent disclosure and the consent
have to happen **in the product's own UI**, and the FAQ says a store description does not satisfy it.
This is the copy that ships in `extension/options.html`, as the first thing on the page — before any
field, because "before" is the requirement:

```
What Bluepencil stores

Everything stays in this browser profile unless you point Bluepencil at a hub URL of your own.

- The notes you create — the text you type, the element each note is anchored to, and the page it was
  taken on.
- The settings on this page: app names, the site addresses you assign or switch off, and — only if
  you add a connection — each hub URL you enter or paste and the credential for it.
- Until the browser closes: the addresses of up to 20 sites where you clicked the toolbar button and
  which have no profile yet, so that you can assign them here.
- Nothing else: no account, no analytics, no ads, and no browsing history.

A note is sent only to a hub URL you enter or paste yourself: the hub of the profile that lists the page's
site, or, if you choose a profile for pages without one, the hub of that profile for every other page
you activate. A hub can list addresses for its apps; they are used without asking you unless you choose
“ask me first” for its connection. Opening this page, clicking the toolbar button or pressing the shortcut
asks your hubs for that list, without naming the page you are on. Without a connection nothing leaves your
machine.
Privacy policy: https://popoboxxo.github.io/bluepencil/privacy/
```

If the wording is ever changed, change it in `extension/options.html` too — `npm run smoke:webstore`
checks the options page itself, not this page, and the two failing to agree is exactly the
behaviour/declaration mismatch the store rejects.

### **Privacy policy URL**

```
https://popoboxxo.github.io/bluepencil/privacy/
```

That is the rendered `docs/PRIVACY.md`, published by `.github/workflows/pages.yml` from a single source
(see **D5**). It must stay reachable for as long as the item is published; the workflow re-publishes it
whenever the policy changes, and it greps the rendered page for the *Limited Use* sentence before
publishing, so a half-rendered page cannot be served.

## Listing copy

Keep the listing consistent with the privacy fields; a description that contradicts the dashboard is
itself a violation ("Listing Requirements" §3). Both blocks below state plainly what the extension
does *and* what it stores, which also covers the requirement that the set of promised functionalities
be clear before installation ("Deceptive Installation Tactics" §1).

**Short description** (the manifest `description`, ≤132 characters):

```
Annotate and review any page: design and text notes, stored per site and shared across its tabs.
```

**Detailed description:**

```
Bluepencil turns any web page into a review surface. Click the toolbar button (or press its keyboard shortcut),
choose a mode in the bar (Text, Design, Bug or Feature), then click the element you want to talk about
and leave a note. For links, buttons and form fields use Alt+click; a normal click on them still does
what the page intends.
The note is anchored to that element, so it survives a later edit elsewhere on the page.

Notes can be exported as Markdown or JSON and handed to a developer or an AI coding agent, which can
read a whole review round and work it off.

WHAT IT STORES
• The notes you create: the text you type, which element it is attached to, and the page it was taken
  on.
• Your settings: interface language, your app profiles and the site addresses you assign to them.
• If you add the optional hub connections: the URLs you entered and the credentials you pasted. They
  stay in your browser profile, and each credential is only ever sent to its own URL.
• Several apps on several hubs can be reviewed side by side; the page address picks the profile. One
  optional catch-all profile covers pages without one.
• A hub you added can supply the addresses of its apps. The extension asks for them when you open its
  options or activate it on a page. They are used directly, or only after you confirm them.

WHAT IT DOES NOT DO
• No account, no sign-up, no analytics, no telemetry.
• No ads and no affiliate links.
• No browsing history: it never records the pages you visit, only the page a note was made on.
• Nothing runs until you click — the extension does not touch a page you have not invoked it on.

The default store keeps your notes in the browser profile, separately for each site: the overlay shows
the notes of the site you are on, and the extension's review page lists all of them, by site, page,
session label or status. Nothing leaves your machine unless you configure a hub yourself.

Privacy policy: https://popoboxxo.github.io/bluepencil/privacy/
```

## Other listing fields

| Field | Value |
| --- | --- |
| Category | *Developer Tools* (suggestion, not a settled decision) |
| Language | English |
| Official URL | leave empty |
| Homepage URL (optional) | `https://github.com/Popoboxxo/bluepencil` |
| Support URL (optional) | `https://github.com/Popoboxxo/bluepencil/issues` |
| Mature content | no |

## Graphic assets

| Dashboard field | File | Size (px) |
| --- | --- | --- |
| Store icon | `extension/icons/icon128.png` | 128×128 |
| Screenshot 1 — new note | `docs/images/extension-new-note.png` | 1280×800 |
| Screenshot 2 — note list | `docs/images/extension-note-list.png` | 1280×800 |
| Screenshot 3 — overlay with markers | `docs/images/store-screenshot-overlay.png` | 1280×800 |
| Screenshot 4 — options page | `docs/images/extension-options.png` | 1280×800 |
| Screenshot 5 — review page | `docs/images/extension-review-list.png` | 1280×800 |
| Small promo tile | `docs/images/store-promo-440x280.png` | 440×280 |
| Marquee promo tile (1400×560), video | leave empty (optional) | — |

## Distribution

Not settled; these are suggestions for the publisher to decide:

- Payment: free.
- Visibility: *Public*, or *Unlisted* for a cautious start.
- Regions: all.

## Test instructions

Leave user name and password empty. Instructions for the reviewer:

```
No account or server is needed. The default store keeps notes in the browser profile.

1. Open any http or https page.
2. Click the Bluepencil toolbar button (Extensions menu) or press Alt+Shift+U.
3. In the bar at the top of the page choose "Text" or "Design", then click an element. For links, buttons and form fields use Alt+click.
4. Type a note and press "Save note".
5. Press "Notes" in the bar to see the list and the Markdown/JSON export.
6. Open the extension's options page and follow "Open the review page" to see all notes in one list.

The optional hub mode (options page, add a connection and a profile that uses it) needs a server that the user runs; it is off by default and not needed for the steps above.
```

## The *Limited Use* statement

The policy asks for an affirmative statement on a page belonging to the extension ("Limited Use" §6).
`docs/PRIVACY.md` carries it, and the README links that page. The sentence that has to appear:

```
The use of information received from Google APIs will adhere to the Chrome Web Store User Data
Policy, including the Limited Use requirements.
```

## Checklist before the first submission

- [ ] **D1** decided: host access optional, granted per hub origin on the first save (never by navigation behaviour, never by testability)
- [ ] **D2** `tabs` removed from the manifest — and still absent (`npm run smoke:webstore`)
- [ ] **D3** in-product disclosure in the options page, and its wording matches this page
- [ ] **D4** plain-http endpoint justified, not changed (FAQ §15/§16)
- [ ] **D5** Pages serving `https://popoboxxo.github.io/bluepencil/privacy/` (it is, as of 2026-10-02)
- [ ] `npm run build:ext` and `npm run smoke:ext` green on the exact zip that is uploaded
- [ ] `npm run smoke:webstore` green (manifest ↔ dashboard copy ↔ shipped code ↔ options page in step)
- [ ] Store icon, screenshots, promo tile ([Graphic assets](#graphic-assets)) and category filled in the dashboard ("Listing Requirements" §1)
- [ ] Distribution chosen and test instructions filled in
- [ ] RC-1…RC-3 confirmed on a real Chrome profile (`docs/RELEASING.md`)
- [ ] All tabs saved in the draft before *Submit for review*
- [ ] The short-description field matches the manifest's `description` (the block in "Listing copy")
- [ ] 2-Step Verification enabled on the publisher account ("2-Step Verification" §1)
- [ ] Contact e-mail address in the developer account is correct and reachable (Best Practices §7)

## When the credentials answer `401 unauthorized_client`

The publish workflow's `check-credentials` mode only exchanges the stored `REFRESH_TOKEN` at
`https://oauth2.googleapis.com/token`. `unauthorized_client` means Google refuses that exchange —
nothing in this repository can repair the triple. The usual causes, in order:

1. the refresh token was minted for a **different OAuth client** than the stored `CLIENT_ID`;
2. it expired — an OAuth consent screen in *Testing* expires refresh tokens after **7 days**;
3. the client is the wrong type (it must be **Web application**, not Desktop);
4. `CLIENT_SECRET` was rotated after the token was minted.

Recovery is an operator action: create/confirm a Web-application OAuth client in the Cloud project,
mint a fresh refresh token for that exact client (below), and replace `CLIENT_ID`,
`CLIENT_SECRET` and `REFRESH_TOKEN` together. Then re-run the workflow's `check-credentials` mode
before trusting a release to upload. The repo-side check is green again only when that exchange
answers 200.

## When the credentials answer `400 invalid_grant`

The client is accepted, the refresh token is not: it expired or was revoked. The log shows the OAuth
code and Google's description, for example `invalid_grant: Bad Request`. The most common cause is an
OAuth consent screen with user type *External* and publishing status *Testing*: Google then expires the
refresh token after **7 days**
([OAuth 2.0](https://developers.google.com/identity/protocols/oauth2#expiration)). Set the publishing
status to *In production* first, otherwise the new token expires the same way. Other causes: access was
revoked in the Google account, the token was unused for six months, or newer tokens pushed it over the
per-account limit.

To mint a new refresh token
([Use the Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api)):

1. The OAuth client is of type **Web application** and lists
   `https://developers.google.com/oauthplayground` as an authorized redirect URI.
2. Open the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), choose
   *Use your own OAuth credentials* in the settings, and enter that client's id and secret.
3. Authorize the scope `https://www.googleapis.com/auth/chromewebstore` with the account that owns the
   store item. A refresh token is only issued for `access_type=offline` (the Playground's default
   *Access type: Offline*). There is no `offline_access` scope at Google.
4. Exchange the authorization code for tokens and store the refresh token as the `REFRESH_TOKEN`
   secret. Do not put it in a file, a command line or a chat.
5. Run the workflow's `check-credentials` mode.

## Where these rules come from

- [Program Policies](https://developer.chrome.com/docs/webstore/program-policies/policies) — read 2026-10-02
- [User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) — read 2026-10-02
- [Fill out the privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) — read 2026-10-02

Policies change and the developer is responsible for keeping up (Best Practices §10). When a policy
section moves, update this page and `scripts/webstore-compliance.mjs` together — the check names the
clause it enforces so the two can be compared.

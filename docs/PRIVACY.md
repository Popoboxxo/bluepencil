# Privacy policy

**Bluepencil** — the browser extension, the embeddable library, and the optional hub server.
Last updated: 2026-12-24.

Bluepencil is a review tool. It lets a person point at an element on a web page and leave a note about
that element's wording or its appearance, and it lets the set of notes be exported and handed to a
developer or an AI agent. This policy describes what the software handles, why, and what it does with
it. It applies to the Chrome extension and to the library when it is embedded in a page.

## Short version

Bluepencil keeps your notes, and nothing else, in your own browser profile. There is no account, no
server operated by the developer, no analytics and no advertising. Nothing leaves your machine unless
you yourself configure a hub URL and point Bluepencil at it.

## What we collect

"Collect" here means: what the software reads and stores. There is no separate party that receives
data from us.

**Notes you create.** When you annotate an element, the note stores:

- the text you typed,
- the reference to the element the note is attached to (its tag, CSS selector or classes),
- for design notes, the element's computed styles, its position and size, and the current theme and
  viewport,
- the URL of the page the note was taken on, and the time it was taken,
- the author name, if you are using the author mode that asks for one.

**Your settings.** Interface language, which storage mode you chose, your profiles (app names,
environment badges and the site addresses you assign or switch off), and — only if you add a connection —
each hub URL and the credential you entered or pasted for it.

**Your credential, only if you supply one.** The shared secret or signed token you paste for a
connection is kept in the browser's extension storage on your machine.

**Addresses waiting for a profile.** When you click the toolbar button on a site that has no profile,
its address (scheme, host and port, at most 20) is kept until the browser closes, only so that you can
assign it. No list of visited pages is built.

**App lists of your hubs.** If a hub you added lists its apps, their names and site addresses are stored
with your settings, until you delete that connection.

Bluepencil does **not** collect your browsing history, the pages you visit, your clicks or keystrokes,
your location, health or financial information, or any form data. It has no access to any page you have
not explicitly invoked it on.

## How we use it

The data is used for exactly one thing: showing you your own notes and letting you export them. The
notes are read back to render them on the page and in the notes panel; the settings are read to
configure the interface. Nothing is used for advertising, profiling, ranking, credit assessment or any
other purpose.

Bluepencil does not run analytics or telemetry. It does not measure how you use it.

## What we share

Nothing, by default. In the default storage mode the notes never leave your browser profile and no
network request is made at all.

If you add a connection (the "hub mode" below), the notes you create on a site are sent to **that
connection's URL** — a server you host and control, or one you were given access to. You can add several
hubs: each site uses the hub of the profile that lists its address. You may choose one catch-all profile
for every activated page that no profile lists; if it has a connection, those pages use that hub. That
transmission happens only to URLs you typed or pasted and saved, and carries only the notes and the
credential you entered for that hub.

A hub can also list which site addresses belong to its apps. By default these addresses are used without
asking you: notes on such a page then go to that hub. Choose "ask me first" on a connection to confirm each
new address. Your own profiles and the sites you switched off always win. Bluepencil asks your hubs for this
list when you open the options page or press Refresh there, and when you click the toolbar button or press
the shortcut, then at most every five minutes. The request contains the hub's credential but not the address
of the page you are on; the hub's operator can see when it was made. The developer operates no server and
receives nothing. No data is sold, transferred or disclosed to advertisers, data brokers or any other
third party.

You can point Bluepencil at a local hub (for example `http://127.0.0.1:8787`), in which case
nothing leaves your computer at all, or at a remote one, in which case the note data travels to that
host. Traffic to a remote host should use HTTPS; a hub on the same computer is not affected by
that requirement.

## Where the data lives, and for how long

By default, notes and settings are kept in your browser's own storage for the extension, in your
browser profile. Notes are stored separately for each site (origin): the overlay shows those of the
site you are on, and the extension's review page lists all of them. They stay there until you delete
them: uninstalling the extension removes them, and the notes panel lets you remove individual notes.
If you choose "in the page (per site)", notes are kept in that site's own browser storage instead,
where the site's scripts can read them and uninstalling the extension does not remove them. In the
default mode, too, scripts on a page where you have activated Bluepencil can access (read, change or
delete) the notes stored for that site, but never those stored for another site.

While a site's profile has a connection, scripts on a page of that site where you have activated
Bluepencil can use that hub connection for the notes of **that page's own site**: read them, add new ones, change them and answer
them. They cannot reach notes of other sites or notes without a site, cannot delete notes, and cannot
see your credential. This access ends for certain when you close or reload the page, or when you remove
the connection from the site's profile or switch the site off; saved URLs and credentials are kept. It also ends when the overlay on that page is
switched off or removed, but a malicious script on that page may prevent this. The toolbar button and the
keyboard shortcut only switch the overlay on; it is the page that can switch it off. Pages opened through
a hub's viewer all count as one site, so a script on one of them can reach the notes of the others.
Bluepencil cannot tell the overlay's own requests from those of another script on the same page.
The extension's review page is not a website: it lists all notes of every hub a profile uses, also those
without a site. It reads them from the hubs each time you open or reload it and does not store them. Websites cannot open that page or get the list.
If you use the hub mode, the notes also live in the hub's own store, on a machine you control, for as
long as you keep them there. Notes on a hub are deleted on the hub, not from the page overlay.

## Your choices

- Do not invoke Bluepencil on a page: nothing is captured on a page you have not switched it on for.
- Choose the "in this tab only" storage mode: notes are discarded when the tab is reloaded.
- Choose "leave the notes anonymous": no author name is stored.
- Add no connection: nothing is transmitted anywhere.
- Choose "ask me first" on a connection: an address a hub lists is not used until you confirm it.
- Switch a site off on the options page: its notes stay in your browser, whatever a profile says.
- Uninstall: the extension's storage is removed with it.

## Security

Note data is kept inside the browser profile (in the default and per-page storage modes). When a hub is used, transmissions to a remote host
are expected to run over HTTPS; a loopback hub needs no transport encryption because the data does
not leave the machine. Credentials are stored in the extension's own storage, are never rendered into
a page, and each is sent only to the hub URL of its own connection. No authentication, payment or financial
information is published or disclosed by this software.

## Children

Bluepencil is a developer and designer tool. It is not directed at children and collects no data from
them.

## Changes

If a future version changes what is collected or how it is used, this page will be updated before that
version is published, and the change will be stated in the release notes.

## Limited Use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy,
including the Limited Use requirements. Data obtained through the extension's permissions is used only
to provide the single purpose described above (taking and organising review notes on a page the user
has explicitly invoked the tool on), is not transferred to any third party, is never used or
transferred for personalised advertising, and is not read by any human except with the user's explicit
consent, or where required for security or by law.

## Contact

Questions about this policy, or a request concerning your data, can be raised as an issue at
<https://github.com/Popoboxxo/bluepencil/issues>.

/**
 * The admin page's string table (FR-11.1) — flat, typed, and shared by the server-side markup and
 * the page's own JavaScript runtime.
 *
 * Rules:
 *  - every user-visible string of the admin page lives here; no literals in `server/admin-html.ts`
 *    markup or in its embedded script;
 *  - `de` is typed as `AdminStrings`, so a missing translation is a compile error, never a raw key
 *    on the page;
 *  - `{name}` placeholders are substituted by the page's small `fmt()` helper — and, for the
 *    launcher page (which ships no JavaScript), server-side by `fillTemplate()` in
 *    `server/launcher-html.ts`;
 *  - `lang` is the value for `<html lang>`, which is also what `adminLanguage()` selects;
 *  - dependency-free: this module is a plain object and one pure function.
 */

/** Every string the admin page renders, in one flat namespace. */
export interface AdminStrings {
  /** The document language, also rendered as `<html lang>`. */
  lang: "en" | "de";

  /* -- document ----------------------------------------------------------- */
  title: string;
  brandAdmin: string;
  notConnected: string;

  /* -- connect ------------------------------------------------------------ */
  connectHeading: string;
  connectHelp: string;
  secretPlaceholder: string;
  secretLabel: string;
  connectButton: string;
  /** The browser login button on the admin page and the heading of the login page. */
  oidcLogin: string;
  oidcLoginHelp: string;
  oidcLoginError: string;
  oidcLoginRedirect: string;
  oidcLoginExchanging: string;
  oidcLoginSuccess: string;
  /** Shown instead of a raw TypeError when the page runs outside a secure context (#172). */
  oidcInsecureContext: string;
  rememberLabel: string;
  rememberWarning: string;
  typeSecretFirst: string;
  checking: string;
  connected: string;
  connectionLine: string;

  /* -- tabs --------------------------------------------------------------- */
  sectionsLabel: string;
  tabOverview: string;
  tabNotes: string;
  tabSessions: string;
  tabDevices: string;
  tabActivity: string;

  /* -- overview ----------------------------------------------------------- */
  overviewHub: string;
  overviewEnvironment: string;
  overviewNotes: string;
  overviewClientCredential: string;
  overviewAcceptedCredentials: string;
  overviewTokenIssuing: string;
  overviewRevocation: string;
  overviewIssuedCredentials: string;
  overviewReadOnly: string;
  overviewFederates: string;
  credentialToken: string;
  credentialSecret: string;
  credentialTokenAndSecret: string;
  credentialKindToken: string;
  credentialKindSecret: string;
  credentialNone: string;
  issuingAvailable: string;
  issuingUnavailable: string;
  revocationDurable: string;
  revocationLive: string;
  yes: string;
  no: string;
  federatesYes: string;
  federatesNo: string;
  issuedCredentialsSummary: string;

  /* -- presence ----------------------------------------------------------- */
  presenceHeading: string;
  presenceHelp: string;
  presenceToken: string;
  presenceSecret: string;
  presenceNever: string;

  /* -- notes -------------------------------------------------------------- */
  notesHeading: string;
  notePlaceholder: string;
  noteLabel: string;
  routePlaceholder: string;
  routeLabel: string;
  originPlaceholder: string;
  originLabel: string;
  addButton: string;
  reloadButton: string;
  notesEmpty: string;
  typeNoteFirst: string;
  adding: string;
  /** Shown when a request comes back 401 because the in-memory admin secret is gone after a reload. */
  sessionExpired: string;
  notesCount: string;
  colBody: string;
  colRoute: string;
  colOrigin: string;
  colStatus: string;
  colAuthor: string;
  colActions: string;
  statusOpen: string;
  statusDone: string;
  doneButton: string;
  reopenButton: string;

  /* -- sessions ----------------------------------------------------------- */
  sessionsHeading: string;
  sessionsHelp: string;
  sessionsFilterLabel: string;
  sessionsEmpty: string;
  sessionsCount: string;
  colSession: string;
  colOrigins: string;
  colFirstSeen: string;
  colLastSeen: string;
  colNotes: string;
  purgeButton: string;
  purgeConfirm: string;
  purged: string;

  /* -- devices ------------------------------------------------------------ */
  devicesHeading: string;
  noIssuingBanner: string;
  deviceNamePlaceholder: string;
  deviceNameLabel: string;
  deviceTtlPlaceholder: string;
  deviceTtlLabel: string;
  scopeLabel: string;
  scopeReadWrite: string;
  scopeReadOnly: string;
  mintButton: string;
  nameDeviceFirst: string;
  ttlError: string;
  issuing: string;
  devicesEmpty: string;
  devicesInventoryNote: string;
  statusOk: string;
  loading: string;
  colDevice: string;
  colScope: string;
  colDeviceLastSeen: string;
  colIssued: string;
  colExpires: string;
  colState: string;
  colJti: string;
  stateLive: string;
  stateRevoked: string;
  revokeButton: string;
  revokeConfirm: string;
  deviceNotesButton: string;
  revoking: string;
  devicesErrorBanner: string;

  /* -- minted token ------------------------------------------------------- */
  tokenHeading: string;
  tokenHelp: string;
  tokenLabel: string;
  copyButton: string;
  dismissButton: string;
  copied: string;
  copyFailed: string;

  /* -- activity ----------------------------------------------------------- */
  activityHeading: string;
  activityHelp: string;
  activityEmpty: string;
  activityCount: string;
  colWhen: string;
  colWho: string;
  colWhat: string;

  /* -- launcher (FR-6.26…FR-6.30) ----------------------------------------- */
  launcherTitle: string;
  launcherHeading: string;
  launcherHelp: string;
  launcherSubmit: string;
  launcherInvalidSecret: string;
  launcherThrottled: string;
  launcherForbidden: string;
  launcherBodyTooLarge: string;
  launcherUnsupportedBody: string;
  launcherViewerOff: string;
  launcherViewerPending: string;
  launcherViewerAt: string;
  launcherOpening: string;
  launcherError: string;
}

/** English — the default rendering (`ADMIN_HTML`) and the reference for every key. */
const en: AdminStrings = {
  lang: "en",

  title: "Bluepencil — admin",
  brandAdmin: "admin",
  notConnected: "not connected",

  connectHeading: "Connect",
  connectHelp:
    "The hub's admin secret (--admin-secret). Kept in memory while this page is open, sent as x-bluepencil-admin.",
  secretPlaceholder: "admin secret",
  secretLabel: "Admin secret",
  connectButton: "Connect",
  oidcLogin: "Sign in with Zitadel",
  oidcLoginHelp:
    "Sign in through the local identity provider. The access token stays in this tab's session storage and is sent as a Bearer token; no admin secret is needed.",
  oidcLoginError: "Login failed",
  oidcLoginRedirect: "Redirecting to the identity provider…",
  oidcLoginExchanging: "Exchanging the authorization code…",
  oidcLoginSuccess: "Signed in — opening Bluepencil…",
  oidcInsecureContext:
    "This page needs a secure context: open it over https (or on localhost). Browsers withhold " +
    "crypto.subtle on plain http, so the PKCE challenge cannot be computed.",
  rememberLabel: "Remember in this tab",
  rememberWarning:
    "Remembering stores the secret in this tab's session storage. Any script from this origin can read it — only do this on a machine you trust.",
  typeSecretFirst: "Type the admin secret first.",
  checking: "checking…",
  connected: "connected",
  connectionLine: "{name} · v{version} · {environment} · {notes} note(s) · {issued} issued",

  sectionsLabel: "Sections",
  tabOverview: "Overview",
  tabNotes: "Notes",
  tabSessions: "Sessions",
  tabDevices: "Issued client credentials",
  tabActivity: "Activity",

  overviewHub: "Hub",
  overviewEnvironment: "Environment",
  overviewNotes: "Notes",
  overviewClientCredential: "Client credential",
  overviewAcceptedCredentials: "Accepted credentials",
  overviewTokenIssuing: "Token issuing",
  overviewRevocation: "Revocation",
  overviewIssuedCredentials: "Issued client credentials",
  overviewReadOnly: "Read-only",
  overviewFederates: "Federates",
  credentialToken: "signed token (--token-key)",
  credentialSecret: "shared secret (--auth-secret)",
  credentialTokenAndSecret: "signed token (--token-key) + shared secret (--auth-secret)",
  credentialKindToken: "token",
  credentialKindSecret: "shared secret",
  credentialNone: "none",
  issuingAvailable: "available",
  issuingUnavailable: "not available — this hub has no --token-key",
  revocationDurable: "durable (device registry and --revoked-tokens file)",
  revocationLive: "durable for the tokens listed here — other ids live only, lost on restart (no --revoked-tokens file)",
  yes: "yes",
  no: "no",
  federatesYes: "yes (registry configured)",
  federatesNo: "no",
  issuedCredentialsSummary: "{issued} issued ({revoked} revoked)",

  presenceHeading: "Last accepted credential",
  presenceHelp:
    "When each credential kind was last accepted. Memory only, reset on restart; reload for newer values. No credential value is shown.",
  presenceToken: "Signed token — per device, revocable (--token-key)",
  presenceSecret: "Shared secret — one value for all clients, no expiry (--auth-secret)",
  presenceNever: "not seen since this hub started",

  notesHeading: "Notes",
  notePlaceholder: "New note — what should be looked at?",
  noteLabel: "Note text",
  routePlaceholder: "route (e.g. /settings)",
  routeLabel: "Note route",
  originPlaceholder: "https://shop-a.de",
  originLabel: "Origin",
  addButton: "Add",
  reloadButton: "Reload",
  notesEmpty: "no notes yet",
  typeNoteFirst: "Type a note first.",
  adding: "adding…",
  sessionExpired: "Session expired — enter the admin secret again. Your note text was kept.",
  notesCount: "{count} note(s)",
  colBody: "Body",
  colRoute: "Route",
  colOrigin: "Origin",
  colStatus: "Status",
  colAuthor: "Author",
  colActions: "Actions",
  statusOpen: "open",
  statusDone: "done",
  doneButton: "done",
  reopenButton: "reopen",

  sessionsHeading: "Sessions",
  sessionsHelp: "Review rounds derived from the notes' session refs. All values are read-only and computed from the store — no session is created by this page.",
  sessionsFilterLabel: "Filter by session",
  sessionsEmpty: "no sessions yet",
  sessionsCount: "{count} session(s)",
  colSession: "Session",
  colOrigins: "Sites",
  colFirstSeen: "First seen",
  colLastSeen: "Last seen",
  colNotes: "Notes (total / open / done)",
  purgeButton: "purge",
  purgeConfirm: "Purge all notes of session {ref}? This cannot be undone.",
  purged: "purged {count} note(s)",

  devicesHeading: "Issued client credentials",
  noIssuingBanner:
    "This hub has no --token-key, so it cannot issue tokens. Client access runs on the shared secret; restart the hub with a key to mint per-device tokens.",
  deviceNamePlaceholder: "device name (e.g. laptop-1)",
  deviceNameLabel: "Device name",
  deviceTtlPlaceholder: "lifetime days (default: hub default)",
  deviceTtlLabel: "Lifetime in days",
  scopeLabel: "Scope",
  scopeReadWrite: "read + write",
  scopeReadOnly: "read only",
  mintButton: "Issue token",
  nameDeviceFirst: "Name the device first.",
  ttlError: "Lifetime must be a whole number of days from 1 to 365.",
  issuing: "issuing…",
  devicesEmpty: "no client credentials issued from this page yet.",
  devicesInventoryNote:
    "Tokens minted with bluepencil token are not listed here, but they can be revoked by their jti.",
  statusOk: "ok",
  loading: "loading…",
  colDevice: "Device",
  colScope: "Scope",
  colDeviceLastSeen: "Last seen",
  colIssued: "Issued",
  colExpires: "Expires",
  colState: "State",
  colJti: "jti",
  stateLive: "live",
  stateRevoked: "revoked",
  revokeButton: "revoke",
  revokeConfirm: "Revoke this token? The device loses access at once.",
  deviceNotesButton: "notes",
  revoking: "revoking…",
  devicesErrorBanner: "The device registry could not be read: {message}",

  tokenHeading: "Token for {device}",
  tokenHelp: "Copy it now — the hub keeps the id, not the token.",
  tokenLabel: "Issued token",
  copyButton: "Copy",
  dismissButton: "Dismiss",
  copied: "Copied",
  copyFailed: "Could not copy — select the token and copy it yourself.",

  activityHeading: "Activity",
  activityHelp: "Every recorded change, newest first — who did what, and when.",
  activityEmpty: "nothing recorded yet",
  activityCount: "{count} entry(s)",
  colWhen: "When",
  colWho: "Who",
  colWhat: "What",

  launcherTitle: "Bluepencil — viewer",
  launcherHeading: "Viewer login",
  launcherHelp:
    "The hub's admin secret (--admin-secret). It is sent once to this hub and traded for a one-time ticket — it never reaches the viewer origin.",
  launcherSubmit: "Open viewer",
  launcherInvalidSecret: "The operator secret is not valid.",
  launcherThrottled: "Too many wrong attempts. Try again in {seconds} seconds.",
  launcherForbidden: "This form was submitted from another site.",
  launcherBodyTooLarge: "The submission was too large.",
  launcherUnsupportedBody: "The form could not be read.",
  launcherViewerOff: "The viewer is not enabled on this hub (--viewer).",
  launcherViewerPending: "The viewer is not ready yet. Try again in a moment.",
  launcherViewerAt: "The viewer opens at {origin}.",
  launcherOpening: "opening…",
  launcherError: "The viewer could not be opened: {message}",
};

/** German — same keys, same placeholders; typed so a missing key cannot compile. */
const de: AdminStrings = {
  lang: "de",

  title: "Bluepencil — Admin",
  brandAdmin: "Admin",
  notConnected: "nicht verbunden",

  connectHeading: "Verbinden",
  connectHelp:
    "Das Admin-Secret des Hubs (--admin-secret). Es bleibt im Speicher, solange diese Seite offen ist, und wird als x-bluepencil-admin gesendet.",
  secretPlaceholder: "Admin-Secret",
  secretLabel: "Admin-Secret",
  connectButton: "Verbinden",
  oidcLogin: "Mit Zitadel anmelden",
  oidcLoginHelp:
    "Über den lokalen Identity Provider anmelden. Das Access-Token bleibt im Session-Speicher dieses Tabs und wird als Bearer-Token gesendet; ein Admin-Secret ist nicht nötig.",
  oidcLoginError: "Anmeldung fehlgeschlagen",
  oidcLoginRedirect: "Weiterleitung zum Identity Provider…",
  oidcLoginExchanging: "Authorization-Code wird eingetauscht…",
  oidcLoginSuccess: "Angemeldet — Bluepencil wird geöffnet…",
  oidcInsecureContext:
    "Diese Seite braucht einen sicheren Kontext: über https öffnen (oder auf localhost). Im Browser " +
    "fehlt auf einfachem http das crypto.subtle-Objekt, deshalb lässt sich die PKCE-Challenge nicht berechnen.",
  rememberLabel: "In diesem Tab merken",
  rememberWarning:
    "Beim Merken liegt das Secret im Session-Speicher dieses Tabs. Jedes Skript dieser Origin kann es lesen — nur auf einem vertrauenswürdigen Rechner aktivieren.",
  typeSecretFirst: "Zuerst das Admin-Secret eingeben.",
  checking: "prüfe…",
  connected: "verbunden",
  connectionLine: "{name} · v{version} · {environment} · {notes} Notiz(en) · {issued} ausgegeben",

  sectionsLabel: "Bereiche",
  tabOverview: "Übersicht",
  tabNotes: "Notizen",
  tabSessions: "Sessions",
  tabDevices: "Ausgegebene Client-Credentials",
  tabActivity: "Aktivität",

  overviewHub: "Hub",
  overviewEnvironment: "Umgebung",
  overviewNotes: "Notizen",
  overviewClientCredential: "Client-Anmeldedaten",
  overviewAcceptedCredentials: "Akzeptierte Anmeldedaten",
  overviewTokenIssuing: "Token-Ausstellung",
  overviewRevocation: "Widerruf",
  overviewIssuedCredentials: "Ausgegebene Client-Credentials",
  overviewReadOnly: "Nur lesen",
  overviewFederates: "Föderiert",
  credentialToken: "signiertes Token (--token-key)",
  credentialSecret: "geteiltes Secret (--auth-secret)",
  credentialTokenAndSecret: "signiertes Token (--token-key) + geteiltes Secret (--auth-secret)",
  credentialKindToken: "Token",
  credentialKindSecret: "geteiltes Secret",
  credentialNone: "keine",
  issuingAvailable: "verfügbar",
  issuingUnavailable: "nicht verfügbar — dieser Hub hat keinen --token-key",
  revocationDurable: "dauerhaft (Geräteliste und --revoked-tokens-Datei)",
  revocationLive: "dauerhaft für die hier gelisteten Tokens — andere IDs nur live, gehen beim Neustart verloren (keine --revoked-tokens-Datei)",
  yes: "ja",
  no: "nein",
  federatesYes: "ja (Registry konfiguriert)",
  federatesNo: "nein",
  issuedCredentialsSummary: "{issued} ausgegeben ({revoked} widerrufen)",

  presenceHeading: "Zuletzt akzeptiertes Credential",
  presenceHelp:
    "Wann welche Credential-Art zuletzt akzeptiert wurde. Nur im Speicher, nach Neustart zurückgesetzt; zum Aktualisieren neu laden. Kein Credential-Wert wird gezeigt.",
  presenceToken: "Signiertes Token — pro Gerät, widerrufbar (--token-key)",
  presenceSecret: "Geteiltes Secret — ein Wert für alle Clients, kein Ablauf (--auth-secret)",
  presenceNever: "seit dem Start dieses Hubs nicht gesehen",

  notesHeading: "Notizen",
  notePlaceholder: "Neue Notiz — was soll geprüft werden?",
  noteLabel: "Notiztext",
  routePlaceholder: "Route (z. B. /einstellungen)",
  routeLabel: "Notiz-Route",
  originPlaceholder: "https://shop-a.de",
  originLabel: "Origin",
  addButton: "Hinzufügen",
  reloadButton: "Neu laden",
  notesEmpty: "noch keine Notizen",
  typeNoteFirst: "Zuerst eine Notiz eingeben.",
  adding: "füge hinzu…",
  sessionExpired: "Sitzung abgelaufen — bitte das Admin-Secret erneut eingeben. Dein Notiztext wurde behalten.",
  notesCount: "{count} Notiz(en)",
  colBody: "Text",
  colRoute: "Route",
  colOrigin: "Origin",
  colStatus: "Status",
  colAuthor: "Autor",
  colActions: "Aktionen",
  statusOpen: "offen",
  statusDone: "erledigt",
  doneButton: "erledigt",
  reopenButton: "wieder öffnen",

  sessionsHeading: "Sessions",
  sessionsHelp: "Review-Runden, aus den Session-Refs der Notizen abgeleitet. Alle Werte sind schreibgeschützt und werden aus dem Store berechnet — diese Seite legt keine Session an.",
  sessionsFilterLabel: "Nach Session filtern",
  sessionsEmpty: "noch keine Sessions",
  sessionsCount: "{count} Session(s)",
  colSession: "Session",
  colOrigins: "Seiten",
  colFirstSeen: "Zuerst gesehen",
  colLastSeen: "Zuletzt gesehen",
  colNotes: "Notizen (gesamt / offen / erledigt)",
  purgeButton: "löschen",
  purgeConfirm: "Alle Notizen der Session {ref} löschen? Das kann nicht rückgängig gemacht werden.",
  purged: "{count} Notiz(en) gelöscht",

  devicesHeading: "Ausgegebene Client-Credentials",
  noIssuingBanner:
    "Dieser Hub hat keinen --token-key und kann daher keine Token ausstellen. Der Client-Zugang läuft über das geteilte Secret; für Token pro Gerät den Hub mit einem Schlüssel neu starten.",
  deviceNamePlaceholder: "Gerätename (z. B. laptop-1)",
  deviceNameLabel: "Gerätename",
  deviceTtlPlaceholder: "Laufzeit in Tagen (Standard: Hub-Standard)",
  deviceTtlLabel: "Laufzeit in Tagen",
  scopeLabel: "Umfang",
  scopeReadWrite: "lesen + schreiben",
  scopeReadOnly: "nur lesen",
  mintButton: "Token ausstellen",
  nameDeviceFirst: "Zuerst das Gerät benennen.",
  ttlError: "Die Laufzeit muss eine ganze Zahl von 1 bis 365 Tagen sein.",
  issuing: "stelle aus…",
  devicesEmpty: "noch keine Client-Credentials von dieser Seite ausgegeben.",
  devicesInventoryNote:
    "Mit bluepencil token ausgestellte Token erscheinen hier nicht, lassen sich aber über ihre jti widerrufen.",
  statusOk: "ok",
  loading: "lade…",
  colDevice: "Gerät",
  colScope: "Umfang",
  colDeviceLastSeen: "Zuletzt gesehen",
  colIssued: "Ausgestellt",
  colExpires: "Läuft ab",
  colState: "Zustand",
  colJti: "jti",
  stateLive: "aktiv",
  stateRevoked: "widerrufen",
  revokeButton: "widerrufen",
  revokeConfirm: "Dieses Token widerrufen? Das Gerät verliert sofort den Zugang.",
  deviceNotesButton: "Notizen",
  revoking: "widerrufe…",
  devicesErrorBanner: "Die Geräte-Registry konnte nicht gelesen werden: {message}",

  tokenHeading: "Token für {device}",
  tokenHelp: "Jetzt kopieren — der Hub speichert nur die ID, nicht das Token.",
  tokenLabel: "Ausgestelltes Token",
  copyButton: "Kopieren",
  dismissButton: "Verwerfen",
  copied: "Kopiert",
  copyFailed: "Kopieren fehlgeschlagen — Token markieren und selbst kopieren.",

  activityHeading: "Aktivität",
  activityHelp: "Jede aufgezeichnete Änderung, neueste zuerst — wer was getan hat und wann.",
  activityEmpty: "noch nichts aufgezeichnet",
  activityCount: "{count} Eintrag/Einträge",
  colWhen: "Wann",
  colWho: "Wer",
  colWhat: "Was",

  launcherTitle: "Bluepencil — Viewer",
  launcherHeading: "Viewer-Anmeldung",
  launcherHelp:
    "Das Admin-Secret des Hubs (--admin-secret). Es wird einmal an diesen Hub gesendet und gegen ein Einmal-Ticket getauscht — es erreicht die Viewer-Origin nie.",
  launcherSubmit: "Viewer öffnen",
  launcherInvalidSecret: "Das Operator-Secret ist nicht gültig.",
  launcherThrottled: "Zu viele Fehlversuche. In {seconds} Sekunden erneut versuchen.",
  launcherForbidden: "Dieses Formular wurde von einer anderen Seite gesendet.",
  launcherBodyTooLarge: "Die Übermittlung war zu groß.",
  launcherUnsupportedBody: "Das Formular konnte nicht gelesen werden.",
  launcherViewerOff: "Der Viewer ist auf diesem Hub nicht aktiviert (--viewer).",
  launcherViewerPending: "Der Viewer ist noch nicht bereit. In einem Moment erneut versuchen.",
  launcherViewerAt: "Der Viewer öffnet unter {origin}.",
  launcherOpening: "öffne…",
  launcherError: "Der Viewer konnte nicht geöffnet werden: {message}",
};

/** The two complete tables the renderer accepts. */
export const ADMIN_STRINGS: { en: AdminStrings; de: AdminStrings } = { en, de };

/**
 * Picks the page language from an `Accept-Language` header value: German when the header starts
 * with `de` (case-insensitive), English otherwise. A flat prefix test on purpose — the page has
 * exactly two translations, so full quality-value negotiation would add moving parts without
 * changing the outcome.
 */
export function adminLanguage(acceptLanguage: string | undefined): "en" | "de" {
  if (typeof acceptLanguage !== "string") return "en";
  return acceptLanguage.trim().toLowerCase().startsWith("de") ? "de" : "en";
}

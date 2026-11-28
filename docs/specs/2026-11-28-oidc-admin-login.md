# OIDC-Admin-Login für den Bluepencil Hub

**Status:** implemented (0.17.0)  
**Datum:** 2026-11-28

## Problem

Der Hub akzeptiert seit 0.16.0 OIDC-Bearer-Tokens auf den Notes-Routen, hat aber keine eigene
Login-Oberfläche. Ein Mensch muss entweder ein Admin-Secret eintippen oder eine eigene SPA bauen,
die den Authorization-Code-Flow ausführt. Damit ist der IdP zwar vorhanden, aber nicht der
natürliche Einstieg in Bluepencil.

## Ziel

Eine minimale, dependency-freie Login-Seite, die den vorhandenen Admin-Bereich als
„alles von Bluepencil“-Oberfläche öffnet:

- Notes lesen/schreiben
- Sessions, Geräte und Aktivität anzeigen
- Geräte-Tokens minten und widerrufen
- Viewer starten
- Admin-Status sehen

MCP bleibt bewusst bei den HMAC-Geräte-Tokens; es ist der Agenten-/CLI-Zugang, nicht der
Menschen-Login.

## Verhalten

1. `GET {base}/admin/login` liefert eine statische HTML-Seite, wenn `--oidc-issuer`,
   `--oidc-audience` und `--oidc-redirect-uri` gesetzt sind; sonst `404`.
2. Die Seite startet Authorization Code + PKCE (S256) gegen den konfigurierten Issuer. Der
   Authorization-Request trägt `state`, `nonce` und den Scope
   `openid profile email urn:zitadel:iam:org:project:roles`.
3. Der Callback ist dieselbe Route. Die Seite prüft `state`, tauscht den Code am Token-Endpoint
   und legt das Access-Token mit Ablaufzeit in `sessionStorage` ab. Danach `location.replace` auf
   `{base}/admin`.
4. Die Admin-Seite liest das Token, sendet es als `Authorization: Bearer …` und verbindet sich
   automatisch. Ohne Token bleibt der Secret-Login unverändert.
5. `/admin/*` akzeptiert entweder `x-bluepencil-admin` (Secret) oder ein OIDC-Token mit der
   konfigurierten Admin-Rolle (`bp-admin`, per `--oidc-admin-role` überschreibbar).
6. `POST {base}/viewer/start` akzeptiert dieselbe OIDC-Admin-Credential und mintet den
   One-Time-Ticket wie bisher.
7. `bp-reviewer` darf Notes schreiben, aber weder `/admin` noch den Viewer-Launcher öffnen.
8. Ein fehlgeschlagenes OIDC-Token verbraucht **nicht** das Brute-Force-Budget des Admin-Secrets.

## Sicherheit

- Kein Server-Cookie, keine Session-Tabelle; das Token lebt nur im Tab.
- Keine Wildcard-Origins; die Redirect-URI ist exakt und wird in der IdP-App genauso eingetragen.
- Die Login-Seite läuft über HTTPS (Secure Context für `crypto.subtle`).
- Der Admin-Secret-Fallback bleibt erhalten, damit ein IdP-Ausfall den Betrieb nicht aussperrt.
- Keine Secrets, echten Hostnamen oder LAN-IPs in der Dokumentation oder im Code.

## Abnahme

- Unit: Login-Seite enthält PKCE-Parameter; Admin-Gate akzeptiert `bp-admin`, verweigert
  `bp-reviewer`; Login-Seite ist ohne Redirect-URI `404`; Viewer-Launcher akzeptiert `bp-admin`.
- E2E: echter Browser-Login gegen einen lokalen IdP bis zur Admin-Seite, danach eine Notiz lesen
  und eine schreiben; Viewer-Start bis zum Ticket.
- `npm run typecheck`, `npm run build`, `npm run verify:sync` grün.

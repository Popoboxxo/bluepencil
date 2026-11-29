# OIDC-Anbindung (Zitadel, Keycloak, …)

Seit 0.16.0 akzeptiert der Hub **RS256-Bearer-Tokens eines externen Identity Providers** auf den
Notes-Routen. Der Provider bleibt die einzige Stelle für Benutzer, Passwörter, 2FA, Passwort-Reset,
Sperren und Audit. Der Hub prüft nur Signatur, Claims und Rollen.

## Was das ist – und was nicht

| | Credential | Wem gehört es |
|---|---|---|
| Menschen / eigene UI | OIDC-Bearer-Token (RS256) | Identity Provider |
| Agenten, MCP, CLI, Cron | HMAC-Geräte-Token (`--token-key`) | dieser Hub |
| Operator-Fläche `/admin` | `--admin-secret` **oder** OIDC-Token mit Admin-Rolle | dieser Hub / Identity Provider |

Die drei Welten bleiben getrennt. Ein OIDC-Token öffnet `/admin` nur mit der konfigurierten
Admin-Rolle (`bp-admin`), `/mcp` nie; ein Geräte-Token wird nicht durch den IdP ausgestellt. Wer
später MCP-OAuth will, braucht ein eigenes Vorhaben – das hier ersetzt die Geräte-Tokens nicht.

## Flags

```bash
node dist/server.js --store notes.bluepencil.json \
  --oidc-issuer https://login.example.com \
  --oidc-audience bluepencil \
  --oidc-jwks-url https://login.example.com/oauth/v2/keys   # optional
```

| Flag | Env | Bedeutung |
|---|---|---|
| `--oidc-issuer` | `BLUEPENCIL_OIDC_ISSUER` | Issuer-URL; muss exakt zum `iss`-Claim passen. Pflicht mit Audience. |
| `--oidc-audience` | `BLUEPENCIL_OIDC_AUDIENCE` | Erwartete Audience. Pflicht mit Issuer. |
| `--oidc-jwks-url` | `BLUEPENCIL_OIDC_JWKS_URL` | JWKS-URL; sonst Discovery über `{issuer}/.well-known/openid-configuration`. |
| `--oidc-redirect-uri` | `BLUEPENCIL_OIDC_REDIRECT_URI` | Exakte Redirect-URI der Login-Seite. Nur damit existiert `{base}/admin/login`. |
| `--oidc-roles-claim` | – | Rollen-Claim (Default `urn:zitadel:iam:user:roles`, Fallback `roles`). |
| `--oidc-admin-role` | – | Default `bp-admin` |
| `--oidc-reviewer-role` | – | Default `bp-reviewer` |
| `--oidc-viewer-role` | – | Default `bp-viewer` |

## Rollen

- `bp-viewer` → `GET` auf Notes erlaubt.
- `bp-reviewer`, `bp-admin` → Lesen **und** Schreiben.
- Unbekannte Rolle → `403 insufficient_scope`.

Der Rollen-Claim darf ein String, ein Array oder ein Objekt sein (Zitadel liefert ein
projekt-keyertes Objekt). Alle verschachtelten Werte werden eingesammelt.

## Zitadel-Minimalaufbau

1. In Zitadel ein Projekt und eine App vom Typ **Web** anlegen; Redirect-URI der eigenen UI.
2. In den Projekt-Rollen `bp-viewer`, `bp-reviewer`, `bp-admin` anlegen und den Nutzern zuweisen.
3. Den Rollen-Scope aktivieren, damit die Token den Claim `urn:zitadel:iam:user:roles` tragen.
4. Dem Hub Issuer + Audience geben (Audience = Client-ID der App).
5. Die eigene UI holt das Token mit Authorization Code + PKCE und sendet es als
   `Authorization: Bearer <token>` an `GET/POST {base}/notes`.

Der Journal-Actor ist `oidc:<sub>` – damit ist jede Notiz einem Stable Subject des IdP
zugeordnet, ohne dass der Hub eine eigene User-Tabelle führt.

## Browser-Login (ab 0.17.0)

Mit `--oidc-redirect-uri` gibt es eine minimale Login-Seite unter `{base}/admin/login`.
Sie führt Authorization Code + PKCE im Browser aus, hält das Access-Token nur im `sessionStorage`
des Tabs und öffnet danach `{base}/admin`. Kein Server-Cookie, keine Session-Tabelle.

```bash
node dist/server.js --store notes.bluepencil.json \
  --admin-secret "$ADMIN_SECRET" \
  --oidc-issuer https://idp.example.com \
  --oidc-audience bluepencil-client \
  --oidc-redirect-uri https://hub.example.com/bluepencil/api/admin/login
```

Die Redirect-URI muss **exakt** so in der IdP-App stehen. Die Login-Seite existiert nur, wenn
Issuer, Audience und Redirect-URI gesetzt sind; sonst antwortet `{base}/admin/login` mit `404`.

Rollen:

- `bp-admin` → Notes lesen/schreiben **und** `/admin` plus Viewer-Launcher.
- `bp-reviewer` → Notes lesen/schreiben, **kein** `/admin`.
- `bp-viewer` → Notes lesen.

Der Rollen-Claim muss im **Access-Token** stehen. In Zitadel dafür die App-Einstellung
„Access Token Role Assertion“ aktivieren und den Scope
`urn:zitadel:iam:org:project:roles` anfordern (die Login-Seite tut das). Zitadel legt die Rollen in
diesem Claim als Objekt ab (`{ "bp-admin": { "<org>": "<domain>" } }`); deshalb
`--oidc-roles-claim urn:zitadel:iam:org:project:roles` setzen. Ab 0.17.2 liest der Verifier die
Rollennamen aus den Objekt-Keys; der Default bleibt `urn:zitadel:iam:user:roles`.

### Reverse Proxy und TLS

`crypto.subtle` und der IdP-Redirect brauchen einen Secure Context. Die Login-Seite deshalb über
HTTPS ausliefern, z. B. mit dem Hub hinter einem Reverse Proxy auf derselben Origin:

```yaml
# Generisches Beispiel, keine echten Hosts/Secrets
http:
  routers:
    bluepencil:
      rule: "Host(`hub.example.com`) && PathPrefix(`/bluepencil`)"
      entryPoints: ["websecure"]
      tls: {}
      service: bluepencil
  services:
    bluepencil:
      loadBalancer:
        servers:
          - url: "http://bluepencil-hub:8787"
```

Der Hub sieht dann `https://hub.example.com/bluepencil/api/...`; die Login-Seite und die
Notes-/Admin-Routen sind same-origin, also kein CORS und kein Mixed Content. Das Access-Token
bleibt im Tab; es gehört nicht in URLs, Logs oder Screenshots.

### Was der Login nicht öffnet

`/mcp` bleibt bei den HMAC-Geräte-Tokens. MCP ist der Agenten-/CLI-Zugang und wird nicht per
Zitadel-Login geöffnet. Die Admin-Seite kann weiterhin Geräte-Tokens minten und widerrufen; diese
Tokens sind die richtige Credential für MCP, Cron und Skripte.

## Sicherheit

- **Kein Proxy-Header-Vertrauen.** `X-Forwarded-User`/`-Groups` werden für keine Entscheidung
  benutzt. Der Hub prüft die Signatur selbst.
- **Synchron geprüft.** JWKS wird beim Start geholt und alle 10 Minuten aktualisiert; pro Request
  genügt ein `crypto.verify` gegen den gecachten Public Key. Keine Runtime-Dependency, kein
  `node_modules` im Container.
- **Fail closed.** Ist der Provider beim Start nicht erreichbar, startet der Hub nicht. Ein
  unbekannter `kid` wird abgelehnt, bis die nächste Aktualisierung den Schlüssel liefert.
- **RS256 only.** EC-/EdDSA-Schlüssel im JWKS werden ignoriert.

## Grenzen

- `/admin` akzeptiert den Operator-Secret **oder** ein OIDC-Token mit Admin-Rolle; der Secret bleibt
  der Fallback für den Notfall und für Skripte.
- `/mcp` bleibt bei den HMAC-Geräte-Tokens.
- Die Login-Seite ist minimal: keine Benutzerverwaltung, kein Self-Service, kein Passwort-Reset im
  Hub. Das bleibt beim IdP.

# Nutzungswege vereinfachen: Implementation Plan

> Status: DRAFT
> Stand: 2026-12-23, Basis `0.17.7`, Branch `fix/webstore-readiness` (`07ea4fe`).
> Review 2026-12-23: **CHANGES_REQUESTED** (0 critical, 8 major, 8 minor, 2 info); Findings unten eingearbeitet, Re-Review offen.
> Live-Verifikation 2026-12-23: siehe Abschnitt "Verifikationsstand".
> Nutzerentscheidungen 2026-12-23: **E6 = ja** (`@popoboxxo/bluepencil`), **E7 = b**, Behebung der neuen Defekte **K14, K15, K16 freigegeben**. E5 bleibt offen.
> P0 (task-13, task-14) ist in PR #184 umgesetzt (0.18.0), Commit und Review offen. Dieser Plan selbst ist nicht Teil von PR #184.
> task-6 ist vorbereitet (Branch `chore/npm-package`): Paketname umgestellt, npm-Job in `release.yml` (statt eigener `npm-publish.yml`), standardmässig aus. Nicht veröffentlicht; manuelle Schritte in `docs/RELEASING.md`.
> task-15, task-16, task-17 (K14, K15, K16) sind in 0.18.1 umgesetzt, Branch `fix/usage-defects`; dieser Plan wird mit demselben PR committet. Review offen.

**Goal:** Die drei Hauptwege stehen im README vor dem ersten Status- oder Versionsblock; die Reichweite des Hub-Relays ist begrenzt; die Extension verliert das Overlay nicht bei jedem Seitenwechsel; Hub + MCP ist als Hauptstärke sichtbar; bekannte Defekte sind behoben.
**Architecture:** Keine neue Komponente. Relay-Eingrenzung, Defekt-Fixes, Doku-Umbau, eine additive Re-Injection in der Extension, ein Publish-Schritt.
**Tech Stack:** TypeScript, MV3, esbuild, Vitest, CDP-Harness, GitHub Actions.
**Spec:** keine für P1, P2, P4, P5 und task-13. task-14 (Origin-Bindung) und P3 brauchen eine Spec mit `Status: APPROVED` (task-14 Step 1, task-7); P6 ist eine Entscheidungsvorlage.

**Nicht-Ziele:** keine neue Credential-Art, kein Entfernen von Flächen (nur Entscheidungsvorlage), keine neue Extension-Permission.
**Verworfene Alternativen:** statt 3a nur `Alt+Shift+B` erklären (trug nicht: das Kürzel war im Test nicht belegt, V14; seit 0.18.1 gibt es ein zuweisbares, die Navigation löst es nicht); statt npm beim Git-Tag bleiben (funktioniert, V7; bleibt die Option, falls E6 = nein).

## Ausgangslage: Kritik gegen das Repo geprüft

| # | Kritikpunkt | Befund |
|---|---|---|
| K1 | 10 Nutzungsmodi, 4 Credential-Arten | 10 Modi bestätigt. Die README nennt 4 Credential-Arten, mit OIDC-Bearer sind es **5**; OIDC fehlt dort. |
| K2 | Overlay geht bei Navigation verloren | Bestätigt für volle Dokumentwechsel und Reload. SPA-Routing behält es, **ausser** die SPA ersetzt `document.body` bzw. `body.innerHTML`: Overlay weg, erneuter Klick wirkungslos (V2, V3). |
| K3 | Hub + MCP nicht im Vordergrund | Bestätigt. |
| K4 | Viewer / Federation / OIDC: Pflege gegen Nutzen | Federation 5.440 Zeilen Quelle / 8.278 Tests; Viewer 1.675 (1.758 mit Launcher) / 9.315; OIDC 536 / 293. **Nutzen nicht prüfbar** (keine Telemetrie). |
| K5 | Kein npm-Paket | Bestätigt; Installation aus Git-Tag funktioniert. Die frühere Aussage "README-Pin `#v0.17.4` veraltet" ist **widerlegt**: v0.17.4 ist neuester Tag und Release. Keinen höheren Pin ohne Tag setzen. |
| K6 | README überladen | Bestätigt: 1.192 Zeilen, 72.580 Bytes. |
| K7 | Bookmarklet nur als Fallback | Bestätigt. |
| K8 | Testlücken Zeilen 3, 4, 7, 8 | 3, 4, 7 haben E2E-Suiten; 8 (Admin) hat keine Zeile in der Coverage-Matrix. Handtests von 3, 7, 8 funktionieren, 7 und 8 mit Defekten (K14, K15). |
| K9 | Toolbar-Klick stellt deaktiviertes Overlay nicht her | Live bestätigt (Seiten-Nachricht und Host-Attribut). Chrome-Level `off` bleibt ebenfalls über Klick, Reload und Seiten derselben Origin hinweg verborgen. |
| K10 | Hilfe unvollständig | Bestätigt: CLI ohne `token`/`demo`; Hub-Synopsis ohne `--token-key`, `--revoked-tokens`, `--oidc-redirect-uri`; `BLUEPENCIL_TOKEN_KEY`, `BLUEPENCIL_REVOKED_TOKENS` fehlen ganz. |
| K11 | viewer-launcher-E2E locale-abhängig | Reproduziert: `de_DE` FAIL, `en_US` 3/3 PASS. `npm run verify` ist auf deutschen Maschinen **rot**. |
| K12 | Version-Bump-Gate unvollständig | Bestätigt: `extension/icons/` (PNG) und `extension/review.html`. |
| K13 | **Relay-Exposition im Hub-Modus** | **Behoben in 0.18.0** (task-13, task-14), Restrisiko siehe Threat Model. Befund an 0.17.7: Live bestätigt: jedes Skript auf einer aktivierten Seite kann über Seite → Bridge → Service Worker Notizen **aller Sites** lesen, ändern, mit gefälschter Origin anlegen und per `POST /notes/bulk-delete` **komplett löschen**; `/bundle`, `/sessions`, `/mcp` sind erreichbar. Gilt weiter nach Disable und nach Entfernen des Elements, bis zum Reload. Seiten-CSP schützt nicht. Das Credential selbst wurde auf keinem Weg erlangt. Lesen/Ändern ist in PRIVACY/EXTENSION offengelegt; in den gelesenen Teilen fehlen Bulk-Delete, MCP und das Fortbestehen nach Disable. |
| K14 | Viewer-Proxy speichert falsche Herkunft | **Behoben in 0.18.1** (task-16). Befund: Notizen über `/view` bekommen Viewer-Origin und Route `/api/v1/bluepencil/view`; die Ziel-URL fehlt, alle proxierten Seiten teilen einen Bucket. |
| K15 | Admin / Widerruf | **Behoben in 0.18.1** (task-15). Befund: (a) ohne `--revoked-tokens` zeigt `GET /admin/devices` nach Neustart "revoked", das Token gilt aber wieder (GET/POST/MCP 200); (b) fehlt die `--revoked-tokens`-Datei, startet der Hub nicht (ENOENT), das README-Beispiel scheitert beim ersten Lauf. |
| K16 | `Alt+Shift+B` | **Behoben in 0.18.1** (task-17). Befund: in Chrome for Testing 160 (Linux, Xvfb) war kein Kürzel zugewiesen; Optionsseite und EXTENSION.md bewarben es. **Ursache:** Chrome belegt `Alt+Shift+B` unter Windows und Linux selbst (Lesezeichenleiste fokussieren) und weist solche Vorschläge nie zu; echter Defekt, kein Umgebungsproblem. |
| K17 | Doku-Drift Relay-Header | **Behoben in 0.18.0.** Neu: EXTENSION.md sagt, `authorization` und `x-bluepencil-auth` würden weitergeleitet; der Relay lehnt beide ab. |

## Global Constraints

- Keine Runtime-Dependencies (NFR-4). Bundle-Budget laut `npm run size`: IIFE 45,4 von 45,9 kB (98,8 %), Element 48,9 von 49,1 kB (99,7 %). **Praktisch keine Luft** für task-4/task-8 im Element; die Angaben 45/48 kB (auch in CLAUDE.md) sind veraltet.
- SEC-20 / AC-B56, Manifest-Teil: keine `host_permissions`, keine `content_scripts`, kein `registerContentScripts`, `optional_host_permissions` unverändert. Jede Abweichung braucht Nutzerentscheidung und neue Spec.
- SEC-20, Verhaltens-Teil ("ein neues Dokument hat kein Overlay bis zur erneuten Geste"): wird durch 3a **bewusst geändert** und braucht E3, eine freigegebene Spec, eine Anforderung in `docs/REQUIREMENTS.md` samt `npm run spec` und neue Store-Texte.
- `manifest.json` `permissions` bleibt `scripting`, `storage`, `activeTab`.
- Jede Verhaltensänderung: Version-Bump in `package.json` und `extension/manifest.json`, CHANGELOG-Eintrag.
- Externe Doku Englisch. `spec/` nur über `npm run spec`.
- Start erst nach Merge von PR #184.

## Threat Model

| Frage | P0/P2 (Hub als Hauptweg) | P3 (Re-Injection) | P4 (npm) |
|---|---|---|---|
| Was wird gebaut? | Relay mit gespeichertem Hub-Credential auf aktivierten Seiten; Hub + MCP als beworbener Weg | Overlay (und im Hub-Modus Relay) auf Folgeseiten derselben Origin ohne neue Geste | öffentliches Paket |
| Was kann schiefgehen? | Seiten- oder Drittanbieter-Skript liest, ändert, löscht alle Notizen; schleust Aufträge ein, die ein Agent per MCP ausführt | Relay öffnet sich auf weiteren Seiten; Overlay nicht abschaltbar; Re-Injection nach Origin-Wechsel | falsches/manipuliertes Artefakt, Namens- oder Kontoübernahme |
| Gegenmassnahme | task-13 Routen-Allowlist, task-14 Origin-Bindung (E7) | Ausschalter, exakter Origin-Vergleich, Eintrag beim Origin-Wechsel löschen, nach P0 | Trusted Publishing, geprüftes Release-Tarball, geschützte Environment |
| Konsequenz bei Versagen | Datenabfluss und -verlust, manipulierte Agentenarbeit | Vertrauensverlust, Store-Ablehnung | nicht rücknehmbare Version |

Restrisiko nach P0: Skripte derselben Site behalten Zugriff auf deren Notizen (Layer und Seitenskripte laufen im selben World; ein Nonce hilft nicht).

## File Structure

- Modify: `README.md`, `docs/INTEGRATION.md`, `docs/EMBED.md`, `docs/EXTENSION.md`, `docs/WEBSTORE.md`, `docs/PRIVACY.md`, `docs/RELEASING.md`, `docs/E2E-COVERAGE.md`, `docs/REQUIREMENTS.md`
- Modify: `src/cli/bin.ts`, `server/hub.ts`, `server/admin*.ts`, Viewer-Server (`server/viewer*.ts`), `scripts/lib/version-bump.mjs`, `scripts/webstore-compliance.mjs`
- Modify: `extension/src/hub-fetch.ts`, `extension/src/sw.ts`, `extension/src/mount.ts`, `extension/src/options.ts`
- Modify: `tests/e2e/viewer-launcher.e2e.mjs`, `scripts/bookmarklet-smoke.mjs`, `extension/smoke.mjs`, `scripts/components-e2e.mjs`, `.github/workflows/release.yml`
- Create: `tests/unit/hub-help.test.ts`, `tests/e2e/viewer-proxy.e2e.mjs`, `scripts/admin-smoke.mjs`, `extension/src/reinject.ts`, `tests/unit/extension-reinject.test.ts`
- Create: `.github/workflows/npm-publish.yml`, `docs/specs/extension-relay-origin-binding.md`, `docs/specs/extension-navigation-persistence.md`, `docs/concepts/optional-surfaces-decision.md`

---
pipeline_stages:
  implement: 1
---

## Parallelisierungs-Matrix

```mermaid
flowchart TD
  W0["Welle 0: task-13"] --> W1["Welle 1: task-1, task-2, task-3, task-4"]
  W1 --> W1b["Welle 2: task-15, task-16, task-17"]
  W1b --> W2["Welle 3: task-5, task-14"]
  W2 --> W3["Welle 4: task-6, task-7"]
  W3 --> W4["Welle 5: task-8"]
  W4 --> W5["Welle 6: task-9 (bedingt, E3)"]
  W5 --> W6["Welle 7: task-11, task-12"]
  W6 --> W7["Welle 8: task-10"]
```

## Phasen- und PR-Grenzen

| Phase | Inhalt | Aufwand | Breaking-Risiko | PR | Tasks | Gate |
|---|---|---|---|---|---|---|
| P0 | Relay eingrenzen | S (13), M (14) | fremde Clients des Relays; Sicht anderer Sites entfällt | PR-0a, PR-0b | 13, 14 | `smoke:ext`, `smoke:round-trip` grün |
| P1 | Bekannte Defekte | M | gering | PR-1 (15/16 ggf. eigene PRs) | 1-4, 15-17 | `npm run verify` grün |
| P2 | README und Wege | M | Anker-Links von aussen | PR-2 | 5 | `npm test`, `smoke:webstore` grün |
| P3 | Overlay überlebt Navigation | M (3a), +M (3b) | SEC-20-Verhalten, Store-Review | PR-3, PR-4 | 7, 8, 9 | Spec APPROVED, Smokes grün, Echtprofil-Lauf |
| P4 | npm-Paket | S | Name/Version dauerhaft | PR-5 | 6 | Probe-Installation aus Registry |
| P5 | Testtiefe | M | keins | PR-6 | 11, 10 | `smoke:components` grün |
| P6 | Entscheidung optionale Flächen | S (Vorlage) | hoch bei Entfernung | PR-7 | 12 | E5 liegt vor |

Reihenfolgeregeln:
- P0 (mindestens task-13) vor dem Release von P2 und vor P3. Bei E7 != b bleibt 3a im Hub-Modus aus.
- 3a wird erst nach Freigabe der ersten Store-Einreichung released: `release.yml` stösst nach jedem Nicht-Prerelease automatisch den Store-Publish an (Code gelesen).
- Fällt 3a weg, entfällt task-8/9; task-10 prüft dann "Notiz nach erneutem Klick vorhanden".

Rückweg je Phase: P0-P3 Rollback-Release mit höherer Version; P4 `npm deprecate` statt Löschen; P2 Revert.

## Offene Entscheidungen

| ID | Frage | Empfehlung |
|---|---|---|
| E1 | Wie viele Hauptwege im README? | **Drei:** Extension, Hub + MCP, Einbetten. Rest als "Advanced" nach `docs/INTEGRATION.md`. |
| E2 | Credentials reduzieren oder erklären? | **Erklären.** Einsteiger sehen zwei (Shared Secret, Device-Token). |
| E3 | 3a allein oder zusätzlich 3b? Wird "neues Dokument = kein Overlay" aufgegeben? | **3a, ja**, nur mit Ausschalter und nach P0; 3b nur bei belegtem Bedarf. |
| E4 | 3a Standard an? | **Standard an** nach Klick, nur dieser Tab, nur mit sichtbarem Ausschalter. |
| E5 | Viewer, Federation, OIDC? Vorfrage: nutzt du sie selbst? | **Offen**, Vorfrage unbeantwortet. Empfehlung: **Einfrieren**; Entfernen erst nach Datenlage. |
| E6 | npm, welcher Name, welches Konto? | **Entschieden (Nutzer, 2026-12-23): ja**, Name `@popoboxxo/bluepencil` (es existiert `blue-pencil`; Annahme durch die Registry erst beim Publish belegbar). Erst-Publish ggf. manuell. |
| E7 | Relay: (a) Routen-Allowlist, Rest akzeptieren, (b) zusätzlich Origin-Bindung, (c) nur dokumentieren? | **Entschieden (Nutzer, 2026-12-23): (b)**, vor der Store-Einreichung. Umgesetzt in 0.18.0. |
| E8 | Chrome-Level `off`: bringt ein Toolbar-Klick das Overlay zurück? | **Ja**, die Geste ist ausdrücklich. |

## Task-Übersicht

| # | Task | Agent | Phase | Depends on | Commit |
|---|---|---|---|---|---|
| 13 | Relay-Routen-Allowlist | senior-developer | P0 | PR #184, E7 | `fix: restrict the hub relay to adapter routes` |
| 14 | Origin-Bindung im Worker (bei E7 = b) | senior-developer | P0 | task-13 | `feat: bind relayed notes to the sender origin` |
| 1 | CLI- und Hub-Hilfe | developer | P1 | task-13 | `fix: list missing commands and flags in help` |
| 2 | Version-Bump-Gate | developer | P1 | — | `fix: cover icons and review page in bump gate` |
| 3 | viewer-launcher-E2E locale-fest | tester | P1 | — | `test: make viewer launcher e2e locale independent` |
| 4 | Toolbar-Klick stellt Overlay wieder her | developer | P1 | task-13, E8 | `fix: restore a disabled or removed overlay on click` |
| 15 | Widerruf und Revocation-Datei | senior-developer | P1 | task-1 | `fix: keep revocation state truthful across restarts` |
| 16 | Viewer-Proxy Herkunft | senior-developer | P1 | — | `fix: record the proxied target on viewer notes` |
| 17 | Tastenkürzel | developer | P1 | task-4 | `fix: show the real extension shortcut` |
| 5 | README und Wege | documenter | P2 | task-1..4, 13 | `docs: lead with three usage paths` |
| 6 | npm-Publish | devops-engineer | P4 | task-5, E6 | `chore: publish package to npm on release` |
| 7 | Spec Navigation | concept-specifier | P3 | task-4, task-13 | `docs: specify overlay persistence across navigation` |
| 8 | 3a Re-Injection | senior-developer | P3 | task-7 APPROVED, task-13 (+14 bei E7 = b) | `feat: keep the overlay across same-origin navigation` |
| 9 | 3b pro Site merken (bei E3) | senior-developer | P3 | task-8 | `feat: remember the overlay per site on request` |
| 11 | Testtiefe Zeilen 7 und 8 | tester | P5 | task-3, 15, 16 | `test: cover viewer proxy and admin end to end` |
| 10 | Testtiefe Zeilen 3 und 4 | tester | P5 | task-8, task-11 | `test: deepen bookmarklet and extension coverage` |
| 12 | Entscheidungsvorlage optionale Flächen | concept-architect | P6 | task-5, E5-Vorfrage | `docs: assess viewer, federation and oidc upkeep` |

task-10 und task-11 ändern beide `docs/E2E-COVERAGE.md` und laufen nacheinander.

### Task task-13: Relay-Routen-Allowlist
**Files:** `extension/src/hub-fetch.ts`, zugehöriger Unit-Test, `extension/smoke.mjs`, `docs/EXTENSION.md` (K17), `docs/PRIVACY.md` (Löschen, Fortbestehen nach Disable), Versionsdateien, `CHANGELOG.md`
**Inhalt:** Der Worker erlaubt nur Routen und Methoden, die der HTTP-Adapter der Extension nutzt; alles andere `disallowed_target`. Step 1 erhebt diese Menge (Kandidaten: `GET/POST /notes`, `PATCH /notes/{id}`, `POST /notes/{id}/messages`, `GET /sessions`, `/config`, `/health`). `bulk-delete` nur, falls der Layer es wirklich braucht, sonst sperren.
**Verification:** `POST {base}/mcp`, `GET {base}/bundle`, `GET {base}/journal`, `POST {base}/notes/bulk-delete` (falls gesperrt) → `disallowed_target`, kein `fetch` am Hub; `smoke:ext`, `smoke:round-trip` grün.
**Ergebnis:** Erhobene Routen: `GET/POST /notes`, `PATCH /notes/{id}`, `POST /notes/{id}/messages`. `/sessions`, `/config`, `/health` ruft der Layer nicht auf, daher gesperrt. "Delete note" lief über `bulk-delete`: gesperrt, Knopf im Hub-Modus der Extension ausgeblendet.
verified: `npm run smoke:ext` → 192/192 gegen laufenden Hub; dieselbe Suite gegen den Stand `07ea4fe` → 29 FAIL. `npm run smoke:round-trip` → 11/11 (Erwartung angepasst: die Extension zeigt die Notiz der anderen Origin nicht mehr).
- [x] Routen erheben - [x] Test (fail) - [x] implementieren - [x] Test (pass) - [x] live gegen laufenden Hub - [ ] commit

### Task task-14: Origin-Bindung im Worker (nur E7 = b)
**Files:** `docs/specs/extension-relay-origin-binding.md`, `extension/src/sw.ts`, `extension/src/hub-fetch.ts`, Tests, `docs/PRIVACY.md`, `docs/EXTENSION.md`
**Inhalt:** Origin aus dem Absender ableiten, nie aus dem Envelope; Listen auf diese Origin filtern, Creates darauf setzen, Änderungen per ID nur nach Origin-Prüfung. Spec klärt `/sessions`, `origin: null`, proxierte Notizen (task-16, nachgezogen in 0.18.1).
**Verification:** Skript auf Origin A kann Notizen von B weder lesen, anlegen, ändern noch löschen, auch nicht mit gefälschter `origin` oder geratener ID.
**Ergebnis:** Spec freigegeben durch E7 = b; Detailentscheidungen dort als solche gekennzeichnet und nicht einzeln vorgelegt. Zusätzlich endet der Zugriff nach Ausschalten oder Entfernen; nur Klick oder Kürzel öffnet ihn wieder.
verified: neue Unit-Tests → vorher 64 failed / 11 passed, nachher grün; `npm test` → 2913 passed; `npm run smoke:ext` → 192/192.
unverified: Verhalten in offenen Tabs nach einem Extension-Update; echter Toolbar-Klick (nur der registrierte Handler wurde ausgelöst).
- [x] Spec APPROVED - [x] Test (fail) - [x] implementieren - [x] Test (pass) - [x] live - [ ] commit

### Task task-1: CLI- und Hub-Hilfe
**Files:** `src/cli/bin.ts`, `server/hub.ts`, `tests/unit/cli-headless.test.ts`, `tests/unit/hub-help.test.ts`
**Verification:** `npm test && npm run build`; `node dist/cli.js --help` nennt `token`, `demo`; `node dist/server.js --help` nennt die drei Flags in der Synopsis und beide env-Variablen.
- [ ] Test (fail) - [ ] implementieren - [ ] Test (pass) - [ ] Hilfe ausführen - [ ] commit

### Task task-2: Version-Bump-Gate
**Files:** `scripts/lib/version-bump.mjs`, `tests/unit/version-bump.test.ts`
**Inhalt:** `extension/icons/` (ohne `.svg`), `extension/review.html`. Offen und im PR zu entscheiden: `extension/build.mjs`, `scripts/build.mjs`, `Dockerfile`, `docker/` beeinflussen den Output und sind nicht gedeckt.
**Verification:** `npm test`; `npm run check-version-bump`.
- [ ] Test (fail) - [ ] implementieren - [ ] Test (pass) - [ ] commit

### Task task-3: viewer-launcher-E2E locale-fest
**Files:** `tests/e2e/viewer-launcher.e2e.mjs`
**Inhalt:** Browser mit `--accept-lang` starten; `--lang` ist wirkungslos (gemessen).
**Verification:** `LANG=de_DE.UTF-8 BP_REQUIRE_BROWSER=1 npm run smoke:viewer-launcher` und mit `en_US.UTF-8` → PASS.
- [ ] implementieren - [ ] beide Locales - [ ] commit

### Task task-4: Toolbar-Klick stellt Overlay wieder her
**Files:** `extension/src/mount.ts`, `tests/unit/extension-mount-execution.test.ts`, `extension/smoke.mjs`, Versionsdateien, `CHANGELOG.md`
**Inhalt:** drei Fälle: (a) `enabled="false"` → `true`; (b) `__bluepencilMounted === true`, aber Element fehlt (SPA ersetzt `body`) → neu mounten; (c) Chrome-Level `off` gemäss E8.
**Verification:** `npm run smoke:ext` enthält je einen Fall; danach Leiste sichtbar, Notizen unverändert, genau ein `<bluepencil-notes>`; `npm run size` grün.
- [ ] Test (fail) - [ ] implementieren (Funktion bleibt selbst-enthalten) - [ ] Test (pass) - [ ] live - [ ] commit

### Task task-15: Widerruf und Revocation-Datei
**Files:** `server/admin*.ts`, `server/hub.ts`, Tests, `README.md`
**Inhalt:** (a) nach Neustart darf die Registry kein "revoked" anzeigen, das nicht durchgesetzt wird (durchsetzen oder als "nicht durchgesetzt" kennzeichnen; Entscheidung im PR); (b) fehlende `--revoked-tokens`-Datei beim Start behandeln (anlegen), eine unlesbare oder defekte Datei bleibt fail-closed.
**Verification:** mint → revoke → Neustart → Antwort und Anzeige stimmen überein; Hub startet mit nicht vorhandener Datei; defekte Datei → Start schlägt fehl.
**Ergebnis:** (a) durchgesetzt statt nur gekennzeichnet: der Hub übernimmt beim Start die Widerrufe aus `devices.json`; "revoked" wird nur noch angezeigt, wenn das Token abgelehnt wird. Mit `bluepencil token` erzeugte Tokens stehen dort nicht, ihr Widerruf braucht `--revoked-tokens` (Antwort: "live only"). Mit `--token-key` und unlesbarer `devices.json` startet der Hub nicht. (b) Eine fehlende Datei wird leer angelegt und auf stderr gemeldet; unlesbar, defekt, leer (0 Byte) oder nicht anlegbar bleibt ein Startfehler.
verified: `tests/unit/hub-revocation-restart.test.ts` → vorher 6 von 10 rot, nachher grün; laufender Hub, Widerruf und Neustart → vorher GET/POST/MCP 200 bei Anzeige "revoked", nachher 401; README-Beispiel wörtlich im leeren Verzeichnis → Start, Token 200.
- [x] Test (fail) - [x] implementieren - [x] Test (pass) - [x] live - [ ] commit

### Task task-16: Viewer-Proxy Herkunft
**Files:** Viewer-Server, Tests, ggf. `docs/REQUIREMENTS.md`
**Inhalt:** Step 1 prüft, ob das Verhalten spezifiziert ist; sonst Ziel-URL als Herkunft/Route der Notiz führen. Umgang mit Bestandsnotizen im PR festhalten.
**Verification:** zwei Ziel-Pfade über `/view` → zwei getrennte Herkünfte, Marker nur auf der richtigen Seite.
**Ergebnis:** Das alte Verhalten war nicht spezifiziert und widersprach FR-2.2. Der Viewer nennt der eingefügten Schicht die Ziel-URL (nach Redirects, ohne Query) in einem Header; die Notiz-Routen des Viewers speichern sie als Herkunft und Route und listen nur die Notizen dieser Seite. Neu: FR-6.33.
**Bestandsnotizen:** bleiben unverändert, die Zielseite wurde nie gespeichert. Sie sind im Hub, in der Admin-Seite und über MCP sichtbar, auf proxierten Seiten nicht mehr.
**Restrisiko:** Der Header ist keine Berechtigung. JavaScript der Zielseite kann ihn fälschen und mit der Viewer-Sitzung weiterhin alle Notizen lesen, ändern und löschen (dokumentiert in VIEWER.md und der Relay-Spec).
verified: `tests/unit/viewer-target.test.ts` → vorher 10 von 13 rot, nachher grün; laufender Hub mit Browser, zwei Sites und zwei Pfade → vorher alle Notizen auf jeder Seite, nachher je Seite nur die eigene, Redirect auf das Endziel.
- [x] Spezifikation prüfen - [x] Test (fail) - [x] implementieren - [x] Test (pass) - [x] live - [ ] commit

### Task task-17: Tastenkürzel
**Files:** `extension/src/options.ts`, `extension/options.html`, `docs/EXTENSION.md`
**Inhalt:** tatsächliches Kürzel aus `commands.getAll()` anzeigen, bei leerem Wert auf `chrome://extensions/shortcuts` verweisen; RC-3 anpassen. Step 1: auf echtem Chrome (Windows/macOS/Linux) prüfen.
**Verification:** Optionsseite zeigt den realen Wert.
**Ergebnis:** Vorschlag ist jetzt `Alt+Shift+U`. Optionsseite zeigt die echte Belegung oder "nicht zugewiesen"; Doku und Store-Texte versprechen keine Taste. Keine neue Permission. Neu: FR-6.34. RC-3 angepasst. Step 1 nur unter Linux erledigt; für Windows/macOS ist die Chromium-Quelle der Beleg.
verified: `tests/unit/extension-shortcut.test.ts` → vorher 12 von 14 rot, nachher grün; Chrome for Testing 160 headed: 0.18.0 → leer, Update auf 0.18.1 → `Alt+Shift+U` zugewiesen, echter Tastendruck mountet, gelöschte und selbst gesetzte Belegung werden richtig angezeigt, eigene Belegung übersteht ein Neuladen.
unverified: Branded Chrome, Windows, macOS. Unter macOS war `Alt+Shift+B` nach der Quelle nicht reserviert; dort ändert sich die Taste mit dem Update voraussichtlich.
- [ ] manuell prüfen (Windows/macOS) - [x] Test (fail) - [x] implementieren - [x] Test (pass) - [x] live - [ ] commit

### Task task-5: README und Wege
**Files:** `README.md`, `docs/INTEGRATION.md`, `docs/EMBED.md` (Credential-Tabelle mit OIDC), `tests/unit/docs-truth.test.ts` falls nötig
**Inhalt:** drei Wege (E1), Hub + MCP mit 5-Minuten-Beispiel, Versionshistorie nach `CHANGELOG.md`. Pin bleibt auf dem neuesten existierenden Tag. `docs-truth.test.ts` verbietet "voice" in README, INTEGRATION, EMBED.
**Verification:** `npm test && npm run build && npm run build:ext && npm run smoke:webstore`; drei Wege höchstens 40 Zeilen nach dem Titel und vor jedem Statusblock; `wc -l README.md` höchstens 350; Hub-MCP-Beispiel wörtlich ausgeführt.
- [ ] Gliederung - [ ] Umbau - [ ] Tests - [ ] Beispiel ausführen - [ ] commit

### Task task-6: npm-Publish
**Files:** `.github/workflows/npm-publish.yml`, `.github/workflows/release.yml` (expliziter Dispatch; per `GITHUB_TOKEN` erzeugte Releases lösen keine Workflows aus), `package.json`, `docs/RELEASING.md`, `README.md`
**Inhalt:** das geprüfte Release-`.tgz` nach Digest-Prüfung veröffentlichen, kein zweiter Build; `id-token: write`, geschützte Environment, keine Prereleases unter `latest`. npm-Version für Trusted Publishing (laut Doku >= 11.5.1, ungeprüft) sicherstellen.
**Verification:** `npm run smoke:pack && npm run smoke:install && npm publish --dry-run`; nach Release `npm i <name>@<version>` in leerem Projekt, Import und `npx bluepencil --help`.
- [ ] Name/Konto (Scope-Besitz erst beim Publish belegbar) - [x] Workflow (in `release.yml`, nie in CI gelaufen) - [x] Dry-Run - [ ] Veröffentlichung nur nach ausdrücklicher Freigabe - [ ] commit

### Task task-7: Spec Navigation
**Files:** `docs/specs/extension-navigation-persistence.md`
**Stand Spike:** Grant-Frage mit **ja** beantwortet (V4, Chrome for Testing 160, Linux). Offen: Branded Chrome, Windows, macOS.
**Spec-Inhalt 3a:**
- `tabs.onUpdated` injiziert erneut in Tabs, die der Nutzer aktiviert hat; Tab-ID und Origin in `chrome.storage.session`.
- Vor jeder Injection exakter Origin-Vergleich inklusive Port; Injection an das Dokument binden.
- Eintrag beim ersten Origin-Wechsel löschen, auch wenn für die neue Origin ein Host-Grant (Hub) besteht; Rückkehr reaktiviert nicht (der `activeTab`-Grant endet ebenfalls).
- Sichtbarer Ausschalter; "aus" (auch Seiten-Nachricht und Chrome-Level `off`) wird als Zustand gespeichert. Der Prototyp brachte ein deaktiviertes Overlay nach Navigation wieder aktiv zurück.
- Ende bei Tab-Schluss. Keine neue Permission. Store-Texte, Privacy-Angaben, `sw.ts`-Kommentare, `scripts/webstore-compliance.mjs` und Anforderung anpassen.
- Threat Model: im Hub-Modus öffnet 3a den Relay auf jeder Folgeseite.
**Verification:** Kopf `Status: APPROVED`.
- [ ] Spec - [ ] Review - [ ] Freigabe - [ ] commit

### Task task-8: 3a Re-Injection gleiche Origin
**Files:** `extension/src/reinject.ts`, `tests/unit/extension-reinject.test.ts`, `extension/src/sw.ts`, `extension/smoke.mjs`, `tests/unit/extension-docs.test.ts`, `docs/EXTENSION.md`, `docs/WEBSTORE.md`, `docs/PRIVACY.md`, `docs/REQUIREMENTS.md`, `spec/` (generiert), `scripts/webstore-compliance.mjs`, Versionsdateien, `CHANGELOG.md`
**Verification:**
- `npm test && npm run smoke:ext && npm run smoke:webstore && npm run size` grün. `smoke:ext` lädt `dist-test` mit `host_permissions` und belegt nur die Logik, **nie** den `activeTab`-Pfad.
- Fälle: Ausschalten, Tab-Schluss, Worker-Neustart, A→B→A, Redirect auf fremde Origin, anderer Port, Hub-Origin mit Grant; genau ein Element.
- Pflicht: Lauf mit Produktions-Build `extension/dist` auf echtem Profil, als RC-Punkt in `docs/RELEASING.md`.
- [ ] Test (fail) - [ ] implementieren - [ ] Test (pass) - [ ] Echtprofil - [ ] commit

### Task task-9: 3b pro Site merken (nur E3 = ja)
**Files:** `extension/src/sw.ts`, `reinject.ts`, `options.ts`, `extension/options.html`, Tests, Doku, Versionsdateien
**Verification:** `npm test && npm run smoke:ext && npm run smoke:webstore`; ohne Opt-in kein Auto-Mount (auch nicht auf der Hub-Origin); Widerruf wirkt; Permission-Dialog auf echtem Profil.
- [ ] Test (fail) - [ ] implementieren - [ ] Test (pass) - [ ] Dialog prüfen - [ ] commit

### Task task-11: Testtiefe Zeilen 7 und 8
**Files:** `tests/e2e/viewer-proxy.e2e.mjs`, `scripts/admin-smoke.mjs`, `scripts/components-e2e.mjs`, `docs/E2E-COVERAGE.md`, `package.json`
**Verification:** `npm run smoke:components -- --list` Exit 0 mit IDs `viewer-proxy`, `admin`; beide PASS (Herkunft aus task-16, Widerruf nach Neustart aus task-15).
- [ ] Test (fail) - [ ] anbinden - [ ] Test (pass) - [ ] commit

### Task task-10: Testtiefe Zeilen 3 und 4
**Files:** `scripts/bookmarklet-smoke.mjs`, `extension/smoke.mjs`, `docs/E2E-COVERAGE.md`
**Inhalt:** externer Loader, Notiz nach Reload, JSON-Export, Opaque-Origin-Badge, CSP-Fälle aus V13 (mindestens `connect-src`: Layer mountet, Notiz erreicht den Hub nicht; das Verhalten in der Bookmarklet-Doku nennen).
**Verification:** `BP_REQUIRE_BROWSER=1 npm run smoke:components -- --only=bookmarklet,ext` PASS ohne SKIP.
- [ ] Ist-Abdeckung - [ ] implementieren - [ ] Test (pass) - [ ] commit

### Task task-12: Entscheidungsvorlage optionale Flächen
**Files:** `docs/concepts/optional-surfaces-decision.md`
**Inhalt:** zuerst die eigene Nutzung beim Nutzer erfragen; je Fläche Zeilen, Tests, Commits, Defekte, Optionen.
**Verification:** E5 entscheidbar.
- [ ] Nutzung erfragen - [ ] Zahlen - [ ] Vorlage - [ ] Entscheidung - [ ] commit

## Verifikationsstand (2026-12-23)

Umgebung: Chrome for Testing 160.0.8195.19, headed unter Xvfb, Linux; Extension 0.17.7 (`07ea4fe`), Produktions-Manifest ohne `host_permissions`, Grant durch echte X11-Klicks auf das Toolbar-Icon; Node 22.22.1. Navigationen und SPA-Events per CDP ausgelöst; Options-Felder per Skript gefüllt, Speichern und Permission-Dialog echt geklickt. Skripte: `.tmp/verify-browser/s/`, `.tmp/verify-cli/repo/hand.mjs`.

| V | Behauptung | Ergebnis |
|---|---|---|
| V1 | Overlay weg bei Same-Origin-Laden und Reload | **verified** |
| V2 | Overlay bleibt bei pushState, replaceState, hash, popstate, Re-Render der App-Wurzel | **verified** |
| V3 | Overlay bleibt bei SPA-Routing generell | **refuted**: `body`-Ersatz entfernt es, Klick wirkungslos |
| V4 | `activeTab`-Grant überlebt Same-Origin-Navigation, `onUpdated` + `executeScript` ohne neue Permission | **verified** (auch Reload, history.back, 302, Worker-Stopp); Origin-Wechsel beendet ihn dauerhaft |
| V5 | K9: Klick stellt deaktiviertes Overlay nicht her | **verified** |
| V6 | K10, K11, K12 | **verified** |
| V7 | K5: kein npm-Paket, Git-Tag-Installation geht | **verified** |
| V8 | README-Pin `#v0.17.4` veraltet | **refuted** |
| V9 | K1, K3, K4, K6, K7 (Zahlen/Positionen) | **verified** (Viewer-Tests 9.315 statt ca. 8.000) |
| V10 | Budgets 45 / 48 kB | **refuted**: 45,9 / 49,1 kB, 98,8 % / 99,7 % belegt |
| V11 | K13 Relay-Exposition inkl. Löschen und MCP | **verified** an 0.17.7, auch Reply in fremden Thread (200); Credential auf keinem Weg erlangt. **Geschlossen in 0.18.0** (task-13/14) |
| V12 | K8 Zeilen 3, 7, 8 funktionieren | **verified** mit K14, K15 (beide behoben in 0.18.1); `bookmarklet`/`ext`-Suiten 2 pass |
| V13 | Bookmarklet unter CSP | **verified**: blockiert bei `script-src 'self'`, `default-src 'self'`, Trusted Types; läuft mit erlaubtem Loader-Host und nonce + `strict-dynamic`; `connect-src 'self'` lässt das Hub-Bookmarklet mounten, Notiz erreicht den Hub nicht |
| V14 | `Alt+Shift+B` funktioniert | **refuted**: Chrome reserviert die Kombination unter Windows und Linux (Quelle, Linux live). **Ersetzt in 0.18.1** |
| V15 | npm-Name `bluepencil` frei | **unverified**: `npm view` 404 für beide Namen, `blue-pencil` existiert |
| V16 | Plan-Verifikationsbefehle lauffähig | **verified**; `npm run verify` RC 1 (nur `viewer-launcher`), `smoke:oidc` separat 9/9, `smoke:webstore` 47/47 |

### Nicht verifiziert

- Branded Chrome, Windows, macOS; öffentliche HTTPS-Seite gegen lokalen Hub (Mixed Content, Local-Network-Prompt).
- Docker-Suite; Bookmarklet-Klick aus der Lesezeichenleiste (Viewer-Variante per `Runtime.evaluate`).
- Trusted-Publishing-Voraussetzungen (nur Doku gelesen); Besitz des Scopes `@popoboxxo`.
- Store-Review-Dauer und Einreichungsstatus; tatsächliche Nutzung von Viewer, Federation, OIDC.

### Manuelle Prüfung (3a auf echtem Chrome)

1. `chrome://extensions`, Entwicklermodus, "Entpackte Erweiterung laden": `/home/hermes/repos/bluepencil/.tmp/verify-browser/spike-activetab`; Service-Worker-Konsole öffnen.
2. http(s)-Seite öffnen, Spike-Icon klicken → Badge `SPIKE INJECTED <url>`, Konsole `"inject":"OK"`.
3. Same-Origin-Link, dann Reload → Badge jedes Mal wieder.
4. Fremde Origin → kein Badge, `"inject":"REFUSED"`.
5. Zurück zur ersten Origin ohne Klick → weiterhin `REFUSED`.

## Live-Verifikation je Task

Jede Task notiert nach dem Lauf `verified: <befehl> → <ergebnis>`; "grün angenommen" ist kein Beleg.

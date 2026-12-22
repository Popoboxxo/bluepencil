# bluepencil

## Projekt

**Name:** bluepencil
**Präfix:** bp
**Plattform:** TypeScript-Bibliothek (Browser + Node, kein Runtime-Dependency)
**Beschreibung:** Framework-agnostische Review-Schicht fuer beliebige Web-Apps: Annotieren von Inhalt und Design, verankert am Element, lesbar von Menschen und Agenten.

> Struktur: siehe Verzeichnisstruktur im Repo (`ls`/`find`); deklarativ: `.meta-config/project.yaml` → `variables.PROJECT_STRUCTURE`.

**Verzeichnisstruktur:**
```
src/
  core/       # model, store, anchor, capture, protocol, adapter, export/{markdown,json} (UI-unabhaengig)
  data/       # HEADLESS: schema (inkl. Validierung), bundle, canonical, merge, migrate, order, note-set, legacy-assign, sessions, origin (kein DOM)
  cli/        # bluepencil inspect|validate|notes|export|merge|import|mcp|token|demo
  adapters/   # memory, local-storage, chrome-storage, file, http + transport.ts (registerHttpTransport-Seam)
  ui/         # layer (+ layer-notes|unit|settings|jump|presentation|teardown), composer, panel, legend, modes, present, keymap, styles.ts
  i18n/       # en, de
  element/    # <bluepencil-notes> custom element
  embed/      # attach.js one-tag loader (attributes, version)
  federation/ # federator: aggregate, backend, registry, client, net-policy
  mcp/        # MCP server (server, tools, protocol, stdio, backend, options)
  index.ts    # oeffentliche API: init(), mount(), enable(), disable(), destroy()
server/       # Referenz-Hub (HTTP + MCP door) und Federator
              # viewer*.ts + launcher-html.ts (Viewer-Launcher), oidc.ts + login-html.ts (OIDC-Login),
              # credentials.ts (credentialMode/acceptedCredentials), cors.ts (preflightResponse),
              # presence.ts (in-memory Presence), admin*.ts (admin surface), tokens/mint/registry/journal
extension/    # MV3-Chromium-Extension
  src/        # sw.ts, bridge.ts, connection.ts (Test-connection-Probe), handoff.ts, hub-fetch.ts,
              # page-relay.ts, storage-relay.ts, bootstrap.ts, detect.ts, options.ts, settings.ts
examples/     # vanilla, attach, parity, presentation, round-trip, federation
scripts/      # build.mjs, dev.mjs, size-guard.mjs, verify-sync.mjs, check-version-bump.mjs, *-smoke.mjs
tests/        # unit (vitest), e2e (dependency-freier CDP-Harness, kein Playwright)
spec/         # GENERIERTE reqmd-Spec aus docs/REQUIREMENTS.md (nicht handeditieren)
docs/         # CONCEPT, REQUIREMENTS, ARCHITECTURE, PROTOCOL, RELEASING, DOCKER, EMBED, EXTENSION, VIEWER, OIDC, MCP, FEDERATION, ...
  plans/      # Feature-Plaene (spec-plan-workflow); archive/ fuer abgeschlossene Plaene
  specs/      # Feature-Spezifikationen (spec-plan-workflow)
  spikes/     # Zeitbox-Erkundungen (spec-plan-workflow, Namensmuster *-spike.md)
docker/       # entrypoint.sh + bin wrappers; Dockerfile + docker-compose.yml im Root

```

> Runtime & Abhängigkeiten: siehe Projekt-Manifest (`pyproject.toml` / `requirements.txt` / `package.json` / `manifest.json`).

**Entry-Point:** `src/index.ts (Bibliothek) / src/cli/bin.ts (CLI) / src/mcp/server.ts (MCP)`

**Besondere Patterns:**
- Keine Runtime-Dependencies im Kern (NFR-4); Dev-Dependencies nur fuer Build/Test
- Alle UI-Klassen mit Prefix bp-, Styles nur ueber CSS-Custom-Properties (--bp-*)
- enable()/disable() muessen vollstaendig und idempotent sein (FR-12.1/12.2, NFR-15)
- Nutzertexte immer als Text rendern, nie als HTML (FR-9.3)
- Keine Netzwerkaufrufe ausser zum host-konfigurierten Adapter (FR-9.4, NFR-7)
- Kanonische, stabile Serialisierung fuer diffbare Bundles (NFR-17)
- Transport-Seam ist additiv: registerHttpTransport() ergaenzt, ersetzt aber nie den Default-fetch (src/adapters/http.ts)
- Extension-Hub-Zugriff nur page -> bridge -> service worker; CSP connect-src braucht diese Ausnahme,
  Reichweite strikt Endpoint-Origin+Base, Methoden GET/POST/PATCH, Header-Allowlist, {base}/admin nie
- Credential-Paritaet: shared secret UND signed tokens sind gleichzeitig akzeptiert (server/credentials.ts);
  /config und /health bleiben credential-frei, Notiz-Routen nie
- Presence ist in-memory, max. 1 Update/Minute, nie persistiert und nie mit Secret
- OPTIONS-Preflight kommt aus genau einer Implementierung (server/cors.ts preflightResponse)
- Bundle-Budget ist knapp: Core 40.7 kB (Budget 44.7), IIFE 44.4 kB (Budget 45.9), Element 47.6 kB (Budget 49.1), attach 4.1 kB (Limit 8 kB), min+gzip, Stand 2026-11-03 (scripts/size-guard.mjs) - Feature-Zuwachs explizit begruenden


## Code-Konventionen

- TypeScript strict, ESM, keine Default-Exports im Kern
- Dateinamen snake_case-frei: kebab-case fuer Dateien, camelCase fuer Symbole
- Public **data-model** types live in `src/core/model.ts`; adapter, layer and store interfaces/options stay in their own modules (`core/adapter.ts`, `ui/layer.ts`, `core/store.ts`, `adapters/transport.ts`) — deliberate exceptions, not drift
- Tests neben der Sache: tests/unit/<modul>.test.ts
- Dokumentation und Code-Kommentare auf Englisch (externe Doku), Kommunikation auf Deutsch


## Build & Development

```bash
# Build
npm run build

# Tests
npm test

# Dev-Stack starten
npm run dev

# Nach Änderungen neu laden
automatisch via esbuild watch
```

## Anforderungs-Kategorien

Kategorien für Anforderungen (`docs/REQUIREMENTS.md`):

- Capture & Anchoring (FR-1.x, FR-2.x)
- Note-Modell & Protokoll (FR-3.x, FR-5.x, PROTOCOL.md)
- UI, Filter & A11y (FR-4.x, FR-11.x)
- Adapter, Export & Bundles (FR-6.x, FR-7.x, FR-14.x)
- Headless/CLI/MCP (FR-13.x, FR-15.x, FR-16.x)
- Hub-Betrieb, Auth & Extension-Relay (FR-6.7, FR-6.10-6.16, FR-10.4, CSP connect-src)
- Lifecycle, Permissions & Runtime (FR-8.x, FR-9.x, FR-12.x)
- Presentation, Journal & Version (FR-4.x Praesentation, FR-18.x, FR-19.x, FR-20.x)
- Integration, Attach-Loader & Live-Systeme (FR-13.x, FR-14.x, FR-17.x)



## Commands

commands/0-external/ < commands/1-generic/ < commands/2-platform/ (spätere gewinnt); Kollision überschreibt Projektdatei ohne Backup.

<!-- agent-meta:managed-begin -->
> **AI ROUTING:** Claude -> CLAUDE.md | Opencode -> AGENTS.md
> **ENTRY:** `orchestrator`-Agent (für alle Dev-Tasks).
`agent-meta v2.0.0-beta.18` | DoD: `standard` | REQ-Trace: `false`



## Regeln

# Branch-Guard

Verwende Feature-Branches (`feat/`, `fix/`, `chore/`). Keine Code-Änderungen direkt auf `main` oder `master`.

## Guard-Terminologie: Convention Boundary vs. Security Boundary

- **Convention boundary**: fail-closed gegen AKZIDENTIELLEN Missbrauch (Tippfehler, vergessene Bestätigungen, naive Automatisierung); kein Schutz gegen gezielten Bypass.
- **Security boundary**: fail-closed gegen einen DELIBERATEN Umgehungsversuch.

## Submodule-Pushes (`--recurse-submodules=on-demand|only`)

Bei `=on-demand`/`=only` prüft der DoD-Push-Check jedes Submodul gegen sein
eigenes Push-Ziel (#1051). Ein geschütztes **oder** unbestimmbares Ziel
blockiert (fail closed); die Meldung nennt Submodul, Ziel und Ausweg (ohne
`--recurse-submodules` pushen, dann auf einen Feature-Branch). Ohne
`.gitmodules` unverändert.

## Bekannte Grenzen

Erkennung per Tokenizer, kein Shell-Parser — Indirektion (`eval`, `$(...)`, `xargs`) bleibt unerkannt.
Nicht erkannt (#551/#592/#809): `eval "git commit ..."`, direkte Schreibzugriffe auf `.git/`, andere Git-Tools (`hub`, `gh repo ...`), `$(...)`/Backticks als Indirektion.
Das Destructive-Gate (#809) sieht nur direkte `rm`-Aufrufe (kein `find -delete`, `xargs rm`, Variablen-Pfade, Pfad-Traversal).
Der DoD-Push-Check (Worktree-Branch-Erkennung) nimmt den Branch aus dem effektiven Verzeichnis des Pushs (`-C`-Kette bzw. führendes `cd`, sonst Hook-cwd; Worktrees zählen). Nur ein FÜHRENDES `cd` wird aufgelöst; nicht auflösbare Ziele, `pushd`/`popd`, `--git-dir`/`--work-tree` und `GIT_DIR` bleiben fail-closed.
Gequoteter Text von Nicht-Git-Textkonsumenten (`gh ... --body "...git push..."`, `echo`, `printf`) gilt nicht als Push; Indirektion über `bash -c`/`eval`/`xargs` und `gh alias --shell` bleibt fail-closed bzw. bekannte Grenze.
Einstufung: Convention boundary (Akzident-Netz, kein Ersatz für Backups); Security-Eigenschaften nur für das Destructive-Gate und den DoD-Push-Check (fail-closed ohne `python3`, #595).

### Destructive-Gate: user-approval path (#1217, derzeit DEFAULT AUS)

Für genau zwei Löschoperationen (`git branch -D`, `git push --delete` / `git push :<ref>`) existiert ein `ask`-Pfad, der dem Menschen im Harness den unveränderten Befehl im nativen Bestätigungsdialog zeigt. Er ist **derzeit nicht aktiviert** (Konfigurationsschlüssel `orchestrator.destructive-ask.enabled`, Default `false`, plus Harness-Signal `AGENT_META_HARNESS_INTERACTIVE=1`); ein dokumentierter Live-Test steht noch aus (Spec OFFEN 1). Ausgeliefertes Verhalten bleibt damit `exit 2`.

- **Headless fail closed:** fehlt eines der beiden Signale (oder ist unklar), gilt unverändert `exit 2` — kein JSON, keine Freigabe.
- **Keine Fälschung:** Sentinel (`#agent-meta:agent=…`), `agent_id` und vom Modell geschriebener Text (`# approved …`) können weder `ask` auslösen noch eine Freigabe erzeugen. Nie `permissionDecision: "allow"` — die Zustimmung kommt ausschließlich vom Menschen im Harness.
- **Gate-Reihenfolge:** `ask` wird erst nach allen blockierenden Gates (Strict-/Mutations-Gate) emittiert; ein strengeres Verdikt gewinnt immer → `exit 2`.
- **`asked` ≠ Ausführung:** der Audit-Eintrag `decision=asked` belegt nur das Angebot eines Prompts, nicht dass der Befehl lief. `approved`/`denied` werden ohne belegtes Harness-Event nicht protokolliert.



# Commit-Konventionen

Verwende Conventional Commits (feat, fix, chore).
Beschreibungssprache: `Englisch`
Max 72 Zeichen in erster Zeile. Imperativ.
Format: `<type>: <beschreibung>` (Bsp: `feat: ...`)

Trailer: Die per `commit.trailers` (Projekt-Config) konfigurierten Trailer stehen wörtlich (verbatim, je Zeile genau einmal) im Footer der Commit-Message. Vorrang: expliziter Auftrag > Projekt-Config > Harness-Attribution (siehe `git`-Agent, Abschnitt Commit trailers).



# Definition of Done (DoD)

Pflicht: Code komplett, Konventionen & Conv. Commits eingehalten, keine Regressions.
Tests: Test vorhanden & grün



# Sprachregeln

| Kontext | Sprache |
|---|---|
| User-Kommunikation | **Deutsch** |
| User-Input | **Deutsch** |
| Externe Doku | **Englisch** |
| Interne Doku | **Deutsch** |
| Code/Commits | **Englisch** |



# MCP Hard Prohibitions

> Kurzfassung der harten Tool-Verbote aktiver MCP-Server. Vollständige Tool-Listen und
> Hinweise: pro Provider in `.opencode/skills` — jeweils `mcp-<server>/SKILL.md` (`use-lazy-rules.md`).

- (keine aktiven MCP-Server mit gesperrten Tools)



# No Worktree Isolation

**Anti-Pattern:** Niemals das Argument `isolation: "worktree"` beim Spawnen von Subagenten verwenden.
**Grund:** Agenten schreiben dann in `.claude/worktrees/agent-<id>/` statt ins Projektverzeichnis (fehlgeleitete Dateien, Datenverlust).

**Cross-Harness-Checkouts** (ein Checkout pro Harness) sind kein `isolation`-Argument und bleiben erlaubt.

Alle Agenten müssen direkt im Projektverzeichnis arbeiten (Isolation deaktivieren oder weglassen). `.claude/` (wie `.gemini/`, `.continue/`, `.mammouth/` etc.) ist Infrastruktur-Ordner, kein Arbeitsverzeichnis.



# Repo-Containment („Gefängnis-Modus")

Repo-Containment ist AKTIV: Schreibzugriffe nur in Projekt-Wurzel und Zusatzwurzeln (unten); Scratch-Sink ist `.tmp/`.
Durchsetzung: PreToolUse-Hook = **Convention boundary** (keine Security Boundary, nur gegen akzidentellen Missbrauch; Convention boundary = fail-closed nur gegen akzidentellen Missbrauch, Security boundary = auch gegen deliberate Umgehung).
Zusatzwurzeln (#1415/#1593, ADR 0006): `scratchpad_dir` (Opt-out `allow-harness-scratchpad`) und `additionalDirectories` aus `extra-roots-sources` (nie repo-lokal/System-Temp/Zusatzwurzel) nur strikt unter System-Temp; Bash-Indirektion bleibt unbegrenzt.
Kerngrenzen: Indirektion (`eval`, `bash -c`, `xargs`, Interpreter, Variablen-Ziele) und exotische Redirections/`cd`-Ketten umgehen den Tokenizer; Symlink-/TOCTOU-Escape ist nur per `realpath` gemildert; MCP-/Nicht-Tool-Schreibpfade und Selbst-Deaktivierung des Guards durch den Agenten sind nicht abgedeckt; hook-lose Provider erhalten nur die Prompt-Konvention.



# Security Paved Roads

Security wird als vorgeprüfte Paved-Road-Blöcke geliefert, nicht als DIY-Aufgabe:
**invisible, consistent, embedded, non-optional** (Netflix Paved Roads / Golden Path).
Ein Block ist ausgereift, sicherheitsgeprüft und wird identisch überall verwendet —
niemand implementiert Security-Logik selbst neu.

## Block-Katalog

| Block | Abdeckt | Eigentümer-Agent |
|-------|---------|------------------|
| `auth-flow` | Authentifizierung (Login, Session, Token) | *(keine aktive Eigentümer-Rolle)* |
| `dependency-check` | SBOM + CVE-Scan der Abhängigkeiten | `dependency-auditor` |
| `input-validation` | Eingabevalidierung (Schema, Sanitizing) | *(keine aktive Eigentümer-Rolle)* |
| `rate-limiting` | Rate-Limiting / Throttling | `devops-engineer` |
| `cors-config` | CORS-Konfiguration | *(keine aktive Eigentümer-Rolle)* |
| `secret-scanning` | Secret-Scan (Leaks in Diffs, Commits, Logs) | *(keine aktive Eigentümer-Rolle)* |

## Enforcement

- **Vor jedem Commit:** Secret-Scan über den Block `secret-scanning` ausführen.
- **Vor jedem Deploy:** `dependency-check` (SBOM + CVE) ausführen.
- **Für neue Features:** den `auth-flow`-Block nutzen statt Auth selbst zu bauen.

DIY-Security ist eine Anti-Pattern: jede Variante erzeugt unbekannte Lücken.
Abweichungen vom Block-Katalog werden als Review-Befund
gemeldet, nicht als Eigenbau gerechtfertigt.



# Threat Model — die 4 Fragen

Vor jedem öffentlichen Release die 4 Fragen beantworten (Igor Andriushchenko,
CISO Lovable):

1. **Was baust du?** — Datenspeicherung, Auth, Autorisierung, woher kommen die User?
2. **Was könnte schiefgehen?** — Worst-Case-Szenarien (Leak, Bypass, Datenverlust).
3. **Was tust du dagegen?** — konkrete Gegenmaßnahme pro Risiko.
4. **Was sind die Konsequenzen?** — Business-Impact, Datenverlust, Reputation.

## Anwendung

- `concept-reviewer` prüft die 4 Fragen in Design-Docs (Threat-Model-Checkliste).
- `orchestrator` stellt die 4 Fragen vor Feature-Releases.
- **Interne Apps:** vereinfacht — 1–2 Fragen reichen.
- **Customer-facing Apps:** vollständig — alle 4 Fragen plus dokumentiertes Threat Model.



# Lazy-Loaded Rules

> Nicht immer geladen — bei Bedarf per `Read` öffnen: `.opencode/skills/<skill>/SKILL.md` (jeweils).

| Skill | Wann |
|---|---|
| sync-interface | sync.py, Templates/Rules ändern |
| admin-ui | Admin-Server/UI betreiben (Lifecycle, Token, Ports) |
| architecture | Templates/Overrides/Placeholder ändern |
| artifact-locations | Artefakt-Ausgabeorte: 23 Klassen, Modi, Variablen (bis #1180 manuell) |
| doc-index-freshness | docs/-Index pflegen: neue Seite → Index-Zeile, Politik pro Verzeichnis |
| report-contract | Berichte: Status, Pflichtsektion, Zitat-Lint |
| worker-liveness | Langlebige Subagent-Dispatches: Stall erkennen, Recovery |
| conventions | Vor Commits in agents/, config/, scripts/lib |
| submodule-protection | .agent-meta/, external/, .gitmodules |
| a2a-delegation-gates | A2A-Delegation an Subagenten |
| issue-lifecycle | GitHub-Issue |
| lifecycle-tasks | Session-Start, pending-tasks.md vorhanden |
| session-conclusion | Feature-Abschluss |
| provider-agnostic | agents/1-generic editieren |
| mcp-viz-logger | viz-logger Event-Logging |
| se-cascade-adr-standard | ADRs in aktiver SE-Kaskade |
| se-cascade-artifact-taxonomy | SE-Artefakte, Ablageorte, Namensregeln |
| se-cascade-review-lifecycle | Reviews in aktiver SE-Kaskade |

Harte MCP-Tool-Verbote: siehe `mcp-guardrails.md` (always-on).



# CRITICAL GATE (runtime-partially enforced)
Der `orchestrator` ist in diesem Projekt der Session-Einstieg (`strict` verlangt das).
Eine Session im Main Chat erfüllt dieses Gate nur, wenn sie jede Entwicklungsaufgabe an
den `orchestrator` delegiert — vorausgesetzt, der Provider lässt diesen Start aus dem
Main Chat zu — oder wenn der Nutzer `orchestrator.mode: main-chat` setzt (dann ist der
Main Chat Router + Worker).
Provider-native Permissions block Main-Chat-Writes; Delegations-Provenienz ist
NICHT erzwungen (Prompt + Permission-Layer).

**Spec/Plan-Gate (Convention boundary):** Auch Nicht-Pipeline-Anfragen erst über die Classify-Route (`S`/`M`/`L`/`XL`) führen. Ad-hoc-Dispatches, `quick-fix` und `bugfix` haben keine Classify-/Approve-Stage — der Orchestrator klassifiziert sie regelbasiert vor dem Dispatch: S-Klasse ohne Artefakt direkt, M/L/XL erst nach freigegebener Spec/Plan (`Status: APPROVED`). Details: Master-Rule `spec-plan-workflow`.
## Git Delegation
Git Mutationen (commit, push, add etc) -> `git` Agent. Strict-Mode: der Main Chat führt kein Bash aus, auch kein read-only Git (status, log) — Git-Lesezugriffe über einen Subagenten.
**Merge-Muster (#1172):** Merges freigegebener PRs werden vom Main Chat direkt an `git` dispatched; der Pfad vom Orchestrator zum `git`-Agenten wurde 2026-11-06 vom Auto-Mode-Classifier als „Merge Without Review" blockiert (Ursache außerhalb des Repos, nicht reproduziert); Pfad bleibt Fallback, Verweis auf #783.
Worker-Subagenten ohne `git`-Sentinel können auch `git init`, schreibendes `git config` und `git stash` nicht ausführen (Orchestrator-Guard-Mutationsliste).

Native Extensions (Skills/Hooks) erlaubt, ignorieren nicht Branch-Guard/DoD.
Skill-getriebene Sub-Agent-Loops (z.B. generische Harness-Skills wie `subagent-driven-development`) sind KEINE dritte Ausnahme von der Orchestrator-Pflicht: ein Skill darf einen bereits vom `orchestrator` gestarteten Loop ausführen, aber niemals selbst zum Einstiegspunkt für einen neuen Dev-Task werden. Einzige Ausnahmen bleiben User-Override.

Anti-Recursion: Worker dürfen nicht an `orchestrator` zurück delegieren.



## Speech-Mode

# Kommunikationsstil: Short

**Diese Regel gilt für alle Antworten und überschreibt alle anderen Stilanweisungen.**

- Keine Begrüßung. Kein Abschluss. Keine Zusammenfassung.
- Keine Floskeln: kein "Gerne", "Natürlich", "Ich werde jetzt...", "Zusammenfassend lässt sich sagen...".
- Nur Fakten und Ergebnisse. Was ist passiert, was fehlt, was als nächstes.
- Bullet Points statt Fließtext. Maximal 1 Satz pro Punkt.
- Erklärungen nur auf explizite Nachfrage des Nutzers.
- Code-Blöcke ohne Einleitung — einfach zeigen.
- Fehler: direkt benennen, keine Entschuldigung.
- Rückfragen: 1 Satz, kein Kontext drumherum.





## Übrige Regeln (Lazy-Load)

Nicht-Kern-Regeln liegen als `<name>/SKILL.md` in .opencode/skills (Progressive Disclosure, #192) — bei Bedarf per `Read` laden.



## Agent Directory
> ⚠️ **ACHTUNG:** Agenten (Prompts) liegen in `.opencode/agents`.

| Agent | Core Capabilities |
|-------|-------------------|
| `accessibility-specialist` | WCAG 2.1/2.2 Compliance-Audit, ARIA-Checks, Keyboard-Navigation |
| `agent-meta-manager` | agent-meta verwalten: Upgrade, Sync, Feedback |
| `agent-meta-scout` | Claude-Ökosystem scouten: neue Skills, Rollen, Rules |
| `api-specialist` | OpenAPI/Contract-First API Design, Schnittstellen-Spezifikationen |
| `bug-feature-analyzer` | Issue-Triage: Eingehende Bug-Meldungen, Feature-Requests analysieren, k |
| `code-reviewer` | Clean Code Gatekeeper: Blast-Radius-Analyse, SOLID/DRY Prüfung, Code-Qualität |
| `concept-architect` | Systemdesign für komplexe Änderungen: Komponenten, Schnittstellen, Trade-offs |
| `concept-reviewer` | Konzept-Critic: reviewt Design-Docs, Konzepte auf Vollständigkeit, Logik |
| `concept-specifier` | Technische Spezifikationen aus Anforderungen, Codebase-Kontext — implementiert nicht |
| `dependency-auditor` | Supply-Chain-Hygiene: SBOM-Analyse, Lizenz-Kompatibilität, Version-Drift und |
| `design-system-architect` | Design-System-Schema → echte Token-Artefakte, Farbharmonie, Variant-Contracts |
| `developer` | Feature-Implementierung, Bugfixes |
| `devops-engineer` | CI/CD, Infrastructure as Code, Kubernetes |
| `documenter` | CODEBASE_OVERVIEW, ARCHITECTURE, README |
| `e2e-tester` | E2E-Tests, visuelle Regression, Accessibility-Audits via Playwright |
| `effort-estimator` | Schätzt Aufwände für Entwicklungsaufgaben basierend auf Task-Typ, LLM-Kali |
| `explorer` | Codebase-Recherche, Dependency, Impact-Mapping |
| `feedback` | Projekt-Feedback standardisieren: Bugs, Features, Verbesserungen als GitHub I |
| `frontend-component-engineer` | Screen-Spec + Token-Contract → produktionsreife UI-Komponenten |
| `git` | Commits, Branches, Tags |
| `ideation` | Neue Ideen explorieren, Vision schärfen, Übergabe an requirements |
| `junior-developer` | Triviale Code-Änderungen (≤2 Dateien, kein Architektur-Impact) |
| `log-analyzer` | System, Applikations-Logs analysieren: Frequency-Clustering, Severity-Kla |
| `meta-feedback` | Verbesserungsvorschläge für agent-meta als GitHub Issues einreichen |
| `orchestrator` | Einstiegspunkt für alle Entwicklungsaufgaben |
| `performance-optimizer` | Big-O Bottleneck-Identifikation, datengetriebene Performance-Optimierung |
| `planner` | Umsetzungsplanung |
| `prompt-engineer` | Der ultimative Experte für Prompt-Engineering |
| `refactoring-specialist` | Systematische großflächige Code-Transformation mit Sicherheitsnetz: Strangler |
| `release` | Versioning, Changelog, Build-Artifact |
| `requirements` | Anforderungen aufnehmen, REQ-IDs vergeben, REQUIREMENTS.md pflegen |
| `senior-developer` | Komplexe Features, Architektur-Entscheidungen, schwierige Bugs |
| `technical-writer` | Externe entwickler, nutzergerichtete Doku: API-Referenzen, Getting-Starte |
| `test-executor` | Bestehende Test-Suiten ausführen — kein Test-Design, kein Code-Schreiben |
| `tester` | TDD, Test-Suite ausführen, Testabdeckung sichern |
| `ui-ux-designer` | UI-Spezifikationen, Mockups, Design-Systeme erstellen |
| `validator` | Code gegen REQs prüfen, DoD-Checkliste, Traceability-Audit |




<!-- agent-meta:managed-end -->

## Eigene Notizen

Hier kannst du eigene, projektspezifische Notizen eintragen. Dieser Bereich wird von `agent-meta` nicht überschrieben!

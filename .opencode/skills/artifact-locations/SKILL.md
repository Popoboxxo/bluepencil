---
name: artifact-locations
description: "Use when deciding where any project artifact is written — 23-class output-location matrix, files/inline/off modes, naming and role output targets (issue #1186)."
---

# Artefakt-Ausgabeorte (artifact-locations)

> Lazy-Regel — bei Bedarf per `Read` öffnen: `.opencode/skills/artifact-locations/SKILL.md`.

Diese Regel ist die verbindliche Übersicht über die **23 Artefakt-Klassen** der
Matrix `artifact-locations` (Issue #1186). Die Matrix ist die einzige Wahrheits-
quelle für Ausgabeort, Modus, Naming und Git-Behandlung. Rollen schreiben
ausschließlich in die unten genannten Variablen — niemals in ein Pfad-Literal.
Konkrete, aufgelöste Werte liefert `python3 scripts/sync.py --status-artifacts --json`.

## Modus-Semantik

| Modus | Bedeutung |
|---|---|
| `files` | Ausgabe in das klassenbezogene Verzeichnis / die klassenbezogene Datei; das Ziel wird idempotent angelegt. |
| `inline` | Das Artefakt bleibt im Prompt / Chat — kein Datei-Ziel, kein Output-Datei-Versprechen. |
| `off` | Die Klasse ist deaktiviert; ein Schreibziel entfällt (bei Bedarf mit `fallback-parent` umleiten). |

## Klassen-Tabelle — 14 Nicht-SE + 9 SE

### Nicht-SE-Klassen (14)

| Klasse | Variable(n) | Zweck / kind |
|---|---|---|
| specs | `docs/specs` | Spezifikationen |
| plans | `docs/plans` | Implementierungspläne |
| concepts | `docs/concepts` | Konzepte |
| spikes | `docs/spikes` | Spikes |
| reviews | `docs/reviews` | Reviews (kind: code, concept, domain, copyedit, proofread, se) |
| audits | `docs/audits` | Audits (kind: security, dependency, a11y, lifecycle, prompt, ai-security) |
| analysis | `docs/analysis` | Analysen (kind: analysis, triage, perf, log, research, estimate, conclusion) |
| reports | `docs/reports` | Reports (kind: vv) |
| adr | `docs/adr` | Architecture Decision Records |
| traceability | `docs/traceability` | Traceability-Matrizen |
| runbooks | `docs/runbooks` | Runbooks |
| project-docs | `ARTIFACT_ARCHITECTURE_FILE`, `ARTIFACT_CODEBASE_OVERVIEW_FILE`, `ARTIFACT_REQUIREMENTS_FILE`, `ARTIFACT_ISSUE_LABELS_FILE` | Projekt-Dokumente (Datei-Set); konkrete Pfade via `--status-artifacts --json` |
| scratch | `.tmp` | Ephemere Zwischenstände (ignored) |
| state | `.meta-viz` | Ephemerer Zustand / Event-Log (ignored) |

### SE-Klassen (9)

Basis ist `SE` (Alias `SE_BASE_DIR`); `se-root` ist keine eigene
Klasse, sondern der Default der neun `path`-Felder.

| Klasse | Variable | Leaf-Muster |
|---|---|---|
| se-requirements | `SE` | L{level}_Requirements |
| se-architecture | `SE` | L{level}_Architecture |
| se-decomposition | `SE` | Architektur-Dekomposition |
| se-interfaces | `SE` | L{level}_Interfaces |
| se-implementation | `SE` | L{level}_Impl |
| se-testplan | `SE` | L{level}_TestPlan |
| se-validation | `SE` | L{level}_Validation |
| se-verification | `SE` | L{level}_Verification |
| se-decisions | `SE` | L{level}_Decisions |

SE-globale Reviews, Reports, ADR und Traceability sind keine eigenen Klassen,
sondern abgeleitete Projektionen von `SE`:
`SE/reviews`, `SE/reports`,
`SE/ADR`, `SE/traceability`.
`mode`, `git`, `naming`, `legacy[]` und `unmanaged[]` kommen ausschließlich aus
der Matrix — `unmanaged[]` ist keine Klasse.

## Rollen-Anleitung

- Niemals ein Pfad-Literal schreiben; immer die Variable der jeweiligen Klasse
  aus der Tabelle verwenden (`ARTIFACT_*_DIR` bzw. `ARTIFACT_*_FILE`).
- `mode: inline` ⇒ kein Output-Datei-Ziel erwähnen; `mode: off` ⇒ `fallback-parent`
  beachten; Roh-Evidenz verbleibt auf `.tmp` / `.tmp`.
- Naming folgt dem Token-Kanon der Matrix; Dateinamen erzeugt die Rolle, das
  Verzeichnis kommt aus der Variable.
- Legacy-Ablagen sind read-only und kein Default; der Default liegt unter
  `SE`.

# Routing-Details

Vollständige Routing-Regeln. Nur bei Bedarf lesen — der Always-on-Block im Orchestrator enthält die kompakte Zeilenform.

## accessibility-specialist

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | accessibility, a11y, WCAG, ARIA, screen reader, keyboard navigation, color contrast, focus management |
| examples | Audite die Komponente auf WCAG-Konformität. |
| output_contract | a11y-audit-v1 |
| input_contracts | component-build-v1 |

## agent-meta-manager

| Feld | Wert |
|------|------|
| intents | meta |
| size_class | M |
| priority | — |
| keywords | Meta-Fragen, agent-meta, Agenten verwalten |
| examples | Upgrade agent-meta im Projekt und sync neu. |
| output_contract | — |
| input_contracts | — |

## agent-meta-scout

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Scout, neue Skills, Ökosystem |
| examples | Scoute neue Skills und Rollen für Claude Code. |
| output_contract | — |
| input_contracts | — |

## api-specialist

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | API, OpenAPI, Contract-First |
| examples | Entwirf die OpenAPI-Spec für den Endpoint. |
| output_contract | api-spec-v1 |
| input_contracts | — |

## backend-reviewer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Backend Review, API prüfen, Silent Failures |
| examples | Reviewe die API auf Silent Failures. |
| output_contract | — |
| input_contracts | — |

## bug-feature-analyzer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Triage, Bug/Feature, klassifizieren |
| examples | Triagiere die neue Issue-Meldung. |
| output_contract | — |
| input_contracts | — |

## code-reviewer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Code Review, Code-Qualität, Audit |
| examples | Reviewe den Merge-Request auf Code-Qualität. |
| output_contract | review-output-v1 |
| input_contracts | dev-result-v1, component-build-v1 |

## concept-architect

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Systemdesign, Systemarchitektur, Komponenten-Design, Trade-off |
| examples | Entwirf das Systemdesign für die komplexe Änderung.; Analysiere die Trade-offs für die Komponenten-Grenzen. |
| output_contract | concept-arch-output-v1 |
| input_contracts | ideation-output-v1, explorer-output-v1, concept-review-v1, task-spec-v1 |

## concept-reviewer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Konzept Review, Design Review |
| examples | Reviewe das Konzept auf Vollständigkeit und Risiken. |
| output_contract | concept-review-v1 |
| input_contracts | ideation-output-v1, concept-spec-v1, concept-arch-output-v1 |

## concept-specifier

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Spezifikation, Konzept-Spezifikation, Interface-Contracts |
| examples | Schreibe die technische Spezifikation aus dem Konzept.; Spezifiziere Interface-Contracts und Akzeptanzkriterien für die Änderung. |
| output_contract | concept-spec-v1 |
| input_contracts | ideation-output-v1, explorer-output-v1, concept-review-v1, task-spec-v1 |

## dependency-auditor

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | dependency, license, SBOM, package audit, vulnerability, outdated, supply chain |
| examples | Prüfe die Dependencies auf veraltete und verwundbare Pakete. |
| output_contract | dependency-audit-v1 |
| input_contracts | — |

## design-system-architect

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Design-System, Design-Token, Design-Tokens, Farbschema, Variant-Contract |
| examples | Übersetze das Design-System-Schema in Token-Artefakte. |
| output_contract | design-token-contract-v1 |
| input_contracts | design-spec-v1 |

## developer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Bugfix, Implementierung, Code schreiben, small refactor |
| examples | Implementiere das Feature X.; Fixe den Bug in cache.py. |
| output_contract | dev-result-v1 |
| input_contracts | task-spec-v1, review-output-v1, e2e-result-v1, a11y-audit-v1, refactoring-plan-v1, design-spec-v1, api-spec-v1, explorer-output-v1, concept-spec-v1, prompt-spec-v1 |

## devops-engineer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | CI/CD, Kubernetes, Infrastruktur |
| examples | Richte die CI/CD-Pipeline ein. |
| output_contract | — |
| input_contracts | — |

## documenter

| Feld | Wert |
|------|------|
| intents | docs |
| size_class | M |
| priority | — |
| keywords | Dokumentation, README, Docs, Doku |
| examples | Aktualisiere README und CODEBASE_OVERVIEW. |
| output_contract | — |
| input_contracts | refactoring-plan-v1 |

## e2e-tester

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | E2E, End-to-End, Browser-Test, visuelle Regression, browser accessibility, browser a11y check |
| examples | Führe einen E2E-Browser-Test für den Login-Flow aus. |
| output_contract | e2e-result-v1 |
| input_contracts | task-spec-v1, dev-result-v1 |

## effort-estimator

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Aufwand, Schätzung, Kosten |
| examples | Schätze den Aufwand für dieses Feature. |
| output_contract | — |
| input_contracts | — |

## explorer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Codebase, Dependencies, Impact, Recherche |
| examples | Recherchiere die Codebase-Abhängigkeiten (read-only). |
| output_contract | explorer-output-v1 |
| input_contracts | task-spec-v1 |

## feedback

| Feld | Wert |
|------|------|
| intents | meta, triage |
| size_class | S |
| priority | — |
| keywords | Feedback, Issue, Bug melden |
| examples | Melde diesen Bug als GitHub-Issue. |
| output_contract | — |
| input_contracts | dependency-audit-v1 |

## frontend-component-engineer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | UI-Komponente, React-Komponente, Frontend-Komponente, Komponente bauen |
| examples | Baue die React-Komponente nach der Screen-Spec. |
| output_contract | component-build-v1 |
| input_contracts | design-token-contract-v1, design-spec-v1 |

## git

| Feld | Wert |
|------|------|
| intents | git |
| size_class | S |
| priority | — |
| keywords | Git, Commit, Branch, Push, Pull |
| examples | Committe die Änderungen auf einem Feature-Branch.; Push den Branch und erstelle den PR. |
| output_contract | — |
| input_contracts | — |

## ideation

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Idee, Konzept, product vision, product idea |
| examples | Erkunde Ideen für das Plugin-System. |
| output_contract | ideation-output-v1 |
| input_contracts | — |

## junior-developer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Trivialer Fix, kleiner Fix, ≤2 Dateien |
| examples | Kleiner Fix in maximal zwei Dateien.; Korrigiere den Tippfehler im README. |
| output_contract | dev-result-v1 |
| input_contracts | task-spec-v1, review-output-v1, e2e-result-v1, a11y-audit-v1, refactoring-plan-v1, design-spec-v1, api-spec-v1, explorer-output-v1 |

## log-analyzer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Log, Logs, Fehleranalyse |
| examples | Analysiere die Fehler-Logs der letzten Session. |
| output_contract | log-analysis-v1 |
| input_contracts | — |

## meta-feedback

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Meta-Feedback, Verbesserung |
| examples | Reiche den Verbesserungsvorschlag als Issue ein. |
| output_contract | — |
| input_contracts | — |

## performance-optimizer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Performance, Bottleneck, Optimierung |
| examples | Optimiere die Performance der langsamen Query. |
| output_contract | — |
| input_contracts | — |

## planner

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Plan, Planung, Schritte, Umsetzungsplan, wie setzen wir das um, plane, Plan erstellen, Umsetzungsplan erstellen, Implementierungsplan |
| examples | Plane die Umsetzung in konkrete Schritte.; Erstelle den Umsetzungsplan für das Feature. |
| output_contract | — |
| input_contracts | — |

## prompt-engineer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Prompt, Prompt Engineering, Agenten-Definition |
| examples | Optimiere die Agenten-Definition für weniger Token. |
| output_contract | prompt-spec-v1 |
| input_contracts | task-spec-v1 |

## refactoring-specialist

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | refactoring, strangler fig, legacy modernization, code smell, systematic transformation, framework upgrade |
| examples | Modernisiere das Legacy-Modul mit Strangler-Fig. |
| output_contract | refactoring-plan-v1 |
| input_contracts | task-spec-v1, explorer-output-v1 |

## release

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Release, Version, Changelog |
| examples | Erstelle den Release mit Changelog. |
| output_contract | — |
| input_contracts | — |

## requirements

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Anforderungen, REQ-ID, Requirements |
| examples | Nimm diese Anforderung auf und vergib eine REQ-ID. |
| output_contract | req-output-v1 |
| input_contracts | ideation-output-v1, task-spec-v1 |

## security-auditor

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Security, Audit, OWASP |
| examples | Prüfe das Projekt auf OWASP-Schwachstellen und Secrets. |
| output_contract | — |
| input_contracts | — |

## senior-developer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Komplex, Architektur, schwieriger Bug, Cross-Cutting |
| examples | Triff die Architektur-Entscheidung für das Auth-Modul.; Analysiere den schwierigen Race-Condition-Bug. |
| output_contract | dev-result-v1 |
| input_contracts | task-spec-v1, review-output-v1, e2e-result-v1, a11y-audit-v1, refactoring-plan-v1, design-spec-v1, api-spec-v1, explorer-output-v1, concept-spec-v1, concept-arch-output-v1 |

## technical-writer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | API reference, getting started, tutorial, SDK docs, release notes, quickstart, user guide, microcopy |
| examples | Schreibe die Getting-Started-Doku. |
| output_contract | external-doc-v1 |
| input_contracts | — |

## test-executor

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Tests ausführen, Test-Suite, Re-Run, Fix-Verify, CI-Verify |
| examples | Führe die bestehende Test-Suite aus und melde die Counts. |
| output_contract | test-execution-report-v1 |
| input_contracts | task-spec-v1, dev-result-v1 |

## tester

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Tests, TDD, Testabdeckung |
| examples | Schreibe Tests für das Modul (TDD).; Sichere die Testabdeckung für dieses Modul. |
| output_contract | test-result-v1 |
| input_contracts | task-spec-v1, req-output-v1, component-build-v1 |

## ui-reviewer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | UI Review, Design-Token prüfen, UI-Konsistenz |
| examples | Reviewe das UI auf Design-Token-Konformität. |
| output_contract | — |
| input_contracts | — |

## ui-ux-designer

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | UI, UX, Mockup, Design |
| examples | Erstelle das UI-Mockup für den Screen. |
| output_contract | design-spec-v1 |
| input_contracts | — |

## validator

| Feld | Wert |
|------|------|
| intents | — |
| size_class | M |
| priority | — |
| keywords | Validierung, DoD, Traceability |
| examples | Prüfe den Code gegen die REQs und die DoD-Checkliste. |
| output_contract | — |
| input_contracts | task-spec-v1, dev-result-v1 |

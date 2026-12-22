# Pipeline `concept-driven-dev`

Execution mode: loop

1. subagent(agent="explorer", prompt="Codebase-/Kontext-Analyse (read-only): betroffene Dateien, Patterns, Risiko-Zonen, empfohlener Approach") → warten bis abgeschlossen
2. subagent(agent="ideation", prompt="Klassifikation Spike/Bounded/Architectural inkl. S/M/L/XL-Mapping (F7-Zusatzkriterium)") → warten bis abgeschlossen
3. subagent(agent="concept-specifier", prompt="Technische Spezifikation schreiben (Interface-Contracts, Datenfluss, Akzeptanzkriterien) — XL-Tasks: vorab Systemdesign über concept-architect") → warten bis abgeschlossen

**review** — REPEAT_UNTIL Loop:
  - subagent(agent="concept-specifier", prompt="Spec/Design reviewen — Verdict APPROVED/CHANGES_REQUESTED/BLOCKED + Findings mit Severity")
  - subagent(agent="concept-reviewer", prompt="Review / Critic feedback")
  Max iterations: 3 → Erfolg pruefen; bei Abbruch User benachrichtigen

⏸ Abnahme erforderlich vor Stage 'approve' — warte auf explizite Nutzerbestätigung, bevor concept-reviewer startet.
4. subagent(agent="concept-reviewer", prompt="Abnahme der Spec (Status: APPROVED) — explizite Nutzerfreigabe") → warten bis abgeschlossen
5. subagent(agent="planner", prompt="Umsetzungsplan gegen die freigegebene Spec (Plan-Template, pipeline_stages, F6-Graph-Validator)") → warten bis abgeschlossen
6. subagent(agent="developer", prompt="Implementierung gegen die freigegebene Spezifikation — Tier nach Task-Größe (S/M/L/XL): S junior-developer, M developer, L senior-developer, XL principal-developer") → warten bis abgeschlossen

**review-req** — REPEAT_UNTIL Loop:
  - subagent(agent="developer", prompt="Task-Review Stufe 1 — Requirement-Treue gegen die Akzeptanzkriterien des Tasks (vor der Qualitätsprüfung)")
  - subagent(agent="validator", prompt="Review / Critic feedback")
  Max iterations: 2 → Erfolg pruefen; bei Abbruch User benachrichtigen


**review-quality** — REPEAT_UNTIL Loop:
  - subagent(agent="developer", prompt="Task-Review Stufe 2 — Code-Qualität und Blast-Radius")
  - subagent(agent="code-reviewer", prompt="Review / Critic feedback")
  Max iterations: 2 → Erfolg pruefen; bei Abbruch User benachrichtigen


**validate** — Parallel dispatch:
  - subagent(agent="validator", prompt="DoD-Check + Traceability")
  - subagent(agent="tester", prompt="Tests grün, keine Regression")


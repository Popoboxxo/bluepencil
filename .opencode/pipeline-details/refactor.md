# Pipeline `refactor`

Execution mode: loop

1. subagent(agent="senior-developer", prompt="Blast-Radius-Analyse: Scope bestimmen, betroffene Dateien identifizieren, Risiken bewerten") → warten bis abgeschlossen
2. subagent(agent="developer", prompt="Refactoring implementieren ohne funktionale Änderungen") → warten bis abgeschlossen

**review** — REPEAT_UNTIL Loop:
  - subagent(agent="developer", prompt="Refactoring auf Clean Code, SOLID, DRY prüfen und Feedback einarbeiten")
  - subagent(agent="code-reviewer", prompt="Review / Critic feedback")
  Max iterations: 2 → Erfolg pruefen; bei Abbruch User benachrichtigen

3. subagent(agent="git", prompt="Commit + Push") → warten bis abgeschlossen

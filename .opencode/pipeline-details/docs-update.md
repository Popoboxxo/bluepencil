# Pipeline `docs-update`

Execution mode: sequential

1. subagent(agent="documenter", prompt="Dokumentation aktualisieren") → warten bis abgeschlossen
2. subagent(agent="git", prompt="Commit + Push") → warten bis abgeschlossen

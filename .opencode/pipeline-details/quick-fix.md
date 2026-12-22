# Pipeline `quick-fix`

Execution mode: sequential

1. subagent(agent="developer", prompt="Bugfix") → warten bis abgeschlossen
2. subagent(agent="git", prompt="Commit + Push") → warten bis abgeschlossen

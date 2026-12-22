---
name: mcp-viz-logger
description: "Use when logging agent start, delegation or end events for agent-meta visualizations — a write-only event logger, not general-purpose storage; details in `config/plugin-catalog.yaml`."
---

# MCP: viz-logger

> agent-meta visualization event logger — tracks agent_start, delegate_out, agent_end for graph generation

---

## Erlaubte Tools

- `log_viz_event`

## Agent-Hinweise

Nutze log_viz_event um Agenten-Starts, Delegationen und Beendigungen zu protokollieren.
Parameter: event (agent_start|delegate_out|agent_end), agent, provider, status, target, caller, task_id, payload.

## Verbindungstyp

- Typ: `stdio`
- Kommando: `python3 scripts/viz-logger.py --mcp`

---

*Generiert von agent-meta aus `config/plugin-catalog.yaml` — nicht manuell bearbeiten.*

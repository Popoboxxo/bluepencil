---
name: lifecycle-tasks
description: "Use at session start or when a pending-tasks file exists — covers pending-task handling."
---

# Lifecycle-Tasks

Beim Start prüfen: existiert die in diesem Provider-Kontext genannte pending-tasks-Datei?
Falls ja und enthält `- [ ]`: User fragen ob delegiert werden soll.
Nach Erledigung: löschen. Datei nicht committen.

# Repo-Containment („Gefängnis-Modus")

Repo-Containment ist AKTIV: Schreibzugriffe nur in Projekt-Wurzel und Zusatzwurzeln (unten); Scratch-Sink ist `.tmp/`.
Durchsetzung: PreToolUse-Hook = **Convention boundary** (keine Security Boundary, nur gegen akzidentellen Missbrauch; Convention boundary = fail-closed nur gegen akzidentellen Missbrauch, Security boundary = auch gegen deliberate Umgehung).
Zusatzwurzeln (#1415/#1593, ADR 0006): `scratchpad_dir` (Opt-out `allow-harness-scratchpad`) und `additionalDirectories` aus `extra-roots-sources` (nie repo-lokal/System-Temp/Zusatzwurzel) nur strikt unter System-Temp; Bash-Indirektion bleibt unbegrenzt.
Kerngrenzen: Indirektion (`eval`, `bash -c`, `xargs`, Interpreter, Variablen-Ziele) und exotische Redirections/`cd`-Ketten umgehen den Tokenizer; Symlink-/TOCTOU-Escape ist nur per `realpath` gemildert; MCP-/Nicht-Tool-Schreibpfade und Selbst-Deaktivierung des Guards durch den Agenten sind nicht abgedeckt; hook-lose Provider erhalten nur die Prompt-Konvention.

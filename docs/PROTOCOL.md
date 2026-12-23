# Agent collaboration protocol

> Normative rules for how a human and an AI agent work on the same set of notes.
> Requirements: FR-5.x. Concept: [CONCEPT.md](CONCEPT.md#9-agent-collaboration-model-the-reason-this-exists).

---

## 1. Vocabulary

| Field | Values | Meaning |
|---|---|---|
| `type` | `text`, `design`, `bug`, `feature` | What the note is about: content/wording, appearance/layout, a defect report or a requested capability/change |
| `severity` | `blocker`, `major`, `minor` | How urgent a bug is; optional, meaningful only for `type=bug`, omitted otherwise (FR-3.6) |
| `priority` | `high`, `medium`, `low` | How important a feature request is; optional, meaningful only for `type=feature`, omitted otherwise (FR-3.7) |
| `intent` | `implement`, `feedback` | What should happen with the note |
| `status` | `open`, `done`, `needs_decision` | Where the note stands right now |
| `author_type` | `human`, `agent` | Who wrote a message in the thread |
| `kind` | `note`, `decision_request`, `decision`, `feedback`, `reply` | What a thread message is |

`intent` and `status` are **independent** on purpose: a note can be "assessment only"
(`intent=feedback`) while still being `open`, and a note can be `needs_decision` although the
intent is `implement`.

`severity` is orthogonal to `type`/`intent` like the category itself, and it is **optional**: a
note without it is valid and imports unchanged (old stores and bundles need no `schemaVersion`
bump). The degrade rule on import mirrors the unknown-`type` → `text` fallback — an **unknown
`severity` value is dropped and treated as absent** (never an error, never a half-applied value).
On the import and write paths a `severity` on a note whose `type` is not `bug` is dropped as well;
`validateNote`/`assertNote` instead reject such a note as an error.

`priority` follows the same orthogonal, optional and additive rule as `severity`: it is meaningful
only for `type=feature` and omitted for every other type, an unknown priority is dropped on import
and treated as absent, and a priority on another type is dropped on the import/write paths while
strict validation rejects it. No `schemaVersion` bump is involved — old readers degrade a `feature`
note to `text` and drop the priority, new readers import old data unchanged.

## 2. The four states an agent must distinguish

| Situation | Signal | Agent behaviour |
|---|---|---|
| Normal work item | `intent=implement`, `status=open` | Implement it. Then reply (`kind=reply`) describing what changed and set `status=done`. |
| Opinion requested | `intent=feedback` | Write an assessment, alternative(s) or risk note as `kind=feedback`. **Change nothing.** Leave the status alone. |
| Question pending | `status=needs_decision` | Wait. Do not implement. If the human answers (`kind=decision`, status returns to `open`), implement accordingly. |
| Unclear | none of the above helps | Ask — see §3. |

A `feature` note is implemented like any other `implement` note: `type` describes what the note is
about, while `intent` and `status` decide what to do with it. `priority` is grading information for
the human's planning; it never changes the status rules or the ordering of the work.

## 3. How to ask for a decision

An ask is only useful if the human can answer it in one line.

**Do:**

```
kind=decision_request   author_type=agent   status=needs_decision

Decision needed: the chapter heading still reads "FOPA" while the lead sentence says
"fauxpas" — inconsistent.
  A) Keep “FOPA” as the established short form (navigation stays short).
  B) Rename the heading to “Fauxpas — …”, dropping the abbreviation entirely.
I recommend B, because the lead already uses the word.
Reply in this note and I will implement it.
```

**Don't:**

* "What should I do here?" — no options, no context.
* "I changed it to X, is that ok?" — that is implementation without a decision.
* Bundle several unrelated questions into one ask; one decision per note.
* Ask about things that are obviously decidable (typos, spacing, ordering) — just do them.

## 4. Definition of done (for an agent)

A note may be set to `done` only when **all** of the following hold:

1. The requested change is actually applied (not planned, not described).
2. The change is committed/saved in the host's terms (commit, save, deploy as applicable).
3. The thread contains a `kind=reply` message: what changed, where, and any deviation from
   the request.
4. Nothing else regressed — if verification was possible, it was done and mentioned.
5. If the note was `intent=feedback`, it is **not** set to `done` by the agent; the human
   decides what to do with an assessment.

## 5. Reporting rules

* **Report in the thread**, not in a separate channel. The thread *is* the audit trail.
* One reply per note; keep it short (what, where, deviation).
* If a note cannot be implemented, say why and either ask (see §3) or set
  `intent=feedback` and explain the trade-off.
* Never edit or delete a human's message. Corrections are new messages.
* Never change a human's `intent` to make your own work easier.

* **Say which site a new note belongs to.** Set `origin` to the site's scheme, host and port
  (`http://localhost:3000`), without path, query or credentials; the path goes into `route`. A note
  without an origin belongs to no site, and the browser extension does not show it on any page.
  For a note that follows from another one, take over that note's origin (`origin_from` in MCP). If you
  do not know the site, leave the origin out rather than guess.

## 6. Hard prohibitions

1. **Never invent a human decision.** A `kind=decision` message must come from a human. If you
   produced one while testing, remove it before handing the set over.
2. **Never implement `intent=feedback`.** Not even "a small improvement".
3. **Never mark `needs_decision` as done** to make the list look clean.
4. **Never delete notes you did not create** without an explicit instruction
   (bulk deletion is a human action).
5. **Never send note content to a third party** beyond the configured transport.

## 7. Reading order for an agent session

0. Know the environment you are in and the environment of the data you are reading — an
   import that mixes them is a defect, not a shortcut.
1. Fetch the export (`markdown` for reading, `json` for tooling).
2. The export opens with the exception sections: **open decisions** and **feedback only** —
   read them **first**; they constrain everything else.
3. Group the remaining notes by route/page; implement per page to keep changes reviewable.
4. After each batch: reply in the affected notes, set `done`, then re-export to confirm the
   new state (self-check).

## 8. Environments and exchange (FR-14)

* Notes and bundles are **tagged with an environment** (`dev`, `staging`, `live`). Never import
  across environments by accident: the import refuses on mismatch unless an operator passes the
  override deliberately.
* **Import is never destructive by default** (`merge`). A conflict — same note id, divergent
  content — is a message to a human, not something to resolve silently. Agents must not resolve
  conflicts on their own: report them.
* **A bundle from a tool often has no origin.** Give it one on import (`--origin`, or `origin` on
  `import_bundle`), or afterwards with `bluepencil assign-origin`. Both leave notes alone that already
  have one. An origin decides who sees the note: scripts of that site can read it while the extension's
  overlay is on there in hub mode.
* **Promotion** of a set (dev → live, or back) is an admin action. Keep the thread intact; only
  the environment tag changes.
* Machine-written notes (`source: tool:*`, `agent`) must stay distinguishable from human notes.
  Never rewrite a machine note into a human one, or vice versa.
* An agent working on imported notes follows §2–§4 to the letter: implement unambiguous
  `intent=implement`, answer `intent=feedback` without changing anything, ask when unsure.

## 9. Human rules (the other half)

* Use `intent=feedback` when you want an opinion, not a change. That is the whole point of
  the switch — it is not a weakness.
* Use the feedback-only mode for a whole review pass when you are still deciding direction.
* Answer open decisions in the thread, not by phone; the answer belongs to the note.
* If a note is wrong, correct it in the thread (or delete it) — the agent will not guess.
* Reveal done notes (settings ⚙) when you want the full history of a review round; the default
  view intentionally hides finished work.

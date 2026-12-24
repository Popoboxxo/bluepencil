# E5 — Optional surfaces decision: Viewer, Federation, OIDC

> **Status: DRAFT — for maintainer review, NOT APPROVED.**
> Date: 2026-12-24 · Decision id: **E5** · Task: task-12 / P6 / PR-7 ("Entscheidungsvorlage optionale Flächen")
> Source plan: `docs/plans/usage-paths-simplification.md` (Status DRAFT, basis `0.17.7`, 2026-12-23; E5/task-12/K4/P6/Nicht-Ziele/Threat Model).
> Inspected codebase version: **0.20.0** (`package.json`), read-only inspection on 2026-12-24.
>
> **Supersession note:** Before the mandatory usage question, the maintainer selected the draft's
> preliminary recommendation **"Einfrieren (gemäß Draft)"** (*freeze*). The mandatory E5 usage
> Vorfrage then established active owner usage of **all three** surfaces, and after the risk note the
> maintainer's **final** choice was **"Aktiv weiter pflegen"** — actively maintain viewer, federation
> and OIDC; do **not** freeze into abandonment and do **not** remove. That informed final decision
> **supersedes** the preliminary freeze selection. **E5 = KEEP / ACTIVELY MAINTAIN.**

---

## 1. Context

The simplification plan assesses three long-standing **optional** hub/server surfaces under the
open decision **E5** ("Viewer, Federation, OIDC? Vorfrage: nutzt du sie selbst?"). The audit finding
**K4** (`docs/plans/usage-paths-simplification.md:27`) framed the question as *upkeep vs. benefit*:
the three surfaces carry substantial source and test footprint, but **actual benefit/usage was not
verifiable — there is no telemetry**.

The plan's original E5 recommendation (`:118`) was:

> **Offen**, Vorfrage unbeantwortet. Empfehlung: **Einfrieren**; **Entfernen erst nach Datenlage**.

i.e. *open until the maintainer-usage question is answered; recommended freeze; remove only after
usage data exists.* The plan's **Nicht-Ziele** (`:17`) constrain the whole effort:

> kein Entfernen von Flächen (nur Entscheidungsvorlage) — *no removal of surfaces; this plan produces
> a decision template only.*

**P6 / PR-7** (`:101`) is the decision-template phase: effort **S (Vorlage)**, removal risk rated
**"hoch bei Entfernung"**, gate **"E5 liegt vor"**. **task-12** (`:263-267`) names the artifact
`docs/concepts/optional-surfaces-decision.md` and the ordered steps: *Nutzung erfragen → Zahlen →
Vorlage → Entscheidung → commit*. This draft is the review-only Vorlage; it lives in `/tmp`, not in
the repo.

---

## 2. Decisive usage data and decision evolution

The mandatory usage Vorfrage (E5/task-12 step 1, "Nutzung erfragen") is the data the draft said was
missing. The recorded evolution (maintainer input, 2026-12-24) is:

1. **Pre-usage selection — freeze.** Before usage data was gathered, the maintainer selected the
   draft recommendation **"Einfrieren (gemäß Draft)"** (maintenance/investment freeze, with removal
   only after later usage evidence). This was a provisional pick of the draft's default, **not** the
   final E5 decision.
2. **Mandatory usage Vorfrage — all three used.** When asked whether they personally use the
   surfaces, the maintainer reported active use of **viewer, federation, AND OIDC**. This is the
   direct owner-usage evidence E5/task-12 step 1 asked for; it is also the "Nutzungsdatenlage" the
   draft's removal gate required, and its direction is **opposite to non-use**.
3. **Risk note.** The maintainer was shown the implication: active owner usage; **OIDC is
   auth/security-critical** and **federation is hub-to-hub integration**; the draft itself says
   *remove only after usage data* ("Entfernen erst nach Datenlage"), and no telemetry shows
   abandonment (K4: no telemetry; the only direct usage signal is positive owner self-report).
4. **Final decision — actively maintain.** The maintainer's final choice was
   **"Aktiv weiter pflegen"**: keep and actively maintain all three surfaces; do **not** freeze
   investment into abandonment; do **not** remove. This **supersedes** the preliminary freeze.

The plan file itself still shows E5 as *open / freeze recommendation* (it is a DRAFT frozen at the
0.17.7 basis and was not modified in this read-only dispatch). Reconciling the plan row and
committing the final record is a later, separately approved gate (see §6).

---

## 3. Per-surface fact sheets

Sizes below are **current approximate read-only counts at 0.20.0 (2026-12-24)**: dedicated files
enumerated by glob and line totals summed from read tool line numbers. No shell/`wc`, build or test
run was available in the constrained read-only subagent; shared wiring files are excluded, so treat
the totals as order-of-magnitude estimates, **not** a formal LOC audit. The **historical K4** numbers
from the 0.17.7 plan are reproduced separately and clearly labeled stale.

### 3.1 Viewer — proxy door, launcher and bookmarklet fallback

| Fact | Value |
|---|---|
| Purpose | Serves a target web page from the hub origin with the review layer injected (no extension / no host embed needed); one-time operator ticket → short-lived HttpOnly viewer session; bookmarklet fallback for pages a proxy cannot carry (logins, SPAs, other origins). Off unless `--viewer` + assets + operator secret are configured. |
| Main source locations | `server/viewer.ts` (proxy, tickets/sessions, launcher start + CSRF/media/size gates, SSRF target policy), `server/viewer-html.ts`, `server/viewer-target.ts`, `server/viewer-types.ts`, `server/viewer-bookmarklet.ts`, `server/launcher-html.ts`. Routes/wiring also in shared `server/hub.ts`, `server/handler.ts`; OIDC bearer on the launcher via `verifyOidcAdmin` in `server/admin.ts`. |
| Current approx. size (0.20.0, read-only) | **≈1.8k lines across 6 dedicated `server/` files** (largest: `viewer.ts` ≈1.36k). Shared hub/handler/admin wiring excluded. |
| Current test files (glob, no run) | **18** viewer-prefixed unit/integration files under `tests/unit/` (e.g. `viewer`, `viewer-surface(.integration)`, `viewer-proxy.integration`, `viewer-target`, `viewer-tickets`, `viewer-session(.integration)`, `viewer-launcher(-page)`, `viewer-cors`, `viewer-ssrf`, `viewer-lifecycle`, `viewer-start(-up.integration)`, `viewer-cli`, `viewer-dispatch`, `viewer-shared.integration`) + `tests/e2e/viewer-launcher.e2e.mjs`; related harnesses `scripts/bookmarklet-smoke.mjs`, `scripts/components-e2e.mjs` (`viewer-proxy`). Adjacent admin-side: `admin-viewer-control.test.ts`. |
| Notable plan-documented history | **K14 / task-16, fixed in 0.18.1**: the `/view` proxy recorded the viewer origin and one shared bucket for all proxied pages; fixed by carrying the real target in the `x-bluepencil-target` header (`server/viewer-target.ts`, FR-6.33). Documented residual: that header is a **filing statement, not authorization** — target-page JavaScript can forge it; authorization remains the session/`authorize()` gate (plan task-16; `VIEWER.md`/relay spec). **K11 / task-3** (historical): `viewer-launcher` E2E was locale-dependent (`de_DE` fail / `en_US` pass). Current code also contains SSRF allowlist/metadata/DNS checks, single-use tickets, HttpOnly sessions and documented CSP stripping for proxied documents — code facts only, **no fresh audit performed**. |
| Options | **Keep + actively maintain [CHOSEN for E5]** — owner-used no-extension review path and bookmarklet fallback; keep proxy/session/target security fixes current. · **Maintenance-only freeze** — would stop active investment while leaving a large, security-sensitive proxy/session surface to drift; rejected as the final posture because owner usage is active and auth/proxy security cannot be left to rot. · **Deprecate / remove-later** — would cut the largest test footprint (K4) but removes a used path; P6 rates removal risk **high**, and the draft's removal-data gate is unmet/contradicted. |

### 3.2 Federation — hub-to-hub / multi-instance aggregation and federator

| Fact | Value |
|---|---|
| Purpose | Read-aggregate and selectively write across several bluepencil instances (hub-to-hub / combined hub + pure stdio MCP "federator"): instance identity and qualified ids (`instance/noteId`), registry resolution, HTTP client, fan-out aggregate, federated MCP backend with two write locks, canonical errors/redaction/exit codes. FR-16.10–16.15. |
| Main source locations | `src/federation/index.ts`, `ids.ts`, `errors.ts`, `net-policy.ts`, `client.ts`, `backend.ts`, `registry.ts`, `aggregate.ts` (8 files) + `server/federator.ts` (pure stdio MCP federator entry). Combined-hub wiring in `server/hub.ts` and the MCP layer (`src/mcp/*`). Note: `net-policy.ts` lives in `src/federation/` but is also reused by the viewer's SSRF guard (`server/viewer.ts` imports it) — a shared security module, not federation-exclusive at runtime. |
| Current approx. size (0.20.0, read-only) | **≈5.4k lines across 9 dedicated files** (8 in `src/federation/` + `server/federator.ts`; largest: `client.ts` ≈1.15k, `registry.ts`/`backend.ts` ≈1.04k each, `net-policy.ts` ≈0.76k). Shared hub/MCP wiring excluded; `net-policy` viewer reuse is a boundary caveat. |
| Current test files (glob, no run) | **12** federation/federator/hub-federation unit files under `tests/unit/` (`federation-client`, `federation-backend`, `federation-registry`, `federation-aggregate`, `federation-net-policy`, `federation-security`, `federation-outbound`, `federation-ids`, `federation-errors`, `federation-example-registry`, `federator`, `hub-federation`) + `scripts/federation-smoke.mjs`. |
| Notable plan-documented history | K4 flagged federation as the largest source/test surface with unverified benefit (no telemetry). The plan and code describe the registry as a security boundary (credential references via `auth.env`, no literal secrets, `0600` file/owner gate, fail-closed DNS/SSRF policy in `net-policy.ts`), two write locks (`--allow-write` + registry `mode:"write"`; global `--read-only` wins), secret redaction (NFR-22) and canonical exit codes (plan §6/§7). Adjacent hub/relay security work — **K13** relay exposure → route allowlist (**task-13**) + origin binding (**task-14**, decision E7=b), closed in **0.18.0** — concerned the extension→bridge→service-worker relay and hub auth, **not** federation itself; cited from the plan only, no fresh audit. |
| Options | **Keep + actively maintain [CHOSEN for E5]** — owner-used hub-to-hub integration; preserve registry/SSRF/write-lock/redaction guarantees and integration tests. · **Maintenance-only freeze** — would reduce active feature work on the biggest upkeep surface but leaves a distributed, security-sensitive integration under-maintained; rejected given active owner use and integration criticality. · **Deprecate / remove-later** — would remove the largest source surface and its test burden, but P6 rates removal risk **high**, it would drop a used aggregation/integration capability, and the draft's removal-data gate is not met (owner usage; no abandonment telemetry). |

### 3.3 OIDC — external identity provider bearer auth and browser login

| Fact | Value |
|---|---|
| Purpose | Accept OIDC bearer tokens from an external IdP (e.g. Zitadel/Keycloak): JWKS discovery/cache, RS256 signature + issuer/audience/claims/role verification (read/write scopes), plus an Authorization Code + PKCE browser login page. This is the **human/IdP** credential path; hub **device tokens** (HMAC, agents/MCP/CLI) and the shared secret are separate and coexist. |
| Main source locations | Dedicated: `server/oidc.ts` (bearer verifier, roles/JWKS), `server/login-html.ts` (browser PKCE login; served only when `--oidc-issuer`/`--oidc-audience`/`--oidc-redirect-uri` are all set). Shared auth (**not** OIDC-only, excluded from the dedicated size): `server/credentials.ts` (shared-secret + signed device-token parity; admin secret is an operator credential, not a client credential), `server/tokens.ts`, `server/revocations.ts`, and `verifyOidcAdmin` + OIDC flags/routes in `server/admin.ts` / `server/hub.ts`. |
| Current approx. size (0.20.0, read-only) | **≈0.54k dedicated lines across 2 files** (`oidc.ts` ≈280 + `login-html.ts` ≈258). OIDC also extends into the shared auth modules above, which serve all credential modes and are not counted; exact OIDC-only boundary is inferred. |
| Current test files (glob, no run) | **2** OIDC-dedicated unit files: `tests/unit/oidc.test.ts`, `tests/unit/oidc-admin-login.test.ts`; harnesses `scripts/oidc-smoke.mjs`, `scripts/auth-smoke.mjs`. A wider shared auth/credential/token/revocation suite (~10+ files, e.g. `server-auth`, `server-token-auth`, `server-token-wiring`, `hub-tokens`, `hub-revocation-restart`, `mint-token`, `admin-secret`, `extension-credential-isolation`, `extension-credential-copy`, `cors`) covers all credential modes, not OIDC alone. |
| Notable plan-documented history | **K1** (`:24`): with OIDC bearer there are **5** credential types; OIDC was missing from the README (E2 = explain credentials). **Credential parity** (project rule + `server/credentials.ts`): shared secret **and** signed device tokens are accepted simultaneously; OIDC is the separate external-IdP RS256 path vs hub HMAC device tokens (`oidc.ts` header). **K15 / task-15, fixed in 0.18.1**: revocation state was not enforced across restart and a missing `--revoked-tokens` file caused a startup ENOENT; both fixed. **K10 / task-1** (historical): help/synopsis gaps included `--oidc-redirect-uri` and token/revocation env vars. Plan verification **V16** recorded `smoke:oidc` 9/9 at **0.17.7** — historical only, not re-run at 0.20.0. |
| Options | **Keep + actively maintain [CHOSEN for E5]** — owner-used login/auth path; security and critical fixes are mandatory regardless, and the shared auth complexity (secret/device tokens/revocation) remains even if OIDC were removed. · **Maintenance-only freeze** — ambiguous and unsafe for an auth surface: security-critical verification/JWKS/session code cannot be left to drift; "freeze" does not reduce the shared auth attack surface. · **Deprecate / remove-later** — would remove the owner's IdP login and the human-facing auth path; removal does not remove the underlying credential/revocation complexity, and the draft's removal-data gate is unmet/contradicted by active use. |

### Historical K4 baseline — STALE (basis 0.17.7, 2026-12-23), not current 0.20.0 audited values

Reproduced from `docs/plans/usage-paths-simplification.md:27` (K4) and `:283` (V9). The plan's
"Tests" column unit is not defined (test lines vs test cases); the test-line/test-count figures were
**not** re-measured at 0.20.0. Current test **file** counts are given above; no pass/fail or current
green status is claimed.

| Surface | K4 source lines (0.17.7, stale) | K4 "Tests" figure (0.17.7, stale) | Current read-only source estimate (0.20.0) | Current dedicated test files (glob) |
|---|---:|---:|---:|---:|
| Federation | 5,440 | 8,278 | ≈5.4k / 9 files | 12 + 1 smoke |
| Viewer | 1,675 (1,758 with launcher) | 9,315 | ≈1.8k / 6 files | 18 + 1 e2e (+smokes) |
| OIDC | 536 | 293 | ≈0.54k / 2 dedicated files (+shared auth) | 2 + 2 smoke scripts |

The current read-only source sums are close to the historical K4 source order of magnitude, but the
K4 test figures and the 0.17.7 smoke results are historical records only.

---

## 4. Decision

**E5 = KEEP and ACTIVELY MAINTAIN viewer, federation and OIDC.**

- **No removal** of any of the three surfaces.
- **No investment freeze / no drift-toward-abandonment.** This **supersedes** the preliminary
  "Einfrieren (gemäß Draft)" selection made before the mandatory usage Vorfrage.
- The draft's own removal gate — *"Entfernen erst nach Datenlage"* (remove only after usage data) — is
  **not met**: the direct usage evidence (maintainer Vorfrage, 2026-12-24) shows active owner use of
  all three, and there is no telemetry indicating abandonment (K4: no telemetry; the only usage
  signal is positive).
- **Criticality:** OIDC is an auth/security-critical path and federation is hub-to-hub integration;
  P6 rates removal risk **"hoch bei Entfernung"**, and the plan's Nicht-Ziele limit this effort to a
  decision template with no surface removal.
- **What "actively maintain" means at minimum:** keep the three surfaces working; apply security and
  critical fixes (with particular care to OIDC/auth, token/revocation and the federation/relay
  integration boundaries); keep their existing tests and smokes maintained. **Broad new feature
  expansion is not implied** — it remains a separate prioritization and planning decision.

**Rationale in one sentence:** the owner actively uses all three optional surfaces, two of them are
auth/integration-critical, and the plan's own data gate for removal is contradicted rather than
satisfied, so the responsible E5 outcome is continued maintenance rather than freeze or removal.

---

## 5. Consequences and follow-ups (non-binding, for maintainer approval)

- **No code change results from this keep/maintain decision.** This draft is the only task-12 / P6 /
  PR-7 artifact produced in this dispatch, and it was written to `/tmp/opencode/`, **not** to
  `docs/concepts/` in the repo.
- **Gated later steps (require explicit maintainer APPROVED + a fresh dispatch):** place the record at
  `docs/concepts/optional-surfaces-decision.md`; reconcile the E5 row and task-12 checkboxes in
  `docs/plans/usage-paths-simplification.md` (still DRAFT at the 0.17.7 basis); choose the feature
  branch; commit (Conventional Commits, English, no BOM); open PR-7. The working tree is dirty with
  user-owned files and was deliberately not touched; repo placement/branch/commit are a separate
  approved gate.
- **Verification not run in this read-only subagent** (optional follow-ups for a later approved gate,
  not required for a docs decision record): `npm test`, `npm run build`, viewer/federation/oidc
  smokes (`scripts/*-smoke.mjs`, `tests/e2e/viewer-launcher.e2e.mjs`), and `npm run size`. No current
  test-green or pass/fail claim is made.
- **Revisit trigger:** open a new decision or change request if owner usage changes, future
  telemetry/usage data shows abandonment, maintenance burden becomes unsustainable, or a security
  incident / architecture change materially affects a surface. The draft's "remove only after usage
  data" path can be re-evaluated then; the preliminary freeze option is not permanently forbidden,
  only rejected on today's evidence.

---

## 6. Not verified / caveats

- **Approximate size:** current LOC is a read-only glob + line-number sum at 0.20.0 (2026-12-24),
  without `wc`/shell or a formal audit; surface boundaries (which shared `hub`/`handler`/`admin`/`mcp`
  files, test and smoke scripts to include; `net-policy.ts` shared between federation and viewer;
  OIDC extending into shared auth) are inferred from code layout and the plan.
- **Tests not re-run:** the full suite, builds and smokes were not executed; no current pass/fail or
  "green" status is claimed. Historical K4 test figures (8,278 / 9,315 / 293) and plan smoke results
  (e.g. `smoke:oidc` 9/9, viewer-launcher locale behavior) are 0.17.7-era records, stale at 0.20.0.
- **No telemetry:** K4 established there is no usage telemetry; the decisive usage input is the
  maintainer's self-report in the mandatory Vorfrage (2026-12-24), not independent measurement.
- **No fresh audit:** federation/OIDC exact feature boundaries and the K13/K14/K15 history are
  summarized from `docs/plans/usage-paths-simplification.md` and read-only code inspection; this is a
  decision record, not a security or code review.
- **Repo/provenance:** package version 0.20.0 was read from `package.json`. Dispatch context states
  branch `feat/multi-app-profiles` at `54ce4ad` and PR #194 merged to `main` as `f9e130a`; no git
  command was run, so these hashes/branch were not independently verified. The protected file
  `.meta-config/project.yaml` was **not** opened or read, and user-owned framework/local files
  (`.opencode/`, `AGENTS.md`, `opencode.json`, `.gitignore`, `.meta-config/`, `*.bak`,
  `.claude/hooks/`, `.vitest/`) were not modified, staged, reset, stashed or checked out.
- **Decision evolution source:** the freeze → all-three-usage → risk note → final
  "Aktiv weiter pflegen" sequence is the 2026-12-24 maintainer input recorded in the dispatch; the
  plan document itself still shows E5 open with the freeze recommendation and was not edited.

---

*Prepared as a review-only draft by the concept-architect subagent. Sole write:
`/tmp/opencode/optional-surfaces-decision.draft.md`. No repository, git, remote or package-manager
mutation was performed.*

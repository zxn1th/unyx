# Unyx — Production Readiness Progress

Living document. Updated after every major phase. See `PRODUCTION_READINESS_AUDIT.md` for the baseline and `FINAL_PRODUCTION_READINESS_REPORT.md` for the final verdict.

**Final state:** all 12 phases (0–11) executed. Code, sandboxed verification **and database-backed verification** are complete: a real PostgreSQL 18.6 instance was started, migrations and live app flows were exercised, and `npm run db:verify` passes. Still unverified: live browser/mic, Groq STT, the OpenJarvis sidecar (optional Python package unavailable) and full-text search under load. Unyx is **not declared production-ready** because of unencrypted stored keys/tokens, the sidecar's remaining file-write/scheduler capabilities and operational-maturity gaps. The formerly unrestricted OpenJarvis shell tool is now sandboxed.

---

## Phase 0 — Discovery & baseline — COMPLETE

**Completed**
- Full repository inventory (37 API routes, 40+ components/libs, config, launchers, 9 test scripts).
- Architecture map recorded in the audit document.
- Baseline checks: `npm ls` (one extraneous package), `typecheck` PASS, `lint` PASS, `build` PASS, all three `test:*` scripts FAIL (VM `fetch`, stale mock, missing Python package), DB probe FAIL (`ECONNREFUSED`), `npm audit --omit=dev` FAIL (1 critical, 2 high), `npm audit` all FAIL (14).
- Secret scan of tracked source: no hardcoded credential values; `.env` gitignored. Variable names only were inspected.

**Files created:** `docs/PRODUCTION_READINESS_AUDIT.md`, `docs/PRODUCTION_READINESS_PROGRESS.md`.

**Next:** remediate P0 findings first.

---

## Phase 1 — Application correctness — COMPLETE

**Completed**
- Replaced the shell `exec` command bridge with a pure tokenizer/allowlist (`src/lib/command-policy.ts`) executed via `execFile(..., { shell: false })` with bounded args, timeout, buffer and a minimal environment (`src/lib/kernel.ts`).
- Fixed unguarded JSON parsing and unbounded/untyped inputs across routes with shared helpers (`readJson`, `asObject`, `readString`, `readInt`, `badRequest`, `serverError`) in `src/lib/http.ts`.
- Fixed `report` invalid-month 500, `focus`/`ai/plot` input coercion, monitor `now`/`offsetMin` validation, file-upload traversal/MIME/size validation.
- Bounded agent concurrency (`MAX_ACTIVE_AGENTS = 3`), caught/logged background agent runs, and added ownership verification for `kernel/agent`.
- Added a local UI security lock (store fields, header button, modal, voice/spatial gating) restoring the behavior the security regression tests expected.

**Tests:** `node tests/command-policy.cjs`, `node tests/spatial-commands.cjs`, `node tests/voice-routing.cjs` — PASS after the fixes.

---

## Phase 2 — Security hardening — COMPLETE

**Completed**
- Authenticated `GET /api/kernel/bus` (SSE) with listener cleanup on abort.
- Hardened login/register: dummy scrypt verification for unknown users, per-IP/per-account/register rate limits, atomic first-owner creation via `pg_advisory_xact_lock`, idempotent workspace creation, one active session per account.
- Authenticated and rate-limited TTS GET/POST with text/voice/rate/pitch validation.
- Removed the SSRF primitive in settings test: user-supplied SearXNG base URL rejected; `assertSafeSearchBase()` in `src/lib/search.ts`; fetch timeouts; generic failure details; sanitized `testProvider()` errors in `src/lib/brain.ts`.
- Sanitized error envelopes: raw `err.message` replaced with `serverError()` (generic message + request ID + internal redacted log) across hardened routes, including the chat SSE error event.
- Added `Content-Security-Policy` and tightened security headers in `next.config.ts`.
- Added structured redacting logs and request IDs (`src/lib/log.ts`); `getSessionUser()` logs and rethrows DB errors.

**Residual risk at that stage:** OpenJarvis `shell_exec` was still an unrestricted local command path; the UI lock and voice-biometric endpoint are not authentication; CSP permits `unsafe-inline`/`unsafe-eval`. The shell path was sandboxed later (see Phase 11).

---

## Phase 3 — Database & data integrity — COMPLETE (code; not DB-verified)

**Completed**
- Added constraints/indexes in `src/db/schema.ts`: unique `workspaces.owner_id`, partial unique `notifications.dedupe_key` (`dedupe_key <> ''`), `notifications(user_id, created_at)` index.
- Made notification dedupe atomic (`insert … onConflictDoNothing … returning`) and alarm/timer/event claims conditional (`UPDATE … WHERE not already claimed … RETURNING`).
- Added `out: "./drizzle"` to `drizzle.config.ts`; generated `drizzle/0000_initial_production_schema.sql`; added `db:generate`, `db:migrate`, `db:check` scripts. `npm run db:check` PASS.
- Rewrote `docs/DATABASE_OPERATIONS.md` for fresh-DB migration vs. legacy push-managed upgrade paths, backup principles and read-only verification queries.

**Verified later (2026-11-27):** see Phase 11 below — the live `app_db` received the additive indexes after a backup and scratch-copy preview, `db:migrate` succeeded on a fresh DB, and concurrent monitor polls produced zero duplicate dedupe keys. Full-text search under load remains untested.

---

## Phase 4 — Backend & API reliability — COMPLETE

**Completed**
- Applied validation, bounded inputs and rate limits to all remaining route workstreams: `focus`, `ai/*`, `tasks/*`, `report`, `search`, `openjarvis/run`, `voice/biometric`, `settings`, `chat`, `chat/stream`, `files/upload`, `stt`, `kernel/iot`, and `data/[resource]` routes.
- STT drains multipart through a 12 MB bounded reader and no longer echoes upstream text; file upload keeps the 4 MB cap and owner scoping.
- Added unauthenticated `GET /api/health` DB probe (200 ready / 503 degraded).
- Fixed both launchers to poll `/api/health` instead of the authenticated `/api/bootstrap` (real readiness defect).

---

## Phase 5 — Frontend production quality — COMPLETE (scoped)

**Completed**
- Local security lock UI restored (header control, modal, gating in `SystemBridge.tsx` and `SpatialRoom.tsx`) with honest documentation of its limits.
- Preserved existing routes, visual identity and response shapes; no broad rewrite.
- TypeScript strict build and lint pass with the new components.

**Not verified:** no live browser session; visual/interaction checks are source- and test-based only. No `aria-label` sweep was performed (baseline P3 items remain open).

---

## Phase 6 — Performance optimization — COMPLETE (scoped)

**Completed**
- Bounded the in-process rate-limit map with eviction; bounded agent concurrency and command output/timeout; capped text and array sizes at route boundaries; added `Content-Length` and decoded-size checks on uploads/mutations.
- Bounded the notification/monitor workload via rate limiting and atomic claims (no duplicate notification storms under concurrent polls).

**Not verified:** no load test or database-backed query-plan measurement. No caching layer was introduced.

---

## Phase 7 — Testing & QA — COMPLETE (sandboxed)

**Completed**
- Repaired VM sandbox globals (`fetch`, `Headers`, `Request`, `Response`, `AbortSignal`, `ReadableStream`, `FormData`, `Blob`, timers) in `tests/vm-globals.cjs`.
- Updated stale mocks across all suites; made the optional Python `openjarvis` scheduler block skip with an explicit reason (exit 0) while JS tests still run.
- Added `tests/command-policy.cjs` (metacharacter rejection, allowlist, path containment) and security assertions in spatial/voice-routing suites.
- Added `test`, `test:security` scripts; `npm test` runs all 9 suites.

**Result:** `npm test` PASS (8 suites pass, 1 clean skip). No live DB/browser/service integration was exercised.

---

## Phase 8 — Observability & operations — COMPLETE

**Completed**
- Created `docs/OPERATIONS.md`, `docs/DATABASE_OPERATIONS.md`, `docs/VOICE-ASSISTANT.md`, `docs/OPENJARVIS.md` and reconciled them with final code state.
- Structured redacting logs, request IDs, health probe, rate-limit/error helpers documented with incident-response guidance.

**Gap:** no external log shipper, metrics backend, tracing, retention policy or alerting; single-host in-process state only.

---

## Phase 9 — Deployment & CI/CD — COMPLETE (local deployment only)

**Completed**
- Verified launcher scripts and service installers; fixed the readiness probe defect.
- Documented local start/stop, loopback-only deployment and service architecture.

**Completed later:** `.github/workflows/ci.yml` was added (Node 24 + ephemeral PostgreSQL 18 service) and the full sequence was rehearsed locally on a fresh scratch DB: migration apply, 17 HTTP smoke assertions via `scripts/ci-smoke.cjs`, `db:verify`, and audits — all PASS. The workflow has not run on GitHub because no repository exists.

**Not done:** no container or public deployment. No public deployment is approved or attempted.

---

## Phase 10 — Dependency & codebase hygiene — COMPLETE

**Completed**
- Upgraded `next`/`eslint-config-next` `16.2.6` → `16.4.6`, `postcss` → `8.5.34`; production audit now 0 vulnerabilities.
- Added `overrides: { "typescript-eslint": "8.74.0" }`, clearing 7 of 11 dev advisories (patched `minimatch@11`).
- Remaining 4 moderate advisories are dev-only `drizzle-kit` → esbuild-loader; npm's only fix is a breaking downgrade, so accepted with documented rationale.
- No git repository exists, so history-based secret/rollback auditing was unavailable (recorded, not hidden).

---

## Phase 11 — Production acceptance test — COMPLETE with documented gaps

**Executed:** `npm run typecheck` PASS, `npm run lint` PASS, `npm run build` PASS (37 routes, 1 non-blocking warning), `npm test` PASS (8 + 1 clean skip), `npm run db:check` PASS, `npm audit --omit=dev --audit-level=moderate` PASS (0), `npm audit` all = 4 moderate dev-only.

**Database-backed verification added after the initial acceptance run:**
- Started PostgreSQL 18.6 from Postgres.app (binaries not on `PATH`); `app_db` reachable with the configured role.
- Took a `pg_dump -Fc` backup (mode 0600, outside the repo) and restored it into an isolated scratch database (20 tables verified).
- Preflighted duplicate keys (0), previewed `db:push` on the scratch copy (exactly three additive `CREATE INDEX` statements), then applied the same to the live `app_db` and confirmed all three indexes in `pg_indexes`.
- Ran `db:migrate` on a fresh scratch DB: 20 tables, `drizzle.__drizzle_migrations`, 5 indexes, 7 FKs.
- Started the app on port 3100 against a scratch copy and verified: health 200; unauthenticated guard 401 on bootstrap/SSE/TTS/monitor; registration 200; login 200; `me` 200; task create 201/list 200; second registration 403; malformed JSON 400; `echo hello` executed while `echo x; id` and `curl …` were rejected; TTS 200 authenticated vs 401 unauthenticated; five concurrent monitor polls produced one notification and zero duplicate dedupe keys; one active session per account.
- Added `scripts/verify-database.cjs` and `npm run db:verify` (read-only, no secret values printed). All checks PASS on `app_db`.
- Added `.github/workflows/ci.yml` and a guarded `scripts/ci-smoke.cjs` (requires `UNYX_SMOKE_ALLOW_MUTATIONS=1`). Local rehearsal on a fresh `unyx_ci_local` DB: 17/17 smoke checks PASS and `db:verify` PASS including the seed marker written by registration. YAML parsed with PyYAML; new scripts lint clean.
- Added `scripts/reap-sessions.cjs` plus `sessions:reap` (dry-run) and `sessions:reap:apply` npm scripts. Verified on a scratch DB: one expired + one active session → only the expired row removed; dry-run on live `app_db` deleted nothing.
- Stopped the test server and dropped all scratch databases; live `app_db` left with 0 users so first-owner registration is still available.

**Post-acceptance hardening:** the user chose to sandbox rather than keep the unrestricted OpenJarvis shell tool. `scripts/openjarvis-shell-policy.py` replaces `ShellExecTool` with a stdlib shell-free allowlist runner (read-only commands, path confinement, minimal env, 8-second timeout, 32 KB output cap). `tests/openjarvis-shell-policy.py` verifies the policy offline and now runs inside `npm test`; the optional Python scheduler block still skips with an explicit reason because the `openjarvis` package is unavailable. The tool definition in `src/lib/openjarvis.ts` now advertises the real restrictions.

**Verdict:** **not production-ready** — remaining blockers are unencrypted stored keys/tokens, the sidecar's file-write/scheduler capabilities, and operational-maturity/live-browser gaps. Details and sign-off criteria in `FINAL_PRODUCTION_READINESS_REPORT.md`.

---

## Phase 12 — Full-stack completeness audit & targeted fixes (2026-12-28) — COMPLETE with documented gaps

**Completed**
- Completed the frontend inventory (`src/components/**`, `src/app/page.tsx`, `src/lib/store.ts`) and a full backend API↔DB audit across all 34 `route.ts` handlers, `src/lib/**`, `src/db/schema.ts` and generated SQL. The audit reported P0 data-integrity defects and P1 domain-workflow issues; high-impact fixes were implemented with targeted edits (no broad rewrite).
- **Data integrity / P0**
  - Fixed orphan RAG chunks: `deleteResource()` now deletes both singular (`document`/`memory`/`file`) and legacy plural chunk types in one transaction with the parent row. Verified in the dynamic harness: only the expected `file` chunk remained after document create/PATCH/delete.
  - `documents.afterWrite` now scopes derived-memory deletion by `userId`, handles emptied content (removes stale memory and chunks), and wraps derived work in `try/catch` so post-commit failures cannot return 500 after the row was saved.
  - `quickGenerate()` honors `voice: false` (strict JSON/format system prompt, 1024 default max tokens instead of voice 220); wired for `/api/ai/subtasks`, `/api/ai/file-tags` and the autonomous agent synthesis. Agent deliverables now index into `document_chunks` and honestly report AI-authored vs template draft.
  - Notification dedupe is now per-user: `src/db/schema.ts`, `src/app/api/monitor/route.ts`, generated `drizzle/0001_per_user_notification_dedupe.sql` + snapshot, applied to live `app_db` and scratch DB.
  - Removed silent wrong-row mutations in `src/lib/tools.ts`: exact id or unique title matching for tasks/documents, no latest-document fallback, no silent `07:00` alarm fallback, no silent `projectId = null` detachment, bounded `list_tasks` limit, required task title, deterministic alarm/goal ordering, ownership passed to background agent runs.
  - Chat failure replies (`provider: "none"`) are no longer persisted as normal assistant turns or fed into LLM history; regeneration deletes only the immediately following assistant reply instead of all later turns (both server and `store.ts`).
- **API validation / P1**
  - `coerce()` in `src/lib/resources.ts` now validates booleans, non-negative safe integers, arrays (`days` 0–6, `dependsOn` positive IDs), `HH:MM` alarm times, required fields on create, length caps, and same-owner foreign keys (`projectId`, `dependsOn`, `taskId`, `linkedDocId`, `outputDocId`). Invalid input maps to HTTP 400 via `ValidationError` instead of DB 500.
  - Monitor handles non-array `days` and malformed alarm times safely; `formatUtcTime12()` eliminates double timezone shifting; `autoblock` tolerates non-array `dependsOn`.
  - `buildTimeContext()` uses user-TZ weekday and event formatting; `buildSnapshot()` reports the true open-task count rather than the 12-row sample cap.
  - `runAutonomousTaskAgent()` verifies expected owner; `/api/kernel/agent` 409 includes an `error` field; `TasksView` reloads state on error so the UI never sticks on "Agent running".
  - `POST /api/settings` accepts `UNYX_VOICE` (matching its GET behavior); `/api/voice/biometric` invalidates the key cache after profile writes.
- **UI↔API completeness**
  - Added `POST /api/notifications/read-all` (atomic single-statement mark-all-read) and wired `store.markAllRead()` with optimistic rollback; caught the unhandled rejection in `Modals.tsx`.
  - `store.api()` no longer forces `Content-Type: application/json` on `FormData`; `store.update()` reconciles with the server row and rolls back on failure (verified in source).
  - Removed dead `deepSearch` (`FileHubView.tsx`) and `docToOpen` (`store.ts`) state; confirmed `setModel()` is wired via `UnyxDrawer.tsx`.
- **Dependencies / DB**
  - `npm audit fix` applied non-breaking transitive bumps (`ws@8.23.4`, `es-toolkit@1.54.0`, `axios@1.23.0`, etc.), clearing three newly published production advisories; production audit back to 0, dev-only 4 moderate accepted as before.

**Verification (all PASS):** `npm run typecheck`, `npm run lint`, `npm test` (8 suites + 1 clean Python scheduler skip), `python3 tests/openjarvis-shell-policy.py`, `npm run build` (36 routes; 1 non-blocking Turbopack tracing warning), `npm run db:check`, `npm run db:push` (`No changes detected`), `npm run db:verify`, `npm audit --omit=dev --audit-level=moderate` (0), dynamic full-stack harness (124/124 on a disposable restored DB), `scripts/ci-smoke.cjs` (17/17 on a fresh scratch DB).

**Remaining gaps (not hidden):** the backend audit also identified lower-priority/simulated behaviors not fully redesigned in this pass — multi-intent false-success claims (`mount_schematics`, `project_3d`, `control_iot`), client-only Drive Mount pills and procedural 3D/CAD preview, `RichDocumentPreview` main-thread `"Run Code"`, polling-only alarm delivery, fake/ignored `alarms.sound` and `tasks.reminder`, `iotDevices` simulated state and global default IDs, process-local `KernelBus` cross-user broadcasts, dead/decorative columns, and provider-key plaintext storage. Live browser/microphone walkthrough, Groq STT, live OpenJarvis sidecar, GitHub CI run and public-exposure test remain unexercised. Verdict stays **not production-ready**; see `FINAL_PRODUCTION_READINESS_REPORT.md`.

---

## Change log of modified files (summary)

- **New:** `src/lib/command-policy.ts`, `src/lib/http.ts`, `src/lib/log.ts`, `src/lib/rate-limit.ts`, `src/lib/search.ts` (assertSafeSearchBase), `drizzle/0000_initial_production_schema.sql`, `drizzle/meta/*`, `tests/vm-globals.cjs`, `tests/command-policy.cjs`, `scripts/verify-database.cjs`, `scripts/ci-smoke.cjs`, `scripts/reap-sessions.cjs`, `scripts/openjarvis-shell-policy.py`, `tests/openjarvis-shell-policy.py`, `.github/workflows/ci.yml`, all five required `docs/*.md` plus `VOICE-ASSISTANT.md` and `OPENJARVIS.md`.
- **Security/auth/kernel:** `src/lib/kernel.ts`, `src/lib/auth.ts`, `src/lib/brain.ts`, `src/lib/tools.ts`, `src/lib/openjarvis.ts`, `src/app/api/auth/{login,register,logout,me}`, `src/app/api/kernel/{exec,agent,multi-intent,bus,iot}`, `src/app/api/settings/test`, `src/app/api/tts`.
- **OpenJarvis sidecar:** `scripts/openjarvis-service.py` (upstream `ShellExecTool` → sandboxed `ShellPolicyTool`).
- **Routes hardened:** focus, ai/{plot,subtasks,file-tags}, tasks/{autoblock,batch}, report, search, openjarvis/run, voice/biometric, settings, chat, chat/stream, files/upload, stt, monitor, data/[resource]/[id], health.
- **DB/schema:** `src/db/schema.ts`, `drizzle.config.ts`, `package.json`.
- **Frontend:** `src/lib/store.ts`, `src/components/SystemBridge.tsx`, `src/components/spatial/SpatialRoom.tsx`, `src/components/Modals.tsx`, `src/components/AppShell.tsx`, `next.config.ts`.
- **Launchers/deps:** `start_unyx.sh`, `start_unyx.bat`, `package.json`, `package-lock.json`.
- **Tests:** all `tests/*.cjs` repaired/extended; `tests/openjarvis-integration.cjs` now runs the Python shell-sandbox tests and no longer requires `openjarvis.tools.shell_exec` in its optional probe.
- **Phase 12 full-stack fixes:** `drizzle/0001_per_user_notification_dedupe.sql`, `drizzle/meta/0001_snapshot.json`, `drizzle/meta/_journal.json`, `src/app/api/notifications/read-all/route.ts`; modified `src/db/schema.ts`, `src/lib/{resources,rag,brain,kernel,tools,context,time,store}.ts`, `src/app/api/{monitor,settings,voice/biometric,chat/route,chat/stream,tasks/autoblock,data/[resource]/route,data/[resource]/[id]/route,files/upload,kernel/agent}/route.ts`, `src/components/{Modals,views/TasksView,views/FileHubView}.tsx`, `package-lock.json`, and docs `DATABASE_OPERATIONS.md`, `PRODUCTION_READINESS_PROGRESS.md`, `FINAL_PRODUCTION_READINESS_REPORT.md`.

# Unyx — Production Readiness Audit (Phase 0 baseline)

**Audited:** 2026-11-27
**Scope:** complete repository at `/Users/harshit./Documents/Unyx`
**Status:** baseline — findings below are from source inspection and executable checks run before any code change. This document is retained as the historical Phase 0 record; remediation and final verification are documented in `PRODUCTION_READINESS_PROGRESS.md` and `FINAL_PRODUCTION_READINESS_REPORT.md`.

---

## 1. Existing architecture

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16.2.6 (App Router, Turbopack), React 19.2.6, TypeScript 5.9.3 (strict) |
| Styling | Tailwind CSS 4.1.17 via PostCSS; design is a light "workspace" UI with consistent zinc/black accent identity |
| Client state | Zustand 5 (`src/lib/store.ts`), single global store; SSE for chat and kernel event bus |
| Database | PostgreSQL via `pg` 8.20 + Drizzle ORM 0.45.2; schema in `src/db/schema.ts`; **no versioned migration directory**, setup uses `drizzle-kit push` |
| Auth | Custom cookie sessions (`unyx_session`, HttpOnly, SameSite=Lax, 30-day), scrypt password hashes, DB-backed `sessions` table |
| Authorization | `getSessionUser()` / `requireUser()` in route handlers; per-row `userId` scoping in `src/lib/resources.ts`; single-owner registration model |
| Proxy | `src/proxy.ts` (Next.js "middleware"): host allowlist (loopback only), origin/Sec-Fetch-Site CSRF checks on `/api/:path*` |
| AI | `src/lib/brain.ts` BrainRouter with provider chain (NVIDIA → OpenRouter → Groq → Cerebras → Gemini → Ollama, explicit HF), tool-calling loop, streaming SSE |
| Tools | `src/lib/tools.ts` + `src/lib/openjarvis.ts`: workspace CRUD, search, telemetry, OS command, desktop file bridge via local OpenJarvis service (`127.0.0.1:8766`, bearer token from `.openjarvis/token`) |
| Voice | `msedge-tts` neural TTS, Groq Whisper STT with browser fallbacks, wake word / PTT / VAD in `src/lib/voice.ts` |
| Persistence | Base64 file payloads stored in `files.data` (4 MB cap); semantic chunks with Gemini embeddings in `document_chunks` |
| Deployment | Local launcher scripts (`start_unyx.sh/.command/.bat`), loopback binding on `127.0.0.1:3000`; no container/CI config; `.openjarvis/` gitignored |
| Tests | Six ad-hoc `.cjs` scripts using `vm` + TypeScript transpile; no unit-test framework, no CI workflow |

### Main user-facing workflows
First-run registration/login; dashboard; planner & auto-blocking; calendar & NL event plotting; tasks (create/update/complete/recur/batch/agent delegation); alarms, timers, focus sessions, monitor daemon notifications; documents with wiki links and semantic search; file hub with upload/download/tagging; chat (streaming, voice, image, regeneration); settings/key vault; 3D spatial room and study focus room; OS/IoT controls; scheduled OpenJarvis runs.

---

## 2. Baseline checks (verified, pre-change)

| Check | Command | Result |
| --- | --- | --- |
| Dependency tree | `npm ls --depth=0` | Installed; one **extraneous** package (`@tybys/wasm-util`) |
| Type check | `npm run typecheck` | **PASS** (no errors) |
| Lint | `npm run lint` | **PASS** (no errors) |
| Production build | `npm run build` | **PASS** (37 routes compiled; ~2.2 min) |
| Voice test suite | `npm run test:voice` | **FAIL** — `ReferenceError: fetch is not defined` in `tests/realtime-voice.cjs` VM sandbox (pre-existing harness defect) |
| OpenJarvis suite | `npm run test:openjarvis` | **FAIL** — Python module `openjarvis` not installed in this environment (pre-existing environment dependency) |
| Gateway suite | `npm run test:gateways` | **FAIL** — `getSessionUser is not a function` from stale mock in `tests/free-gateways.cjs` (pre-existing harness defect) |
| Database readiness | direct `pg` query using `.env` | **FAIL** — `ECONNREFUSED` (no local PostgreSQL running; DB-backed flows could not be exercised) |
| Migration check | `drizzle-kit` config present | No migration history; `db:push` only — not verifiable/reversible |
| Secret scan | grep for common key formats in tracked source | No hardcoded credential values found; `.env` is gitignored (variable names only inspected) |
| Dependency audit | `npm audit --omit=dev --audit-level=moderate` | **FAIL** — 3 vulnerabilities (1 critical, 2 high): Next.js 16.2.6 (multiple advisories incl. RCE/SSRF), bundled PostCSS, and `sharp`. `npm audit` (incl. dev) reports 14. Fix requires upgrading Next to 16.4.6 (minor, within v16) and patched PostCSS/sharp. |

No git repository is present, so commit history could not be audited for secrets.

---

## 3. Findings

Severity: **P0** critical (security/data-loss/availability), **P1** high, **P2** medium, **P3** low.

### P0 — Critical

1. **Authenticated arbitrary OS command execution (RCE).** `src/lib/kernel.ts::executeSafeCommand` passes the client-supplied command directly to `child_process.exec` (shell). The declared `ALLOWED_CMD_PREFIXES` allowlist is **never used**; only a weak regex blocks a handful of strings. Commands such as `echo x; curl … | sh` or `cat … && …` execute with the app user's privileges. Reachable via `POST /api/kernel/exec`, `POST /api/kernel/multi-intent`, and the `kernel_execute_command` AI tool. Indirect prompt-injection from web/file content can reach the tool path.
2. **Unauthenticated event stream.** `GET /api/kernel/bus` has no session check; any caller can subscribe to workspace/agent/IoT events.

### P1 — High

3. **No request validation on many endpoints.** `await req.json()` is unguarded in `settings/test`, `kernel/exec`, `kernel/agent`, `kernel/iot`, `kernel/multi-intent`, `tasks/autoblock`, `tasks/batch`, `focus`, `ai/plot`, `ai/subtasks`, `ai/file-tags`, `search`, `tts`, `voice/biometric`, `openjarvis/run`, `chat` (via helper). Malformed JSON yields unhandled 500s; several endpoints accept unbounded arrays/strings (DoS) and non-null-checked typed fields.
4. **Missing authorization checks.** `POST /api/kernel/agent` accepts an arbitrary `taskId` and runs the agent for that task's owner without verifying the caller owns it (IDOR once multi-user exists). `runAutonomousTaskAgent` is also fire-and-forget in `tools.ts` (unhandled rejection, unbounded concurrent runs).
5. **No authentication on TTS endpoints.** `/api/tts` GET and POST can be used by unauthenticated callers (resource/cost abuse).
6. **Weak single-owner registration concurrency.** `countUsers()` then insert is not atomic; two concurrent registrations with different emails can both create owners. Login unconditionally inserts a workspace row on every sign-in (unbounded duplicates).
7. **No anti-brute-force controls.** `/api/auth/login` has no rate limiting and leaks timing/user existence via early return before scrypt verification.
8. **SSRF via settings test.** `POST /api/settings/test` accepts a user-supplied `key` used as the SearXNG base URL in `searxngSearch`, allowing the server to fetch arbitrary HTTP(S) hosts. Error messages echo upstream text (possible key leakage in `serpapi` URL errors).
9. **Notification deduplication race.** `monitor` does `SELECT` then `INSERT` on `dedupe_key` with no unique constraint; concurrent polls create duplicate alarms/timers/notifications. Alarm firing has a further TOCTOU window in its 2-minute window.
10. **No versioned migrations / no backup procedure.** `npm run db:push` mutates schema without review, rollback, or safe execution strategy. Missing indexes and FKs on `userId`; no uniqueness on `workspaces.owner_id` or notification dedupe keys.
11. **Silent DB failures.** `getSessionUser()` and `recallMemories()` swallow all exceptions and return "not logged in"/fallback data; a database outage is indistinguishable from an expired session.
12. **Secrets stored in plaintext** in `user_settings`/`settings` (API keys) and 30-day bearer sessions in DB. No encryption-at-rest, no key rotation guidance, no session cleanup/rotation.
13. **Test harness is broken.** All three `npm test:*` scripts fail before exercising application logic (missing `fetch` in VM sandbox, stale mock export, missing optional Python package). There is no automated regression, security, or integration suite.

### P2 — Medium

14. **Inconsistent error responses.** Several routes return raw `err.message` (including upstream provider text) to clients; no structured error envelope or correlation IDs; no central logging.
15. **CSP absent.** `next.config.ts` sets nosniff/referrer/frame/permissions headers but no Content-Security-Policy.
16. **Unbounded background work.** `void indexManualDocument`, `void ingestFileChunks`, `void runAutonomousTaskAgent`, fire-and-forget `deepResearch` jobs; no bounded queues, retries, or backoff.
17. **Report endpoint can 500** on a malformed `month` query (`Invalid Date`), and `focus`/`ai/plot` coerce unvalidated numeric/string inputs into `NaN`/`undefined`.
18. **Large in-memory caches/maps** without eviction (`keyCache`, SSE listener set, future rate-limit maps) — potential growth over long uptime.
19. **Missing documentation files** referenced by README: `docs/VOICE-ASSISTANT.md`, `docs/OPENJARVIS.md`.
20. **Extraneous dependency** in `node_modules`; no scheduled dependency update/audit in CI.

### P3 — Low

21. Buttons in sidebars/rails rely on `title` attributes rather than `aria-label`; some icon-only controls are not explicitly labelled for screen readers.
22. Voice biometric profile is explicitly a passphrase + spectral heuristic, not cryptographic authentication — needs clear documentation of limits (already noted in code, not in docs).
23. No `robots`/favicon metadata; cosmetic only for a loopback app.

---

## 4. Prioritized remediation plan

1. **P0:** replace shell command execution with an allowlisted, shell-free `execFile` implementation; authenticate the kernel event bus.
2. **P1:** shared HTTP validation/error helpers and apply to every route; enforce ownership on agent runs; authenticate TTS; add bounded rate limiting to auth/expensive endpoints; make registration atomic and workspace creation idempotent; remove user-controlled SSRF input; add notification dedupe uniqueness + atomic fires; introduce Drizzle migrations with safe, idempotent SQL; stop swallowing DB errors.
3. **P2:** structured logging with correlation IDs, health/readiness endpoints, CSP, bounded background work with error capture, input coercion fixes, repair test harness, add unit + security + DB-gated integration tests, CI workflow, dependency audit.
4. **P3:** accessibility labels on icon-only controls, missing docs, hygiene.

Progress and verification results are tracked in `docs/PRODUCTION_READINESS_PROGRESS.md`.

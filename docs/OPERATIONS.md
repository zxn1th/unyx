# Unyx — Operations Guide

**Status:** guidance for a **local, single-user installation**. Hardening and the full-stack completeness pass are complete; database-backed verification was executed against PostgreSQL 18.6 on 2026-11-27 and extended on 2026-12-28 (see §8 and `DATABASE_OPERATIONS.md` §7). Unyx is **not declared production-ready** because stored provider keys are not encrypted at rest and no live browser/on-call operational stack was exercised. The previously unrestricted OpenJarvis `shell_exec` is now sandboxed (shell-free allowlist, path confinement, minimal environment); the sidecar's file-write and scheduler tools remain powerful local capabilities. See `FINAL_PRODUCTION_READINESS_REPORT.md` for the verdict.
**Basis:** Phase 0 baseline, Phases 1–11 hardening on 2026-11-27, and Phase 12 full-stack audit/fixes on 2026-12-28. Final commands executed are recorded in §8 and in `PRODUCTION_READINESS_PROGRESS.md`.
**Secret policy:** variable and setting **names** only. Never print, quote or paste `.env`, token, session or API-key values into logs, docs or tickets.

---

## 1. Deployment model

- Next.js `16.4.6` App Router app, React `19.2.6`, TypeScript `5.9.3`. `next`, `eslint-config-next` and `postcss` were upgraded from the vulnerable baseline versions; `npm audit --omit=dev --audit-level=moderate` now reports **0** vulnerabilities.
- PostgreSQL via Drizzle ORM `0.45.2`. Schema management uses **versioned migrations** (`drizzle/`, `db:migrate`) for new databases; `npm run db:push` is retained for disposable/dev databases and for upgrading legacy push-managed installations (see `DATABASE_OPERATIONS.md`).
- `npm run dev` binds `127.0.0.1`; `npm run start` binds `127.0.0.1:3000`.
- `src/proxy.ts` rejects API requests whose `Host` is not `localhost`, `127.0.0.1` or `[::1]` (optionally with a port), rejects cross-site `Origin`, and rejects `Sec-Fetch-Site: cross-site`. Its matcher covers **`/api/:path*` only** — page routes rely on the loopback bind, not on this proxy.
- `next.config.ts` sets `nosniff`, `Referrer-Policy`, `X-Frame-Options`, a `Permissions-Policy` and a `Content-Security-Policy`. The CSP still allows `'unsafe-inline'`/`'unsafe-eval'` scripts and inline styles because the current Next/Tailwind/runtime stack needs them; it is a defence-in-depth header, **not** a strict XSS containment boundary.
- The app can read/write real Desktop/project files with the current account's privileges; command execution is restricted by shell-free allowlists in `src/lib/kernel.ts` and `scripts/openjarvis-shell-policy.py`. The OpenJarvis file-write and scheduler tools remain powerful local capabilities. **Do not expose it to the public internet or an untrusted LAN.**
- Single-owner model: the first registered account owns the workspace; later registrations are rejected. Registration is serialized with `pg_advisory_xact_lock` and workspace creation is idempotent. Scheduled OpenJarvis runs are sponsored by the first registered account regardless of who is signed in.

---

## 2. Start, stop and readiness

### Manual (any platform)

```sh
npm ci
# ensure .env has DATABASE_URL and PostgreSQL is running
npm run db:migrate   # new database; see DATABASE_OPERATIONS.md for legacy DBs
npm run build
npm run start        # 127.0.0.1:3000
```

For development use `npm run dev` instead of build/start. Only one server may own port `3000`.

### macOS / Windows launchers

`start_unyx.command` execs `start_unyx.sh`. The shell launcher creates `.env` from `.env.example` if missing, verifies `DATABASE_URL`, installs dependencies if needed, unloads the existing web launch agent, runs `npm run build`, runs `scripts/install-openjarvis-services.py`, then polls `http://127.0.0.1:3000/api/health` up to 60 times and opens the app on success. `start_unyx.bat` performs the same flow on Windows with a foreground server process.

**Fixed launcher defect:** both launchers originally polled `/api/bootstrap`, which requires a session and returned `401` to an unauthenticated readiness `curl`. They now poll the unauthenticated `/api/health` probe.

### Stopping

- Foreground dev/start: `Ctrl-C` in the terminal.
- macOS per-user agents: `launchctl bootout gui/<uid> ~/Library/LaunchAgents/local.unyx.web.plist` (and `local.unyx.openjarvis.plist` / `local.unyx.database.plist` where installed). The install script writes these plists without administrator rights.
- Stop the Python service before schema changes: it has an in-process scheduler with a 15-second poll interval.

### Health check

`GET /api/health` executes `select 1` through Drizzle and returns:

- HTTP `200` with `{"ok": true, "status": "ready", "database": "connected", ...}` when the DB query succeeds.
- HTTP `503` with `{"ok": false, "status": "degraded", "database": "unavailable"}` when it fails.

It has no session check, but the API host allowlist still applies. It is a liveness/DB probe only — it does not check migrations, seed state, provider keys, OpenJarvis, disk space or background jobs.

---

## 3. Configuration categories (names only)

**Environment / `.env`** (`KEY_NAMES` in `src/lib/context.ts` and the `.env.example` template):

- Database: `DATABASE_URL` (mandatory).
- Model providers: `GEMINI_API_KEY`, `GROQ_API_KEY`, `NVIDIA_API_KEY`, `OPENROUTER_API_KEY`, `HF_TOKEN`, `CEREBRAS_API_KEY`.
- Search / local services: `SERPAPI_API_KEY`, `TAVILY_API_KEY`, `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `SEARXNG_BASE_URL`.
- Optional secure-cookie opt-in: `SESSION_COOKIE_SECURE=true` for HTTPS reverse-proxy deployments (default `false` so local HTTP keeps working).
- `src/lib/context.ts` supplies built-in defaults for the Ollama URL/model when those names are unset; it does not require a cloud key for planner/calendar/notes.

**Database-backed settings** (plaintext text values in `settings` / `user_settings`): the provider names above, plus preferences `UNYX_VOICE`, `UNYX_VOICE_PREFS`, `UNYX_MODEL`, `SYSTEM_INITIALIZED`, `VOICE_BIOMETRIC_PROFILE`, and legacy `ZORVEX_VOICE`. Resolution order is **per-user row → system setting → environment variable**; `/api/settings` masks values for display and accepts only an allowlisted set of keys.

**Local files:** `.openjarvis/token` (shared bearer token for the Python sidecar and the Next callback), `.openjarvis/schedule.sqlite3` (scheduler state), `.openjarvis/*.log` and `.error.log` (service output). The token file must be operator-created and permission-restricted; no token value belongs in source control or documentation.

Do not rename or delete environment variables without checking both `src/lib/context.ts` and `.env.example`. Legacy voice preferences (`ZORVEX_VOICE`, `zorvex.voice` in localStorage) are still migrated on first use.

---

## 4. Session and authentication operations

- Passwords are scrypt hashes with a per-user salt, stored as `scrypt:<salt>:<hash>`; comparisons are constant-time. Unknown users go through a dummy scrypt verification to reduce user-enumeration timing. No password-reset flow exists.
- Sessions are random 32-byte tokens stored in `sessions`, delivered in the HttpOnly cookie **`unyx_session`**, `SameSite=Lax`, `Path=/`, with a 30-day expiry. `Secure` is opt-in via `SESSION_COOKIE_SECURE`. Only one active session per account is kept.
- Every authenticated request re-checks expiry against the database. Logout deletes the session row and cookie. There is no session rotation, reaper for expired rows, MFA or device-management UI; expired rows accumulate until cleaned with reviewed SQL.
- `getSessionUser()` now **logs and rethrows database failures** instead of returning `null`. A DB outage surfaces as HTTP `500` with a request ID, not a misleading logout. Check `/api/health` first.
- Login is rate-limited by IP (30/15 min) and by account email (8/15 min); registration is limited to 5/hour.
- Provider credentials and voice prefs are per user; scheduled OpenJarvis runs use the first account, not the current session.

---

## 5. Logging, monitoring and current gaps

**Present**

- Structured JSON logging in `src/lib/log.ts`: timestamp, level, event, redaction of secret-shaped keys/values, and `newRequestId()` correlation IDs. `serverError()` logs internally and returns a generic message plus request ID. Most routes now use these helpers; raw upstream/DB text is sanitized on the hardened routes.
- Bounded in-process fixed-window rate limiting (`src/lib/rate-limit.ts`) and validation helpers (`src/lib/http.ts`) applied across auth, kernel, chat, search, AI, upload, STT, TTS, monitor and OpenJarvis routes (§6).
- macOS launch agents redirect stdout/stderr to `.openjarvis/local.unyx.*.log` and `.error.log`; the OpenJarvis service runs with `access_log=False`.
- `/api/monitor` evaluates alarms, timers, overdue tasks, event warnings and telemetry when polled by the open UI. It requires a session and is rate-limited (10/min). Notification dedupe now uses `insert … onConflictDoNothing` against a partial unique index; alarm/timer/event claims use conditional `UPDATE … RETURNING` to avoid TOCTOU races.
- `/api/kernel/bus` is an authenticated SSE stream with a 15-second heartbeat; listener cleanup on abort/cancel.

**Gaps / do not assume**

- Logging helpers are not guaranteed to be applied to *every* future route. Do not treat redaction as comprehensive.
- No centralized log shipper, retention/rotation policy, metrics backend, tracing, uptime probe or alerting is configured. Server console output and launch-agent files are the available evidence.
- In-memory `KernelBus` listeners, rate-limit buckets and TTS pools are per-process; a restart loses them and multiple processes do not share state. A distributed deployment needs shared storage for these.
- Background work (document chunking, agent runs, research, TTS warm-up) is fire-and-forget in places; agent concurrency is capped at 3 and background runs catch/log errors, but there is no bounded durable queue or retry/backoff SLA.
- The tests are sandboxed unit/regression tests; they do not exercise live databases, browsers or external services.

---

## 6. Rate limits and command allowlist

### In-process rate limiting

`src/lib/rate-limit.ts` implements a bounded **fixed-window** map (`MAX_KEYS = 5000`, oldest-key eviction). Keys come from `clientKey(req, scope)`: `x-forwarded-for` first value, else `x-real-ip`, else literal `local`. On this loopback app, ordinary local requests therefore share the `local` bucket. Limits return HTTP `429` with `retryAfterSeconds`. Not persisted, not shared across processes, resets on restart. It is abuse friction for a single host, **not** a distributed or adversarial-grade control.

| Scope | Limit | Window |
| --- | --- | --- |
| `register` | 5 | 1 hour |
| `login:ip` | 30 | 15 min |
| `login:<email>` | 8 | 15 min |
| `kernel:exec` | 30 | 1 min |
| `kernel:agent` | 5 | 1 min |
| `kernel:multi-intent` | 20 | 1 min |
| `chat`, `chat-stream` | 60 | 1 min |
| `search` | 60 | 1 min |
| `ai-plot`, `ai-subtasks`, `ai-file-tags` | 30 | 1 min |
| `stt` | 30 | 1 min |
| `tts:warm` | 10 | 1 min |
| `tts:speak` | 40 | 1 min |
| `monitor:poll` | 10 | 1 min |
| `openjarvis-run` | 30 | 1 min |
| `settings:test` | 10 | 1 min |

### Shell-free command allowlist

`src/lib/command-policy.ts` + `src/lib/kernel.ts` enforce a shell-free policy for `POST /api/kernel/exec` and the `kernel_execute_command` tool:

- Commands are tokenized without a shell; `;`, `&`, `|`, backticks, `$`, redirects, newlines and similar metacharacters are rejected even inside quotes.
- Only a fixed command set is permitted (`echo`, `date`, `uptime`, `uname`, `whoami`, `pwd`, `free`, `df`, `ps`, `ls`, `git` with `status`/`log`/`branch` only, `cat`, `head`, `tail`, `wc`, `stat`, `find`, `grep`, and version flags only for `node`, `npm`, `pnpm`, `python3`).
- Paths are confined to the workspace, home, Desktop and Documents; `..` and hidden path segments are rejected. `find` forbids execution/deletion-style options.
- Request limits: 512 characters, 24 tokens, 200 characters per token; output truncated; execution timeout clamped to roughly 100 ms–15 s; `execFile(..., { shell: false })` with a minimal environment.
- Rejected commands return an error result with a policy reason rather than executing.
- A Turbopack build warning notes that `process.cwd()` in this server-only module causes whole-project tracing. It is non-blocking and does not affect the runtime policy.

**Important boundary:** the OpenJarvis `jarvis_shell_exec` tool no longer uses the unrestricted Python `ShellExecTool`. `scripts/openjarvis-shell-policy.py` applies a shell-free read-only allowlist, confines paths to the workspace/home/Desktop/Documents, rejects hidden/parent traversal, clamps the timeout to 8 seconds, caps output at 32 KB and gives the child process only `PATH`/`HOME`/`LANG`/`TZ`. `tests/openjarvis-shell-policy.py` verifies these properties offline in `npm test`. The sidecar's file-write and scheduler tools are still powerful: never grant chat/tool access to untrusted users or paste untrusted instructions that could invoke them.

### Local UI security lock

The header includes a convenience lock button. When locked, privileged voice/spatial mutations are paused; a modal accepts the documented local unlock phrase (`unyx unlock`). **This is a local UI guard, not cryptographic authentication** — it is bypassable by a user with devtools and is not tied to the voice-biometric profile, which remains an unfinished building block (see `VOICE-ASSISTANT.md`). Do not rely on it as a security boundary.

---

## 7. Incident response

| Symptom | First checks | Action |
| --- | --- | --- |
| App fails to start / import error mentioning `DATABASE_URL` | `.env` names only, PostgreSQL process, `/api/health` | Set the variable name in `.env`, start DB, run `db:migrate` only if the schema is missing (see `DATABASE_OPERATIONS.md`) |
| `/api/health` returns 503 | PostgreSQL status, connection limits, credentials, locks | Fix DB connectivity; do not debug as an auth problem. `getSessionUser()` rethrows DB failures as 500 |
| Authenticated request returns 500 with a request ID | Structured log for that request ID, `/api/health` | Correlate the log and check DB/upstream health; do not paste secret values into tickets |
| Unexpected logouts | `/api/health`, session expiry count (read-only) | Check DB availability first; review session policy before deleting anything |
| After schema change the app misbehaves | drizzle-kit output, backup availability, verification queries | Stop writers, follow failed-change recovery in `DATABASE_OPERATIONS.md` |
| `429 Too many requests` | Scope in §6, `retryAfterSeconds`, client IP headers | Wait for window reset; do not "fix" by disabling the limiter without an alternative control |
| TTS silent / browser fallback toast | `/api/tts` warm result (authenticated), network to Edge speech endpoint, browser voice list, mic permission | Fallback is expected; check network and browser support; see `VOICE-ASSISTANT.md` |
| STT fails with key/config error | Provider key name status in Settings, `/api/stt` status, Groq upstream | Configure the named key or use the browser fallback; see `VOICE-ASSISTANT.md` |
| Chat reports "OpenJarvis unavailable" | Python service process, token file presence, `GET` health on the local sidecar (with bearer auth), launch-agent error log | Start/reinstall the sidecar; check token and service logs; see `OPENJARVIS.md` |
| Scheduled task did not run | Mac awake?, sidecar alive?, scheduler DB present?, task run logs tool | Check scheduler process and `scheduled_task_runs`; scheduled runs need an awake Mac |
| Suspicious shell/tool activity | Structured logs, command policy rejections, OpenJarvis run logs | Stop the app/sidecar, rotate the shared token and provider keys, review backups; do not expose the service |

Always preserve logs and a pre-change backup before remediation. There is no git repository in this workspace, so source rollback from history is not available.

---

## 8. Verification status, upgrades and accepted risk

**Final checks executed (all pass unless noted):**

| Check | Result |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm run build` | PASS — 36 routes, one non-blocking Turbopack tracing warning |
| `npm test` (9 sandboxed suites) | PASS — 8 suites pass, `openjarvis-integration` skips the optional Python scheduler block with an explicit reason and still runs the JS bridge tests |
| `npm run db:check` | PASS — generated migration files consistent |
| `npm run db:verify` | PASS — 20 tables, 5 indexes, 7 FKs, 0 duplicate dedupe/owner/setting keys, seed marker present (read-only) |
| `npm audit --omit=dev --audit-level=moderate` | PASS — 0 vulnerabilities |
| `npm audit` (including dev) | 4 moderate, all in the `drizzle-kit@0.31.10` dev loader chain (`@esbuild-kit/*` → `esbuild@0.18.20`, dev-server CORS advisory) |

**Dependency upgrades applied:** `next` and `eslint-config-next` `16.2.6` → `16.4.6`, `postcss` → `8.5.34`, plus an `overrides` entry pinning `typescript-eslint` to `8.74.0` (cleared 7 of the 11 dev advisories by pulling patched `minimatch@11`). The remaining 4 dev advisories have no safe upgrade path: npm's only "fix" is a breaking downgrade of `drizzle-kit` to `0.18.1`, which would break the migration tooling. They affect a dev-only tool that is not in the production bundle and is not exposed to a network, so they are **accepted** with this rationale. Re-check on each dependency bump.

**Database-backed verification (executed 2026-11-27 on PostgreSQL 18.6):** a real backup was taken, a scratch copy was used to preview `db:push` (three additive indexes only), the live `app_db` received those indexes, `db:migrate` succeeded on a fresh database (20 tables + bookkeeping table + 5 indexes + 7 FKs), and the app was exercised against a scratch copy: registration 200, login 200, authenticated CRUD 201/200, second registration 403, malformed JSON 400, safe command executed / injected command rejected, TTS authenticated 200 vs 401 unauthenticated, and five concurrent monitor polls produced one notification with zero duplicate dedupe keys. Full details in `DATABASE_OPERATIONS.md` §7.

**Session maintenance:** `npm run sessions:reap` reports expired sessions without deleting anything; `npm run sessions:reap:apply` deletes **only** rows with `expires_at <= now()` and never prints tokens. Logging in already rotates the user's single active session, so this is cleanup for accounts that never return. Both modes were tested on a scratch DB (one expired + one active row; only the expired row was removed) and the dry-run was checked against the live `app_db`.

**CI:** `.github/workflows/ci.yml` runs the full verification table against an ephemeral PostgreSQL 18 service on push/PR, including `scripts/ci-smoke.cjs` (17 HTTP assertions) and `npm run db:verify`. The smoke script refuses to run unless `UNYX_SMOKE_ALLOW_MUTATIONS=1` is set, so it cannot accidentally claim a real workspace's first-owner slot. The complete sequence was rehearsed locally on a fresh scratch DB and passed; the workflow has not run on GitHub because no repository exists yet.

**Not verified:** a live browser/microphone walkthrough, Groq STT, the OpenJarvis sidecar (optional Python package unavailable), full-text search under realistic load, restore over a live target during a maintenance window, or public exposure. No public deployment was performed or approved.

**Accepted risk until/unless a distributed deployment is undertaken**

- Keep the app loopback-only, behind the current account's OS permissions; never reverse-proxy it to the internet.
- Keep `DATABASE_URL`, `.openjarvis/token` and provider keys local, permission-restricted and out of issue reports; rotate manually if exposed.
- Keep verified DB backups because schema changes are not automatically reversible.
- Do not rely on the voice-biometric endpoint or the local UI lock as authentication.
- Treat OpenJarvis `shell_exec` as a restricted read-only command runner, but treat file-write/web-search/scheduler tools and scheduled runs (which act under the first owner's context) as full local capabilities.
- Treat rate limits as best-effort single-host friction and logs as incomplete; monitor manually during unusual activity.

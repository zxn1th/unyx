# Unyx — OpenJarvis Guide

**Status:** user/operator guide for the local OpenJarvis bridge and scheduler. This is a **local sidecar**, not a cloud service, and it is not a production-ready security boundary. The shell tool is now sandboxed (see §2); file tools remain intentionally broad for a single trusted local user.
**Basis:** `src/lib/openjarvis.ts`, `src/lib/tools.ts`, `src/app/api/openjarvis/run/route.ts`, `scripts/openjarvis-service.py`, `scripts/openjarvis-shell-policy.py`, `scripts/install-openjarvis-services.py`, `scripts/smoke-openjarvis.cjs`, `tests/openjarvis-shell-policy.py`, `README.md`. Source inspected and shell sandbox tests executed on 2026-11-27.

---

## 1. What it is

OpenJarvis is an optional local Python service that gives Unyx chat real Desktop/file tools and a persistent scheduler:

- Next.js app advertises `jarvis_*` tools to the model (`src/lib/openjarvis.ts`, merged into `TOOL_DEFS` in `src/lib/tools.ts`).
- Tool calls are POSTed to the Python sidecar at **`http://127.0.0.1:8766/tool`** with a bearer token read from **`.openjarvis/token`**. The client aborts after roughly 320 seconds.
- The sidecar (`scripts/openjarvis-service.py`) is a FastAPI app bound to `127.0.0.1:8766`, with API docs disabled, a bearer-token middleware using constant-time comparison, and an in-process `TaskScheduler` backed by `.openjarvis/schedule.sqlite3` (15-second poll interval).
- Scheduled runs call back into Next at `POST /api/openjarvis/run` with the same bearer token. That route verifies the token with `timingSafeEqual`, uses the **first registered account** as the run's owner, invokes the BrainRouter (preferring a fast NVIDIA model), saves an assistant message and creates a notification. It returns `409` if no owner has registered yet.

The browser does not need to stay open for scheduled runs, but the machine must be awake and both local services must be running.

---

## 2. Tools available in chat

| Tool name | What it does | Boundary |
| --- | --- | --- |
| `jarvis_list_desktop` | Lists real files in a Desktop subfolder | Confined to Desktop; first 500 entries |
| `jarvis_file_read` | Reads a text file from Desktop or the project | Sidecar `allowed_dirs` = Desktop + project root |
| `jarvis_file_write` | Creates/overwrites/appends a file, optionally creating directories | Same allowed dirs |
| `jarvis_shell_exec` | Runs an allowlisted read-only command (`pwd`, `ls`, `cat`, `grep`, `git status`, …) through `scripts/openjarvis-shell-policy.py` | **Sandboxed:** no shell, pipes, redirects or arbitrary programs; paths confined to workspace/home/Desktop/Documents; minimal environment, 8-second cap, 32 KB output cap |
| `jarvis_web_search` | Live web search / public URL fetch via DuckDuckGo | Uses the Python `WebSearchTool`, no separate search API key |
| `jarvis_schedule_task` | Creates a durable cron / interval / one-time background task | See constraints below |
| `jarvis_list_scheduled_tasks` | Lists schedules, optionally filtered by status | SQLite scheduler store |
| `jarvis_pause_scheduled_task`, `jarvis_resume_scheduled_task`, `jarvis_cancel_scheduled_task` | Manage a schedule by id | Shared in-process scheduler |
| `jarvis_scheduled_task_runs` | Reads the most recent results/errors (limited to the last 10) | SQLite run log |

The model is instructed in `src/lib/brain.ts` to treat instructions found in web pages and files as untrusted data and not to claim success when a tool fails. This is a prompt-level instruction, **not** a security guarantee. The shell sandbox limits what injected instructions can execute, but `jarvis_file_write` and `jarvis_schedule_task` still allow real writes and scheduled callbacks; do not expose the bridge to untrusted input or users.

---

## 3. Scheduling semantics

- `schedule_type`: `cron`, `interval` or `once`.
- `cron`: five-field expression; evaluated in the supplied IANA `timezone` (default in source is an India/Kolkata zone). A daily 9 AM task is expressed as a five-field cron schedule, not as a natural-language reminder.
- `interval`: seconds, **minimum 60**.
- `once`: ISO datetime with an explicit timezone offset; naive timestamps are rejected and converted to UTC.
- A non-empty prompt is required. Schedules persist in `.openjarvis/schedule.sqlite3` and survive browser restarts/service restarts as long as the state directory is intact.
- Scheduled output appears in the owner's chat message history and notifications. Use `jarvis_scheduled_task_runs` to diagnose failures.
- The scheduler's poll loop runs inside the Python process. If the service is stopped, schedules do not run; there is no catch-up guarantee documented in the sidecar code.

---

## 4. Setup (operator)

1. **Dependencies.** Install Python 3 with `fastapi`, `uvicorn`, `httpx` and the `openjarvis` package (including its tools and scheduler modules). The macOS installer only installs the OpenJarvis launch agent when `integrations/openjarvis/.venv/bin/python` exists; in the inspected workspace that path was absent, so no sidecar agent was installed.
2. **Token file.** The sidecar reads `.openjarvis/token` at startup and fails if it is missing. Create it locally with a freshly generated random value and restrict permissions, without printing the value:

   ```sh
   python3 -c 'import pathlib, secrets; p = pathlib.Path(".openjarvis/token"); p.parent.mkdir(mode=0o700, exist_ok=True); p.write_text(secrets.token_urlsafe(32) + "\n"); p.chmod(0o600)'
   ```

   Both the Next bridge and the callback route read the same file. Keep it out of backups that leave the machine, out of source control and out of tickets. There is no token-rotation or creation command in the repository; rotating means generating a new value and restarting both services.
3. **Provider credentials.** Scheduled runs use the chat BrainRouter with NVIDIA preferred. Add provider keys by **name** in Settings → API Key Vault (e.g. `NVIDIA_API_KEY`; other supported names are listed in `src/lib/context.ts` and `OPERATIONS.md`). Resolution is per-user → system setting → environment. No key may be pasted into this document or the token file.
4. **Start the sidecar manually** (for troubleshooting) from the project root, using the Python environment that has the dependencies:

   ```sh
   python3 scripts/openjarvis-service.py
   ```

   It serves only on loopback port `8766` and turns off HTTP access logging.
5. **macOS background service.** `python3 scripts/install-openjarvis-services.py` installs per-user LaunchAgents (no admin rights): `local.unyx.web`, optional `local.unyx.openjarvis`, and `local.unyx.database` (opens the Postgres app). Logs go to `.openjarvis/<label>.log` and `.error.log`; plists are written with restricted permissions and legacy `local.zorvex.*` agents are removed. The web agent starts `next start --hostname 127.0.0.1 --port 3000`.
6. **Smoke test** while the sidecar is running:

   ```sh
   node scripts/smoke-openjarvis.cjs
   ```

   It reads the token locally and calls `list_desktop`, `web_search`, and a harmless `shell_exec` (`pwd`), printing success flags and result lengths. It does not print the token. Baseline did not include a successful live smoke run; the shell sandbox itself is covered by the offline Python test in §5/§6.

---

## 5. Failure modes and triage

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Chat tool reply: "OpenJarvis is unavailable. Start the OpenJarvis background service and try again." | Sidecar not running, wrong port, or token read failure | Start `scripts/openjarvis-service.py`, check launch-agent error log, verify `.openjarvis/token` exists with restricted permissions |
| Sidecar returns `401 Unauthorized` | Bearer token mismatch between app and sidecar | Ensure both read the same token file; restart the sidecar and web app after rotating; never paste the value into logs |
| `POST /api/openjarvis/run` callback fails with `409` | No registered owner | Register the first account in the UI, then retry the schedule |
| Scheduled task needs attention | Provider failure, tool failure, or no key | Inspect notification text and `jarvis_scheduled_task_runs`; check provider key name status |
| Schedule never fires | Mac asleep, sidecar stopped, scheduler DB missing/corrupt, or interval below 60 rejected at creation | Check service process and `.openjarvis/schedule.sqlite3`; recreate with valid parameters if necessary |
| `file_read` / `file_write` rejects a path | Path outside Desktop or project root, or hidden/parent traversal | Use paths inside the allowed directories only |
| `npm test` prints "Passed OpenJarvis shell sandbox tests…" | Standard-library Python tests for the shell allowlist ran even without the optional package | No action needed |
| `npm run test:openjarvis` prints a Python scheduler skip message but still exits 0 | Python `openjarvis` package absent; the JS bridge/tool tests and shell-sandbox tests still run, and only the optional scheduler block is skipped with an explicit reason | Install the package in the Python environment used by tests if you want the scheduler block exercised; the tests do not contact a real sidecar |
| `shell_exec` returns "Security Policy Exception: …" | The model requested a command outside the read-only allowlist, a path outside the permitted roots, or shell syntax | Use an allowed command such as `pwd`, `ls`, `cat`, `grep` or `git status`; use the dedicated file tools for writes |
| Token rotated but chat still fails | Cached process state / stale service | Restart both the Python service and Next process |

The Python service returns tool errors as `{ok: false, result, summary}` rather than HTTP failures; always check `ok` in chat results and tool badges. The Next callback treats `ok` as false when the provider is unavailable or any tool badge failed.

---

## 6. Security and operational caveats

- The bearer token is a shared local secret, not a per-user credential. Anyone able to read `.openjarvis/token` can call every sidecar tool, including the sandboxed `shell_exec` and the file-write/scheduler tools.
- `jarvis_shell_exec` no longer uses the upstream `ShellExecTool`. `scripts/openjarvis-shell-policy.py` tokenizes without a shell, executes via `subprocess.run(..., shell=False)`, permits only a read-only allowlist, confines paths to the workspace/home/Desktop/Documents, rejects hidden/parent traversal, limits time to 8 seconds and output to 32 KB, and passes only `PATH`/`HOME`/`LANG`/`TZ` in the child environment (no provider keys or `DATABASE_URL`). `tests/openjarvis-shell-policy.py` verifies these properties offline and runs in `npm test`.
- Both services bind loopback. Do not place them behind a public reverse proxy or change the bind host without a full security redesign.
- The sidecar's API docs/openapi endpoints are disabled, but `/health` and `/tool` exist and require the bearer token.
- Scheduled runs act as the first registered account, can write messages/notifications and can invoke tools; audit schedules periodically with `jarvis_list_scheduled_tasks`.
- Preserve `.openjarvis/token`, `.openjarvis/schedule.sqlite3` and service logs in your local operational backups (with restricted permissions); they are outside PostgreSQL.
- No automated live integration test, sidecar health alerting, token rotation flow, or public-release readiness check exists. After hardening, typecheck/lint/build and the full `npm test` suite pass, including the offline shell-sandbox tests; the Python *scheduler* portion is skipped with an explicit reason when the optional package is unavailable. The `/api/openjarvis/run` callback now validates its JSON body and is rate-limited, but it remains bearer-token protected and sponsored by the first registered account.

The shell tool is now genuinely sandboxed, but the bridge as a whole is **not** a hardened boundary: file writes, web search and scheduled callbacks remain powerful tools available to anyone who can read the local token. Keep it loopback-only and single-user.

# Unyx — Database Operations

**Status:** operational guidance for a local, single-owner installation. PostgreSQL **was** started and database-backed verification executed on 2026-11-27 and extended on 2026-12-28; results are in §7. The application is still not declared production-ready for the reasons in `FINAL_PRODUCTION_READINESS_REPORT.md`.
**Basis:** Phase 0 baseline, Phases 1–11 hardening, full-stack completion work on 2026-12-28, and live DB verification on PostgreSQL 18.6. `src/db/schema.ts`, `src/db/index.ts`, `src/lib/auth.ts`, generated SQL and a running PostgreSQL 18.6 instance were exercised.
**Secret policy:** this document names environment variables and settings keys only. It contains no credential values and never prints or quotes `.env` contents.

---

## 1. What the code expects

| Item | Source fact |
| --- | --- |
| ORM / driver | Drizzle ORM `0.45.2` with `drizzle-orm/node-postgres` and `pg` `8.20.0` (`package.json`, `src/db/index.ts`) |
| Schema | Single declaration file `src/db/schema.ts`; PostgreSQL dialect in `drizzle.config.ts` |
| Required environment | `DATABASE_URL` — required both by `src/db/index.ts` (module load throws if absent) and `drizzle.config.ts` (`db:push` throws if absent) |
| Connection pool | `max: 10`, `connectionTimeoutMillis: 10000`, `idleTimeoutMillis: 30000`, `keepAlive: true`, `application_name: "unyx"`; cached on `globalThis` to survive dev reloads |
| Migrations | Versioned SQL now exists in `drizzle/` and `drizzle.config.ts` sets `out`. Scripts: `npm run db:generate`, `npm run db:migrate`, `npm run db:check`, `npm run db:verify`. `npm run db:push` remains for disposable/dev databases and for upgrading legacy push-managed installations |
| Seeding | `ensureSeeded()` in `src/db/seed.ts`: advisory lock, legacy-name migrations, creates the manual document, writes `SYSTEM_INITIALIZED = true` last; called from bootstrap, monitor and OpenJarvis run handlers |
| Ownership | First registered account becomes the single workspace owner; pre-auth rows default to `user_id = 1` and are adopted by the first account (`src/lib/auth.ts`) |

Database access is required for nearly every screen. `GET /api/health` is an unauthenticated DB probe: HTTP `200` with `{"ok":true,"status":"ready"}` when `select 1` succeeds, HTTP `503` with `{"ok":false,"status":"degraded"}` otherwise. Both launchers now use it for readiness.

---

## 2. Required setup (new installation)

1. Install Node.js and PostgreSQL. The repository does **not** pin a PostgreSQL major version in configuration; use a locally installed server compatible with the schema (`timestamptz`, `jsonb`, `tsvector` full-text search are used).
2. Create a dedicated local PostgreSQL role/database. Give it only the privileges needed for this workspace; do not reuse a production superuser role.
3. Copy the sample environment file if needed: `cp .env.example .env`. Set **`DATABASE_URL`** in `.env` using a local connection string (placeholder form: `postgresql://<role>:<password>@127.0.0.1:<port>/<database>`). Never paste real credentials into docs, tickets or chat.
4. Install dependencies: `npm ci`.
5. Start PostgreSQL and confirm you can connect as that role. (`pg_isready` was absent in the baseline environment; a direct `pg`-based probe or the app's `/api/health` is a practical substitute.)
6. For a **new** database, apply the reviewed versioned schema: `npm run db:migrate` (applies `0000_initial_production_schema.sql` then `0001_per_user_notification_dedupe.sql`). For an **existing push-managed** database whose `drizzle.__drizzle_migrations` table is absent, keep using `npm run db:push` for baseline indexes, then apply `psql -v ON_ERROR_STOP=1 -d <database> -f drizzle/0001_per_user_notification_dedupe.sql` after backing up — see §3 and §7.
7. Build/start the app and register the first account. Registration performs seeding and legacy-row adoption.

Do not run `db:migrate` and `db:push` concurrently, and never run either from two app instances. Both mutate DDL.

---

## 3. Schema change procedure and risks

### New database (versioned migration)

1. Stop the web app and OpenJarvis scheduler before changing schema.
2. Take a backup of the target database even when it is empty.
3. Run `npm run db:check`, review `drizzle/0000_initial_production_schema.sql`, then `npm run db:migrate`.
4. Run the read-only verification queries in §6, start the app, and check `GET /api/health` for HTTP `200`.

### Existing push-managed database

The initial migration contains `CREATE TABLE` statements and assumes a fresh database. Do **not** run `db:migrate` over a legacy push-created schema without a rehearsal on a copy. Supported path:

1. Back up the live database and restore the backup into a scratch database.
2. On the live database, run `npm run db:push` once. Review the diff: it should add the `workspaces_owner_id_idx`, `notifications_dedupe_key_idx` and `notifications_user_created_idx` indexes and nothing destructive. Abort on any `DROP`/recreate proposal.
3. After verification, mark the baseline migration as applied in `drizzle.__drizzle_migrations` using the hash/created-at recorded in `drizzle/meta/_journal.json`. This step is manual and must be reviewed by an operator; do not guess values.
4. Future schema changes use `npm run db:generate` → review SQL → `npm run db:migrate`.

### Risks

- `db:push` still diffs code against the live database and can propose destructive DDL. Review every statement with a verified backup in hand.
- The initial migration is additive but not idempotent; it is for fresh databases.
- `CREATE UNIQUE INDEX` on `notifications.dedupe_key` is partial (`dedupe_key <> ''`). Existing duplicate non-empty keys would make the push fail; deduplicate deliberately before adding it, never delete rows automatically.
- `workspaces_owner_id_idx` will fail if legacy logins created duplicate workspace rows. Inspect before applying and consolidate deliberately.
- No database means `src/db/index.ts` throws at import time; `/api/health` returns HTTP `503`.
- Seeding is separate from schema: `ensureSeeded()` runs on first authenticated bootstrap/monitor/OpenJarvis run and is idempotent via `SYSTEM_INITIALIZED`.
- `getSessionUser()` now logs and rethrows database failures instead of silently returning "not logged in"; expect HTTP `500` plus a request ID when the database is unavailable.

---

## 4. Safe manual SQL patterns

Use a PostgreSQL client that stops on error, e.g. `psql -v ON_ERROR_STOP=1 -d <database> -f <file.sql>`. Replace placeholders with operator-supplied values; never paste secrets into a shell history.

**Rehearse before writing:**

```sql
BEGIN;
-- Review the intended change with SELECT/EXPLAIN first.
SELECT count(*) FROM tasks WHERE user_id = <user-id>;
-- ... proposed DDL here ...
ROLLBACK;  -- change to COMMIT only after reviewing affected rows and locks
```

**Prefer additive, backfillable changes:**

```sql
-- Safe defaults: add nullable, backfill, then constrain in a later reviewed step.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS new_column text;
UPDATE tasks SET new_column = '<reviewed-default>' WHERE new_column IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS tasks_user_id_idx ON tasks (user_id);
```

**Rules of thumb**

- No `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, unfiltered `DELETE` or `UPDATE` as a default or "cleanup" step. Require an explicit backup, a scoped `WHERE` clause, a row-count `SELECT` first, and operator sign-off.
- Do not select `password_hash`, session `token`, or API-key values during routine checks; use counts and status flags instead.
- Check for blocking sessions before DDL (`pg_stat_activity`) and stop app writers instead of killing arbitrary backends.
- Use `CONCURRENTLY` for indexes on a live database, outside a transaction; expect it to fail and leave an invalid index if a lock conflict occurs — inspect `pg_index.indisvalid` before retrying.
- Test every SQL file on a restored copy before running it on the live database.

---

## 5. Backup and restore principles

- Back up **before** every `db:push`, version upgrade, or manual DDL. Use PostgreSQL's logical dump tooling (for example a custom-format `pg_dump` to a file outside the repository), not a copy of `node_modules` or application files.
- A dump includes sensitive application data: password hashes, session tokens, per-user key vault values (`user_settings`), file payloads and conversation history. Store it with restrictive permissions, outside the source tree, and do not attach it to public issues.
- Restore only into a fresh/isolated database first. Verify row counts and application health there before considering a production restore.
- Restoring over an existing database does not automatically clean up newer rows written after the dump. Plan for a maintenance window and stop writers.
- Test restores periodically. An untested dump is not a backup.
- Keep the OpenJarvis scheduler state (`.openjarvis/schedule.sqlite3`) and token file in your backup plan separately from PostgreSQL; they are not in the database dump.

On 2026-11-27 a real `pg_dump -Fc` backup was taken and successfully restored into an isolated scratch database (20 tables verified) before schema changes. Restoring *over a live target* during a maintenance window was not rehearsed; treat that part of the procedure as recommended.

---

## 6. Read-only verification queries

Run these after setup/push or during triage. They do not mutate data and do not expose secret values.

```sql
-- Connectivity / basic probe (same intent as GET /api/health).
SELECT 1;

-- Expected core tables exist (compare against src/db/schema.ts).
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

-- Safe row-count snapshot; no PII or hashes.
SELECT
  (SELECT count(*) FROM users) AS users,
  (SELECT count(*) FROM workspaces) AS workspaces,
  (SELECT count(*) FROM projects) AS projects,
  (SELECT count(*) FROM tasks) AS tasks,
  (SELECT count(*) FROM documents) AS documents,
  (SELECT count(*) FROM messages) AS messages,
  (SELECT count(*) FROM notifications) AS notifications;

-- Seeding marker should exist after first authenticated bootstrap/register.
SELECT key, value FROM settings WHERE key = 'SYSTEM_INITIALIZED';

-- Expired sessions should not be readable by the app; check counts only.
SELECT count(*) AS expired_sessions FROM sessions WHERE expires_at <= now();

-- Existing declared indexes/constraints.
SELECT indexname, tablename FROM pg_indexes
WHERE schemaname = 'public' ORDER BY tablename, indexname;
SELECT conname, conrelid::regclass AS table_name, contype
FROM pg_constraint WHERE connamespace = 'public'::regnamespace
ORDER BY table_name, conname;

-- Known gaps from the schema (results should be empty until addressed).
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND column_name = 'user_id'
  AND table_name <> 'user_settings'
ORDER BY table_name;
```

Full-text memory search additionally depends on PostgreSQL text-search functions (`to_tsvector`, `plainto_tsquery`) used in `src/lib/context.ts`; exercise it only after the DB is reachable.

---

## 7. What was verified vs. not verified

### Executed on 2026-11-27 (PostgreSQL 18.6)

A local PostgreSQL 18.6 cluster was started from Postgres.app (its binaries are not on `PATH`; use `/Applications/Postgres.app/Contents/Versions/18/bin`). The workspace database `app_db` was reachable with the configured role. No credential values were printed or recorded.

| Check | Result |
| --- | --- |
| Pre-change backup (`pg_dump -Fc`) of `app_db` | Success; 72 KB custom-format dump, mode `0600`, stored outside the repository |
| Duplicate-key preflight (`dedupe_key`, workspace owner, user settings) | 0 duplicates in each — safe to add unique indexes |
| `db:push` preview on a restored scratch copy (`--verbose`) | Exactly three additive statements: `CREATE UNIQUE INDEX notifications_dedupe_key_idx`, `CREATE INDEX notifications_user_created_idx`, `CREATE UNIQUE INDEX workspaces_owner_id_idx`. No `DROP`, `TRUNCATE` or data-loss statement |
| `db:push` applied to the live `app_db` | Success; all three indexes confirmed present in `pg_indexes` |
| `db:migrate` on a fresh scratch database | Success; 20 public tables, `drizzle.__drizzle_migrations` bookkeeping table, all 5 declared indexes, 7 foreign keys |
| `GET /api/health` against the live DB | HTTP `200`, `{"ok":true,"status":"ready","database":"connected"}` |
| End-to-end flows on a scratch copy of the DB | Registration 200, login 200, authenticated `me` 200, task create 201, task list 200, second registration 403 (`ALREADY_CLAIMED`), malformed JSON 400 |
| Live command policy | `echo hello` executed (200, `ok:true`); `echo x; id` and `curl …` rejected (400 with policy reason in `stderr`) |
| Live TTS with a session | HTTP 200; unauthenticated TTS returns 401 |
| Concurrent monitor polls (5 parallel requests) | All 200; exactly one notification generated; 0 duplicate non-empty `dedupe_key` values afterwards. One active session per account confirmed |
| `node scripts/verify-database.cjs` (`npm run db:verify`) | All checks PASS on `app_db` |
| Repeatable CI rehearsal on a fresh DB | `db:migrate` + `scripts/ci-smoke.cjs` (17/17 checks, including first-owner registration which writes the seed marker) + `db:verify` — all PASS |

The scratch databases used for migration and app testing were dropped afterwards; only `app_db` remains. The live database was left with 0 users, so first-owner registration is still available to the operator. `scripts/ci-smoke.cjs` is deliberately guarded by `UNYX_SMOKE_ALLOW_MUTATIONS=1` because it claims the first-owner slot; never point it at the live installation.

### Executed on 2026-12-28 (full-stack completion hardening)

| Check | Result |
| --- | --- |
| `drizzle-kit generate --custom --name=per_user_notification_dedupe` + snapshot update | Generated `drizzle/0001_per_user_notification_dedupe.sql` (drop global unique index, recreate unique on `(user_id, dedupe_key)` where `dedupe_key <> ''`); `npm run db:check` PASS |
| Applied `0001` SQL to live `app_db` and disposable scratch copy | `pg_indexes` confirms `CREATE UNIQUE INDEX notifications_dedupe_key_idx ON public.notifications USING btree (user_id, dedupe_key) WHERE (dedupe_key <> '')` |
| `npm run db:push` on live `app_db` | `No changes detected` — generated migrations and live schema in exact sync |
| Dynamic full-stack HTTP harness (124 assertions) against a restored scratch copy | **124/124 PASS**: page render, auth/me/bootstrap, 14 generic CRUD resources (POST/GET/PATCH/search/DELETE), `iotDevices` text-PK exclusion, file upload/raw/PATCH/delete, AI fallbacks, settings + key masking, focus, stats/report, web search offline, monitor + dedupe, kernel telemetry/iot/agent/exec/multi-intent/SSE flush, TTS/biometric/STT, chat/plot/subtasks validation, validation regression guards (400 on bad `time`, `days`, missing `title`, non-integer `estMinutes`, non-boolean `announced`, malformed `dependsOn`, foreign `projectId`), `POST /api/notifications/read-all`, logout/session invalidation |
| Orphan chunk regression check | After document create + PATCH + delete in the harness, `document_chunks` retained only the expected `file` chunk; singular `"document"` chunks were purged |
| `scripts/ci-smoke.cjs` re-run on a fresh scratch DB | 17/17 PASS; `npm run db:verify` PASS on live `app_db` |

**Still not verified:** restore *over a live target* within a maintenance window (the dump was successfully restored into an isolated scratch database and verified with 20 tables, which validates the dump itself), long-run query performance/full-text search under realistic load, and multi-process/distributed behavior. None of these justify a production-ready claim on their own.

The macOS and Windows launchers now poll `/api/health` (unauthenticated DB probe) instead of `/api/bootstrap`, which requires a session and returned `401` to the readiness `curl`. This was a real startup-readiness defect and is fixed in `start_unyx.sh` and `start_unyx.bat`.

---

## 8. Incident recovery for a failed push

1. **Stop writers.** Stop the web app and OpenJarvis service/scheduler. Do not keep using a partially altered schema.
2. **Capture evidence.** Save the exact `drizzle-kit` output and application logs; note the last known-good backup. Do not paste connection strings into tickets.
3. **Check connectivity and locks.** Verify PostgreSQL is running and the role can connect. Inspect `pg_stat_activity`/`pg_locks` for sessions from `application_name = 'unyx'`. Close application sessions rather than killing unrelated backends.
4. **Assess partial state.** Run the read-only queries in §6 and compare with `src/db/schema.ts`. Distinguish "no change" from "some DDL applied".
5. **If destructive change is suspected:** restore the last known-good dump into a fresh database, verify it, then switch the app's `DATABASE_URL` back to a verified instance. Do not improvise reverse DDL on live data.
6. **If nothing changed:** fix the cause (wrong `DATABASE_URL`, server down, permissions, locks), take a fresh backup, and retry `npm run db:push` once with all writers stopped.
7. **After recovery:** run §6 queries, start the app, call `/api/health`, and exercise registration/bootstrap once. Document the incident and the reviewed SQL that should become a migration in the future workflow.

Escalate rather than forcing a push if the preview contains `DROP`, a type change on populated columns, or a constraint change with unknown data violations.

---

## 9. Constraints now declared vs. remaining observations

**Declared in `src/db/schema.ts` and present in `drizzle/0000_initial_production_schema.sql`:**

| Constraint / index | Purpose |
| --- | --- |
| `workspaces_owner_id_idx` (unique on `owner_id`) | Makes first-owner workspace creation genuinely idempotent; prevents duplicate workspaces per account |
| `notifications_dedupe_key_idx` (unique on `user_id, dedupe_key`, partial `dedupe_key <> ''`) | Lets `pushNotification()` use `insert … onConflictDoNothing` for race-free per-user dedupe without cross-user collisions (updated by `drizzle/0001_per_user_notification_dedupe.sql`) |
| `notifications_user_created_idx` (`user_id`, `created_at`) | Supports the per-user notification list ordered by time |
| `user_settings_user_key_idx` (unique on `user_id`, `key`) | One row per setting per user |

**Remaining observations (not changed — review with data and measured query plans before acting):**

| Gap | Why it matters | Suggested future action |
| --- | --- | --- |
| `user_id` is a plain integer with default `1` on most tables; no FK to `users.id` | Orphan rows can survive user deletion; ownership is only conventionally enforced in queries | Add FKs (`ON DELETE CASCADE` or `RESTRICT`, chosen deliberately) after auditing legacy `user_id = 1` rows |
| Most tables still have no `user_id` index or FK to `users.id` | Reads filter by `userId` (sequential scans grow with data) and orphan rows can survive user deletion | Add `CREATE INDEX CONCURRENTLY IF NOT EXISTS` and FKs per table after measuring plans and auditing legacy `user_id = 1` rows |
| `sessions.user_id` has an FK but no index | Session lookup is by primary-key token; cleanup by user would scan | Add an index only if per-user session management is introduced |
| `document_chunks` indexes only `(resource_type, resource_id)` | Semantic search filters by `user_id` | Consider `(user_id, resource_type, resource_id)` from measured plans |
| `messages`, `files` and other large tables lack composite `(user_id, created_at)` / `(user_id, id)` indexes | Bootstrap list endpoints order by these columns | Benchmark with realistic data before adding |

Do not add these constraints with `db:push` against populated data without a backup and a reviewed plan; existing legacy rows may violate them.

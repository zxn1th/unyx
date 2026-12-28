#!/usr/bin/env node
/**
 * Read-only database verification for Unyx.
 *
 * Run with: node scripts/verify-database.cjs
 * Uses DATABASE_URL from the environment or .env. It never prints connection
 * strings, password hashes, session tokens, API-key values or row contents —
 * only connectivity, schema shape, constraint health and aggregate counts.
 */
require("dotenv").config({ quiet: true });
const { Client } = require("pg");

const EXPECTED_TABLES = [
  "agent_runs", "alarms", "document_chunks", "documents", "events", "files",
  "focus_sessions", "goals", "iot_devices", "memories", "messages",
  "notifications", "projects", "sessions", "settings", "tasks", "timers",
  "user_settings", "users", "workspaces",
];

const EXPECTED_INDEXES = [
  "document_chunks_source_idx",
  "notifications_dedupe_key_idx",
  "notifications_user_created_idx",
  "user_settings_user_key_idx",
  "workspaces_owner_id_idx",
];

const failures = [];
function check(label, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("FAIL  DATABASE_URL is not set");
    process.exit(1);
  }
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });

  try {
    await client.connect();
    const server = await client.query("select current_database() as db, current_user as usr, version() as v");
    const row = server.rows[0];
    console.log(`Connected to database "${row.db}" as role "${row.usr}"`);
    console.log(`Server: ${String(row.v).split(",")[0]}`);
    console.log("");

    const tables = await client.query(
      "select table_name from information_schema.tables where table_schema = 'public'",
    );
    const found = new Set(tables.rows.map((r) => r.table_name));
    const missing = EXPECTED_TABLES.filter((t) => !found.has(t));
    check("core tables present", missing.length === 0, missing.length ? `missing: ${missing.join(", ")}` : `${found.size} tables`);

    const indexes = await client.query(
      "select indexname from pg_indexes where schemaname = 'public'",
    );
    const idx = new Set(indexes.rows.map((r) => r.indexname));
    const missingIdx = EXPECTED_INDEXES.filter((i) => !idx.has(i));
    check("declared indexes present", missingIdx.length === 0, missingIdx.length ? `missing: ${missingIdx.join(", ")}` : `${EXPECTED_INDEXES.length} indexes`);

    const fks = await client.query(
      "select count(*)::int as n from pg_constraint where connamespace = 'public'::regnamespace and contype = 'f'",
    );
    check("foreign keys present", fks.rows[0].n >= 7, `${fks.rows[0].n} foreign keys`);

    const dedupe = await client.query(
      "select count(*)::int as n from (select dedupe_key from notifications where dedupe_key <> '' group by dedupe_key having count(*) > 1) d",
    );
    check("notification dedupe keys unique", dedupe.rows[0].n === 0, `${dedupe.rows[0].n} duplicates`);

    const owners = await client.query(
      "select count(*)::int as n from (select owner_id from workspaces group by owner_id having count(*) > 1) w",
    );
    check("workspace owners unique", owners.rows[0].n === 0, `${owners.rows[0].n} duplicates`);

    const settingKeys = await client.query(
      "select count(*)::int as n from (select user_id, key from user_settings group by user_id, key having count(*) > 1) s",
    );
    check("user setting keys unique", settingKeys.rows[0].n === 0, `${settingKeys.rows[0].n} duplicates`);

    const seeded = await client.query("select 1 from settings where key = 'SYSTEM_INITIALIZED'");
    check("seed marker present", seeded.rows.length > 0);

    const counts = await client.query(`
      select
        (select count(*) from users)::int as users,
        (select count(*) from workspaces)::int as workspaces,
        (select count(*) from tasks)::int as tasks,
        (select count(*) from documents)::int as documents,
        (select count(*) from messages)::int as messages,
        (select count(*) from notifications)::int as notifications,
        (select count(*) from sessions)::int as sessions
    `);
    console.log("");
    console.log("Row counts (no values):", JSON.stringify(counts.rows[0]));

    const expired = await client.query(
      "select count(*)::int as n from sessions where expires_at <= now()",
    );
    console.log(`Expired sessions still stored: ${expired.rows[0].n}`);

    console.log("");
    if (failures.length) {
      console.error(`FAILED ${failures.length} check(s): ${failures.join("; ")}`);
      process.exitCode = 1;
    } else {
      console.log("All database verification checks passed.");
    }
  } catch (error) {
    const code = error && error.code ? ` (${error.code})` : "";
    console.error(`Database verification could not complete${code}: ${String(error && error.message).split("\n")[0]}`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main();

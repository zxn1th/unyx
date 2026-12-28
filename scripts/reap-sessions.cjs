#!/usr/bin/env node
/**
 * Remove expired login sessions. Dry-run by default: it only reports a count.
 *
 *   npm run sessions:reap            # report expired sessions, delete nothing
 *   npm run sessions:reap:apply      # delete only rows expired before now()
 *
 * Session tokens and user identifiers are never printed. Active sessions are
 * never touched; logging in already rotates the single session for that user.
 */
require("dotenv").config({ quiet: true });
const { Client } = require("pg");

const apply = process.argv.includes("--apply") || process.env.UNYX_SESSIONS_REAP_APPLY === "1";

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
    const before = await client.query("select count(*)::int as n from sessions");
    const expired = await client.query("select count(*)::int as n from sessions where expires_at <= now()");
    console.log(`Sessions: ${before.rows[0].n} total, ${expired.rows[0].n} expired`);

    if (!apply) {
      console.log(expired.rows[0].n
        ? "Dry run — no rows deleted. Use npm run sessions:reap:apply to remove expired sessions."
        : "Dry run — nothing to clean up.");
      return;
    }

    const result = await client.query("delete from sessions where expires_at <= now()");
    const after = await client.query("select count(*)::int as n from sessions");
    console.log(`Deleted ${result.rowCount} expired session(s); ${after.rows[0].n} active session(s) remain.`);
  } catch (error) {
    const code = error && error.code ? ` (${error.code})` : "";
    console.error(`Session cleanup could not complete${code}: ${String(error && error.message).split("\n")[0]}`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main();

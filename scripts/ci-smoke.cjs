#!/usr/bin/env node
/**
 * HTTP smoke test for Unyx. Intended for a disposable database (CI service or
 * scratch copy). It creates the first owner and data, so it refuses to run
 * unless UNYX_SMOKE_ALLOW_MUTATIONS=1 is set explicitly.
 *
 * Usage:
 *   UNYX_SMOKE_ALLOW_MUTATIONS=1 UNYX_SMOKE_BASE_URL=http://127.0.0.1:3000 node scripts/ci-smoke.cjs
 *
 * No credential values, cookies or row contents are printed.
 */
const crypto = require("node:crypto");

const base = (process.env.UNYX_SMOKE_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const email = `smoke-${Date.now()}-${crypto.randomBytes(4).toString("hex")}@example.invalid`;
const password = crypto.randomBytes(24).toString("base64url");
const failures = [];
let passed = 0;

function check(label, ok, detail) {
  if (ok) passed++;
  else failures.push(label);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.cookie) headers.Cookie = options.cookie;
  const response = await fetch(`${base}${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body,
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    /* non-JSON responses are reported via status only */
  }
  return { status: response.status, json, headers: response.headers };
}

function cookieFrom(response) {
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [String(response.headers.get("set-cookie") || "")];
  for (const value of cookies) {
    const match = /(?:^|;\s*)unyx_session=([^;]+)/.exec(value);
    if (match) return `unyx_session=${match[1]}`;
  }
  return "";
}

function jsonBody(value) {
  return { "Content-Type": "application/json", body: JSON.stringify(value) };
}

async function main() {
  if (process.env.UNYX_SMOKE_ALLOW_MUTATIONS !== "1") {
    console.error("Refusing to run: this test creates the first owner and task data.");
    console.error("Set UNYX_SMOKE_ALLOW_MUTATIONS=1 only against a disposable database.");
    process.exit(2);
  }

  console.log(`Smoke target: ${base} (credentials are generated and never printed)\n`);

  try {
    const health = await request("/api/health");
    check("health is ready", health.status === 200 && health.json?.status === "ready" && health.json?.database === "connected", `HTTP ${health.status}`);

    for (const path of ["/api/bootstrap", "/api/kernel/bus", "/api/tts", "/api/monitor"]) {
      const guard = await request(path);
      check(`unauthenticated ${path} blocked`, guard.status === 401, `HTTP ${guard.status}`);
    }
    const execGuard = await request("/api/kernel/exec", { method: "POST", ...jsonBody({ command: "echo hello" }) });
    check("unauthenticated kernel exec blocked", execGuard.status === 401, `HTTP ${execGuard.status}`);

    const registration = await request("/api/auth/register", {
      method: "POST",
      ...jsonBody({ email, password, name: "Smoke Owner" }),
    });
    const cookie = cookieFrom(registration);
    check("first-owner registration succeeds", registration.status === 200 && registration.json?.ok === true && registration.json?.user?.email === email, `HTTP ${registration.status}`);
    check("session cookie issued", Boolean(cookie));
    if (!cookie) throw new Error("No session cookie; authenticated checks cannot continue");

    const me = await request("/api/auth/me", { cookie });
    check("authenticated session resolves", me.status === 200 && me.json?.user?.email === email, `HTTP ${me.status}`);

    const created = await request("/api/data/tasks", {
      method: "POST",
      cookie,
      ...jsonBody({ title: "Smoke verification task", status: "unplanned" }),
    });
    const taskId = created.json?.id;
    check("task create", created.status === 201 && Boolean(taskId), `HTTP ${created.status}`);

    const list = await request("/api/data/tasks", { cookie });
    check("task list contains created task", list.status === 200 && Array.isArray(list.json) && list.json.some((t) => t.id === taskId), `HTTP ${list.status}`);

    const malformed = await request("/api/data/tasks", {
      method: "POST",
      cookie,
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    check("malformed JSON rejected", malformed.status === 400, `HTTP ${malformed.status}`);

    const safe = await request("/api/kernel/exec", { method: "POST", cookie, ...jsonBody({ command: "echo hello" }) });
    check("allowlisted command executes", safe.status === 200 && safe.json?.ok === true && String(safe.json?.stdout || "").includes("hello"), `HTTP ${safe.status}`);

    const injected = await request("/api/kernel/exec", { method: "POST", cookie, ...jsonBody({ command: "echo x; id" }) });
    check("shell metacharacters rejected", injected.status === 400 && injected.json?.ok === false, `HTTP ${injected.status}`);

    const unknown = await request("/api/kernel/exec", { method: "POST", cookie, ...jsonBody({ command: "curl http://example.invalid" }) });
    check("unknown command rejected", unknown.status === 400 && unknown.json?.ok === false, `HTTP ${unknown.status}`);

    const second = await request("/api/auth/register", {
      method: "POST",
      ...jsonBody({ email: `second-${Date.now()}@example.invalid`, password }),
    });
    check("second owner rejected", second.status === 403 && second.json?.code === "ALREADY_CLAIMED", `HTTP ${second.status}`);

    const polls = await Promise.all(
      Array.from({ length: 5 }, () => request("/api/monitor", { cookie })),
    );
    check("five concurrent monitor polls succeed", polls.every((p) => p.status === 200), `HTTP ${polls.map((p) => p.status).join(",")}`);

    console.log("");
    if (failures.length) {
      console.error(`FAILED ${failures.length} check(s): ${failures.join("; ")}`);
      process.exitCode = 1;
    } else {
      console.log(`All ${passed} smoke checks passed.`);
    }
  } catch (error) {
    console.error(`Smoke test could not complete: ${String(error && error.message).split("\n")[0]}`);
    process.exitCode = 1;
  }
}

main();

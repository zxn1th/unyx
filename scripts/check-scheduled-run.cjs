#!/usr/bin/env node
// Exercise the real scheduler with one benign task. Never print tokens or model output.
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function main() {
  let token;
  try {
    token = (await readFile(path.resolve(__dirname, '../.openjarvis/token'), 'utf8')).trim();
  } catch {
    throw new Error('Local OpenJarvis credentials are unavailable.');
  }
  if (!token) throw new Error('Local OpenJarvis credentials are empty.');

  async function call(name, args, timeoutMs = 10_000) {
    let response;
    try {
      response = await fetch('http://127.0.0.1:8766/tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name, args }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new Error('The OpenJarvis service did not respond.');
    }
    if (!response.ok) throw new Error(`OpenJarvis returned HTTP ${response.status}.`);
    let body;
    try { body = await response.json(); } catch { throw new Error('OpenJarvis returned an invalid response.'); }
    if (body.ok !== true) throw new Error(`OpenJarvis could not complete ${name}.`);
    return body.result;
  }

  let taskId;
  let succeeded = false;
  let failure;
  try {
    const created = await call('schedule_task', {
      prompt: 'Setup verification: call get_current_time and confirm the current date.',
      schedule_type: 'once',
      schedule_value: new Date(Date.now() + 5_000).toISOString(),
      timezone: 'Asia/Kolkata',
    });
    if (!created || typeof created.id !== 'string' || !/^[a-f0-9]{16}$/.test(created.id)) {
      throw new Error('OpenJarvis did not return a valid verification task ID.');
    }
    taskId = created.id;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      await delay(Math.min(5_000, deadline - Date.now()));
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const logs = await call('scheduled_task_runs', { task_id: taskId }, Math.max(1, Math.min(10_000, remaining)));
      if (!Array.isArray(logs)) throw new Error('OpenJarvis returned invalid run history.');
      const run = logs.find(item => item.task_id === taskId && item.finished_at);
      if (!run) continue;
      if (run.success !== 1 && run.success !== true) {
        throw new Error('The scheduled verification ran but failed; inspect its run history in Unyx.');
      }
      succeeded = true;
      break;
    }
    if (!succeeded) throw new Error('No completed scheduled run was recorded within 90 seconds.');
  } catch (error) {
    failure = error;
  } finally {
    if (taskId) {
      try {
        await call('cancel_scheduled_task', { task_id: taskId });
      } catch {
        failure = new Error('Could not cancel the verification task; cancel the task ID shown below in Unyx.');
      }
    }
  }
  if (failure) {
    console.error(`Scheduled verification failed${taskId ? ` (${taskId})` : ''}: ${failure.message}`);
    process.exitCode = 1;
  } else {
    console.log(`Scheduled verification passed (${taskId}); diagnostic task cancelled.`);
  }
}

main().catch(error => {
  console.error(`Scheduled verification failed: ${error.message}`);
  process.exitCode = 1;
});

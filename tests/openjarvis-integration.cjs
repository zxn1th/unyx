const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { execFileSync } = require('node:child_process');
const vmGlobals = require('./vm-globals.cjs');

// The Python scheduler adapter is an optional integration. Probe for an
// interpreter that actually has openjarvis (and its runtime deps) before
// running those assertions; a missing package is a skip, not a failure.
const PYTHON_PROBE = [
  'import openjarvis.scheduler.store, openjarvis.scheduler.scheduler',
  'import openjarvis.tools.file_read, openjarvis.tools.file_write, openjarvis.tools.web_search',
  'import fastapi, httpx',
].join('; ');
function findUsablePython() {
  for (const candidate of ['integrations/openjarvis/.venv/bin/python', 'python3', 'python']) {
    try {
      execFileSync(candidate, ['-c', PYTHON_PROBE], { encoding: 'utf8', stdio: 'ignore' });
      return candidate;
    } catch {
      // Missing interpreter or missing optional package: try the next one.
    }
  }
  return null;
}
const pythonInterpreter = findUsablePython();

// The shell sandbox uses only the Python standard library, so its tests run
// even when the optional OpenJarvis package is unavailable.
function findPlainPython() {
  for (const candidate of ['integrations/openjarvis/.venv/bin/python', 'python3', 'python']) {
    try {
      execFileSync(candidate, ['-c', 'import sys; assert sys.version_info >= (3, 9)'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // Try the next interpreter.
    }
  }
  return null;
}
const plainPython = findPlainPython();

// Exercise the real chat loop, tool dispatch and bridge without a model key or
// access to user files. Only the two external HTTP boundaries are simulated.
function load(file, deps = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, {
    ...vmGlobals,
    exports, require: name => deps[name] ?? (name.startsWith('node:') ? require(name) : {}),
    process, ...globals,
  });
  return exports;
}
const clock = { tz: 'Asia/Kolkata', offsetMin: -330 };
const fixtures = [
  ['jarvis_file_read', { path: 'test-note.txt' }],
  ['jarvis_web_search', { query: 'OpenJarvis documentation' }],
  ['jarvis_schedule_task', { prompt: 'Summarize my tasks', schedule_type: 'cron', schedule_value: '0 9 * * *', timezone: 'Asia/Kolkata' }],
];
const toolCalls = fixtures.map(([name, args], i) => ({
  id: `call_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) },
}));

async function chatCase(streaming) {
  const sidecarCalls = [], modelCalls = [], events = [];
  let toolFailure = false;
  const bridge = load('src/lib/openjarvis.ts', {
    'node:fs/promises': { readFile: async () => 'test-local-token\n' },
  }, {
    fetch: async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:8766/tool');
      assert.equal(init.headers.Authorization, 'Bearer test-local-token');
      const body = JSON.parse(init.body);
      sidecarCalls.push(body);
      return Response.json({ ok: !toolFailure, result: toolFailure ? 'Permission denied' : `result:${body.name}`, summary: `OpenJarvis ${body.name}` });
    },
  });
  const tools = load('src/lib/tools.ts', { '@/lib/openjarvis': bridge });
  const definitions = tools.TOOL_DEFS.map(t => t.function.name);
  for (const name of [
    'jarvis_list_desktop', 'jarvis_file_read', 'jarvis_file_write', 'jarvis_shell_exec',
    'jarvis_web_search', 'jarvis_schedule_task', 'jarvis_list_scheduled_tasks',
    'jarvis_pause_scheduled_task', 'jarvis_resume_scheduled_task',
    'jarvis_cancel_scheduled_task', 'jarvis_scheduled_task_runs',
  ]) assert.ok(definitions.includes(name), `${name} advertised to chat`);
  assert.equal(new Set(definitions).size, definitions.length, 'No conflicting tool definitions');
  const brain = load('src/lib/brain.ts', {
    '@/lib/tools': tools,
    '@/lib/context': {
      getAllKeys: async () => ({ NVIDIA_API_KEY: 'test-nvidia-key' }),
      buildTimeContext: async () => 'Asia/Kolkata', buildSnapshot: async () => '', recallMemories: async () => [],
    },
  }, {
    fetch: async (url, init) => {
      assert.equal(url, 'https://integrate.api.nvidia.com/v1/chat/completions');
      assert.equal(init.headers.Authorization, 'Bearer test-nvidia-key');
      const request = JSON.parse(init.body);
      modelCalls.push(request);
      assert.equal(request.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
      assert.equal(request.chat_template_kwargs.enable_thinking, false);
      for (const [name] of fixtures) assert.ok(request.tools.some(t => t.function.name === name));
      const second = request.messages.some(m => m.role === 'tool');
      if (!streaming) return Response.json({ choices: [{ message: second ? { content: 'Completed.' } : { content: '', tool_calls: toolCalls } }] });
      const deltas = second ? [{ content: 'Completed.' }] : [
        { tool_calls: toolCalls.map((t, i) => ({ index: i, id: t.id, function: { name: t.function.name, arguments: t.function.arguments.slice(0, 8) } })) },
        { tool_calls: toolCalls.map((t, i) => ({ index: i, function: { arguments: t.function.arguments.slice(8) } })) },
      ];
      return new Response(deltas.map(delta => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`).join('') + 'data: [DONE]\n\n');
    },
  });
  const input = { text: 'Read my Desktop note, search the web and schedule a daily summary', clock };
  const result = streaming ? await brain.runBrainStreaming(input, e => events.push(e)) : await brain.runBrain(input);
  assert.equal(result.reply, 'Completed.');
  assert.equal(result.provider, 'nvidia');
  assert.equal(result.toolBadges.length, 3);
  assert.ok(result.toolBadges.every(t => t.ok));
  assert.deepEqual(sidecarCalls, fixtures.map(([name, args]) => ({ name: name.replace('jarvis_', ''), args })));
  assert.equal(modelCalls.length, 2, 'Model sees tool outcomes before answering');
  const returned = modelCalls[1].messages.filter(m => m.role === 'tool');
  assert.deepEqual(returned.map(m => m.content), ['result:file_read', 'result:web_search', 'result:schedule_task']);
  if (streaming) assert.equal(events.filter(e => e.type === 'tool').length, 3);
  assert.equal(brain.chainFor('chat', { GROQ_API_KEY: 'unused' }, { provider: 'nvidia', model: 'meta/llama-3.3-70b-instruct' }).length, 0, 'Explicit NVIDIA selection never falls back to another cloud');
  assert.equal(brain.chainFor('chat', { NVIDIA_API_KEY: 'test' })[0].provider, 'nvidia');
  toolFailure = true;
  const failed = await tools.executeTool('jarvis_file_read', { path: 'test-note.txt' }, clock);
  assert.equal(failed.ok, false);
  assert.equal(failed.result, 'Permission denied', 'File failure is not represented as success');
}

async function guardCase() {
  const guard = load('src/proxy.ts', { 'next/server': { NextResponse: {
    next: () => ({ status: 200 }), json: (body, init) => ({ body, status: init?.status ?? 200 }),
  } } });
  assert.equal(typeof guard.proxy, 'function');
  const request = (host, origin, site = 'same-origin', method = 'POST') => ({
    method, nextUrl: new URL(`http://${host}/api/chat/stream`),
    headers: new Headers({ host, ...(origin ? { origin } : {}), 'sec-fetch-site': site }),
  });
  for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000']) {
    assert.equal((await guard.proxy(request(host, `http://${host}`))).status, 200, host);
  }
  for (const r of [
    request('evil.example:3000', 'http://evil.example:3000'),
    request('localhost:3000', 'https://evil.example', 'cross-site'),
    request('127.0.0.1:3000', 'http://localhost.evil.example:3000', 'cross-site'),
  ]) assert.equal((await guard.proxy(r)).status, 403, 'Foreign websites cannot operate local tools');
}

function schedulerCase(interpreter) {
  // Import the real adapter with a temporary database and dummy credential.
  // Do not start its polling thread, make network calls or read Desktop files.
  const script = String.raw`
import importlib.util
import tempfile
import asyncio
import httpx
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from unittest.mock import patch
from openjarvis.scheduler.store import SchedulerStore

original_read = Path.read_text
def read_text(path, *args, **kwargs):
    return 'dummy-token' if path.name == 'token' else original_read(path, *args, **kwargs)

with tempfile.TemporaryDirectory() as temporary:
    store = SchedulerStore(Path(temporary) / 'scheduler.sqlite3')
    with patch('openjarvis.scheduler.store.SchedulerStore', return_value=store), patch.object(Path, 'read_text', read_text):
        spec = importlib.util.spec_from_file_location('service_under_test', 'scripts/openjarvis-service.py')
        service = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(service)

    async def test_authentication():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=service.app), base_url='http://127.0.0.1:8766') as client:
            for headers in ({}, {'Authorization': 'Bearer wrong-token'}):
                response = await client.post('/tool', headers=headers, json={'name':'list_desktop'})
                assert response.status_code == 401
            response = await client.get('/health', headers={'Authorization':'Bearer dummy-token'})
            assert response.status_code == 200 and response.json()['ok']
            assert 'dummy-token' not in response.text
    asyncio.run(test_authentication())

    def call(name, **args):
        return service.tool({'name': name, 'args': args})

    daily = call('schedule_task', prompt='Summarize my tasks', schedule_type='cron', schedule_value='0 9 * * *')
    assert daily['ok'], daily
    task = daily['result']
    assert task['metadata']['timezone'] == 'Asia/Kolkata'
    next_local = datetime.fromisoformat(task['next_run']).astimezone(ZoneInfo('Asia/Kolkata'))
    assert (next_local.hour, next_local.minute) == (9, 0)
    once = call('schedule_task', prompt='One test', schedule_type='once', schedule_value='2099-01-02T09:00:00+05:30')
    assert once['ok']
    assert once['result']['next_run'] == '2099-01-02T03:30:00+00:00'
    invalid = [
        {'schedule_type':'unknown', 'schedule_value':'30'},
        {'schedule_type':'interval', 'schedule_value':'0'},
        {'schedule_type':'interval', 'schedule_value':'-60'},
        {'schedule_type':'interval', 'schedule_value':'nan'},
        {'schedule_type':'once', 'schedule_value':'2099-01-02T09:00:00'},
        {'schedule_type':'cron', 'schedule_value':'invalid'},
        {'schedule_type':'cron', 'schedule_value':'0 9 * * *', 'timezone':'Invalid/Timezone'},
    ]
    for args in invalid:
        assert not call('schedule_task', prompt='Must not schedule', **args)['ok'], args
    assert len(call('list_scheduled_tasks')['result']) == 2
    assert call('pause_scheduled_task', task_id=task['id'])['ok']
    assert call('list_scheduled_tasks', status='paused')['result'][0]['id'] == task['id']
    assert call('resume_scheduled_task', task_id=task['id'])['ok']
    assert call('cancel_scheduled_task', task_id=task['id'])['ok']
    assert call('list_scheduled_tasks', status='cancelled')['result'][0]['next_run'] is None

    class FakeBrain:
        fail = False
        def ask(self, prompt, **kwargs):
            if self.fail:
                raise RuntimeError('Simulated model unavailable')
            return 'Completed test work'
    brain = FakeBrain()
    service.SCHEDULER._system = brain
    scheduled = service.SCHEDULER.create_task('Test execution', 'interval', '3600')
    service.SCHEDULER._execute_task(scheduled)
    logs = call('scheduled_task_runs', task_id=scheduled.id)['result']
    assert logs[0]['success'] and logs[0]['result'] == 'Completed test work'
    brain.fail = True
    service.SCHEDULER._execute_task(scheduled)
    logs = call('scheduled_task_runs', task_id=scheduled.id)['result']
    assert not logs[0]['success'] and 'Simulated model unavailable' in logs[0]['error']
print('Passed isolated OpenJarvis authentication, schedule validation, timezone, lifecycle and run-log tests.')
`;
  process.stdout.write(execFileSync(interpreter, ['-c', script], { encoding: 'utf8' }));
}

(async () => {
  await chatCase(false);
  await chatCase(true);
  await guardCase();
  if (plainPython) {
    process.stdout.write(execFileSync(plainPython, ['tests/openjarvis-shell-policy.py'], { encoding: 'utf8' }));
  } else {
    console.log('Skip: Python shell sandbox tests — no Python 3.9+ interpreter found.');
  }
  if (pythonInterpreter) {
    schedulerCase(pythonInterpreter);
    console.log('Passed OpenJarvis buffered/streaming tool use, NVIDIA routing, failure propagation and local access tests.');
  } else {
    console.log('Skip: Python scheduler tests — optional dependency "openjarvis" (with fastapi/httpx) is unavailable; no usable interpreter found. The JS OpenJarvis bridge, tool dispatch and local-access assertions above still ran.');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

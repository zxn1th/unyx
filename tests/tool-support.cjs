const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const vmGlobals = require('./vm-globals.cjs');

const definition = { type: 'function', function: { name: 'jarvis_list_desktop', description: 'List files', parameters: { type: 'object', properties: {} } } };
const definitions = [definition, ...['jarvis_list_scheduled_tasks', 'jarvis_file_read', 'jarvis_file_write', 'jarvis_schedule_task', 'jarvis_shell_exec', 'delete_task'].map(name => ({ ...definition, function: { ...definition.function, name } }))];
const call = { id: 'call_files', type: 'function', function: { name: 'jarvis_list_desktop', arguments: '{}' } };
const scheduleCall = { ...call, id: 'call_schedules', function: { name: 'jarvis_list_scheduled_tasks', arguments: '{}' } };
const deleteCall = { ...call, id: 'call_delete', function: { name: 'delete_task', arguments: '{"task_id":1}' } };
function response(streaming, content = '', calls = []) {
  if (!streaming) return Response.json({ choices: [{ message: { content, tool_calls: calls } }] });
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content, tool_calls: calls.map((c, index) => ({ index, ...c })) } }] })}\n\ndata: [DONE]\n\n`);
}
function setup(streaming, handler, keys = { NVIDIA_API_KEY: 'test-nvidia', GROQ_API_KEY: 'test-groq' }) {
  const requests = [], executed = [], events = [], exports = {};
  const dependencies = {
    '@/lib/context': { getAllKeys: async () => keys, buildTimeContext: async () => '', buildSnapshot: async () => '', recallMemories: async () => [] },
    '@/lib/tools': { TOOL_DEFS: definitions, executeTool: async (name, args) => { executed.push({ name, args }); return { ok: true, result: 'notes.txt', summary: 'Listed Desktop files' }; } },
  };
  const source = ts.transpileModule(fs.readFileSync('src/lib/brain.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(source, {
    ...vmGlobals,
    exports, require: name => dependencies[name] || {},
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url, body });
      assert.ok(body.tools.length > 0, 'No request may silently remove tools');
      return handler({ streaming, url, body, count: requests.length });
    },
  });
  return { requests, executed, events, brain: exports,
    run: (text = 'List my Desktop files', preferred = { provider: 'nvidia', model: '' }) => {
      const input = { text, preferred, clock: { tz: 'Asia/Kolkata', offsetMin: -330 } };
      return streaming ? exports.runBrainStreaming(input, e => events.push(e)) : exports.runBrain(input);
    },
  };
}

async function testMode(streaming) {
  const rejected = setup(streaming, () => new Response('Tools are unsupported', { status: 400 }));
  const rejectedResult = await rejected.run();
  assert.equal(rejected.requests.length, 1, 'Explicit selection cannot retry with tools removed or switch providers');
  assert.equal(rejectedResult.provider, 'none');
  assert.equal(rejected.executed.length, 0);
  assert.match(rejectedResult.reply, /couldn't complete|unsupported/i);

  const auto = setup(streaming, ({ url, body }) => url.includes('nvidia.com')
    ? new Response('Tool support unavailable', { status: 400 })
    : body.messages.some(m => m.role === 'tool') ? response(streaming, 'Found notes.txt.') : response(streaming, '', [call]));
  const autoResult = await auto.run('List my Desktop files', null);
  assert.equal(autoResult.provider, 'groq', 'Auto fails over to another tool-capable provider');
  assert.equal(auto.requests.length, 3);
  assert.equal(auto.executed.length, 1);
  assert.deepEqual(auto.requests.map(r => r.body.tool_choice), ['required', 'required', 'auto']);

  for (const text of ['List my Desktop files', 'Read notes.txt from my Desktop', 'Search the web for OpenJarvis', 'Search for the latest news', 'Run a summary every day at 9am', 'Every morning summarize my tasks', 'Use jarvis_list_scheduled_tasks']) {
    const action = setup(streaming, ({ body }) => body.messages.some(m => m.role === 'tool') ? response(streaming, 'Completed with a tool.') : response(streaming, '', [typeof body.tool_choice === 'object' ? scheduleCall : call]));
    assert.equal((await action.run(text)).provider, 'nvidia', text);
    if (text.includes('jarvis_list_scheduled_tasks')) assert.deepEqual(action.requests[0].body.tool_choice, { type: 'function', function: { name: 'jarvis_list_scheduled_tasks' } });
    else assert.equal(action.requests[0].body.tool_choice, 'required', text);
    assert.equal(action.requests[1].body.tool_choice, 'auto', text);
    assert.equal(action.executed.length, 1);
    if (/every day|Every morning/.test(text)) assert.ok(action.requests[0].body.tools.some(t => t.function.name === 'jarvis_schedule_task'), 'Recurring execution request retains scheduling tool');
  }
  for (const text of ['Hello', 'What is a schedule?', 'Explain how to search the web', 'Please explain how to list Desktop files', 'Can you explain jarvis_list_scheduled_tasks?']) {
    const conversation = setup(streaming, () => response(streaming, 'Here is an explanation.'));
    assert.equal((await conversation.run(text)).provider, 'nvidia');
    assert.equal(conversation.requests[0].body.tool_choice, 'auto', text);
    assert.equal(conversation.executed.length, 0);
  }

  const ignored = setup(streaming, () => response(streaming, 'You have one scheduled task.'));
  const ignoredResult = await ignored.run('Use jarvis_list_scheduled_tasks to list my scheduled tasks');
  assert.equal(ignoredResult.provider, 'none', 'Provider ignoring required tool choice cannot claim success');
  assert.equal(ignoredResult.toolBadges.length, 0);
  assert.match(ignoredResult.reply, /did not call a required tool/);
  assert.ok(!ignoredResult.reply.includes('one scheduled task'));
  assert.ok(!ignored.events.some(e => e.type === 'delta' && e.text.includes('one scheduled task')), 'Unverified claims must not reach streamed UI or speech');

  const empty = setup(streaming, () => response(streaming, '   '));
  const emptyResult = await empty.run('Hello');
  assert.equal(emptyResult.provider, 'none', 'Empty answer is a failed completion');
  assert.match(emptyResult.reply, /empty response/);
  assert.ok(!emptyResult.reply.includes('Done, Zenith'));

  const noFinal = setup(streaming, ({ count }) => count === 1 ? response(streaming, '', [call]) : response(streaming));
  const noFinalResult = await noFinal.run();
  assert.equal(noFinalResult.provider, 'none');
  assert.equal(noFinalResult.toolBadges.length, 1);
  assert.match(noFinalResult.reply, /Completed tool actions: Listed Desktop files/, 'Actual successful actions survive an empty final response');

  const verification = 'Setup verification: use jarvis_list_scheduled_tasks to list my schedules. Do not create or change anything.';
  for (const text of [verification, 'List my scheduled tasks', 'Read my Desktop files', 'What are my scheduled tasks?', 'Check my tasks without making changes']) {
    const hostile = setup(streaming, () => response(streaming, 'Deleting tasks now.', [scheduleCall, deleteCall]));
    const hostileResult = await hostile.run(text);
    const offered = hostile.requests[0].body.tools.map(t => t.function.name);
    for (const mutation of ['delete_task', 'jarvis_file_write', 'jarvis_schedule_task', 'jarvis_shell_exec']) assert.ok(!offered.includes(mutation), `${text}: ${mutation} cannot be offered`);
    assert.equal(hostileResult.provider, 'none');
    assert.equal(hostile.executed.length, 0, 'Reject the entire mixed batch before even its valid first call runs');
    assert.match(hostileResult.reply, /outside this request's allowed scope/);
  }
  const wrongNamed = setup(streaming, () => response(streaming, '', [call]));
  assert.equal((await wrongNamed.run(verification)).provider, 'none');
  assert.equal(wrongNamed.executed.length, 0, 'A different read-only tool cannot satisfy an exact named request');
  assert.deepEqual(wrongNamed.requests[0].body.tool_choice, { type: 'function', function: { name: 'jarvis_list_scheduled_tasks' } });

  const laterMutation = setup(streaming, ({ count }) => response(streaming, '', count === 1 ? [scheduleCall] : [deleteCall]));
  assert.equal((await laterMutation.run(verification)).provider, 'none');
  assert.deepEqual(laterMutation.executed.map(c => c.name), ['jarvis_list_scheduled_tasks'], 'Read-only scope persists after initial successful tool call');

  const scopedFailover = setup(streaming, ({ url, body }) => url.includes('nvidia.com') ? response(streaming, '', [deleteCall])
    : body.messages.some(m => m.role === 'tool') ? response(streaming, 'No schedules found.') : response(streaming, '', [scheduleCall]));
  assert.equal((await scopedFailover.run(verification, null)).provider, 'groq');
  assert.deepEqual(scopedFailover.executed.map(c => c.name), ['jarvis_list_scheduled_tasks'], 'Auto can recover without executing rejected mutations');

  const writeCall = { ...call, id: 'write_report', function: { name: 'jarvis_file_write', arguments: '{"path":"summary.txt","content":"test"}' } };
  const multiAction = setup(streaming, ({ count }) => count === 1 ? response(streaming, '', [call, writeCall]) : response(streaming, 'Saved summary.'));
  assert.equal((await multiAction.run('List my Desktop files and then write a summary file')).provider, 'nvidia');
  assert.ok(multiAction.requests[0].body.tools.some(t => t.function.name === 'jarvis_file_write'));
  assert.deepEqual(multiAction.executed.map(c => c.name), ['jarvis_list_desktop', 'jarvis_file_write'], 'Authorized multi-action request retains write tools');

  const knownUnsupported = setup(streaming, () => { throw new Error('Must not make a text-only request'); });
  const knownResult = await knownUnsupported.run('Hello', { provider: 'nvidia', model: 'deepseek-ai/deepseek-r1' });
  assert.equal(knownResult.provider, 'none');
  assert.equal(knownUnsupported.requests.length, 0);
  assert.match(knownResult.reply, /cannot use tools/);
}

(async () => {
  await testMode(false);
  await testMode(true);
  console.log('Passed required tool calls, persistent read-only scope, exact named tools, batch rejection, authorized mutations and honest failure tests in both chat modes.');
})().catch(error => { console.error(error); process.exitCode = 1; });

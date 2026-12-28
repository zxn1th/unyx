const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const vmGlobals = require('./vm-globals.cjs');
function load(file, deps = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(code, { ...vmGlobals, exports, require: n => deps[n] ?? {}, ...globals });
  return exports;
}
const keys = { NVIDIA_API_KEY: 'n', OPENROUTER_API_KEY: 'o', HF_TOKEN: 'h', CEREBRAS_API_KEY: 'c', GROQ_API_KEY: 'g', GEMINI_API_KEY: 'm' };
const context = { getAllKeys: async () => keys, buildTimeContext: async () => 'Asia/Kolkata', buildSnapshot: async () => '', recallMemories: async () => [] };
const brain = load('src/lib/brain.ts');
const auto = brain.chainFor('chat', keys);
assert.equal(auto[0].provider, 'nvidia');
assert.ok(!auto.some(a => a.provider === 'huggingface'), 'Auto cannot spend HF credits');
assert.ok(auto.filter(a => a.provider === 'openrouter').every(a => a.model === 'openrouter/free'));
assert.equal(brain.chainFor('chat', { HF_TOKEN: 'h' }, { provider: 'huggingface', model: '' })[0].model, 'openai/gpt-oss-120b:cheapest');
assert.equal(brain.chainFor('chat', keys, { provider: 'ollama', model: '' }).length, 1);
assert.equal(brain.chainFor('chat', {}, { provider: 'cerebras', model: '' }).length, 0);
assert.equal(brain.parseModel('huggingface:openai/gpt-oss-120b:cheapest').model, 'openai/gpt-oss-120b:cheapest');
assert.equal(brain.parseModel('toString:bad'), null);
assert.equal(brain.parseModel('auto'), null);
assert.equal(brain.PROVIDERS.groq.models.fast, 'openai/gpt-oss-120b');
assert.equal(brain.parseModel('groq:llama-3.3-70b-versatile').model, 'openai/gpt-oss-120b');
assert.equal(brain.parseModel('groq:llama-3.1-8b-instant').model, 'openai/gpt-oss-20b');
assert.equal(brain.parseModel('groq:openai/gpt-oss-20b').model, 'openai/gpt-oss-20b');
assert.equal(brain.parseModel('nvidia:meta/llama-3.3-70b-instruct').model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
assert.equal(brain.parseModel('nvidia:nvidia/nemotron-3.5-lightning-30b-a3b').model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
assert.equal(brain.parseModel('groq:toString').model, 'toString');
assert.equal(brain.PROVIDERS.gemini.models.fast, 'gemini-3.5-flash-lite');
assert.equal(brain.parseModel('gemini:gemini-2.5-flash').model, 'gemini-3.5-flash-lite');
assert.equal(brain.parseModel('gemini:gemini-2.5-pro').model, 'gemini-3.5-flash-lite');
assert.equal(brain.chainFor('vision', keys)[0].model, 'gemini-3.5-flash-lite');
assert.ok(!brain.MODEL_CATALOG.some(m => m.model.startsWith('gemini-2.5')));
assert.ok(!brain.MODEL_CATALOG.some(m => m.provider === 'groq' && m.model.startsWith('llama-')));
assert.ok(brain.MODEL_CATALOG.some(m => m.provider === 'cerebras'));
assert.ok(brain.MODEL_CATALOG.some(m => m.provider === 'huggingface'));

const tool = { type: 'function', function: { name: 'jarvis_list_desktop', description: 'List files', parameters: { type: 'object', properties: {} } } };
function streamReply(delta) {
  return new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
}
async function gatewayCase(provider, streaming) {
  const calls = [], executed = [];
  const instance = load('src/lib/brain.ts', {
    '@/lib/context': context,
    '@/lib/tools': { TOOL_DEFS: [tool], executeTool: async (name, args) => { executed.push(name); return { ok: true, result: 'notes.txt', summary: 'Listed files' }; } },
  }, { fetch: async (url, init) => {
    const body = JSON.parse(init.body); calls.push(body);
    assert.equal(url, ({ huggingface: 'https://router.huggingface.co/v1/chat/completions', cerebras: 'https://api.cerebras.ai/v1/chat/completions', groq: 'https://api.groq.com/openai/v1/chat/completions' })[provider]);
    assert.equal(init.headers.Authorization, ({ huggingface: 'Bearer h', cerebras: 'Bearer c', groq: 'Bearer g' })[provider]);
    assert.ok(body.tools.some(t => t.function.name === 'jarvis_list_desktop'));
    assert.equal(body.reasoning_effort, 'low');
    const tc = { id: 'test-call', type: 'function', function: { name: 'jarvis_list_desktop', arguments: '{}' } };
    if (calls.length === 1) return streaming ? streamReply({ tool_calls: [{ index: 0, ...tc }] }) : Response.json({ choices: [{ message: { content: '', tool_calls: [tc] } }] });
    assert.equal(body.messages.at(-1).content, 'notes.txt');
    return streaming ? streamReply({ content: 'Found notes.txt.' }) : Response.json({ choices: [{ message: { content: 'Found notes.txt.' } }] });
  } });
  const input = { text: 'List Desktop files', clock: {}, preferred: { provider, model: '' } };
  const result = streaming ? await instance.runBrainStreaming(input, () => {}) : await instance.runBrain(input);
  assert.equal(result.provider, provider);
  assert.equal(result.reply, 'Found notes.txt.');
  assert.equal(executed.length, 1);
}
async function routeCase(streaming, model) {
  let received;
  let session = { id: 1 };
  const readQuery = () => ({
    where() { return this; },
    orderBy() { return this; },
    limit: async () => [],
  });
  const db = {
    select: () => ({ from: () => readQuery() }),
    insert: () => ({ values: () => ({ returning: async () => [{ id: 1 }] }) }),
    delete: () => ({ where: async () => {} }),
  };
  const reply = async input => { received = input; return { reply: 'online', provider: input.preferred.provider, model: input.preferred.model, toolBadges: [], citations: [] }; };
  const route = load(streaming ? 'src/app/api/chat/stream/route.ts' : 'src/app/api/chat/route.ts', {
    '@/db': { db }, '@/db/schema': { messages: { id: 1, userId: 1 } },
    'drizzle-orm': { desc: () => null, eq: () => null, and: () => null, gt: () => null, lt: () => null },
    '@/db/seed': { ensureSeeded: async () => {} },
    '@/lib/brain': { parseModel: brain.parseModel, runBrain: reply, runBrainStreaming: reply },
    '@/lib/chat-request': { readChatRequest: async req => {
      const body = await req.json();
      return { text: body.text, image: null, voice: false, model: body.model ?? null, clock: {}, regenerateOf: null };
    } },
    '@/lib/auth': {
      getSessionUser: async () => session,
      unauthorized: () => Response.json({ error: 'Not authenticated' }, { status: 401 }),
    },
    '@/lib/prefs': { getModelPref: async () => null },
    '@/lib/http': {
      clientKey: (req, scope) => `${scope}:test`,
      tooManyRequests: () => Response.json({ error: 'Too many requests' }, { status: 429 }),
      serverError: () => Response.json({ error: 'Internal server error' }, { status: 500 }),
    },
    '@/lib/log': { newRequestId: () => 'test-request' },
    '@/lib/rate-limit': { rateLimit: () => ({ ok: true, remaining: 59, retryAfterSeconds: 0 }) },
  });
  const request = () => ({ json: async () => ({ text: 'Hello', model }), headers: new Headers(), signal: new AbortController().signal });
  const response = await route.POST(request());
  await response.text();
  assert.equal(received.preferred.provider, model.split(':')[0]);
  assert.equal(received.preferred.model, model.slice(model.indexOf(':') + 1));
  session = null;
  const denied = await route.POST(request());
  assert.equal(denied.status, 401, 'Chat routes reject requests without a session');
}
(async () => {
  for (const provider of ['huggingface', 'cerebras', 'groq']) for (const streaming of [false, true]) await gatewayCase(provider, streaming);
  for (const model of ['huggingface:openai/gpt-oss-120b:cheapest', 'cerebras:gpt-oss-120b']) for (const streaming of [false, true]) await routeCase(streaming, model);
  const instance = load('src/lib/brain.ts', { '@/lib/context': context }, { fetch: async () => Response.json({ choices: [{ message: { content: 'online' } }] }) });
  await instance.testProvider('huggingface', 'unsaved-draft-token');
  assert.equal(keys.HF_TOKEN, 'h', 'Testing a draft key must not overwrite cached saved keys');
  console.log('Passed gateway routing, cost boundaries, both chat routes, streaming + buffered tool calls, and draft-key isolation.');
})().catch(e => { console.error(e); process.exitCode = 1; });

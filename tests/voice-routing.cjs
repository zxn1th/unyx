const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const vmGlobals = require('./vm-globals.cjs');

function loadModule(file, dependencies) {
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } });
  const exports = {};
  vm.runInNewContext(output.outputText, {
    ...vmGlobals,
    exports,
    require: (name) => dependencies[name] ?? {},
    window: { dispatchEvent() {} },
    CustomEvent: class {},
  });
  return exports;
}
const { routeCommand } = loadModule('src/components/CommandCentre.tsx', {});
const cases = [
  ['Hey Zorvex, open my planner', 'module', 'planner'],
  ['focus 45 minutes', 'focus', 45],
  ['start a 45 minute deep focus', 'focus', 45],
  ['schedule a deep work block tomorrow at 2pm', 'plot'],
  ['schedule everything', 'autoblock'],
  ['plan my day', 'autoblock'],
  ['complete overdue', 'batch-complete-overdue'],
  ['open 3D spatial room', 'spatial', 'spatial'],
  ['open study room', 'spatial', 'focus'],
  ['open file handler', 'module', 'files'],
  ['open spatial room and start a 25 minute focus timer', 'multi-intent'],
  ['explain relativity', 'ask'],
];
for (const [text, kind, value] of cases) {
  const intent = routeCommand(text);
  assert.equal(intent.kind, kind, text);
  if (value !== undefined) assert.equal(intent.target ?? intent.minutes, value, text);
}

let stopTurnCalls = 0;
async function voiceCase(text, unlocked, response, relock = false) {
  const effects = [], calls = [], speech = [];
  let listener;
  const state = {
    timers: [], keyStatus: {}, securityUnlocked: unlocked, spatialOpen: false,
    tasks: [{ id: 7, status: 'planned', dueAt: '2020-01-01', archived: false }],
    set: (patch) => Object.assign(state, patch), toast: (...args) => calls.push(['toast', ...args]),
    load: async () => { calls.push(['load']); if (relock) state.securityUnlocked = false; },
    setView: (view) => { state.view = view; },
    sendMessage: async (message) => calls.push(['brain', message]),
  };
  const useZ = (selector) => selector(state);
  useZ.getState = () => state;
  useZ.setState = state.set;
  const voice = { on: (fn) => { listener = fn; return () => {}; }, speak: async (text) => speech.push(text), beginSpeech: ({ onChunk }) => ({ push: (text) => { speech.push(text); onChunk(text); }, end: async () => {} }) };
  const bridge = loadModule('src/components/SystemBridge.tsx', {
    react: { useEffect: (fn) => effects.push(fn), useRef: (current) => ({ current }) },
    '@/lib/store': { useZ, stopTurn: () => { stopTurnCalls++; }, api: async (path, options) => { calls.push([path, options]); return response; } },
    '@/lib/voice': { getVoice: () => voice }, '@/lib/audio': { playChime: (kind) => calls.push(['chime', kind]) },
    '@/components/CommandCentre': { routeCommand },
  });
  bridge.SystemBridge();
  effects[1]();
  listener({ type: 'final', text });
  await new Promise((resolve) => setImmediate(resolve));
  return { state, calls, speech };
}
(async () => {
  for (const text of ['open spatial room', 'focus 45 minutes', 'open spatial room and start a 25 minute focus timer']) {
    const { state, calls } = await voiceCase(text, false);
    assert.equal(state.securityOpen, true, text);
    assert.equal(state.paletteOpen, false, text);
    assert.equal(calls.some(([path]) => path.startsWith('/api/') || path === 'brain'), false, text);
  }
  const response = { ok: true, vocalConfirmation: 'Ready, Zenith.', uiDirectives: { openSpatial: true, spatialMode: 'mindmap', focusMinutes: 45 } };
  const pipeline = await voiceCase('open spatial room and start a 45 minute focus timer', true, response);
  assert.equal(pipeline.state.spatialOpen, true);
  assert.equal(pipeline.state.spatialMode, 'mindmap');
  assert.equal(pipeline.state.focusMinutes, 45);
  assert.equal(pipeline.calls.filter(([path]) => path === '/api/kernel/multi-intent').length, 1);
  assert.ok(pipeline.speech.includes('Ready, Zenith.'));
  const relocked = await voiceCase('open spatial room and start focus', true, response, true);
  assert.equal(relocked.state.spatialOpen, false, 'Relocking during the request must prevent room opening');
  const focus = await voiceCase('focus 45 minutes', true);
  assert.equal(focus.state.focusOpen, true);
  assert.equal(focus.state.focusMinutes, 45);
  const autoblock = await voiceCase('plan my day', true, { count: 2 });
  assert.ok(autoblock.calls.some(([path]) => path === '/api/tasks/autoblock'));
  const plot = await voiceCase('schedule deep work tomorrow at 2pm', true, { label: 'Deep work' });
  assert.equal(plot.state.view, 'calendar');
  assert.ok(plot.calls.some(([path]) => path === '/api/ai/plot'));
  const batch = await voiceCase('complete overdue', true, {});
  assert.ok(batch.calls.some(([path]) => path === '/api/tasks/batch'));
  const fallback = await voiceCase('explain relativity', false);
  assert.ok(fallback.calls.some(([path]) => path === 'brain'));
  assert.equal(stopTurnCalls, 10, 'Every final utterance cancels any in-flight turn before dispatch');
  console.log('Passed 12 routing cases and 10 voice dispatch/security scenarios.');
})().catch((error) => { console.error(error); process.exitCode = 1; });

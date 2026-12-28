const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const vmGlobals = require('./vm-globals.cjs');
const fetches = [];
const fetchStub = async (url, init) => {
  fetches.push({ url, init });
  if (url === '/api/settings') return Response.json({ ok: true });
  if (String(url).startsWith('/api/tts')) return new Response('TTS unavailable in test', { status: 503 });
  throw new Error(`Unexpected fetch in realtime-voice test: ${url}`);
};
function load(file, deps = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { ...vmGlobals, exports, require: n => deps[n] || {}, fetch: fetchStub, ...globals });
  return exports;
}
let timerId = 0;
const timers = new Map();
const instances = [];
class Recognition {
  constructor() { instances.push(this); }
  start() { this.onstart?.(); }
  abort() { this.onend?.(); }
  stop() { this.onend?.(); }
  result(text, final = true, previous = []) {
    this.onresult({ resultIndex: previous.length, results: [...previous, { isFinal: final, 0: { transcript: text } }] });
  }
}
const win = { SpeechRecognition: Recognition, setTimeout: f => { timers.set(++timerId, f); return timerId; }, clearTimeout: id => timers.delete(id), clearInterval() {} };
const tick = () => { const jobs = [...timers.values()]; timers.clear(); jobs.forEach(f => f()); };
const { getVoice, sanitizeForSpeech } = load('src/lib/voice.ts', { '@/lib/audio': { audioContext: () => null } }, {
  window: win, localStorage: { getItem() {}, setItem() {} }, performance: { now: () => 10000 }, navigator: {},
  AudioBuffer: class {}, Blob, speechSynthesis: { cancel() {}, getVoices: () => [{ name: 'Daniel', lang: 'en-GB' }], speak() {}, removeEventListener() {} }, SpeechSynthesisUtterance: class {},
});
const voice = getVoice();
const events = [];
voice.on(e => events.push(e));
(async () => {
  assert.equal(voice.startConversation(), true);
  const rec = instances[0];
  assert.equal(rec.lang, 'en-IN');
  rec.result('tell me about gravity'); tick();
  rec.result('give me an example'); tick();
  assert.equal(events.filter(e => e.type === 'final').length, 2, 'Follow-ups need no wake word');
  rec.result('create a task'); rec.result('called review notes'); tick();
  assert.equal(events.filter(e => e.type === 'final').at(-1).text, 'create a task called review notes');
  const speech = voice.beginSpeech();
  const ending = speech.end();
  rec.result('actually', false);
  assert.equal(voice.isSpeaking(), false);
  assert.ok(events.some(e => e.type === 'barge'));
  rec.result('actually search for gravity experiments'); tick();
  assert.equal(events.filter(e => e.type === 'final').at(-1).text, 'actually search for gravity experiments');
  await ending;
  rec.result('stop listening'); tick();
  assert.equal(voice.isConversationActive(), false);
  assert.equal(voice.isWakeActive(), false);
  voice.startWakeWord();
  instances.at(-1).result('random ambient words');
  assert.equal(events.filter(e => e.type === 'final').length, 4, 'Wake mode ignores ambient speech');
  instances.at(-1).result('Jarvis open tasks');
  assert.equal(events.filter(e => e.type === 'final').at(-1).text, 'open tasks');
  voice.stopWakeWord();
  await voice.startPTT();
  const ptt = instances.at(-1);
  ptt.result('create a task');
  ptt.result('review notes', true, [{ isFinal: true, 0: { transcript: 'create a task' } }]);
  await voice.stopPTT();
  assert.equal(events.filter(e => e.type === 'final').at(-1).text, 'create a task review notes', 'No duplicate final results');
  voice.savePrefs({ engine: 'browser' });
  const savedPrefs = fetches.filter(f => f.url === '/api/settings');
  assert.equal(savedPrefs.length, 1, 'Voice preferences mirror to the settings vault');
  assert.equal(JSON.parse(savedPrefs[0].init.body).key, 'UNYX_VOICE_PREFS');
  win.setInterval = () => 1;
  const playback = voice.beginSpeech();
  playback.push('Here is a sentence that starts playing.');
  const completion = playback.end();
  await new Promise(resolve => setImmediate(resolve));
  voice.stop();
  await completion;
  voice.startConversation();
  instances.at(-1).onerror({ error: 'not-allowed' });
  assert.equal(voice.isConversationActive(), false, 'Denied microphone exits session');
  assert.equal(sanitizeForSpeech('Read [the docs](https://example.com) **now**.'), 'Read the docs now.');

  const { routeCommand } = load('src/components/CommandCentre.tsx');
  for (const text of ['explain a 3D model', 'what is my schedule', 'search for the latest AI model', 'compare research and then explain it']) assert.equal(routeCommand(text).kind, 'ask', text);
  assert.equal(routeCommand('open 3D spatial room').kind, 'spatial');
  assert.equal(routeCommand('open tasks').kind, 'module');
  assert.equal(routeCommand('plan my day').kind, 'autoblock');
  const { chainFor } = load('src/lib/brain.ts');
  const localChain = chainFor('voice', { GROQ_API_KEY: 'test', OPENROUTER_API_KEY: 'test', OLLAMA_MODEL: 'llama3.2' }, { provider: 'ollama', model: '' });
  assert.equal(localChain.length, 1, 'Local selection must never fail over to cloud');
  assert.equal(localChain[0].provider, 'ollama');
  const { allocateBlocks } = load('src/lib/scheduling.ts');
  const slots = allocateBlocks([30, 30, 60], [{ start: 30 * 60000, end: 60 * 60000 }], 0, 120 * 60000);
  assert.equal(slots[0].start, 0);
  assert.equal(slots[1].start, 60 * 60000);
  assert.equal(slots[2], null);
  console.log('Passed conversation, barge-in, PTT, permissions, routing and scheduling regressions.');
})().catch(e => { console.error(e); process.exitCode = 1; });

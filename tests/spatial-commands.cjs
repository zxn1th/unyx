const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const source = ts.createSourceFile('SpatialRoom.tsx', fs.readFileSync('src/components/spatial/SpatialRoom.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let initializer;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'runCommand') initializer = node.initializer;
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(initializer);
const compiled = ts.transpileModule(`globalThis.runCommand = ${initializer.getText(source)}`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
const calls = [], selected = { resource: 'tasks', resourceId: 3, taskId: 3, label: 'Review' };
const state = { securityUnlocked: true };
const context = {
  busy: false, selected, shape: 'icosahedron',
  useZ: { getState: () => state },
  THREE: { MathUtils: { clamp: (value, low, high) => Math.max(low, Math.min(high, value)) } },
  sceneRef: { current: { model: { scale: { setScalar: (scale) => calls.push(['scale', scale]) } } } },
  spinRef: { current: 0.21 }, scaleRef: { current: 1 },
  setShape: (shape) => calls.push(['shape', shape]), setMode: (mode) => calls.push(['mode', mode]),
  setWireframe: (value) => calls.push(['wireframe', value]),
  setBusy() {}, setCommand() {}, setSelected() {}, note() {},
  toast: (...args) => calls.push(['error', ...args]),
  create: async (...args) => calls.push(['create', ...args]),
  update: async (...args) => calls.push(['update', ...args]),
  remove: async (...args) => calls.push(['remove', ...args]), refreshStats: async () => {},
};
vm.createContext(context);
vm.runInContext(compiled, context);
(async () => {
  for (const shape of ['cube', 'torus', 'knot', 'core', 'icosahedron']) {
    await context.runCommand(`spawn ${shape}`);
    assert.ok(calls.some((call) => call[0] === 'shape' && call[1] === shape));
  }
  await context.runCommand('scale down');
  assert.ok(context.scaleRef.current < 1);
  await context.runCommand('scale up');
  assert.ok(Math.abs(context.scaleRef.current - 1) < 0.00001);
  await context.runCommand('rotate faster');
  assert.ok(context.spinRef.current > 0.21);
  await context.runCommand('stop rotation');
  assert.equal(context.spinRef.current, 0);
  await context.runCommand('wireframe on');
  await context.runCommand('wireframe off');
  assert.ok(calls.some(([kind, value]) => kind === 'wireframe' && value === true));
  assert.ok(calls.some(([kind, value]) => kind === 'wireframe' && value === false));
  await context.runCommand('add task Review schematics');
  assert.ok(calls.some(([kind, resource, data]) => kind === 'create' && resource === 'tasks' && data.title === 'Review schematics'));
  await context.runCommand('complete');
  assert.ok(calls.some(([kind, resource, id, data]) => kind === 'update' && resource === 'tasks' && id === 3 && data.status === 'done'));
  // A title containing "delete" must rename, never delete the selected node.
  await context.runCommand('rename Delete old documentation');
  assert.equal(calls.filter(([kind]) => kind === 'remove').length, 0);
  assert.ok(calls.some(([kind, , , data]) => kind === 'update' && data.title === 'Delete old documentation'));
  await context.runCommand('delete');
  assert.ok(calls.some(([kind, resource, id]) => kind === 'remove' && resource === 'tasks' && id === 3));
  context.selected = { resource: 'files', resourceId: 9, label: 'Part' };
  await context.runCommand('rename Part two.stl');
  assert.ok(calls.some(([kind, resource, id, data]) => kind === 'update' && resource === 'files' && id === 9 && data.name === 'Part two.stl'));
  const count = calls.length;
  state.securityUnlocked = false;
  await context.runCommand('delete');
  await context.runCommand('spawn cube');
  assert.equal(calls.length, count);
  console.log('Passed spatial geometry, scale, rotation, wireframe, mutation, and lock regression checks.');
})().catch((error) => { console.error(error); process.exitCode = 1; });

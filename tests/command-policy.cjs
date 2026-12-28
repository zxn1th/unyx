const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const vmGlobals = require('./vm-globals.cjs');

// The policy is pure: only os/path and a stable cwd are needed in the sandbox.
const repoRoot = path.resolve(__dirname, '..');
const exports_ = {};
const code = ts.transpileModule(fs.readFileSync(path.join(repoRoot, 'src/lib/command-policy.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;
const deps = { 'node:os': require('node:os'), 'node:path': require('node:path') };
vm.runInNewContext(code, {
  ...vmGlobals,
  exports: exports_,
  require: name => deps[name] ?? {},
  process: { cwd: () => repoRoot },
});
const { tokenize, planCommand } = exports_;
assert.equal(typeof tokenize, 'function', 'tokenize must be exported');
assert.equal(typeof planCommand, 'function', 'planCommand must be exported');

// Values returned from the vm have a different realm prototype; normalize
// them before using strict deep equality.
const plain = value => JSON.parse(JSON.stringify(value));

assert.deepEqual(plain(tokenize('git status --short')), ['git', 'status', '--short']);
assert.deepEqual(plain(tokenize("find . -name '*.ts'")), ['find', '.', '-name', '*.ts'], 'Quotes group tokens without a shell');

for (const raw of ['echo hi; whoami', 'echo hi | whoami', 'echo hi && whoami', 'echo `whoami`', 'echo $(whoami)']) {
  assert.equal(tokenize(raw), null, `Shell metacharacters must not tokenize: ${raw}`);
  assert.equal(planCommand(raw).ok, false, `Shell metacharacters must not plan: ${raw}`);
}

const unknown = planCommand('curl https://example.com');
assert.equal(unknown.ok, false, 'Unknown commands must be rejected');
assert.match(unknown.reason, /allowlist/);

const status = planCommand('git status --short');
assert.equal(status.ok, true, JSON.stringify(status));
assert.deepEqual(plain(status.plan), { file: 'git', args: ['status', '--short'] });

const traversal = planCommand('ls -la ../..');
assert.equal(traversal.ok, false, 'Parent-directory traversal must be rejected');
assert.match(traversal.reason, /outside the permitted/);

// The current policy supports `find` with patterns and safe flags.
const find = planCommand("find . -name '*.ts'");
assert.equal(find.ok, true, JSON.stringify(find));
assert.deepEqual(plain(find.plan), { file: 'find', args: ['.', '-name', '*.ts'] });
assert.equal(planCommand('find . -exec rm {} +').ok, false, 'find -exec must stay denied');

// The current `echo` rule treats free text as safe positional text.
const echo = planCommand('echo hello world');
assert.equal(echo.ok, true, JSON.stringify(echo));
assert.deepEqual(plain(echo.plan), { file: 'echo', args: ['hello', 'world'] });
assert.deepEqual(plain(planCommand('echo -n').plan), { file: 'echo', args: ['-n'] });

assert.equal(planCommand('git push').ok, false, 'Only allowlisted git subcommands are accepted');
assert.deepEqual(plain(planCommand('git branch').plan), { file: 'git', args: ['branch'] });

console.log('Passed command policy tokenization, metacharacter rejection, allowlist, path containment and plan tests.');

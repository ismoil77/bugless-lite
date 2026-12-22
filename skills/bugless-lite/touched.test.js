const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { moved, blocks } = require('./touched.js');

const node = (f, ...args) => execFileSync(process.execPath, [path.join(__dirname, f), ...args], { encoding: 'utf8' });
const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };

const SERVER = `const { price } = require('./price.js');

function list(req) {
  if (!req.user) return 401;
  return req.rows;
}

function total(req) {
  return price(req.rows);
}

function remove(req) {
  if (!req.owner) return 403;
  return 204;
}
`;
const PRICE = `function price(rows) {
  return rows.length * 10;
}
module.exports = { price };
`;
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-touched-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe', env, encoding: 'utf8' });
  const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  git('init', '-q'); git('config', 'core.autocrlf', 'false');
  put('README.md', 'x\n'); git('add', '.'); git('commit', '-qm', 'init');
  // The work of the run: files git does not know yet.
  put('server.js', SERVER); put('price.js', PRICE); put('.env', 'SECRET=1\n');
  const run = path.join(dir, '.bugless/threads/one');
  node('facts.js', dir, run);
  put('.bugless/threads/one/steps.json', JSON.stringify({ scenarios: [{ id: 's1', steps: ['s1-1', 's1-2', 's1-3', 's1-4'].map((id) => ({ id })) }] }));
  put('.bugless/threads/one/results.json', JSON.stringify({ finished: true, steps: { 's1-1': { status: 'pass' }, 's1-2': { status: 'pass' }, 's1-3': { status: 'fail' }, 's1-4': { status: 'pass' } } }));
  put('.bugless/threads/one/inventory.md', '- 401 (server.js:4) → s1-1\n- total (server.js:9) → s1-2\n- 403 (server.js:13), 204 (server.js:14) → s1-3, s1-4\n- `x` (nope.js:1) → s9-9\n');
  return { dir, git, put, run };
}

test('steps on the changed lines, committed or not; the broken ones are left to the recheck itself', (t) => {
  const { dir, git, put, run } = project(t);
  put('server.js', SERVER.replace('!req.owner', '!req.owner && !req.admin'));
  git('add', 'server.js', 'price.js'); git('commit', '-qm', 'fix');
  const out = node('touched.js', dir, run);
  assert.match(out, /1 file\(s\) changed since the source run began: server\.js/);
  assert.match(out, /- s1-4 \(pass\): server\.js:13 changed/);
  assert.doesNotMatch(out, /s1-1|s1-2|s1-3|s9-9/);
});

test('a step whose code calls the changed function is touched', (t) => {
  const { dir, put, run } = project(t);
  put('price.js', PRICE.replace('10', '12'));
  const out = node('touched.js', dir, run);
  assert.match(out, /- s1-2 \(pass\): server\.js:9 uses price from price\.js, which changed/);
  assert.doesNotMatch(out, /s1-1|s1-4/);
});

test('nothing changed: no steps; the project repository gets no objects of ours', (t) => {
  const { dir, git, run } = project(t);
  const before = git('count-objects', '-v');
  assert.match(node('touched.js', dir, run), /0 file\(s\) changed[\s\S]*no step besides the broken ones/);
  assert.equal(git('count-objects', '-v'), before);
  assert.match(git('status', '--porcelain'), /\?\? server\.js/); // the index is as it was
  const tree = fs.readFileSync(path.join(run, 'state/tree'), 'utf8').trim();
  const names = execFileSync('git', ['ls-tree', '-r', '--name-only', tree], { cwd: dir, encoding: 'utf8', env: { ...env, GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(run, 'state/objects') } });
  assert.deepEqual(names.trim().split('\n'), ['README.md', 'price.js', 'server.js']); // no secrets, not our own folder
});

test('a new run gets its own state and an inventory with moved line numbers', (t) => {
  const { dir, put, run } = project(t);
  put('server.js', SERVER.replace('  return req.rows;', '  const rows = req.rows;\n  return rows;'));
  const two = path.join(dir, '.bugless/threads/two');
  assert.match(node('touched.js', dir, run, two), /- s1-1 \(pass\): server\.js:4, next to a changed line 5/);
  const inv = fs.readFileSync(path.join(two, 'inventory.md'), 'utf8');
  assert.match(inv, /401 \(server\.js:4\)[\s\S]*total \(server\.js:10\)[\s\S]*403 \(server\.js:14\), 204 \(server\.js:15\)/);
  fs.copyFileSync(path.join(run, 'steps.json'), path.join(two, 'steps.json'));
  assert.match(node('touched.js', dir, two), /0 file\(s\) changed/);
});

test('a run without a saved state, a folder outside git and no arguments end with a note, not an error', (t) => {
  const { dir, run } = project(t);
  fs.rmSync(path.join(run, 'state'), { recursive: true });
  assert.match(node('touched.js', dir, run), /no saved state/);
  assert.match(node('touched.js'), /usage/);
});

test('lines move by what was added above them', () => {
  const hunks = [{ from: 5, count: 1, to: 5, added: 3 }, { from: 9, count: 0, to: 12, added: 1 }];
  assert.deepEqual([4, 6, 9, 10].map((n) => moved(n, hunks)), [4, 8, 11, 13]);
  assert.deepEqual(blocks('a(1, () => {\n  b\n});\n\nconst c = 1;\n').map((b) => [b.from, b.to, b.name]), [[1, 3, undefined], [5, 5, 'c']]);
});

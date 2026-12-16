// server.js: check mode, routes for the panel, saving results, uploads, finishing.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, 'server.js');
const STEPS = {
  title: 'Вход',
  prepared: [{ label: 'Стенд', text: '`http://localhost:3000`', url: 'http://localhost:3000' }],
  scenarios: [{ id: 's1', title: 'Вход', steps: [{ id: 's1-1', do: 'Войти', expect: 'Дашборд' }, { id: 's1-2', do: 'Выйти', expect: 'Страница входа' }] }],
};

function runDir(steps = STEPS) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-')), '.bugless', 'threads', 'r1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'steps.json'), JSON.stringify(steps));
  return dir;
}

function start(dir) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SERVER, dir, '--no-open']);
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      const m = /bugless: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(out);
      if (m) resolve({ p, url: m[1], out: () => out });
    });
    p.on('exit', (c) => reject(new Error('exited ' + c + ' ' + out)));
  });
}

test('--check accepts good steps and rejects a broken file', () => {
  const ok = spawnSync(process.execPath, [SERVER, runDir(), '--check'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /bugless: ok, 1 scenarios, 2 steps/);
  const bad = spawnSync(process.execPath, [SERVER, runDir({ scenarios: [] }), '--check'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
});

test('serves the launcher, the panel and the run, and the extension may frame the panel', async (t) => {
  const s = await start(runDir());
  t.after(() => s.p.kill());
  const launch = await fetch(s.url);
  assert.match(await launch.text(), /Открыть список шагов/);
  const panel = await fetch(s.url + 'panel');
  assert.equal(panel.status, 200);
  assert.match(panel.headers.get('content-security-policy'), /frame-ancestors 'self' chrome-extension:/);
  const run = await (await fetch(s.url + 'run')).json();
  assert.equal(run.bugless, 'lite');
  assert.equal(run.name, 'r1');
  assert.equal(run.title, 'Вход');
  assert.ok(run.startedAt);
  assert.deepEqual(await (await fetch(s.url + 'results.json')).json(), {});
  assert.equal((await fetch(s.url + 'asks')).status, 404); // no questions in lite
});

test('saves results and uploads, refuses foreign writes, exits on finish', async (t) => {
  const dir = runDir();
  const s = await start(dir);
  t.after(() => s.p.kill());
  const h = { 'x-bugless-run': 'r1', 'content-type': 'application/json' };
  assert.equal((await fetch(s.url + 'results.json', { method: 'PUT', headers: { ...h, 'x-bugless-run': 'other' }, body: '{}' })).status, 409);
  assert.equal((await fetch(s.url + 'results.json', { method: 'PUT', headers: { ...h, origin: 'http://evil.test' }, body: '{}' })).status, 403);
  const up = await fetch(s.url + 'media/s1-1-1-a.png', { method: 'PUT', headers: { 'x-bugless-run': 'r1' }, body: Buffer.from([137, 80, 78, 71]) });
  assert.equal(up.status, 204);
  assert.ok(fs.existsSync(path.join(dir, 'media', 's1-1-1-a.png')));
  const body = { steps: { 's1-1': { status: 'pass' }, 's1-2': { status: 'fail', comment: '500', media: ['media/s1-1-1-a.png'] } } };
  assert.equal((await fetch(s.url + 'results.json', { method: 'PUT', headers: h, body: JSON.stringify(body) })).status, 204);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8')), body);
  const exited = new Promise((r) => s.p.once('exit', r));
  assert.equal((await fetch(s.url + 'results.json', { method: 'PUT', headers: h, body: JSON.stringify({ ...body, finished: true }) })).status, 204);
  assert.equal(await exited, 0);
  assert.match(s.out(), /bugless: finished /);
  assert.ok(fs.existsSync(path.join(dir, 'media', 's1-1-1-a.png'))); // still referenced
});

test('a foreign Host is refused (DNS rebinding)', async (t) => {
  const s = await start(runDir());
  t.after(() => s.p.kill());
  const port = new URL(s.url).port;
  // Read the whole answer before the server stops, or Windows resets the open socket.
  const status = await new Promise((resolve, reject) => {
    require('node:http').get({ host: '127.0.0.1', port, path: '/steps.json', headers: { host: 'evil.test' }, agent: false }, (r) => {
      r.resume();
      r.on('end', () => resolve(r.statusCode));
    }).on('error', reject);
  });
  assert.equal(status, 403);
});

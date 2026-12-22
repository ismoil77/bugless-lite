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

test('an attached video is sent in parts', async (t) => {
  const dir = runDir();
  fs.mkdirSync(path.join(dir, 'media'));
  fs.writeFileSync(path.join(dir, 'media', 'v.webm'), '0123456789');
  const s = await start(dir);
  t.after(() => s.p.kill());
  const get = (range) => fetch(s.url + 'media/v.webm', { headers: range ? { range } : {} });
  for (const [range, status, body, where] of [
    [null, 200, '0123456789', null], ['bytes=2-4', 206, '234', 'bytes 2-4/10'], ['bytes=7-', 206, '789', 'bytes 7-9/10'],
    ['bytes=-3', 206, '789', 'bytes 7-9/10'], ['bytes=0-99', 206, '0123456789', 'bytes 0-9/10'], ['bytes=10-', 416, '', 'bytes */10'], ['bytes=5-2', 200, '0123456789', null],
  ]) {
    const r = await get(range);
    assert.deepEqual([r.status, await r.text(), r.headers.get('content-range')], [status, body, where], String(range));
  }
});

test('--check names vague wording and checks quotes in an English project too', async () => {
  const dir = runDir({ title: 'T', scenarios: [{ id: 's1', title: 'A', steps: [
    { id: 's1-1', do: 'Click `Save`', expect: 'The form works correctly' }, { id: 's1-2', do: 'Click `Save`', expect: 'The message `Order was paid`' }] }] });
  fs.writeFileSync(path.join(path.resolve(dir, '..', '..', '..'), 'page.js'), "msg.textContent = 'Order saved';\n");
  const r = spawnSync(process.execPath, [SERVER, dir, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /warning: step s1-1: "The form works correctly": expect does not say what is seen/);
  assert.match(r.stdout, /warning: step s1-2: quoted `Order was paid` is not in the code/);
});

test('--check knows the data the run\'s own script puts into the stand, and code quoted in the inventory', () => {
  const dir = runDir({ title: 'T', scenarios: [{ id: 's1', title: 'A', steps: [{ id: 's1-1', do: 'x', expect: 'Клиент `Склад Чиланзар`, сообщение `Выдуманный текст`' }] }] });
  fs.writeFileSync(path.join(path.resolve(dir, '..', '..', '..'), 'page.js'), "h1.textContent = 'Отчёт';\n");
  fs.writeFileSync(path.join(dir, 'prepare.js'), "db.add({ client: 'Склад Чиланзар' });\n");
  fs.writeFileSync(path.join(dir, 'inventory.md'), '- `TTL * 60 * 1000`, `POST /api/teams`, `Нет мест` → s1-1\n');
  const r = spawnSync(process.execPath, [SERVER, dir, '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /quoted `Выдуманный текст`/);
  assert.match(r.stdout, /inventory\.md quotes `Нет мест`/);
  assert.doesNotMatch(r.stdout, /Чиланзар|TTL|teams/);
});

test('results.json takes an object only', async (t) => {
  const dir = runDir();
  const s = await start(dir);
  t.after(() => s.p.kill());
  for (const [body, status] of [['null', 400], ['[]', 400], ['"x"', 400], ['{"steps":{}}', 204]]) {
    assert.equal((await fetch(s.url + 'results.json', { method: 'PUT', headers: { 'x-bugless-run': 'r1' }, body })).status, status, body);
  }
});

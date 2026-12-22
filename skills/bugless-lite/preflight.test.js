const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const { invalid, isLocal, compare } = require('./preflight.js');

const SCRIPT = path.join(__dirname, 'preflight.js');
const run = (dir, ...args) => new Promise((done) => {
  const p = spawn(process.execPath, [SCRIPT, dir, ...args]); let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => done({ code, out }));
});
const read = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

async function stand(t) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push(`${req.method} ${req.url}`);
      const answer = (status, data, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
      if (req.url === '/api/login') return body.includes('secret') ? answer(200, { data: { token: 'T1' } }, { 'Set-Cookie': 'sid=S1; Path=/; HttpOnly' }) : answer(401, { error: 'bad_login' });
      if (req.url === '/api/me') return req.headers.cookie === 'sid=S1' && req.headers.authorization === 'Bearer T1' ? answer(200, { email: 'a@test.local' }) : answer(401, { error: 'unauthorized' });
      if (req.url === '/api/orders' && req.method === 'POST') return answer(422, { error: 'email_required' });
      if (req.url === '/orders/new' && req.method === 'POST') return answer(302, {}, { Location: '/login?next=/orders/new' });
      if (req.url === '/moved' && req.method === 'POST') return answer(302, {}, { Location: '/orders/7' });
      if (req.url === '/api/open') return answer(201, { id: 7 });
      if (req.url === '/broken') return answer(500, {});
      if (req.url === '/cabinet') return req.headers.cookie === 'sid=S1' ? answer(500, {}) : answer(302, {}, { Location: '/login' });
      if (req.url === '/private') return answer(302, {}, { Location: '/login' });
      if (req.url === '/') return answer(200, {});
      answer(404, { error: 'not_found' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}
function folder(steps, checks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pre-'));
  fs.writeFileSync(path.join(dir, 'steps.json'), JSON.stringify(steps));
  if (checks) fs.writeFileSync(path.join(dir, 'checks.json'), JSON.stringify(checks));
  return dir;
}
const step = (id, url) => ({ id, do: 'Откройте', expect: 'Видно', ...(url ? { url } : {}) });
const steps = (...list) => ({ title: 'Заказы', prepared: [{ label: 'Стенд', text: 'x' }], scenarios: [{ id: 's1', title: 'A', steps: list }] });

test('refusals and reads are checked by login; the note is added once', async (t) => {
  const { url } = await stand(t);
  const dir = folder(steps(step('s1-1', `${url}/#top`), step('s1-2', `${url}/private`)), {
    logins: { buyer: { request: { method: 'POST', url: `${url}/api/login`, body: { password: 'secret' } }, token: 'data.token' } },
    checks: [
      { id: 'c1', title: 'Без входа', request: { url: `${url}/api/me` }, expect: { status: 401, contains: ['unauthorized'], absent: ['a@test.local'] } },
      { id: 'c2', title: 'Свой профиль', as: 'buyer', request: { url: `${url}/api/me` }, expect: { status: 200, contains: ['a@test.local'] } },
      { id: 'c3', title: 'Заказ без email', request: { method: 'POST', url: `${url}/api/orders`, body: {} }, expect: { status: 422, contains: ['email_required'] } },
    ],
  });
  for (let i = 0; i < 2; i++) {
    const r = await run(dir);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /preflight ok: 2 of 2 pages answer, 3 of 3 checks/);
  }
  const prepared = read(dir, 'steps.json').prepared;
  assert.equal(prepared.length, 2);
  assert.match(prepared[1].text, /3 из 3/);
  assert.equal(read(dir, 'checks/c3.json').status, 422);
});

test('differences: exit code 1, each one named, old answers gone', async (t) => {
  const { url } = await stand(t);
  const dir = folder(steps(step('s1-1', `${url}/broken`), step('s1-2', `${url}/nope`)), {
    logins: { bad: { request: { method: 'POST', url: `${url}/api/login`, body: {} } } },
    checks: [
      { id: 'c1', title: 'Чужой заказ', from: 'app.js:3', request: { url: `${url}/api/x` }, expect: { status: 403, absent: ['not_found'] } },
      { id: 'c3', title: 'Запись без прав', request: { method: 'POST', url: `${url}/api/open` }, expect: { status: 403 } },
      { id: 'c2', title: 'Профиль', as: 'bad', request: { url: `${url}/api/me` }, expect: { status: 200 } },
    ],
  });
  fs.mkdirSync(path.join(dir, 'checks')); fs.writeFileSync(path.join(dir, 'checks', 'old.json'), '{}');
  const { code, out } = await run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /page .*\/broken \(step s1-1\): answers 500/);
  assert.match(out, /page .*\/nope \(step s1-2\): answers 404/);
  assert.match(out, /check c1 "Чужой заказ" \(app\.js:3\): status 404 instead of 403; `not_found` is in the answer/);
  assert.match(out, /check c3 .*status 201 instead of 403; the request went through and may have changed the data/);
  assert.match(out, /check c2 .*login bad: answered 401/);
  assert.ok(!fs.existsSync(path.join(dir, 'checks', 'old.json')));
  assert.match(read(dir, 'steps.json').prepared[1].text, /0 из 3.*Чужой заказ; Запись без прав; Профиль/);
});

test('a stand that is down is a difference, not a crash; no checks.json is fine', async () => {
  const dir = folder(steps(step('s1-1', 'http://127.0.0.1:9/'), step('s1-2', 'http://127.0.0.1:9/invite?token=x')));
  const { code, out } = await run(dir);
  assert.equal(code, 1, out);
  assert.match(out, /0 of 1 pages answer, 0 of 0 checks/);
  assert.equal(read(dir, 'steps.json').prepared.length, 1);
});

test('nothing is sent when a check writes data or leaves the stand', async (t) => {
  const { url, seen } = await stand(t);
  const ok = { id: 'c1', title: 'A', request: { url: `${url}/api/me` }, expect: { status: 401 } };
  const dir = folder(steps(step('s1-1')), { checks: [ok, { id: 'c2', title: 'B', request: { method: 'POST', url: `${url}/api/orders` }, expect: { status: 201 } }] });
  const { code, out } = await run(dir);
  assert.equal(code, 2);
  assert.match(out, /check c2: POST that succeeds changes the data/);
  assert.deepEqual(seen, []);
  const far = { checks: [{ ...ok, request: { url: 'https://shop.example.com/api' } }] };
  assert.match(invalid(far), /not a local address/);
  assert.equal(invalid(far, ['shop.example.com']), undefined);
  assert.match(invalid({ checks: [{ ...ok, id: '../x' }] }), /bad check id/);
  assert.match(invalid({ checks: [ok, ok] }), /duplicate/);
  assert.match(invalid({ checks: [{ ...ok, as: 'constructor' }] }), /no login/);
});

test('a write sent to the sign-in page is a refusal, any other redirect is not', async (t) => {
  const { url } = await stand(t);
  const c = (more, expect) => ({ id: 'c1', title: 'Без входа', request: { method: 'POST', url: `${url}/orders/new` }, expect: { status: 302, ...expect }, ...more });
  const check = (one, logins) => invalid({ logins, checks: [one] });
  assert.ok(!check(c({}, { location: '/login' })));
  assert.match(check(c({}, {})), /changes the data/);
  assert.match(check(c({}, { location: '/orders/7' })), /changes the data/);
  assert.match(check(c({ as: 'buyer' }, { location: '/login' }), { buyer: { request: { method: 'POST', url: `${url}/api/login` } } }), /changes the data/);
  assert.match(check(c({}, { location: 5 })), /expect\.location/);
  const dir = folder(steps(), { checks: [c({}, { location: '/login' })] });
  const ok = await run(dir);
  assert.equal(ok.code, 0, ok.out);
  fs.writeFileSync(path.join(dir, 'checks.json'), JSON.stringify({ checks: [c({ request: { method: 'POST', url: `${url}/moved` } }, { location: '/login' })] }));
  const bad = await run(dir);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /redirects to \/orders\/7 instead of \/login/);
});

test('--checks works before steps.json exists and writes nothing', async (t) => {
  const { url } = await stand(t);
  const dir = folder(steps(), { checks: [
    { id: 'c1', title: 'Без входа', request: { url: `${url}/api/me` }, expect: { status: 401 } },
    { id: 'c2', title: 'Чужой', request: { url: `${url}/api/x` }, expect: { status: 403 } },
  ] });
  fs.rmSync(path.join(dir, 'steps.json'));
  const r = await run(dir, '--checks');
  assert.equal(r.code, 1);
  assert.match(r.out, /1 of 2 checks as expected/);
  assert.match(r.out, /check c2 "Чужой": /);
  assert.deepEqual(fs.readdirSync(dir), ['checks.json']);
});

test('isLocal', () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]', '192.168.1.5', '172.20.0.2', 'app.test', 'shop.localhost']) assert.ok(isLocal(h), h);
  for (const h of ['example.com', '169.254.169.254', '172.32.0.1', '8.8.8.8', 'localhost.evil.com', '10.evil.com']) assert.ok(!isLocal(h), h);
});

test('--check validates checks.json too', () => {
  const dir = folder(steps(step('s1-1')), { checks: [{ id: 'c1' }] });
  const r = spawnSync(process.execPath, [path.join(__dirname, 'server.js'), dir, '--check'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /checks\.json: check c1 needs a title/);
});

test('a text matches however the server writes its JSON', () => {
  const got = { status: 200, text: '{"error": "\\u041d\\u0435\\u0442 \\u0442\\u043e\\u0432\\u0430\\u0440\\u0430", "url": "http:\\/\\/x", "id": 7}' };
  assert.deepEqual(compare({ status: 200, contains: ['Нет товара', 'http://x', '"id":7', '"id": 7'] }, got), []);
  assert.equal(compare({ status: 200, absent: ['Нет товара'] }, got).length, 1);
  assert.equal(compare({ status: 200, contains: ['Нет'] }, { status: 200, text: '<p>да</p>' }).length, 1);
});

test('a page that breaks only for the signed-in person is found', async (t) => {
  const { url } = await stand(t);
  const logins = { buyer: { request: { method: 'POST', url: `${url}/api/login`, body: { password: 'secret' } } } };
  const dir = folder(steps(step('s1-1', `${url}/cabinet`), step('s1-2', `${url}/private`)), { logins, checks: [] });
  const r = await run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\/cabinet \(step s1-1\): answers 500 when signed in as buyer/);
  assert.match(r.out, /1 of 2 pages answer/);
});

test('--allow-host without a host is a usage error', async () => {
  const r = await run(folder(steps(step('s1-1'))), '--allow-host');
  assert.equal(r.code, 2);
  assert.match(r.out, /usage/);
});

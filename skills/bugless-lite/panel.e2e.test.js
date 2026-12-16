// Browser tests: the narrow popup window and the Chrome extension side panel, in real Chromium.
// Needs Playwright (require('playwright')); without it the whole file is skipped.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let playwright = null;
try {
  playwright = require('playwright');
} catch {}
const skip = playwright ? false : 'Playwright is not installed';

const SERVER = path.join(__dirname, 'server.js');
const EXT = path.join(__dirname, '..', '..', 'extension');
const STEPS = {
  title: 'Вход',
  scenarios: [{ id: 's1', title: 'Вход', steps: [
    { id: 's1-1', do: 'Откройте `http://localhost:3000/login`', expect: 'Видна форма «Войти»' },
    { id: 's1-2', do: 'Введите `test@example.com`', expect: 'Поле заполнено' },
    { id: 's1-3', do: 'Нажмите «Войти»', expect: 'Открылся дашборд' },
  ] }],
};

function runDir() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-e2e-')), '.bugless', 'threads', 'r1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'steps.json'), JSON.stringify(STEPS));
  return dir;
}

function start(dir) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SERVER, dir, '--no-open']);
    let out = '';
    p.stdout.on('data', (d) => {
      out += d;
      const m = /bugless: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(out);
      if (m) resolve({ p, url: m[1] });
    });
    p.on('exit', (c) => reject(new Error('exited ' + c + ' ' + out)));
  });
}

const exited = (p) => new Promise((r) => (p.exitCode !== null ? r() : p.once('exit', r)));

async function finish(frame, server) {
  await frame.click('header #finish');
  await frame.waitForSelector('#dlg[open]');
  const text = await frame.textContent('#dlg');
  assert.doesNotMatch(text, /null|undefined|false/);
  const done = exited(server.p);
  await frame.click('#dlg .btn.primary');
  await done;
}

test('popup window: marks, comment, reload keeps them, finish writes results.json', { skip }, async (t) => {
  const dir = runDir();
  const s = await start(dir);
  const browser = await playwright.chromium.launch();
  t.after(async () => { s.p.kill(); await browser.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const launcher = await browser.newPage();
  await launcher.goto(s.url);
  const [popup] = await Promise.all([launcher.waitForEvent('popup'), launcher.click('#go')]);
  await popup.waitForSelector('.step');
  await popup.close();

  await page.goto(s.url + 'panel');
  await page.waitForSelector('.step');
  await page.click('#step-s1-1 .do');
  await page.keyboard.press('1');
  await page.click('#step-s1-2 [data-s=issue]');
  await page.fill('#step-s1-2 textarea', 'Поле не очищается');
  await page.click('#step-s1-3 [data-s=fail]');
  await page.click('#step-s1-3 [data-s=fail]');
  assert.ok(!(await page.getAttribute('#step-s1-3', 'data-status')), 'a second press takes the mark off');
  await page.click('#step-s1-3 [data-s=fail]');
  assert.equal(await page.locator('code', { hasText: 'test@example.com' }).count(), 1, 'values are copy chips');
  assert.equal(await page.locator('.name-chip', { hasText: 'Войти' }).count(), 2, 'names in «» are copy chips');
  await page.waitForTimeout(700);

  await page.reload();
  await page.waitForSelector('.step');
  assert.deepEqual(await page.$$eval('.step', (n) => n.map((x) => x.dataset.status)), ['pass', 'issue', 'fail']);
  assert.equal(await page.inputValue('#step-s1-2 textarea'), 'Поле не очищается');

  await finish(page, s);
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  assert.equal(r.steps['s1-1'].status, 'pass');
  assert.equal(r.steps['s1-2'].status, 'issue');
  assert.equal(r.steps['s1-2'].comment, 'Поле не очищается');
  assert.equal(r.steps['s1-3'].status, 'fail');
  assert.deepEqual(errors, []);
});

test('extension side panel: finds the run, attaches a tab screenshot, finish returns to waiting', { skip }, async (t) => {
  const dir = runDir();
  const s = await start(dir);
  const ctx = await playwright.chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-prof-')), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  t.after(async () => { s.p.kill(); await ctx.close(); });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];

  const launcher = await ctx.newPage();
  await launcher.goto(s.url);
  await launcher.waitForSelector('#side:not([hidden])', { timeout: 10000 });

  const sp = await ctx.newPage();
  await sp.setViewportSize({ width: 360, height: 800 });
  await sp.goto(`chrome-extension://${id}/sidepanel.html`);
  await sp.waitForSelector('#frame:not([hidden])', { timeout: 15000 });
  await sp.waitForFunction(() => document.getElementById('frame').src.includes('/panel'));
  let frame;
  for (let i = 0; i < 50 && !frame; i++) {
    frame = sp.frames().find((f) => f.url().includes('/panel'));
    if (!frame) await sp.waitForTimeout(100);
  }
  assert.ok(frame, 'the side panel frames the run');
  await frame.waitForSelector('.step');

  await launcher.bringToFront();
  await frame.click('#step-s1-1 [data-s=issue]');
  await frame.click('#step-s1-1 .attach button:has-text("Скрин")');
  await frame.waitForSelector('#step-s1-1 .thumb', { timeout: 10000 });

  await finish(frame, s);
  await sp.waitForSelector('#wait:not([hidden])', { timeout: 15000 });
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  assert.equal(r.steps['s1-1'].status, 'issue');
  assert.equal(r.steps['s1-1'].media.length, 1);
  assert.ok(fs.existsSync(path.join(dir, r.steps['s1-1'].media[0])), 'the screenshot is saved next to results.json');
});

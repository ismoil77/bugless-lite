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

function runDir(steps = STEPS) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-e2e-')), '.bugless', 'threads', 'r1');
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

test('extension: the launcher puts the panel on its own tab only, and the tab becomes the app', { skip }, async (t) => {
  // A stand-in for the app under test, on its own port.
  const app = require('node:http').createServer((q, r) => r.end('<title>app</title>app'));
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const appUrl = `http://127.0.0.1:${app.address().port}/`;
  const dir = runDir({ ...STEPS, prepared: [{ label: 'Стенд', text: '`' + appUrl + '`', url: appUrl }] });
  const s = await start(dir);
  const ctx = await playwright.chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-prof-')), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  t.after(async () => { s.p.kill(); app.close(); await ctx.close(); });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');

  const other = await ctx.newPage();
  await other.goto(appUrl + 'other');
  const launcher = await ctx.newPage();
  await launcher.goto(s.url);
  await launcher.waitForSelector('#side:not([hidden])', { timeout: 10000 });
  await launcher.click('#side');
  await launcher.waitForURL(appUrl, { timeout: 10000 });

  const opts = await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return Promise.all(tabs.map(async (tab) => ({ url: tab.url, ...(await chrome.sidePanel.getOptions({ tabId: tab.id })) })));
  });
  const mine = opts.filter((o) => o.enabled);
  assert.equal(mine.length, 1, 'only one tab has the panel: ' + JSON.stringify(opts));
  assert.equal(mine[0].url, appUrl, 'the panel stays with the tab that became the app');
  assert.match(mine[0].path, new RegExp(`sidepanel\\.html\\?tab=\\d+&port=${new URL(s.url).port}$`));
  assert.equal((await sw.evaluate(() => chrome.sidePanel.getOptions({}))).enabled, false, 'no panel for the whole browser');
  // The check's tab sits in its own grey «bugless» tab group; the other tab is not grouped.
  let groups = [];
  for (let i = 0; i < 50; i++) {
    groups = await sw.evaluate(async () => Promise.all((await chrome.tabs.query({})).map(async (tab) =>
      ({ url: tab.url, group: tab.groupId === -1 ? null : await chrome.tabGroups.get(tab.groupId) }))));
    if (groups.some((g) => g.group)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const grouped = groups.filter((g) => g.group);
  assert.equal(grouped.length, 1, JSON.stringify(groups));
  assert.equal(grouped[0].url, appUrl);
  assert.match(grouped[0].group.title, /^bugless · Вход/);
  assert.equal(grouped[0].group.color, 'grey');

  // The panel is open and shows this run without scanning ports: the launcher told it the port.
  const cdp = await ctx.newCDPSession(launcher);
  let targets = [];
  for (let i = 0; i < 100; i++) {
    targets = (await cdp.send('Target.getTargets')).targetInfos.map((x) => x.url);
    if (targets.some((u) => u.endsWith(new URL(s.url).port + '/panel?host=ext'))) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(targets.some((u) => /sidepanel\.html\?tab=/.test(u)), 'the side panel opened: ' + targets);
  assert.ok(targets.some((u) => u === s.url + 'panel?host=ext'), 'it frames this run: ' + targets);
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
  // The general notes take a tab screenshot too, and say it was attached.
  await frame.click('.general .attach button:has-text("Скрин")');
  await frame.waitForSelector('.general .thumb', { timeout: 10000 });
  await frame.waitForFunction(() => /общим замечаниям/.test(document.getElementById('toast').textContent));

  await finish(frame, s);
  await sp.waitForSelector('#wait:not([hidden])', { timeout: 15000 });
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  assert.equal(r.steps['s1-1'].status, 'issue');
  assert.equal(r.steps['s1-1'].media.length, 1);
  assert.ok(fs.existsSync(path.join(dir, r.steps['s1-1'].media[0])), 'the screenshot is saved next to results.json');
});

test('the server goes away and comes back: marks are kept and sent; Cyrillic keys; one press of a held key', { skip }, async (t) => {
  const dir = runDir();
  let s = await start(dir);
  const browser = await playwright.chromium.launch();
  t.after(async () => { s.p.kill(); await browser.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto(s.url + 'panel');
  await page.waitForSelector('.step');
  const key = (init) => page.evaluate((i) => document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i })), init);
  await key({ key: 'о', code: 'KeyJ' }); // «j» on a Russian layout: the next step
  assert.ok(await page.locator('#step-s1-2.active').count());
  await key({ key: '3', code: 'Digit3' });
  await page.evaluate(() => document.activeElement.blur());
  await key({ key: '3', code: 'Digit3', repeat: true });
  assert.equal(await page.getAttribute('#step-s1-2', 'data-status'), 'fail', 'a held key does not take the mark off');

  const gone = exited(s.p);
  s.p.kill();
  await gone;
  await page.click('#step-s1-1 [data-s=pass]');
  await page.waitForSelector('#banner:not([hidden])');
  await page.click('header #finish');
  await page.click('#dlg .btn.primary');
  await page.waitForSelector('.dlg-error:not([hidden])');
  await page.click('#dlg .btn:not(.primary)');
  const old = s.url;
  s = await start(dir);
  assert.equal(s.url, old, 'the same address');
  await page.waitForSelector('#banner', { state: 'hidden', timeout: 10000 });
  const read = () => JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  assert.equal(read().steps['s1-1'].status, 'pass');
  assert.equal(read().finished, false);

  // A copy newer than the server's (closed while the server was away) wins on load.
  await page.evaluate(() => { results.steps['s1-3'] = { status: 'skip' }; results.updatedAt = '2999-01-01T00:00:00.000Z'; keepLocal(); });
  await page.reload();
  await page.waitForSelector('#step-s1-3[data-status=skip]');
  await page.waitForFunction(async () => (await (await fetch('results.json')).json()).steps['s1-3']?.status === 'skip');
  await finish(page, s);
  assert.equal(read().finished, true);
});

test('a request step: the text stays, the answer is under it and survives a reload', { skip }, async (t) => {
  const seen = [];
  const app = require('node:http').createServer((q, r) => { seen.push(q.url); setTimeout(() => r.end('{"id":7}'), 200); });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const dir = runDir({ title: 'API', scenarios: [{ id: 's1', title: 'API', steps: [{ id: 's1-1', do: 'Выполните запрос', expect: '`7`', request: { url: `http://127.0.0.1:${app.address().port}/orders/7` } }] }] });
  const s = await start(dir);
  const browser = await playwright.chromium.launch();
  t.after(async () => { s.p.kill(); app.close(); app.closeAllConnections(); await browser.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto(s.url + 'panel');
  const button = page.locator('button', { hasText: 'Выполнить запрос' });
  await button.click();
  assert.ok(await button.isDisabled());
  await page.locator('.req', { hasText: '"id": 7' }).waitFor();
  assert.ok(await page.locator('.req', { hasText: '/orders/7' }).isVisible());
  assert.ok(await button.isEnabled());
  await page.reload();
  await page.locator('.req', { hasText: '"id": 7' }).waitFor();
  assert.deepEqual(seen, ['/orders/7'], 'a reload does not send it again');
});

test('a photo opens large in the narrow panel and zooms; keys do not mark steps behind it', { skip }, async (t) => {
  const s = await start(runDir());
  const browser = await playwright.chromium.launch();
  t.after(async () => { s.p.kill(); await browser.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(s.url + 'panel');
  await page.waitForSelector('.step');
  await page.click('#step-s1-1 [data-s=issue]');
  await page.locator('#step-s1-1 input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() });
  await page.click('#step-s1-1 .thumb img');
  await page.waitForFunction(() => document.querySelector('#viewer-stage img')?.naturalWidth > 0);

  const scale = () => page.$eval('#viewer-stage img', (n) => Math.round((100 * n.getBoundingClientRect().width) / n.offsetWidth) / 100);
  const box = () => page.$eval('#viewer-stage img', (n) => { const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width }; });
  assert.equal(await scale(), 1, 'opens fitted');
  // A click enlarges, a second one fits again; the viewer stays open.
  await page.click('#viewer-stage img');
  assert.ok((await scale()) >= 2.4);
  await page.click('#viewer-stage img');
  assert.equal(await scale(), 1);
  // The wheel keeps the point under the pointer in place.
  const fit = await box(), at = { x: fit.x + fit.w * 0.4, y: fit.y + 20 };
  await page.mouse.move(at.x, at.y);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  await page.waitForFunction(() => parseInt(document.getElementById('viewer-scale').textContent) > 400);
  const big = await box();
  assert.ok(Math.abs((at.x - big.x) / big.w - 0.4) < 0.01, 'the same point is under the pointer');
  // Dragging moves it and is not taken for a click.
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await box()).x - big.x - 60) < 6);
  assert.ok((await scale()) > 4);
  // Keys and buttons.
  await page.keyboard.press('0');
  assert.equal(await scale(), 1);
  assert.ok(await page.isDisabled('#viewer-out'));
  await page.keyboard.press('+');
  assert.equal(await page.textContent('#viewer-scale'), '150%');
  await page.click('#viewer-out');
  assert.equal(await page.textContent('#viewer-scale'), '100%');
  // Two fingers.
  await page.evaluate(() => {
    const img = document.querySelector('#viewer-stage img'), b = img.getBoundingClientRect(), y = b.y + b.height / 2, x = b.x + b.width / 2;
    img.setPointerCapture = () => {};
    const f = (type, pointerId, dx) => img.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX: x + dx, clientY: y }));
    f('pointerdown', 11, -20); f('pointerdown', 12, 20); f('pointermove', 11, -40); f('pointermove', 12, 40); f('pointerup', 11, -40); f('pointerup', 12, 40);
  });
  assert.equal(await page.textContent('#viewer-scale'), '200%');
  await page.keyboard.press('3');
  assert.equal(await page.getAttribute('#step-s1-1', 'data-status'), 'issue');
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#viewer'));
  await page.click('#step-s1-1 .thumb img');
  await page.click('#viewer-close');
  assert.ok(await page.isHidden('#viewer'));
  assert.deepEqual(errors, []);
});

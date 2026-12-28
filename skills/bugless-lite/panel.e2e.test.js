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
  await page.keyboard.press('1'); // opens step 1.2
  await page.click('#step-s1-2 [data-s=issue]');
  await page.fill('#step-s1-2 textarea', 'Поле не очищается');
  await page.click('#step-s1-3 .row');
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
  await page.click('#step-s1-1 .row');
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

test('files: dropped on a step or the notes, upload progress, paging through all of them with captions', { skip }, async (t) => {
  const steps = structuredClone(STEPS);
  steps.scenarios[0].steps[0].previous = { status: 'fail', comment: 'Белый экран', media: ['old.png'] };
  const dir = runDir(steps);
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  fs.mkdirSync(path.join(dir, 'files'));
  fs.writeFileSync(path.join(dir, 'files', 'old.png'), await page.screenshot());
  const s = await start(dir);
  t.after(async () => { s.p.kill(); await browser.close(); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(s.url + 'panel');
  await page.waitForSelector('.step');
  // Every toast text, in order: the progress is gone before a test could look.
  await page.evaluate(() => {
    window.toasts = [];
    new MutationObserver(() => window.toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), { childList: true });
  });
  // Fires dragover and drop like a real drag; tells whether the browser was kept from opening the file.
  const drop = (selector, names) => page.evaluate(([sel, files]) => {
    const node = document.querySelector(sel), dataTransfer = new DataTransfer();
    for (const f of files) dataTransfer.items.add(new File([new Uint8Array(300000)], f, { type: 'image/png' }));
    const fire = (type) => !node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    const over = fire('dragover'), marked = !!node.closest('.drop');
    return { over, marked, dropped: fire('drop'), left: !!document.querySelector('.drop') };
  }, [selector, names]);

  assert.deepEqual(await drop('#step-s1-2 .do', ['a.png', 'b.png']), { over: true, marked: true, dropped: true, left: false });
  await page.waitForFunction(() => document.querySelectorAll('#step-s1-2.active .thumb').length === 2);
  assert.ok(await page.locator('#step-s1-2.active').count(), 'the step it was dropped on is the current one');
  await drop('.general h2', ['c.png']);
  await page.waitForSelector('.general .thumb');
  assert.deepEqual(await drop('header', ['d.png']), { over: true, marked: false, dropped: true, left: false }, 'outside a step nothing opens or attaches');
  const toasts = await page.evaluate(() => window.toasts);
  assert.ok(toasts.some((x) => /^Загружаю файлы \(2\): \d+%$/.test(x)), JSON.stringify(toasts));
  assert.equal(toasts.at(-1), 'Прикреплено к общим замечаниям');

  // Page order: last run's picture, the two of step 1.2, the notes' one; it wraps at both ends.
  const caption = () => page.textContent('#viewer-caption');
  await page.click('#step-s1-1 .row');
  await page.click('#step-s1-1 .prev .thumb img');
  assert.equal(await caption(), '1 из 4 · Шаг 1.1 · Было');
  await page.click('#viewer-next');
  assert.equal(await caption(), '2 из 4 · Шаг 1.2');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await caption(), '4 из 4 · Общие замечания');
  await page.keyboard.press('ArrowRight');
  assert.equal(await caption(), '1 из 4 · Шаг 1.1 · Было');
  for (const width of [240, 360]) { // the bars fit the narrowest side panel
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.$$eval('#viewer button', (all) => all.every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), 'fits ' + width);
  }
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#viewer'));
  assert.deepEqual(errors, []);
});

test('keys: o opens the page, skip moves on, Ctrl+Enter goes to the next step; a scenario counts its steps', { skip }, async (t) => {
  const steps = structuredClone(STEPS);
  steps.scenarios[0].steps[1].url = 'http://localhost:3000/login';
  const s = await start(runDir(steps));
  const browser = await playwright.chromium.launch();
  t.after(async () => { s.p.kill(); await browser.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto(s.url + 'panel');
  await page.waitForSelector('.step.active');
  const active = () => page.getAttribute('.step.active', 'id');
  await page.evaluate(() => { window.opened = []; window.open = (u) => { window.opened.push(u); }; });
  assert.equal(await page.textContent('.scenario-count'), '0 из 3');
  await page.keyboard.press('o'); // no page on this step
  await page.keyboard.press('s');
  assert.equal(await active(), 'step-s1-2', 'a skip from the keyboard moves on');
  assert.equal(await page.textContent('.scenario-count'), '1 из 3');
  await page.keyboard.press('o');
  assert.deepEqual(await page.evaluate(() => window.opened), ['http://localhost:3000/login']);
  await page.keyboard.press('2');
  await page.keyboard.type('os1'); // typed into the comment, not taken as keys
  await page.keyboard.press('Control+Enter');
  assert.equal(await active(), 'step-s1-3');
  assert.equal(await page.inputValue('#step-s1-2 textarea'), 'os1');
  // A click on «Пропуск» stays for the reason.
  await page.click('#step-s1-3 .row');
  await page.click('#step-s1-3 [data-s=skip]');
  assert.equal(await active(), 'step-s1-3');
  assert.ok(await page.$eval('#step-s1-3 textarea', (n) => n === document.activeElement));
  assert.equal(await page.textContent('.scenario-count'), '3 из 3');
});

test('the list: one open step, the others one line each; nothing overflows at any width', { skip }, async (t) => {
  const long = 'Откройте «Каталог со всеми товарами магазина и фильтрами», введите `очень-длинное-значение-без-пробелов@example.com` и нажмите «Показать»';
  const steps = { title: 'Каталог', summary: 'Проверка фильтров', prepared: [{ label: 'Стенд', text: '`http://localhost:3000/very/long/address/of/the/stand`', url: 'http://localhost:3000/' }],
    scenarios: [1, 2].map((n) => ({ id: 's' + n, title: 'Сценарий с названием подлиннее ' + n, steps: [1, 2, 3, 4, 5, 6].map((k) => ({ id: `s${n}-${k}`, do: long, expect: 'Список:\n- один\n- два', url: 'http://localhost:3000/',
      ...(k === 1 ? { previous: { status: 'fail', comment: 'Пусто', fix: 'Починили запрос' } } : {}) })) })) };
  const s = await start(runDir(steps));
  const browser = await playwright.chromium.launch();
  t.after(async () => { s.p.kill(); await browser.close(); });
  const page = await browser.newPage({ viewport: { width: 360, height: 700 } });
  await page.goto(s.url + 'panel');
  await page.waitForSelector('.step.active');
  await page.keyboard.press('3');
  await page.evaluate(() => document.activeElement.blur());

  for (const width of [240, 320, 360, 420, 560, 760]) {
    await page.setViewportSize({ width, height: 700 });
    for (const id of ['s1-1', 's1-2']) { // one with last time's result, one without
      await page.evaluate((x) => setActive(x, true), id);
      const bad = await page.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
        for (const row of document.querySelectorAll('.step:not(.active)')) if (Math.round(row.offsetHeight) !== 44) out.push(row.id + ' is ' + row.offsetHeight + 'px high');
        for (const n of document.querySelectorAll('.step.active .body *, .legend *, .prep-row *, h2.head *, header *')) {
          const b = n.getBoundingClientRect(), card = (n.closest('.step, details, header, .legend') || n.parentElement).getBoundingClientRect();
          if (b.width && !n.closest('svg, code, h1') && (b.right > card.right + 0.5 || b.left < card.left - 0.5)) out.push(n.tagName + '.' + n.className + ' sticks out');
        }
        for (const b of document.querySelectorAll('.step.active .statuses .label')) if (b.scrollWidth > b.clientWidth) out.push('cut: ' + b.textContent);
        for (const n of document.querySelectorAll('.node')) { // the rail runs through the middle of the circles
          const c = n.getBoundingClientRect(), st = n.closest('.step').getBoundingClientRect();
          if (Math.abs(c.left + c.width / 2 - st.left - 24) > 0.5) out.push('a circle is off the rail');
        }
        return out;
      });
      assert.deepEqual(bad, [], `width ${width}, step ${id}`);
    }
  }
  assert.equal(await page.locator('.step .body:visible').count(), 1, 'one step is open');
  assert.equal(await page.textContent('#legend'), '1 не работает11 не проверено');
  assert.equal(await page.textContent('#step-s1-1 .tag'), 'Не работает');

  // Opening a step below: its line stays where it was clicked, although the open one above it folds.
  await page.setViewportSize({ width: 360, height: 700 });
  await page.evaluate(() => setActive('s1-4', true));
  await page.evaluate(() => scrollBy(0, 150));
  const top = () => page.$eval('#step-s1-6', (n) => n.getBoundingClientRect().top);
  await page.locator('#step-s1-6').scrollIntoViewIfNeeded();
  const before = await top();
  await page.click('#step-s1-6 .row');
  assert.ok((await top()) <= before + 1 && (await page.locator('#step-s1-6.active').count()));
  const seen = await page.$eval('#step-s1-6', (n) => { const b = n.getBoundingClientRect(); return b.top >= document.querySelector('header').offsetHeight && b.bottom <= innerHeight; });
  assert.ok(seen, 'the open step is in view whole');
  // A folded line opens on a click anywhere, also on a value that copies in the open step; the keyboard opens it by its circle.
  await page.click('#step-s1-5 .do');
  assert.ok(await page.locator('#step-s1-5.active').count());
  await page.focus('#step-s1-4 .node');
  await page.keyboard.press('Enter');
  assert.equal(await page.getAttribute('#step-s1-4 .node', 'aria-expanded'), 'true');
});

test('extension: requests and load time under the step, window size, and their short text in the results', { skip }, async (t) => {
  const app = require('node:http').createServer((q, r) => {
    if (q.url.startsWith('/api/bad')) return r.writeHead(500).end();
    if (q.url.startsWith('/api/slow')) return void setTimeout(() => r.end('{}'), 1100);
    if (q.url.startsWith('/api')) return r.end('{}');
    r.setHeader('content-type', 'text/html');
    r.end('<!doctype html><meta name="viewport" content="width=device-width"><title>app</title>app');
  });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const host = `127.0.0.1:${app.address().port}`;
  const dir = runDir();
  const s = await start(dir);
  const ctx = await playwright.chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-prof-')), {
    channel: 'chromium', viewport: null,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  t.after(async () => { s.p.kill(); app.close(); app.closeAllConnections(); await ctx.close(); });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  await page.goto(`http://${host}/`);
  const tab = await sw.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u).id, page.url());
  const sp = await ctx.newPage();
  const errors = [];
  sp.on('pageerror', (e) => errors.push(e.message));
  await sp.goto(`chrome-extension://${sw.url().split('/')[2]}/sidepanel.html?tab=${tab}&port=${new URL(s.url).port}`);
  await sp.waitForFunction(() => document.getElementById('frame').src.includes('/panel'));
  let frame;
  for (let i = 0; i < 50 && !frame; i++) {
    frame = sp.frames().find((f) => f.url().includes('/panel'));
    if (!frame) await sp.waitForTimeout(100);
  }
  await frame.waitForSelector('#size:not([hidden]) input');
  await frame.waitForFunction(() => /^[1-9]\d+ × [1-9]\d+$/.test(document.querySelector('#size input').value));
  assert.equal(await frame.getAttribute('#size button >> nth=0', 'aria-pressed'), 'true', 'the window as it is');

  // Step 1: a page load and a good request; step 2: a failed one, with a secret in its address, and a slow one.
  await page.reload();
  await page.evaluate(() => fetch('/api/ok'));
  await frame.waitForFunction(() => /Запросы: 2 · загрузка/.test(document.querySelector('#step-s1-1 .net summary').textContent));
  await frame.click('#step-s1-1 [data-s=pass]');
  await page.evaluate(() => Promise.all([fetch('/api/bad?q=1&access_token=hunter2'), fetch('/api/slow')]));
  await frame.waitForFunction(() => document.querySelector('#step-s1-2 .net summary').textContent === 'Запросы: 2 · с ошибкой: 1 · дольше 1 с: 1');
  assert.ok(await frame.locator('#step-s1-2 .net .bad.url', { hasText: 'GET /api/bad?q=1&access_token=…' }).isVisible(), 'a failure opens the list');
  assert.equal(await frame.locator('#step-s1-1 .net li').count(), 2, 'the first step keeps its own');

  // Phone, then a typed size, then the window again.
  const width = () => page.evaluate(() => innerWidth);
  const own = await width();
  await frame.click('#size button:has-text("Телефон")');
  await frame.waitForSelector('#size button:has-text("Телефон")[aria-pressed=true]');
  assert.equal(await width(), 390);
  await frame.click('#step-s1-2 [data-s=fail]');
  await frame.click('#step-s1-2 .attach button:has-text("Скрин")');
  await frame.waitForFunction(() => document.querySelector('#step-s1-2 .thumb img')?.naturalWidth > 0);
  assert.equal(await frame.$eval('#step-s1-2 .thumb img', (n) => n.naturalWidth / n.naturalHeight), 390 / 844, 'the screenshot is the phone screen only');
  await frame.fill('#size input', '360x800');
  await frame.press('#size input', 'Enter');
  await frame.waitForFunction(() => document.querySelector('#size input').value === '360 × 800');
  assert.equal(await width(), 360);
  await frame.click('#size button:has-text("Окно")');
  await frame.waitForSelector('#size button:has-text("Окно")[aria-pressed=true]');
  assert.equal(await width(), own);
  await frame.click('#size button:has-text("Телефон")');
  await frame.waitForSelector('#size button:has-text("Телефон")[aria-pressed=true]');

  // The narrow header holds the row without a sideways scroll.
  for (const w of [260, 320, 420]) {
    await sp.setViewportSize({ width: w, height: 700 });
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${w}`);
  }

  await finish(frame, s);
  const r = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  assert.equal(r.steps['s1-1'].page, undefined, 'a step that works carries nothing');
  assert.equal(r.steps['s1-2'].page.size, '390 × 844');
  assert.match(r.steps['s1-2'].page.requests[0], /^GET \/api\/bad\?q=1&access_token=… 500 \d+ms$/);
  assert.match(r.steps['s1-2'].page.requests[1], /^GET \/api\/slow 200 1\d{3}ms$/);
  assert.doesNotMatch(JSON.stringify(r), /hunter2/);
  for (let i = 0; i < 50 && (await width()) !== own; i++) await page.waitForTimeout(100);
  assert.equal(await width(), own, 'the size is back after the run');
  assert.deepEqual(errors, []);
});

#!/usr/bin/env node
// Makes the Chrome Web Store pictures from the real panel and the demo app:
//   store/screenshot-1280x800.png  the checklist next to the app (the store needs at least one)
//   store/promo-440x280.png        small promo tile
// Needs Playwright with Chromium (npm i --no-save playwright && npx playwright install chromium).
//   node scripts/store-assets.js
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'store');
const playwright = require('playwright');

const kids = [];
function start(args, env, pattern) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, args, { env: { ...process.env, ...env } });
    kids.push(p);
    let out = '';
    const on = (d) => {
      out += d;
      const m = pattern.exec(out);
      if (m) resolve(m[1] || m[0]);
    };
    p.stdout.on('data', on);
    p.stderr.on('data', on);
    p.on('exit', (c) => reject(new Error(`${args[0]} exited ${c}\n${out}`)));
  });
}

(async () => {
  const appPort = 3900 + Math.floor(Math.random() * 90);
  const run = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bl-store-')), '.bugless', 'threads', 'demo-login');
  fs.mkdirSync(run, { recursive: true });
  const steps = fs.readFileSync(path.join(root, 'demo', 'steps.json'), 'utf8').replaceAll('localhost:3000', `localhost:${appPort}`);
  fs.writeFileSync(path.join(run, 'steps.json'), steps);
  start([path.join(root, 'demo', 'app.js')], { PORT: String(appPort) }, /./);
  const panel = await start([path.join(root, 'skills', 'bugless-lite', 'server.js'), run, '--no-open'], {}, /bugless: (http:\/\/127\.0\.0\.1:\d+\/)/);
  await new Promise((r) => setTimeout(r, 400));

  const browser = await playwright.chromium.launch();
  try {
    // The panel only lets itself be framed by its own origin or the extension, so shoot the app and the
    // panel as two windows and put the shots side by side, the way they stand on screen.
    const app = await browser.newPage({ viewport: { width: 859, height: 800 } });
    await app.goto(`http://localhost:${appPort}/login`);
    const appShot = (await app.screenshot()).toString('base64');
    const side = await browser.newPage({ viewport: { width: 420, height: 800 } });
    await side.goto(panel + 'panel');
    await side.waitForLoadState('networkidle');
    await side.keyboard.press('1'); // the first step: "Работает", so the picture shows a status and progress
    await side.waitForTimeout(500);
    const seen = await side.evaluate(() => document.body.innerText.length);
    if (seen < 200) throw new Error(`the panel did not render (${seen} chars)`);
    const sideShot = (await side.screenshot()).toString('base64');
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:#dedcd5}div{display:flex;gap:1px}img{display:block}</style>
      <div><img src="data:image/png;base64,${appShot}"><img src="data:image/png;base64,${sideShot}"></div>`);
    await page.screenshot({ path: path.join(outDir, 'screenshot-1280x800.png') });
    console.log(`panel ${seen} chars`);

    const icon = fs.readFileSync(path.join(root, 'extension', 'icon-128.png')).toString('base64');
    const tile = await browser.newPage({ viewport: { width: 440, height: 280 } });
    await tile.setContent(`<!doctype html><style>
      body{margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;box-sizing:border-box;
        background:#f4f3ef radial-gradient(#d9d6cc 1px,transparent 1px) 0 0/16px 16px;font-family:system-ui,'Segoe UI',sans-serif;color:#1c1b19}
      img{width:96px;height:96px}
      h1{margin:0 0 8px;font-size:30px;letter-spacing:-.01em}
      p{margin:0;font-size:16px;line-height:1.35;color:#55524b}
    </style><img src="data:image/png;base64,${icon}"><div><h1>bugless-lite</h1><p>Шаги ручной проверки из Claude Code рядом с приложением</p></div>`);
    await tile.screenshot({ path: path.join(outDir, 'promo-440x280.png') });
  } finally {
    await browser.close();
    for (const k of kids) k.kill();
  }
  console.log('store/screenshot-1280x800.png, store/promo-440x280.png');
})().catch((e) => {
  for (const k of kids) k.kill();
  console.error(e);
  process.exit(1);
});

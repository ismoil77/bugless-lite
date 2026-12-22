#!/usr/bin/env node
// Serves a bugless-lite run: the panel (panel.html), the launcher (launch.html), steps.json, results.json, media/ and prepared files/.
// The panel runs in a narrow window next to the app or inside the Chrome extension's side panel. Exits on finish; --check only validates steps.json.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');

const SAFE_NAME = /^[\w-][\w.-]*$/; // no slashes, no leading dot: blocks traversal and hidden files
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const fail = (msg) => {
  console.error('bugless: ' + msg);
  process.exit(1);
};

if (!process.argv[2]) fail('usage: node server.js <run dir> [--no-open | --check]');
const runDir = path.resolve(process.argv[2]);
const runName = path.basename(runDir);
const noOpen = process.argv.includes('--no-open');
const startedAt = new Date().toISOString();

let steps;
try {
  steps = JSON.parse(fs.readFileSync(path.join(runDir, 'steps.json'), 'utf8'));
} catch (e) {
  fail('cannot read steps.json: ' + e.message);
}
// steps.json is generated: reject what the page would render wrong, so it gets rewritten.
function invalid(data) {
  if (!data || typeof data !== 'object') return 'steps.json must be an object';
  if (!Array.isArray(data.scenarios) || !data.scenarios.length) return 'steps.json has no scenarios';
  const seen = new Set();
  const isHttp = (u) => u === undefined || /^https?:\/\//i.test(u); // a javascript: or file: link must never reach the page
  for (const [i, sc] of data.scenarios.entries()) {
    if (!sc || !Array.isArray(sc.steps) || !sc.steps.length) return `scenario ${i + 1} has no steps`;
    for (const st of sc.steps) {
      if (!st || typeof st.id !== 'string' || !/^[A-Za-z0-9-]+$/.test(st.id)) return `bad step id ${JSON.stringify(st?.id)}: use letters, digits and -`;
      if (seen.has(st.id)) return `duplicate step id ${st.id}`;
      seen.add(st.id);
      if (typeof st.do !== 'string' || typeof st.expect !== 'string') return `step ${st.id} needs "do" and "expect" text`;
      if (!isHttp(st.url)) return `step ${st.id} url must start with http:// or https://`;
      // previous: what a recheck run carries over from the run it repeats (same shape as testdrive), plus what was fixed.
      if (st.previous !== undefined) {
        const b = st.previous;
        if (!b || typeof b !== 'object' || Array.isArray(b)) return `step ${st.id} previous: must be an object`;
        if (!['pass', 'issue', 'fail', 'skip'].includes(b.status)) return `step ${st.id} previous: bad status ${JSON.stringify(b.status)}`;
        for (const k of ['comment', 'fix']) if (b[k] !== undefined && typeof b[k] !== 'string') return `step ${st.id} previous: ${k} must be text`;
        if (b.media !== undefined && (!Array.isArray(b.media) || b.media.some((f) => typeof f !== 'string' || !SAFE_NAME.test(f)))) return `step ${st.id} previous: media must be plain names inside files/`;
        const gone = (b.media || []).find((f) => !fs.existsSync(path.join(runDir, 'files', f)));
        if (gone) return `step ${st.id} previous: file ${gone} is missing from files/`;
      }
      if (st.images !== undefined) {
        if (!Array.isArray(st.images) || st.images.some((f) => typeof f !== 'string' || !SAFE_NAME.test(f))) return `step ${st.id} images must be plain names inside files/`;
        const missing = st.images.find((f) => !fs.existsSync(path.join(runDir, 'files', f)));
        if (missing) return `step ${st.id} image ${missing} is missing from files/`;
      }
      if (st.request !== undefined) {
        const r = st.request;
        if (!r || typeof r !== 'object' || typeof r.url !== 'string' || !/^https?:\/\//i.test(r.url)) return `step ${st.id} request needs an http(s) url`;
        let host;
        try { host = new URL(r.url).hostname; } catch { return `step ${st.id} request url is not a valid address`; }
        if (/^169\.254\.|^\[?fe80:|^metadata(\.google\.internal)?$|^100\.100\.100\.200$/i.test(host)) return `step ${st.id} request must not go to a cloud metadata address`;
        if (r.method !== undefined && !METHODS.includes(String(r.method).toUpperCase())) return `step ${st.id} request method must be one of ${METHODS.join(', ')}`;
        if (r.headers !== undefined && (!r.headers || typeof r.headers !== 'object' || Array.isArray(r.headers) || Object.values(r.headers).some((v) => typeof v !== 'string'))) return `step ${st.id} request headers must be strings`;
      }
    }
  }
  if (data.prepared === undefined) return;
  if (!Array.isArray(data.prepared)) return 'prepared must be an array';
  for (const item of data.prepared) {
    if (!item || typeof item.label !== 'string') return 'every prepared item needs a label';
    if (!isHttp(item.url)) return `prepared "${item.label}": url must start with http:// or https://`;
    if (item.file === undefined) continue;
    if (typeof item.file !== 'string' || !SAFE_NAME.test(item.file)) return `prepared file ${JSON.stringify(item.file)} must be a plain name inside files/`;
    if (!fs.existsSync(path.join(runDir, 'files', item.file))) return `prepared file ${item.file} is missing from files/`;
  }
}
const problem = invalid(steps);
if (problem) fail(problem);
if (process.argv.includes('--check')) {
  // Lets whoever wrote steps.json verify it before a server starts.
  // checks.json: requests preflight.js makes instead of the person. Hosts are checked there, where they are allowed by hand.
  if (fs.existsSync(path.join(runDir, 'checks.json'))) {
    let bad;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(runDir, 'checks.json'), 'utf8'));
      bad = require('./preflight.js').invalid(data, null);
    } catch (e) { bad = e.message; }
    if (bad) fail(`checks.json: ${bad}`);
  }
  const count = steps.scenarios.reduce((n, sc) => n + sc.steps.length, 0);
  console.log(`bugless: ok, ${steps.scenarios.length} scenarios, ${count} steps`);
  // API runs are one request per step and quick to follow, so they may run to 35.
  const requests = steps.scenarios.reduce((n, sc) => n + sc.steps.filter((st) => st.request).length, 0);
  const cap = requests * 2 > count ? 35 : 25;
  if (count > cap) console.log(`bugless: warning: ${count} steps; a person tires after about ${cap}, so merge or cut the least useful`);
  // A rough count of the things an expect asks the person to look at: clauses split by `;`, sentence ends and commas,
  // ignoring text in backticks, quotes and brackets and commas inside numbers. A `- ` list counts as one thing,
  // together with the line ending in `:` that introduces it. Five or more almost always means more than three.
  const things = (text) => {
    let n = 0; let list = false; let intro = false;
    for (const line of String(text).split('\n')) {
      if (/^\s*- /.test(line)) { if (!list && !intro) n++; list = true; intro = false; continue; }
      list = false;
      const bare = line.replace(/`[^`]*`/g, 'X').replace(/«[^»]*»/g, 'X').replace(/\([^)]*\)/g, '').replace(/(\d),(\d)/g, '$1$2');
      n += bare.split(/;|[.!?](?=\s)|,/).filter((p) => p.trim()).length;
      intro = /:\s*$/.test(line);
    }
    return n;
  };
  for (const sc of steps.scenarios) for (const st of sc.steps) {
    const n = things(st.expect);
    if (n >= 5) console.log(`bugless: warning: step ${st.id}: expect looks like ${n} things to check; keep at most three (split the step or drop the least useful)`);
  }
  // inventory.md lines that point to steps: a quoted page text that no step mentions was most likely dropped.
  // Placeholders (N, M, X, …, ДД.ММ) and code (brackets, operators, file names) are skipped.
  const inventory = path.join(runDir, 'inventory.md');
  if (fs.existsSync(inventory)) {
    const all = JSON.stringify(steps.scenarios);
    const code = /[(){}[\]=<>$|\\]|\.(js|ts|css|html|json)\b|:\d|^[.#]|^\/|^[a-z]+[A-Z_]|^[a-z_]+$|^\w+(\.\w+)+$|^[a-z-]+: |\s[.#]\w|\s[*+/%-]\s\w*\d|^(GET|POST|PUT|PATCH|DELETE|HEAD) /;
    const placeholder = /(^|[^\p{L}])(N|M|X|K|ДД|ММ|ГГГГ|ЧЧ|HH|MM|YYYY|DD)([^\p{L}]|$)|…|\.\.\./u;
    const seen = new Set();
    for (const line of fs.readFileSync(inventory, 'utf8').split('\n')) {
      const arrow = line.indexOf('→');
      if (arrow < 0 || !/\bs\d+-\d+/.test(line.slice(arrow))) continue;
      for (const m of line.slice(0, arrow).matchAll(/`([^`]+)`/g)) {
        const text = m[1].trim();
        if (!/\p{L}{2}/u.test(text) || code.test(text) || placeholder.test(text) || seen.has(text)) continue;
        seen.add(text);
        if (!all.includes(JSON.stringify(text).slice(1, -1))) console.log(`bugless: warning: inventory.md quotes \`${text}\` and points to a step, but no step mentions it; add it to that step or point the line to the report`);
      }
    }
  }
  // facts.md (from facts.js) and quote grounding: warnings only, and a broken helper must not break --check.
  try {
    const facts = require('./facts.js');
    const read = (f) => { try { return fs.readFileSync(path.join(runDir, f), 'utf8'); } catch { return ''; } };
    const vague = facts.wordingIssues(steps);
    for (const w of vague.slice(0, 15)) console.log(`bugless: warning: step ${w.id}: "${w.text}": ${w.why}`);
    if (vague.length > 15) console.log(`bugless: warning: ${vague.length - 15} more wordings like these`);
    const report = read('report.txt');
    const factsMd = read('facts.md');
    if (factsMd) {
      let checks = []; try { checks = facts.stringsOf(JSON.parse(read('checks.json'))); } catch {}
      const missed = facts.uncoveredTexts(factsMd, [...facts.stringsOf(steps), ...checks, read('inventory.md'), report]);
      for (const f of missed.slice(0, 15)) console.log(`bugless: warning: facts.md: \`${f.text}\` (${f.file}:${f.line}) is in the change but no step, inventory line or report line mentions it`);
      if (missed.length > 15) console.log(`bugless: warning: facts.md: ${missed.length - 15} more texts like these`);
    }
    // A quote in an expect must be a text the page can show: from the code, the stored data, or what the steps type in.
    let project = null;
    for (let d = path.dirname(runDir); d !== path.dirname(d); d = path.dirname(d)) {
      if (path.basename(d) !== '.bugless' && fs.existsSync(path.join(d, '.bugless'))) { project = d; break; }
    }
    if (project) {
      const extra = [report];
      for (const sc of steps.scenarios) for (const st of sc.steps) extra.push(st.do || '');
      for (const p of steps.prepared || []) extra.push(p.label || '', p.text || '');
      // The helper's own scripts put data into the stand; git may ignore the store they write to.
      for (const f of fs.readdirSync(runDir)) if (/\.(m?js|cjs|ts|py|rb|php|sh|sql|csv)$/i.test(f)) extra.push(read(f));
      const corpus = facts.corpusOf([project, path.join(runDir, 'files')]);
      const bad = facts.ungroundedQuotes(steps, corpus, extra.join('\n'));
      for (const q of bad.slice(0, 15)) console.log(`bugless: warning: step ${q.id}: quoted \`${q.text}\` is not in the code; copy page texts exactly`);
      if (bad.length > 15) console.log(`bugless: warning: ${bad.length - 15} more quotes not in the code`);
    }
  } catch (e) {
    console.log(`bugless: warning: facts check skipped (${e && e.message})`);
  }
  process.exit(0);
}

// Only inside .bugless/threads/: a run dir elsewhere must not hide its parent folder from git.
const gitignore = path.join(runDir, '..', '.gitignore');
if (path.basename(path.dirname(runDir)) === 'threads' && path.basename(path.dirname(path.dirname(runDir))) === '.bugless' && !fs.existsSync(gitignore)) fs.writeFileSync(gitignore, '*\n');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};
let port, finished = false;

function send(res, code, body = '', type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

// The page's own policy: it loads nothing from other origins; only the bugless-lite extension may frame it.
const PAGE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'self' chrome-extension:; base-uri 'none'; form-action 'none'";
// Types the page shows as thumbnails; any other attached or prepared file is sent as a download.
const INLINE = /^(image\/(png|jpeg|gif|webp)|video\/)/;
// Videos are fetched in parts: without this a browser cannot jump inside one, and Safari does not play it at all.
// Returns { start, end }, null (send the whole file) or false (the part is outside the file).
function partOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[1] && m[2] && Number(m[2]) < start) return null;
  return start < size && start <= end ? { start, end } : false;
}
function serveFile(res, file, { page = false, userFile = false } = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found');
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (page) headers['Content-Security-Policy'] = PAGE_CSP;
    if (userFile) {
      // An uploaded .html must never run on this origin: it could call the API and rewrite the run's results.
      headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self'; media-src 'self'; sandbox";
      if (!INLINE.test(type)) headers['Content-Disposition'] = 'attachment';
    }
    const part = userFile ? partOf(res.req.headers.range, st.size) : null;
    if (userFile) headers['Accept-Ranges'] = 'bytes';
    if (part === false) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    if (part) Object.assign(headers, { 'Content-Length': part.end - part.start + 1, 'Content-Range': `bytes ${part.start}-${part.end}/${st.size}` });
    res.writeHead(part ? 206 : 200, headers);
    pipeline(fs.createReadStream(file, part || {}), res).catch(() => res.destroy()); // an unreadable file must not take the server down
  });
}

// Attachments removed on the page keep their files until the end; then media/ keeps only what the results point to.
function dropRemovedMedia(data) {
  const lists = [data.noteMedia, ...Object.values(data.steps || {}).map((s) => s?.media)];
  const kept = new Set(lists.flatMap((m) => (Array.isArray(m) ? m : [])));
  const dir = path.join(runDir, 'media');
  try {
    for (const name of fs.readdirSync(dir)) if (!kept.has('media/' + name)) fs.rmSync(path.join(dir, name), { force: true });
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('bugless: could not tidy media/: ' + e.message); // the results are saved; leftovers are harmless
  }
}

const MAX_BODY = 5 * 1024 * 1024; // marks and comments; files go to media/
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > MAX_BODY) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function handle(req, res) {
  // A foreign Host means DNS rebinding: another site resolving its name to 127.0.0.1 to read the run.
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(req.headers.host)) return send(res, 403, 'foreign host');
  let p;
  try {
    p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return send(res, 400, 'bad path');
  }
  const media = p.startsWith('/media/') ? p.slice(7) : null;
  const prepared = p.startsWith('/files/') ? p.slice(7) : null; // files prepared for the steps, read-only
  const apiResult = p.startsWith('/api/') && /^[A-Za-z0-9-]+$/.test(p.slice(5)) ? p.slice(5) : null; // the last answer of a step's request
  const tryStep = p.startsWith('/try/') ? p.slice(5) : null; // run the step's own request (only what steps.json declares)
  if ((media ?? prepared) !== null && !SAFE_NAME.test(media ?? prepared)) return send(res, 400, 'bad name');

  if (req.method === 'GET') {
    if (p === '/') return serveFile(res, path.join(__dirname, 'launch.html'), { page: true });
    if (p === '/panel') return serveFile(res, path.join(__dirname, 'panel.html'), { page: true });
    // The extension finds running servers by this: the newest start wins, finished runs are gone with their server.
    if (p === '/run') return send(res, 200, JSON.stringify({ bugless: 'lite', name: runName, title: steps.title || runName, startedAt }), TYPES['.json']);
    if (p === '/steps.json') return serveFile(res, path.join(runDir, 'steps.json'));
    if (p === '/results.json') {
      const file = path.join(runDir, 'results.json');
      return fs.existsSync(file) ? serveFile(res, file) : send(res, 200, '{}', TYPES['.json']);
    }
    if (media) return serveFile(res, path.join(runDir, 'media', media), { userFile: true });
    if (prepared) return serveFile(res, path.join(runDir, 'files', prepared), { userFile: true });
    if (apiResult) return serveFile(res, path.join(runDir, 'api', apiResult + '.json'));
    return send(res, 404, 'not found');
  }

  // Writes only from our own page: a foreign tab sends a different Origin, an old tab of another run a different run name.
  const origin = req.headers.origin;
  if (origin && !hosts.some((h) => origin === 'http://' + h)) return send(res, 403, 'foreign origin');
  if (req.headers['x-bugless-run'] !== runName) return send(res, 409, 'another run');
  if (req.method !== 'PUT') return send(res, 404, 'not found');

  if (p === '/results.json') {
    if (finished) return send(res, 409, 'run finished'); // a save still in flight must not overwrite the finished results
    let data;
    try {
      data = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, 'bad json');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return send(res, 400, 'results must be an object');
    const file = path.join(runDir, 'results.json');
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
    fs.renameSync(file + '.tmp', file);
    if (data.finished === true) {
      finished = true;
      res.on('finish', () => {
        dropRemovedMedia(data);
        console.log('bugless: finished ' + file);
        process.exit(0);
      });
    }
    return send(res, 204);
  }

  if (tryStep !== null) {
    const st = steps.scenarios.flatMap((sc) => sc.steps).find((x) => x.id === tryStep);
    if (!st || !st.request) return send(res, 404, 'no request for this step');
    const result = await runRequest(st.request);
    fs.mkdirSync(path.join(runDir, 'api'), { recursive: true });
    fs.writeFileSync(path.join(runDir, 'api', st.id + '.json'), JSON.stringify({ request: st.request, ...result, at: new Date().toISOString() }, null, 2));
    return send(res, 200, JSON.stringify(result), TYPES['.json']);
  }

  if (media) {
    const file = path.join(runDir, 'media', media);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      await pipeline(req, fs.createWriteStream(file));
    } catch {
      fs.rmSync(file, { force: true });
      return send(res, 500, 'upload failed');
    }
    return send(res, 204);
  }
  return send(res, 404, 'not found');
}

// The step's request, made by the server so the page has no CORS trouble. Body: objects go as JSON.
async function runRequest(r) {
  const method = String(r.method || 'GET').toUpperCase();
  const headers = { ...(r.headers || {}) };
  let body;
  if (r.body !== undefined && method !== 'GET' && method !== 'HEAD') {
    body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    if (typeof r.body !== 'string' && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  }
  const started = Date.now();
  try {
    const resp = await fetch(r.url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    let text = await resp.text();
    try { text = JSON.stringify(JSON.parse(text), null, 2); } catch {}
    const LIMIT = 20000;
    return { status: resp.status, statusText: resp.statusText, ms: Date.now() - started,
      contentType: resp.headers.get('content-type') || '', body: text.length > LIMIT ? text.slice(0, LIMIT) + '\n…' : text };
  } catch (e) {
    return { status: 0, statusText: 'no response', ms: Date.now() - started, body: String((e && e.cause && e.cause.code) || (e && e.message) || e) };
  }
}

function launch(cmd, args) {
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {}); // no browser opener: the URL is already printed
    child.unref();
  } catch {}
}

// Hyprland focuses a window that asks for activation when focus_on_activate is on; turn it off around the open.
function hyprFocusOnActivate(on) {
  if (on === undefined) {
    const r = spawnSync('hyprctl', ['-j', 'getoption', 'misc:focus_on_activate'], { encoding: 'utf8' });
    try {
      const j = JSON.parse(r.stdout);
      return j.bool ?? Boolean(j.int);
    } catch {
      return false;
    }
  }
  // Lua config (0.55+) takes eval; older hyprlang config takes keyword.
  const r = spawnSync('hyprctl', ['eval', `hl.config({ misc = { focus_on_activate = ${on} } })`], { encoding: 'utf8' });
  if ((r.stdout || '').trim() !== 'ok') spawnSync('hyprctl', ['keyword', 'misc:focus_on_activate', on ? '1' : '0']);
}

function openBrowser(url) {
  if (process.platform === 'darwin') return launch('open', ['-g', url]);
  if (process.platform === 'win32') return launch('cmd', ['/c', 'start', '', url]); // Windows has no reliable background open
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE && hyprFocusOnActivate()) {
    hyprFocusOnActivate(false);
    let restored = false;
    const restore = () => restored || ((restored = true), hyprFocusOnActivate(true));
    process.on('exit', restore);
    setTimeout(restore, 1500).unref();
  }
  launch('xdg-open', [url]);
}

// Same run, same port: the page's localStorage is per origin, so resume should land on the same address.
function preferredPort(name) {
  let h = 5381;
  for (const ch of name) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return 4747 + (h % 100);
}

const server = http.createServer((req, res) =>
  handle(req, res).catch((e) => {
    console.error('bugless: request failed: ' + (e && e.message)); // e.g. a full disk: the session should see why saves fail
    if (res.headersSent) return res.destroy(); // the answer had begun: a second head would throw
    send(res, 500, String(e && e.message));
  }),
);

// One 'listening' handler for all attempts: a callback per attempt would print (and open) every port tried.
server.once('listening', () => {
  port = server.address().port;
  // From here on an error is not about the port: say what it is instead of "cannot listen".
  server.removeAllListeners('error');
  server.on('error', (e) => fail('server error: ' + e.message));
  const url = `http://127.0.0.1:${port}/`;
  console.log('bugless: ' + url);
  if (!noOpen) openBrowser(url);
});

function listen(p, triesLeft) {
  server.removeAllListeners('error');
  server.once('error', (e) => {
    if (e.code !== 'EADDRINUSE') fail('cannot listen: ' + e.message);
    if (triesLeft > 1) return listen(p + 1, triesLeft - 1);
    fail(`ports ${p - TRIES + 1}-${p} are all taken: stop old bugless servers or whatever holds them`);
  });
  server.listen(p, '127.0.0.1');
}

const TRIES = 20;
listen(preferredPort(runName), TRIES);

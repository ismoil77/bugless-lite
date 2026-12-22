#!/usr/bin/env node
// Checks a run before a person opens it, so nobody spends time on what a program can tell:
//   1. every page the steps open answers;
//   2. every check in checks.json (requests with one right answer: refusals, reads) gets that answer.
// Usage: node preflight.js <run dir> [--checks] [--allow-host <host>]...
// --checks: only checks.json, before steps.json exists; prints the differences and writes nothing.
// Answers go to checks/<id>.json, the result to checks-result.json, one line about it into `prepared` of steps.json.
// Exit code 0: all as expected; 1: something differs; 2: the files are wrong or could not be read.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const READS = ['GET', 'HEAD', 'OPTIONS'];
const TIMEOUT = 15000;
const MAX_BODY = 1024 * 1024;
const MAX_PAGES = 40;
// Opening these does something (a one-time link is used up, the session ends): left for the person.
const ONE_TIME = /token|code=|key=|invit|reset|confirm|verif|activat|magic|unsubscribe|log-?out|sign-?out/i;
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const methodOf = (r) => String(r.method || 'GET').toUpperCase();

// The stand is on this computer or in its network. Anything else must be named with --allow-host.
function isLocal(hostname) {
  const h = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(h)) return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === '0.0.0.0';
  if (net.isIPv6(h)) return h === '::1' || /^f[cd]/.test(h);
  return h === 'localhost' || /\.(localhost|test|local)$/.test(h);
}

function badRequest(r, allow) {
  if (!isObject(r) || typeof r.url !== 'string') return 'request needs a url';
  let url;
  try { url = new URL(r.url); } catch { return `bad url ${JSON.stringify(r.url)}`; }
  if (!/^https?:$/.test(url.protocol)) return 'url must be http(s)';
  if (allow && !isLocal(url.hostname) && !allow.includes(url.hostname)) return `${url.hostname} is not a local address; only the test stand is checked (--allow-host names another one)`;
  if (!METHODS.includes(methodOf(r))) return `method must be one of ${METHODS.join(', ')}`;
  if (r.headers !== undefined && (!isObject(r.headers) || Object.values(r.headers).some((v) => typeof v !== 'string'))) return 'headers must be strings';
  if (r.body !== undefined && ['GET', 'HEAD'].includes(methodOf(r))) return 'a GET or HEAD request has no body';
}

// Returns what is wrong with checks.json, or undefined. `allow`: hosts besides the local ones; null skips that test.
function invalid(data, allow = []) {
  if (!isObject(data) || !Array.isArray(data.checks)) return 'checks.json needs a "checks" list';
  if (data.logins !== undefined && !isObject(data.logins)) return 'logins must be an object: name -> { request, token? }';
  for (const [name, login] of Object.entries(data.logins || {})) {
    const bad = badRequest(login && login.request, allow);
    if (bad) return `login ${name}: ${bad}`;
    if (login.token !== undefined && typeof login.token !== 'string') return `login ${name}: token is a path in the answer, like "data.token"`;
  }
  const seen = new Set();
  for (const c of data.checks) {
    if (!isObject(c) || typeof c.id !== 'string' || !/^[A-Za-z0-9-]+$/.test(c.id)) return `bad check id ${JSON.stringify(c && c.id)}: use letters, digits and -`;
    if (seen.has(c.id.toLowerCase())) return `duplicate check id ${c.id}`;
    seen.add(c.id.toLowerCase());
    if (typeof c.title !== 'string' || !c.title.trim()) return `check ${c.id} needs a title`;
    const bad = badRequest(c.request, allow);
    if (bad) return `check ${c.id}: ${bad}`;
    if (c.as !== undefined && !Object.hasOwn(data.logins || {}, c.as)) return `check ${c.id}: no login "${c.as}"`;
    const e = c.expect;
    if (!isObject(e) || !Number.isInteger(e.status) || e.status < 100 || e.status > 599) return `check ${c.id}: expect.status must be a status code`;
    for (const k of ['contains', 'absent']) if (e[k] !== undefined && (!Array.isArray(e[k]) || e[k].some((t) => typeof t !== 'string' || !t))) return `check ${c.id}: expect.${k} must be a list of texts`;
    if (e.location !== undefined && (typeof e.location !== 'string' || !e.location)) return `check ${c.id}: expect.location must be a part of the address the answer redirects to`;
    // A request that is meant to succeed and write would change the data the person's steps rely on.
    // Only without a login may a write answer with a redirect: to the sign-in page, which the check has to name.
    const toSignIn = !c.as && e.status >= 300 && e.status < 400 && /log-?in|sign-?in|auth|sso|session/i.test(e.location || '');
    if (!READS.includes(methodOf(c.request)) && e.status < 400 && !toSignIn) return `check ${c.id}: ${methodOf(c.request)} that succeeds changes the data; make it a step, checks are for reads and refusals (a redirect to the sign-in page needs expect.location)`;
  }
}

async function send(r, extra = {}) {
  const headers = { ...extra, ...(r.headers || {}) };
  let body = r.body;
  if (body !== undefined && typeof body !== 'string') {
    body = JSON.stringify(body);
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(r.url, { method: methodOf(r), headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) });
  const chunks = []; let size = 0;
  if (res.body) for await (const part of res.body) { chunks.push(part); size += part.length; if (size >= MAX_BODY) break; }
  return { status: res.status, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') };
}
const why = (e) => (e && e.name === 'TimeoutError' ? `no answer in ${TIMEOUT / 1000} s` : (e && e.cause && e.cause.code) || (e && e.message) || 'failed');

// Signs in once and returns the headers every request of that login carries.
async function signIn(login) {
  const res = await send(login.request);
  if (res.status >= 400) throw new Error(`answered ${res.status}`);
  const headers = {};
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  if (cookies.length) headers.Cookie = cookies.join('; ');
  if (login.token) {
    let value; try { value = login.token.split('.').reduce((o, k) => o[k], JSON.parse(res.text)); } catch {}
    if (typeof value !== 'string' || !value) throw new Error(`no "${login.token}" in the answer`);
    headers.Authorization = `Bearer ${value}`;
  }
  if (!Object.keys(headers).length) throw new Error('answered without a cookie, and no token path is given');
  return headers;
}

// The answer as text, as JSON written anew and as the bare values in it: a server may send `\u0430` for a Russian
// letter, `\/` for a slash or spaces after colons, and the text a check names is the same text.
function forms(text) {
  let data; try { data = JSON.parse(text); } catch { return text; }
  const values = [];
  const walk = (v) => { if (typeof v === 'string') values.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(data);
  return [text, JSON.stringify(data), ...values].join('\n');
}

function compare(expect, got) {
  const diff = []; const body = forms(got.text);
  if (got.status !== expect.status) diff.push(`status ${got.status} instead of ${expect.status}`);
  if (expect.location) { const to = (got.headers && got.headers.get('location')) || ''; if (!to.includes(expect.location)) diff.push(to ? `redirects to ${to} instead of ${expect.location}` : 'no redirect'); }
  for (const t of expect.contains || []) if (!body.includes(t)) diff.push(`no \`${t}\` in the answer`);
  for (const t of expect.absent || []) if (body.includes(t)) diff.push(`\`${t}\` is in the answer`);
  return diff;
}

async function signInAll(data) {
  const auth = {};
  for (const [name, login] of Object.entries(data.logins || {})) {
    try { auth[name] = { headers: await signIn(login) }; } catch (e) { auth[name] = { error: why(e) }; }
  }
  return auth;
}

async function run(data, auth) {
  const results = [];
  // One at a time, in order: a stand with a request limit or a single worker answers as it does to a person.
  for (const c of data.checks) {
    const out = { id: c.id, title: c.title, ...(c.from ? { from: c.from } : {}), ok: false };
    results.push(out);
    if (c.as && auth[c.as].error) { out.problem = `login ${c.as}: ${auth[c.as].error}`; continue; }
    try {
      const got = await send(c.request, c.as ? auth[c.as].headers : {});
      out.answer = { status: got.status, text: got.text };
      const diff = compare(c.expect, got);
      // The refusal did not come: the write went through, and the steps may now start from other data.
      if (!READS.includes(methodOf(c.request)) && got.status < 400 && diff.length) { out.wrote = true; diff.push('the request went through and may have changed the data, prepare it again'); }
      out.ok = !diff.length;
      if (diff.length) out.problem = diff.join('; ');
    } catch (e) { out.problem = why(e); }
  }
  return results;
}

// The pages the steps open. Without a login a page may redirect or refuse, so only a page that is gone or broken counts.
// A page that refuses is opened again with each login of checks.json: a page broken for those who may see it is found too.
async function visit(steps, allow, auth = {}) {
  const logins = Object.entries(auth).filter(([, a]) => a.headers);
  const open = async (url, headers = {}) => (await send({ url, headers: { Accept: 'text/html,*/*', ...headers } })).status;
  const urls = new Map();
  for (const sc of steps.scenarios || []) for (const st of sc.steps || []) {
    if (typeof st.url !== 'string') continue;
    let u; try { u = new URL(st.url); } catch { continue; }
    u.hash = '';
    if (ONE_TIME.test(u.pathname + u.search)) continue;
    if ((isLocal(u.hostname) || allow.includes(u.hostname)) && !urls.has(u.href)) urls.set(u.href, st.id);
  }
  const list = [...urls].slice(0, MAX_PAGES); const out = [];
  for (let i = 0; i < list.length; i += 4) {
    out.push(...await Promise.all(list.slice(i, i + 4).map(async ([url, step]) => {
      try {
        const status = await open(url);
        if ([301, 302, 303, 307, 308, 401, 403].includes(status)) {
          for (const [name, { headers }] of logins) {
            const inside = await open(url, headers);
            if (inside >= 500) return { url, step, status: inside, as: name, ok: false, problem: `answers ${inside} when signed in as ${name}` };
            if (inside < 300) return { url, step, status: inside, as: name, ok: true };
          }
        }
        const ok = status < 500 && status !== 404 && status !== 410;
        return { url, step, status, ok, ...(ok ? {} : { problem: `answers ${status}` }) };
      } catch (e) { return { url, step, ok: false, problem: why(e) }; }
    })));
  }
  return out;
}

// One line in «Подготовлено», so the person sees what is already checked and does not repeat it.
function note(steps, checks) {
  const rest = (steps.prepared || []).filter((p) => !(p && p.auto === 'preflight'));
  if (!checks.length) return { ...steps, ...(steps.prepared ? { prepared: rest } : {}) };
  const ru = /[а-яё]/i.test(`${steps.title || ''} ${steps.summary || ''} ${JSON.stringify(steps.scenarios || [])}`);
  const good = checks.filter((c) => c.ok).length; const bad = checks.filter((c) => !c.ok).map((c) => c.title).join('; ');
  const text = ru
    ? `Запросы к API: ${good} из ${checks.length} ответили как надо, повторять их не нужно.${bad ? ` Не совпало: ${bad}` : ''}`
    : `API requests: ${good} of ${checks.length} answered as expected, no need to repeat them.${bad ? ` Different: ${bad}` : ''}`;
  return { ...steps, prepared: [...rest, { label: ru ? 'Уже проверено' : 'Already checked', text, auto: 'preflight' }] };
}

module.exports = { invalid, isLocal, compare, note };

async function main() {
  const args = process.argv.slice(2); const allow = []; let noHost = false;
  for (let i; (i = args.indexOf('--allow-host')) >= 0;) { const host = args.splice(i, 2)[1]; if (!host || host.startsWith('--')) noHost = true; else allow.push(host.toLowerCase()); }
  const only = args.includes('--checks'); if (only) args.splice(args.indexOf('--checks'), 1);
  const stop = (msg) => { console.log(`bugless: preflight failed: ${msg}`); process.exitCode = 2; };
  if (!args[0] || noHost) return stop('usage: node preflight.js <run dir> [--checks] [--allow-host <host>]');
  const dir = path.resolve(args[0]); const file = (...p) => path.join(dir, ...p);
  let steps; let data = { checks: [] };
  if (only) {
    if (!fs.existsSync(file('checks.json'))) return stop('no checks.json');
    steps = { scenarios: [] };
  } else {
    try { steps = JSON.parse(fs.readFileSync(file('steps.json'), 'utf8')); } catch (e) { return stop(`steps.json: ${e.message}`); }
  }
  if (!isObject(steps) || !Array.isArray(steps.scenarios) || (steps.prepared !== undefined && !Array.isArray(steps.prepared))) return stop('steps.json is not valid; run --check first');
  if (fs.existsSync(file('checks.json'))) {
    try { data = JSON.parse(fs.readFileSync(file('checks.json'), 'utf8')); } catch (e) { return stop(`checks.json: ${e.message}`); }
    const bad = invalid(data, allow);
    if (bad) return stop(bad);
  }
  const auth = await signInAll(data);
  const pages = await visit(steps, allow, auth); const checks = await run(data, auth);
  if (only) {
    const bad = checks.filter((c) => !c.ok);
    console.log(`bugless: ${checks.length - bad.length} of ${checks.length} checks as expected`);
    for (const c of bad) console.log(`bugless: check ${c.id} "${c.title}": ${c.problem}${c.answer ? `; answer: ${c.answer.text.slice(0, 300)}` : ''}`);
    if (bad.length) process.exitCode = 1;
    return;
  }
  // Answers from an earlier try must not be taken for this one's.
  fs.rmSync(file('checks'), { recursive: true, force: true });
  if (checks.length) fs.mkdirSync(file('checks'));
  for (const c of checks) if (c.answer) { fs.writeFileSync(file('checks', `${c.id}.json`), JSON.stringify(c.answer, null, 2)); c.status = c.answer.status; delete c.answer; }
  fs.writeFileSync(file('checks-result.json'), JSON.stringify({ at: new Date().toISOString(), pages, checks }, null, 2));
  const noted = JSON.stringify(note(steps, checks), null, 2);
  if (noted !== JSON.stringify(steps, null, 2)) fs.writeFileSync(file('steps.json'), noted + '\n');
  const badPages = pages.filter((p) => !p.ok); const badChecks = checks.filter((c) => !c.ok);
  console.log(`bugless: preflight ${badPages.length + badChecks.length ? 'found differences' : 'ok'}: ${pages.length - badPages.length} of ${pages.length} pages answer, ${checks.length - badChecks.length} of ${checks.length} checks as expected`);
  for (const p of badPages) console.log(`bugless: page ${p.url} (step ${p.step}): ${p.problem}`);
  for (const c of badChecks) console.log(`bugless: check ${c.id} "${c.title}"${c.from ? ` (${c.from})` : ''}: ${c.problem}`);
  if (badPages.length + badChecks.length) process.exitCode = 1;
}

if (require.main === module) main().catch((e) => { console.log(`bugless: preflight failed: ${e && e.message}`); process.exitCode = 2; });

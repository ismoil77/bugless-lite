#!/usr/bin/env node
// What a fix touched: steps of a finished run that passed, but whose code has changed since the run began.
//
// Usage: node touched.js <project dir> <source run> [<new run>]
// facts.js saves the state of the code when a run begins (saveState); this compares it with the code now and maps the
// changed lines to steps through the file:line references of the source run's inventory.md. With <new run>, it saves
// today's state there and copies the inventory with its line numbers moved, so that run can be rechecked as well.
//
// The state is a git tree whose objects live in the run folder (<run>/state/), never in the project's own .git.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { skipPath, DECLARATION, CODE_EXT } = require('./facts.js');

const MAX_STEPS = 10;
const NEAR = 15; // lines: how far from a changed line, inside the same block, a step's code may stand
const MAX_UNTRACKED = 256 * 1024;
const isSecret = (rel) => /^\.env/i.test(path.basename(rel)) || /\.(pem|key|p12|pfx)$/i.test(rel);

const run = (cwd, env, args, input) => execFileSync('git', ['-C', cwd, '-c', 'core.quotePath=false', '-c', 'core.safecrlf=false', ...args], { encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...env } });
const rootOf = (dir) => run(dir, {}, ['rev-parse', '--show-toplevel']).trim();
// Objects are written into the run folder and read from there, from the project, and from `also`.
const store = (root, runDir, also = []) => ({
  GIT_OBJECT_DIRECTORY: path.join(runDir, 'state', 'objects'),
  GIT_ALTERNATE_OBJECT_DIRECTORIES: [path.resolve(root, run(root, {}, ['rev-parse', '--git-path', 'objects']).trim()), ...also].join(path.delimiter),
});

function writeTree(root, env, index) {
  const own = path.resolve(root, run(root, {}, ['rev-parse', '--git-path', 'index']).trim());
  if (fs.existsSync(own)) fs.copyFileSync(own, index); // a copy keeps what git knows about unchanged files, so they are not read again
  const e = { ...env, GIT_INDEX_FILE: index };
  try {
    run(root, e, ['add', '-u', '--', ':/']);
    const fresh = run(root, e, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter((rel) => {
      if (!rel || skipPath(rel) || isSecret(rel)) return false;
      try { const st = fs.lstatSync(path.join(root, rel)); return st.isFile() && st.size <= MAX_UNTRACKED; } catch { return false; }
    });
    if (fresh.length) run(root, e, ['update-index', '--add', '-z', '--stdin'], `${fresh.join('\0')}\0`);
    return run(root, e, ['write-tree']).trim();
  } finally { for (const f of [index, `${index}.lock`]) fs.rmSync(f, { force: true }); }
}

function saveState(dir, runDir) {
  const root = rootOf(dir); const to = path.resolve(runDir);
  fs.mkdirSync(path.join(to, 'state', 'objects'), { recursive: true });
  const tree = writeTree(root, store(root, to), path.join(to, 'state', 'index'));
  fs.writeFileSync(path.join(to, 'state', 'tree'), `${tree}\n`);
  return tree;
}
const readState = (runDir) => { try { const t = fs.readFileSync(path.join(runDir, 'state', 'tree'), 'utf8').trim(); return /^[0-9a-f]{40,64}$/.test(t) ? t : null; } catch { return null; } };

// `server.js:4,24` or `src/a.ts:10-14` -> { file, from, to }
const REF = /([\w@.()[\]/-]*[\w)\]]\.\w+):(\d+(?:[-–]\d+)?(?:, ?\d+(?:[-–]\d+)?)*)/g;
const spans = (list) => list.split(/, ?/).map((s) => { const [a, b] = s.split(/[-–]/).map(Number); return { from: a, to: b || a }; });

// { oldFile: { file: new name or null, hunks: [{ from, count, to, added }] } }
function changes(root, env, before, after) {
  const out = new Map(); let cur = null;
  const names = (p) => p.replace(/\t$/, '').replace(/^"?[ab]\//, '').replace(/"$/, '');
  const diff = run(root, env, ['diff', before, after, '--no-color', '--no-ext-diff', '--no-renames', '-U0', '--src-prefix=a/', '--dst-prefix=b/', '--', ':/']);
  let head = false;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) { head = true; cur = null; } else if (head && l.startsWith('--- ')) {
      if (l !== '--- /dev/null') { const rel = names(l.slice(4)); if (!skipPath(rel)) out.set(rel, cur = { hunks: [] }); }
    } else if (l.startsWith('@@')) {
      head = false; const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
      if (cur && m) cur.hunks.push({ from: Number(m[1]), count: Number(m[2] ?? 1), to: Number(m[3]), added: Number(m[4] ?? 1) });
    }
  }
  return out;
}
const lastOf = (h) => h.from + Math.max(h.count, 1) - 1;
const moved = (line, hunks) => { let d = 0; for (const h of hunks) if (line > lastOf(h)) d += h.added - h.count; return line + d; };

// Top-level pieces of a file: a line that starts at the left edge, and everything indented under it.
function blocks(src) {
  const out = []; let cur = null;
  src.split('\n').forEach((l, i) => {
    if (/^[^\s)\]}]/.test(l)) out.push(cur = { from: i + 1, to: i + 1, name: DECLARATION.exec(l)?.[1], text: '' });
    if (cur && l.trim()) { cur.to = i + 1; cur.text += `${l}\n`; }
  });
  return out;
}

function touched(dir, sourceDir, newDir) {
  const source = path.resolve(sourceDir); const before = readState(source);
  if (!before) return { note: 'the source run has no saved state of the code; choose the steps by the commits and changes since then' };
  const root = rootOf(dir); const to = path.resolve(newDir || source);
  let after;
  if (newDir) after = saveState(dir, to);
  else after = writeTree(root, store(root, to), path.join(to, 'state', 'index-now'));
  const env = store(root, to, [path.join(source, 'state', 'objects')]);
  const changed = changes(root, env, before, after);
  const text = (rel) => { try { return run(root, env, ['show', `${before}:${rel}`]); } catch { return ''; } };

  let inventory;
  try { inventory = fs.readFileSync(path.join(source, 'inventory.md'), 'utf8'); } catch { return { note: 'the source run has no inventory.md; choose the steps by the commits and changes since then' }; }
  const files = run(root, env, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', before]).split('\0').filter((f) => f && !skipPath(f));
  // The inventory may name a file by its end only (`server.js`); a name that fits several files counts for none.
  // `(server.js:4)`: the bracket is not a part of the name; `(app)/page.tsx` has one that is.
  const known = new Map();
  const resolve = (name) => {
    if (!known.has(name)) { const n = name.replace(/^\((?![^)]*\))/, '').replace(/^\.?\//, ''); const hits = files.includes(n) ? [n] : files.filter((f) => f.endsWith(`/${n}`)); known.set(name, hits.length === 1 ? hits[0] : null); }
    return known.get(name);
  };
  const pieces = new Map(); const blocksOf = (rel) => { if (!pieces.has(rel)) pieces.set(rel, blocks(text(rel))); return pieces.get(rel); };
  const blockAt = (rel, line) => blocksOf(rel).find((b) => line >= b.from && line <= b.to);
  // Functions the fix changed: whoever calls one may behave differently.
  const names = [];
  for (const [rel, { hunks }] of changed) if (CODE_EXT.test(rel)) for (const b of blocksOf(rel)) if (b.name && b.name.length >= 4 && hunks.some((h) => h.from <= b.to && lastOf(h) >= b.from)) names.push({ name: b.name, rel, re: new RegExp(`(?<![\\w$])${b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`) });

  const best = new Map();
  const add = (id, score, why) => { if (!best.has(id) || best.get(id).score > score) best.set(id, { id, score, why }); };
  for (const l of inventory.split('\n')) {
    const ids = l.match(/\bs\d+-\d+\b/g);
    if (!ids) continue;
    for (const m of l.matchAll(REF)) {
      const rel = resolve(m[1]);
      if (!rel) continue;
      for (const s of spans(m[2])) {
        const at = `${rel}:${s.from}`; const here = blockAt(rel, s.from);
        for (const h of changed.get(rel)?.hunks || []) {
          const far = Math.max(0, h.from - s.to, s.from - lastOf(h));
          if (far === 0) ids.forEach((id) => add(id, 0, `${at} changed`));
          else if (far <= NEAR && here && h.from <= here.to && lastOf(h) >= here.from) ids.forEach((id) => add(id, far, `${at}, next to a changed line ${h.from}`));
        }
        if (here) for (const n of names) if (!(n.rel === rel && n.name === here.name) && n.re.test(here.text)) ids.forEach((id) => add(id, NEAR + 1, `${at} uses ${n.name} from ${n.rel}, which changed`));
      }
    }
  }
  if (newDir) {
    fs.writeFileSync(path.join(to, 'inventory.md'), inventory.replace(REF, (all, name, list) => {
      const c = changed.get(resolve(name));
      return c ? `${name}:${list.replace(/\d+/g, (n) => moved(Number(n), c.hunks))}` : all;
    }));
  }
  return { files: [...changed.keys()], steps: [...best.values()].sort((a, b) => a.score - b.score) };
}

module.exports = { saveState, touched, moved, blocks };

if (require.main === module) {
  const [dir, source, fresh] = process.argv.slice(2);
  if (!dir || !source) { console.log('usage: node touched.js <project dir> <source run> [<new run>]'); process.exit(0); }
  try {
    const res = touched(path.resolve(dir), source, fresh);
    if (res.note) { console.log(`bugless touched: ${res.note}`); process.exit(0); }
    const list = (f) => { try { return JSON.parse(fs.readFileSync(path.join(source, f), 'utf8')); } catch { return {}; } };
    const status = list('results.json').steps || {};
    const real = new Set((list('steps.json').scenarios || []).flatMap((s) => (s.steps || []).map((x) => x.id)));
    // Broken steps are repeated anyway.
    const steps = res.steps.filter((s) => real.has(s.id) && !['fail', 'issue'].includes(status[s.id]?.status));
    console.log(`bugless touched: ${res.files.length} file(s) changed since the source run began${res.files.length ? `: ${res.files.slice(0, 20).join(', ')}` : ''}`);
    for (const s of steps.slice(0, MAX_STEPS)) console.log(`- ${s.id} (${status[s.id]?.status || 'not marked'}): ${s.why}`);
    if (!steps.length) console.log('no step besides the broken ones stands on the changed code');
    if (steps.length > MAX_STEPS) console.log(`left out, further from the change: ${steps.slice(MAX_STEPS).map((s) => s.id).join(', ')}`);
  } catch (e) { console.log(`bugless touched: stopped early: ${e && e.message}; choose the steps by the commits and changes since the source run`); }
}

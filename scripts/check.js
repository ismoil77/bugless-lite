#!/usr/bin/env node
// Repository checks run by CI: every tracked .js parses, every .json is valid,
// plugin manifests are complete and their versions agree (and match the tag on a release).
//   node scripts/check.js            checks the working tree
//   node scripts/check.js --tag v1.2.3   also requires that version
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const problems = [];
const bad = (file, msg) => problems.push(`${file}: ${msg}`);

for (const f of files.filter((f) => f.endsWith('.json'))) {
  try { JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')); } catch (e) { bad(f, 'invalid JSON: ' + e.message); }
}

for (const f of files.filter((f) => /\.(c|m)?js$/.test(f))) {
  const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
  if (r.status !== 0) bad(f, 'does not parse\n' + r.stderr.trim());
}

const read = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const plugin = read('.claude-plugin/plugin.json');
for (const k of ['name', 'version', 'description']) if (!plugin[k]) bad('.claude-plugin/plugin.json', `missing "${k}"`);
if (!/^\d+\.\d+\.\d+$/.test(plugin.version || '')) bad('.claude-plugin/plugin.json', `version "${plugin.version}" is not x.y.z`);
const market = read('.claude-plugin/marketplace.json');
if (!(market.plugins || []).some((p) => p.name === plugin.name)) bad('.claude-plugin/marketplace.json', `does not list plugin "${plugin.name}"`);

// Every skill has a SKILL.md with a name and a description in its front matter.
for (const d of fs.readdirSync(path.join(root, 'skills'))) {
  const f = path.join('skills', d, 'SKILL.md');
  if (!fs.existsSync(path.join(root, f))) { bad(f, 'missing'); continue; }
  const head = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(root, f), 'utf8').replace(/\r/g, ''));
  if (!head || !/^name:\s*\S/m.test(head[1]) || !/^description:\s*\S/m.test(head[1])) bad(f, 'front matter needs name and description');
  // Unquoted, `text: more` is a mapping in YAML, and a strict reader refuses the whole front matter.
  if (head && /^[\w-]+: +(?!["'|>]).*:( |$)/m.test(head[1])) bad(f, 'a value with ": " in it needs quotes');
}

// Helpers the skills start: without a name, a description and a tool list they would start with every connected plugin again.
for (const a of files.filter((x) => /^agents\/[^/]+\.md$/.test(x))) {
  const head = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(root, a), 'utf8').replace(/\r/g, ''));
  for (const k of ['name', 'description', 'tools']) if (!head || !new RegExp(`^${k}:\\s*\\S`, 'm').test(head[1])) bad(a, `front matter needs ${k}`);
}

if (fs.existsSync(path.join(root, 'extension/manifest.json'))) {
  const m = read('extension/manifest.json');
  if (m.manifest_version !== 3) bad('extension/manifest.json', 'manifest_version must be 3');
  for (const ref of [m.background && m.background.service_worker, m.side_panel && m.side_panel.default_path, ...Object.values(m.icons || {}),
    ...(m.content_scripts || []).flatMap((c) => c.js || [])].filter(Boolean)) {
    if (!fs.existsSync(path.join(root, 'extension', ref))) bad('extension/manifest.json', `points to missing ${ref}`);
  }
}

// The Chrome Web Store texts must match the extension: every permission is justified in store/README.md,
// and the port range in PRIVACY.md is the one the side panel scans.
if (fs.existsSync(path.join(root, 'store/README.md')) && fs.existsSync(path.join(root, 'extension/manifest.json'))) {
  const m = read('extension/manifest.json');
  const store = fs.readFileSync(path.join(root, 'store/README.md'), 'utf8');
  for (const p of [...(m.permissions || []), ...(m.host_permissions || [])]) {
    if (!store.includes('`' + p + '`')) bad('store/README.md', `no justification for permission "${p}"`);
  }
  const side = fs.readFileSync(path.join(root, 'extension/sidepanel.js'), 'utf8');
  const first = Number((/const FIRST = (\d+)/.exec(side) || [])[1]);
  const last = (/const LAST = ([\d +]+);/.exec(side) || [])[1];
  const lastN = last ? last.split('+').reduce((a, b) => a + Number(b), 0) : NaN;
  const privacy = fs.existsSync(path.join(root, 'PRIVACY.md')) ? fs.readFileSync(path.join(root, 'PRIVACY.md'), 'utf8') : '';
  if (!privacy.includes(`${first}–${lastN}`)) bad('PRIVACY.md', `port range should be ${first}–${lastN}, as in extension/sidepanel.js`);
}

const i = process.argv.indexOf('--tag');
if (i > 0) {
  const tag = String(process.argv[i + 1] || '').replace(/^refs\/tags\//, '');
  if (tag !== 'v' + plugin.version) bad('.claude-plugin/plugin.json', `version ${plugin.version} does not match tag ${tag}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`ok: ${files.length} files, plugin ${plugin.name} ${plugin.version}`);

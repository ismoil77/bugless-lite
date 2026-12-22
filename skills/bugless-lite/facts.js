#!/usr/bin/env node
// Facts from the change (uncommitted, or a whole branch with --base), found by plain lexing rather than by reading: page texts, limits, boundaries,
// rounding, status and error codes, UI effects, branches and routes, each with file:line; plus what the change took away.
// Usage: node facts.js <project dir> [run dir] [--base <branch or commit>]
//   prints the list; with a run dir also writes <run dir>/facts.md
//   --base: everything since the change left that branch or commit, committed or not. Without it: the uncommitted
//   change, or, when there is none, the commits of the current branch.
// server.js --check requires this file for the facts.md and quote warnings, so nothing here runs on require.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// The order in facts.md. The two short lists about old behaviour come first, so a big change cannot push them out.
const KINDS = ['removed', 'uses', 'texts', 'limits', 'boundaries', 'rounding', 'status', 'ui', 'branches', 'routes'];
// What counts as behaviour when it disappears, the most telling first.
const REMOVED_KINDS = ['branches', 'boundaries', 'status', 'limits', 'routes', 'rounding', 'ui', 'texts'];
const KIND_TITLES = {
  removed: 'What the code did before and does not any more (was it asked for? If not, it is the likeliest regression)',
  texts: 'Texts the page or the API shows (each should appear in a step, an inventory line or the report)',
  limits: 'Limits and numbers (try the value itself, one below and one above)',
  boundaries: 'Comparisons (test both sides of each boundary)',
  rounding: 'Rounding and number formatting',
  status: 'Status and error codes',
  ui: 'UI effects (disabled, hidden, cleared, messages, dialogs, timers, storage, requests)',
  branches: 'Branches (each condition has a case where it holds and one where it does not)',
  routes: 'Routes',
  uses: 'Old code that uses what changed (it was not touched, so nobody looked at it: the first place to look for a regression)',
};
const PER_KIND = { removed: 40, texts: 150, limits: 60, boundaries: 60, rounding: 30, status: 60, ui: 80, branches: 80, routes: 40, uses: 30 };
const MAX_LINES = 400;
const MAX_FILE = 1024 * 1024;

const SKIP_DIRS = new Set(['.bugless', 'node_modules', '.git', 'dist', 'build', 'coverage', 'vendor', '.next', '.nuxt', '.svelte-kit', '.venv', 'venv', '__pycache__']);
const SKIP_NAMES = /^(data\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|Cargo\.lock|poetry\.lock|.*\.min\.(js|css)|.*\.map)$/i;
const CODE_EXT = /\.(m?js|cjs|jsx|tsx?|mts|cts|json|vue|svelte|py|rb|php|go|java|kt|swift|cs)$/i;
const HTML_EXT = /\.(html?|ejs|hbs|handlebars|njk|erb|twig|vue|svelte|jsx|tsx)$/i;
const TEST_FILE = /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.\w+$/i;
const DATA_FILE = /(^|\/)(seed|seeds|fixtures?|mocks?|migrations?)[\w.-]*(\/|$)|(^|\/)seed\w*\.\w+$/i;

// A letter outside the Latin script (Cyrillic, Greek, Arabic, CJK …): such a string is almost always page text.
const NON_LATIN = /(?=\p{L})\P{Script=Latin}/u;
const norm = (s) => String(s).replace(/[    ]/g, ' ').replace(/\s+/g, ' ').trim();
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", laquo: '«', raquo: '»', mdash: '—', ndash: '–', times: '×', hellip: '…', minus: '−', larr: '←', rarr: '→', copy: '©' };
const decode = (s) => s.replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? (/^#\d+$/.test(e) ? String.fromCodePoint(Number(e.slice(1))) : m));
const unescape = (s) => s.replace(/\\(u\{?[0-9a-fA-F]{4,5}\}?|x[0-9a-fA-F]{2}|.)/g, (m, e) => {
  if (e[0] === 'u') { const h = e.replace(/[u{}]/g, ''); return h ? String.fromCodePoint(parseInt(h, 16)) : m; }
  if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
  return { n: ' ', t: ' ', r: '' }[e] ?? e;
});

// A `/` starts a regex after an operator, an opening bracket, a comma or a keyword; after a value it divides.
function regexCanStart(src, i) {
  let k = i - 1; while (k >= 0 && (src[k] === ' ' || src[k] === '\t')) k--;
  if (k < 0 || src[k] === '\n') return true;
  if (src[i - 1] === '<') return false; // `</p>`: a closing tag in JSX and templates
  if ('(,=:[!&|?{};+-*%<>~^'.includes(src[k])) return true;
  return /\b(return|typeof|case|do|else|in|of|void|yield|await)$/.test(src.slice(Math.max(0, k - 8), k + 1));
}

// Lexer: finds string literals (with ${…} kept in templates) and returns the source with strings and comments
// blanked out, same length and same line breaks, so the code regexes cannot match inside texts.
function lex(src, { slashComments = true, hashComments = false } = {}) {
  const strings = [];
  const out = src.split('');
  const n = src.length;
  const blank = (a, b) => { for (let k = a; k < b && k < n; k++) if (out[k] !== '\n') out[k] = ' '; };
  // Returns the index of the closing backtick of a template that starts after `from`.
  const skipTemplate = (from) => {
    let j = from;
    while (j < n) {
      const d = src[j];
      if (d === '\\') { j += 2; continue; }
      if (d === '`') return j;
      if (d === '$' && src[j + 1] === '{') j = skipExpr(j + 2);
      else j++;
    }
    return n;
  };
  const skipExpr = (from) => {
    let j = from; let depth = 1;
    while (j < n && depth > 0) {
      const d = src[j];
      if (d === "'" || d === '"') { let k = j + 1; while (k < n && src[k] !== d && src[k] !== '\n') k += src[k] === '\\' ? 2 : 1; j = k + 1; continue; }
      if (d === '`') { j = skipTemplate(j + 1) + 1; continue; }
      if (d === '{') depth++;
      else if (d === '}') depth--;
      j++;
    }
    return j;
  };
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (slashComments && c === '/' && src[i + 1] === '/' && src[i - 1] !== ':' && src[i - 1] !== '\\') {
      const e = src.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue;
    }
    if (slashComments && c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; blank(i, end); i = end; continue;
    }
    if (slashComments && c === '/' && regexCanStart(src, i)) {
      // a regex literal: its quotes are not strings
      let j = i + 1; let cls = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break;
        j++;
      }
      if (src[j] === '/') { blank(i + 1, j); i = j + 1; continue; }
    }
    if (hashComments && c === '#') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      if (src[j] !== c) { i++; continue; } // unterminated: a quote inside a regex or a word; move on
      strings.push({ start: i, end: j + 1, q: c, raw: src.slice(i + 1, j) });
      blank(i + 1, j); i = j + 1; continue;
    }
    if (c === '`') {
      const j = skipTemplate(i + 1);
      strings.push({ start: i, end: j + 1, q: '`', raw: src.slice(i + 1, j) });
      blank(i + 1, j); i = j + 1; continue;
    }
    i++;
  }
  return { strings, masked: out.join('') };
}

const lineStarts = (src) => { const s = [0]; for (let i = 0; i < src.length; i++) if (src[i] === '\n') s.push(i + 1); return s; };
const lineOf = (starts, off) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; } return lo + 1; };

const INTERP = /\$\{(?:[^{}]|\{[^}]*\})*\}/g;
// Is a plain string literal (not HTML) something a person reads?
function userFacing(text, before) {
  const t = norm(text);
  if (t.length < 2 || !/\p{L}/u.test(t)) return false;
  if (/\b(require|import)\s*\(\s*$|\bfrom\s*$|\bimport\s*$/.test(before)) return false;
  if (/(querySelector(All)?|getElementById|getElementsByClassName|closest|matches|addEventListener|removeEventListener|createElement|classList\.\w+|setAttribute|getAttribute|className\s*=|\.dataset\b|\$)\s*\(?\s*$/.test(before)) return false;
  if (/^(https?:|mailto:|tel:|data:|\/|\.\.?\/)/i.test(t)) return false;
  if (NON_LATIN.test(t)) return true;
  if (!/\s/.test(t)) return false;
  // ${…} is a value filled in at run time: judge the words around it. One lowercase word is a class list (`btn ${kind}`).
  const b = norm(t.replace(INTERP, ' '));
  if (b !== t && (!/\p{L}{2}/u.test(b) || (!/\s/.test(b) && !/[A-Z]/.test(b)))) return false;
  if (/[{};=<>\\|]|^\s*[.#[][\w-]|::?[\w-]+\(|\b(select|insert|update|delete|create|drop)\s.*\b(from|into|table|set|where)\b/i.test(b)) return false;
  if (/^[\w$.:/-]+( [\w$.:/-]+)*$/.test(b) && b.split(' ').every((w) => /^[a-z0-9_$.:/-]+$/.test(w)) && /[-_.:/]/.test(b)) return false; // class lists, event lists
  if (/\b(utf-8|charset|application\/|text\/|Bearer|GMT)\b/i.test(b)) return false;
  return true;
}

// Texts, numeric attributes and form routes in an HTML fragment that starts at `base` in the file.
// `jsx`: the fragment is a whole JS module, so a run is a text only right after an opening tag or right before a
// closing one; the rest is code between elements.
function htmlFacts(frag, base, add, jsx = false) {
  const re = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<\/?([a-zA-Z][\w-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0; let m; let opened = false;
  const textRun = (a, b) => {
    const piece = frag.slice(a, b);
    const t = norm(decode(piece));
    if (!t || !/\p{L}{2}/u.test(t.replace(/\$\{[^}]*\}/g, ''))) return;
    if (!NON_LATIN.test(t) && !/[A-Za-z]{2,}.*\s|\s.*[A-Za-z]{2,}|^[A-Z][a-z]+$/.test(t)) return;
    if (/^[\s$\{\}\w.()?:'"`|&!=<>+-]*$/.test(t) && /\$\{/.test(t) && !NON_LATIN.test(t.replace(/\$\{[^}]*\}/g, ''))) return;
    const lead = piece.length - piece.trimStart().length;
    add('texts', base + a + lead, t);
  };
  while ((m = re.exec(frag))) {
    const closing = m[0][1] === '/';
    if (!jsx || opened || closing) textRun(last, m.index);
    last = re.lastIndex;
    // `Array<string>` is a type, not a tag
    opened = !!m[2] && !closing && !m[0].endsWith('/>') && !(jsx && /[\w$)\]]/.test(frag[m.index - 1] || ''));
    if (!m[2]) continue;
    const tag = m[2].toLowerCase(); const attrs = m[3] || '';
    for (const a of attrs.matchAll(/\b(placeholder|title|aria-label|alt|label|value|data-confirm)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
      const v = norm(decode(a[3] ?? a[4] ?? ''));
      if (/\p{L}{2}/u.test(v.replace(/\$\{[^}]*\}/g, '')) && (NON_LATIN.test(v) || /\s/.test(v) || a[1].toLowerCase() !== 'value')) add('texts', base + m.index + a.index, v);
    }
    const lim = [...attrs.matchAll(/\b(type|maxlength|minlength|min|max|step|pattern|accept|required|multiple)\b(\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi)];
    if (lim.some((a) => !/^type$/i.test(a[1]))) add('limits', base + m.index, `<${tag} ${lim.map((a) => a[0].trim()).join(' ')}>`);
    if (tag === 'form') {
      const action = /\baction\s*=\s*["']([^"']*)["']/i.exec(attrs);
      const method = /\bmethod\s*=\s*["']?(\w+)/i.exec(attrs);
      if (action) add('routes', base + m.index, `form ${(method ? method[1] : 'GET').toUpperCase()} ${action[1]}`);
    }
  }
  if (!jsx) textRun(last, frag.length);
}

// The text of a call or parenthesised group starting at `open` (index of "("), cut at the line end.
function balanced(masked, raw, open) {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    if (masked[k] === '(') depth++;
    else if (masked[k] === ')' && --depth === 0) return raw.slice(open, k + 1);
  }
  return raw.slice(open);
}
// From `at` to the end of the statement on this line (`;` outside brackets), at most `cap` characters.
function statement(masked, raw, at, cap = 90) {
  let depth = 0; let k = at;
  for (; k < masked.length; k++) {
    const d = masked[k];
    if ('([{'.includes(d)) depth++;
    else if (')]}'.includes(d)) { if (--depth < 0) break; }
    else if ((d === ';' || d === ',') && depth === 0) break;
  }
  return clip(raw.slice(at, k), cap);
}
const clip = (s, cap = 100) => { s = norm(s); return s.length > cap ? s.slice(0, cap - 1) + '…' : s; };
const num = '-?\\d[\\d_]*(?:\\.\\d+)?';
const CONST = '[A-Z][A-Z0-9_]{1,}';
const OPERAND = '[\\w$][\\w$]*(?:\\.[\\w$]+|\\[[^\\]]*\\]|\\(\\))*';

// Where the expression that ends at `end` starts: back to an unmatched bracket, `,` `;` `:` `?` `&&` `||`,
// an assignment, `=>` or `return`.
function leftExpr(masked, end, logic = true) {
  let k = end - 1; let depth = 0;
  for (; k >= 0; k--) {
    const d = masked[k];
    if (')]}'.includes(d)) depth++;
    else if ('([{'.includes(d)) { if (depth-- === 0) break; }
    else if (depth > 0) continue;
    else if (',;:?'.includes(d)) break;
    else if (logic && (d === '&' || d === '|') && masked[k - 1] === d) break;
    else if (d === '=' && !'=!<>'.includes(masked[k - 1]) && masked[k + 1] !== '=' && masked[k + 1] !== '>') break;
    else if (d === '>' && masked[k - 1] === '=') break;
    else if (/\breturn\s*$/.test(masked.slice(Math.max(0, k - 7), k + 1)) && /\s/.test(d)) break;
  }
  return k + 1;
}

// Facts found in one line of code (masked: strings blanked; raw: the original line).
function lineFacts(masked, raw, add, { data }) {
  const taken = []; // [from, to) ranges already reported, so a number is not listed twice
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const put = (kind, at, text, a = at, b = at + 1) => { if (text) { add(kind, at, text); taken.push([a, b]); } };
  let m;
  // routes
  for (m of raw.matchAll(/\broute\(\s*(['"])(\w+)\1\s*,\s*(['"`])([^'"`]+)\3/g)) put('routes', m.index, `${m[2]} ${m[4]}`, m.index, m.index + m[0].length);
  for (m of raw.matchAll(/\b(?:app|router|server|api|r)\.(get|post|put|patch|delete|all)\(\s*(['"`])([^'"`]+)\2/gi)) put('routes', m.index, `${m[1].toUpperCase()} ${m[3]}`, m.index, m.index + m[0].length);
  // status and error codes
  for (m of masked.matchAll(/\b(sendJson|send|json|reply|respond|fail|error|sendStatus)\(\s*[\w.]+\s*,\s*(\d{3})\b|\.(status|sendStatus|writeHead)\(\s*(\d{3})\b|\bstatusCode\s*=\s*(\d{3})\b|\bredirect\(/g)) {
    const open = m.index + m[0].indexOf('(');
    const call = open >= m.index ? raw.slice(m.index, open) + balanced(masked, raw, open) : raw.slice(m.index, m.index + m[0].length);
    if (/^20[04]$/.test(m[2] || m[4] || m[5] || '')) { taken.push([m.index, m.index + call.length]); continue; }
    put('status', m.index, clip(call), m.index, m.index + call.length);
  }
  for (m of raw.matchAll(/\b(error|code|reason)\s*:\s*(['"])([\w.-]{2,})\2/g)) if (free(m.index, m.index + m[0].length)) put('status', m.index, m[0]);
  // rounding and formatting
  for (m of masked.matchAll(/\bMath\.(floor|ceil|round|trunc)\s*\(|\.toFixed\s*\(|\.toLocale(String|DateString|TimeString)\s*\(|\bnew Intl\.\w+\s*\(|\bNumber\.EPSILON\b/g)) {
    const open = m.index + m[0].lastIndexOf('(');
    const text = open > m.index ? raw.slice(m.index, open) + balanced(masked, raw, open) : m[0];
    put('rounding', m.index, clip(text), m.index, m.index + text.length);
  }
  // comparisons against a number or a constant; the left side is the whole expression up to `&&`, `(`, `,` …
  for (m of masked.matchAll(new RegExp(`(<=|>=|===|!==|==|!=|<(?![<=])|(?<![=-])>(?![>=]))\\s*(${num}|${CONST})(?![\\w$.(])`, 'g'))) {
    const from = leftExpr(masked, m.index);
    const left = raw.slice(from, m.index).trim();
    if (!left || /^\d/.test(left) || !/[\w$)\]]$/.test(left)) continue;
    put('boundaries', from, clip(`${left} ${m[1]} ${m[2]}`), from, m.index + m[0].length);
  }
  for (m of masked.matchAll(new RegExp(`(?<![\\w$.])(${num}|${CONST})\\s*(<=|>=|<(?![<=])|(?<![=-])>(?![>=]))\\s*(${OPERAND})`, 'g'))) {
    if (free(m.index, m.index + m[0].length)) put('boundaries', m.index, clip(raw.slice(m.index, m.index + m[0].length)), m.index, m.index + m[0].length);
  }
  // limits: constants, slices, named numeric options
  for (m of masked.matchAll(new RegExp(`\\b(?:(?:const|let|var)\\s+([\\w$]+)|(${CONST}))\\s*=\\s*(${num})\\s*(?=[;,)]|$)`, 'g'))) {
    if (/^-?[01]$/.test(m[3])) continue;
    put('limits', m.index, clip(raw.slice(m.index, m.index + m[0].length).replace(/^(const|let|var)\s+/, '')), m.index, m.index + m[0].length);
  }
  for (m of masked.matchAll(/\.(slice|substring|substr|splice|padStart|padEnd|repeat|limit|take|chunk)\(\s*[^()]*(?<![\w.])([2-9]|\d{2,})(?![\w.])[^()]*\)/g)) put('limits', m.index, clip(raw.slice(m.index, m.index + m[0].length)), m.index, m.index + m[0].length);
  for (m of masked.matchAll(new RegExp(`(?<![\\w$])(${CONST})\\s*:\\s*(${num})\\b`, 'g'))) {
    if (/^-?[01]$/.test(m[2])) continue;
    put('limits', m.index, clip(raw.slice(m.index, m.index + m[0].length)), m.index, m.index + m[0].length);
  }
  for (m of masked.matchAll(new RegExp(`\\b([\\w$]*(?:max|min|limit|size|len|length|count|page|per|timeout|delay|ttl|days|hours|minutes|seconds|step|threshold|retries|attempts)[\\w$]*)\\s*:\\s*(${num})\\b`, 'gi'))) {
    if (/^-?[01]$/.test(m[2]) || !free(m.index, m.index + m[0].length)) continue;
    put('limits', m.index, clip(raw.slice(m.index, m.index + m[0].length)), m.index, m.index + m[0].length);
  }
  if (!data) {
    // a literal number in arithmetic (prices, rates, durations), once per line
    const ar = new RegExp(`(?:[*/%]|[^+\\-][+\\-])\\s*(\\d[\\d_]*(?:\\.\\d+)?)(?![\\w.])|(?<![\\w$.\\]])(\\d[\\d_]*(?:\\.\\d+)?)\\s*(?:[*/%]|[+\\-](?![+\\-=]))`, 'g');
    for (m of masked.matchAll(ar)) {
      const v = m[1] || m[2]; const at = m.index + m[0].indexOf(v);
      if (/^[01]$/.test(v) || !free(at, at + v.length)) continue;
      put('limits', at, clip(raw.slice(0, masked.trimEnd().length).trim()), at, at + v.length);
      break;
    }
  }
  // UI effects
  const ui = [
    /\.(disabled|hidden|checked|readOnly|required|open)\s*=(?!=)/g,
    /\.value\s*=(?!=)/g,
    /\.(textContent|innerText|placeholder|title)\s*=(?!=)/g,
    /\bclassList\.(add|remove|toggle|replace)\s*\(|\.className\s*=(?!=)/g,
    /\b(?:window\.)?location(?:\.(?:href|assign|replace|reload|search|hash|pathname))?\s*(?:=(?!=)|\()/g,
    /(?<![\w$.])(?:window\.)?(confirm|alert|prompt)\s*\(/g,
    /\b(localStorage|sessionStorage)\.\w+\s*\(/g,
    /\bhistory\.(pushState|replaceState|back)\s*\(|\.focus\s*\(\s*\)|\.scrollIntoView\s*\(|\bnavigator\.clipboard\.\w+|\bURL\.createObjectURL\s*\(|\.download\s*=(?!=)|\.(showModal|close)\s*\(\s*\)/g,
    /\baddEventListener\(\s*(['"])(beforeunload|keydown|keyup|paste|drop|visibilitychange|storage|online|offline)\1/g,
  ];
  for (const re of ui) for (m of masked.matchAll(re)) {
    // start the snippet at the object the property belongs to
    let s = m.index;
    while (s > 0) {
      const d = masked[s - 1];
      if (/[\w$.]/.test(d)) { s--; continue; }
      if (d !== ')' && d !== ']') break;
      let depth = 0; let k = s - 1;
      for (; k >= 0; k--) { if (masked[k] === ')' || masked[k] === ']') depth++; else if ((masked[k] === '(' || masked[k] === '[') && --depth === 0) break; }
      if (k < 0) break;
      s = k;
    }
    put('ui', s, statement(masked, raw, s), m.index, m.index + m[0].length);
  }
  for (m of masked.matchAll(/\b(setTimeout|setInterval)\s*\(/g)) {
    const call = balanced(masked, raw, m.index + m[0].length - 1);
    const delay = /,\s*([\w.$]+)\s*\)$/.exec(call);
    put('ui', m.index, `${m[1]} ${delay ? delay[1] + (/^\d+$/.test(delay[1]) ? ' ms' : '') : '(no delay)'}`, m.index, m.index + m[0].length);
  }
  for (m of masked.matchAll(/(?<![\w$.])fetch\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const call = balanced(masked, raw, open);
    const inner = call.slice(1);
    let depth = 0; let k = 0;
    for (; k < inner.length; k++) { const d = inner[k]; if ('([{'.includes(d)) depth++; else if (')]}'.includes(d)) { if (depth-- === 0) break; } else if (d === ',' && depth === 0) break; }
    const method = /\bmethod\s*:\s*['"`](\w+)['"`]/i.exec(call);
    put('ui', m.index, `fetch ${method ? method[1].toUpperCase() : 'GET'} ${clip(inner.slice(0, k), 70)}`, m.index, m.index + m[0].length);
  }
  // branches
  for (m of masked.matchAll(/\b(?:else\s+)?if\s*\(|\bswitch\s*\(|\bwhile\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const cond = balanced(masked, raw, open);
    put('branches', m.index, `${m[0].replace(/\s*\($/, '')} ${clip(cond, 110)}`, m.index, m.index + m[0].length);
  }
  for (m of masked.matchAll(/\bcase\s+([^:]+):/g)) put('branches', m.index, clip(raw.slice(m.index, m.index + m[0].length)));
  for (m of masked.matchAll(/(?<![?.\s])\s\?\s/g)) {
    const q = m.index + 1;
    const k = leftExpr(masked, q, false) - 1;
    const cond = raw.slice(k + 1, q).replace(/^\s*return\b/, '').trim();
    if (cond && /[\w)\]]$/.test(cond)) put('branches', k + 1, `${clip(cond, 90)} ? …`);
  }
  for (m of raw.matchAll(/([\w$][\w$.]*(?:\[[^\]]*\])?(?:\.[\w$]+)*)\s*(\|\||\?\?)\s*(['"`])((?:(?!\3).)*)\3/g)) {
    if (/\p{L}/u.test(m[4])) put('branches', m.index, clip(`${m[1]} ${m[2]} ${m[3]}${m[4]}${m[3]}`) + ' (fallback)');
  }
}

// Facts of one file. `lines`: set of added line numbers, or null for all.
function fileFacts(rel, src, lines) {
  const facts = [];
  const starts = lineStarts(src);
  const want = (line) => !lines || lines.has(line);
  if (DATA_FILE.test(rel)) return facts; // seed data and fixtures: what is stored, not what the change does
  const data = false;
  const add = (kind, off, text) => {
    const line = lineOf(starts, off);
    if (!want(line)) return;
    if (kind === 'texts' && data) return; // seed data is not page text
    facts.push({ kind, file: rel, line, text: String(text).replace(/`/g, "'") });
  };
  const code = CODE_EXT.test(rel);
  const html = HTML_EXT.test(rel);
  const py = /\.(py|rb)$/i.test(rel);
  if (/\.json$/i.test(rel)) {
    const { strings } = lex(src, { slashComments: false });
    for (const s of strings) { const v = norm(unescape(s.raw)); if (src[s.end] !== ':' && !/^\s*:/.test(src.slice(s.end, s.end + 3)) && userFacing(v, '')) add('texts', s.start + 1, v); }
    return facts;
  }
  let masked = src;
  if (code || /\.(vue|svelte)$/i.test(rel)) {
    const lexed = lex(src, { slashComments: !py, hashComments: py });
    masked = lexed.masked;
    for (const s of lexed.strings) {
      if (s.raw.length > 20000) continue;
      const before = masked.slice(Math.max(0, s.start - 60), s.start);
      if (/<\/?[a-zA-Z][\w-]*[\s>/]/.test(s.raw)) { htmlFacts(s.raw, s.start + 1, add); continue; }
      const v = norm(unescape(s.raw));
      if (userFacing(v, before)) add('texts', s.start + 1 + (s.raw.length - s.raw.trimStart().length), v);
    }
    if (/\.(jsx|tsx|vue|svelte)$/i.test(rel)) htmlFacts(masked, 0, (kind, off, text) => { if (kind !== 'texts' || NON_LATIN.test(text) || /\s/.test(text)) add(kind, off, text); }, /\.[jt]sx$/i.test(rel));
  } else if (html) {
    htmlFacts(src, 0, add);
    masked = lex(src, { slashComments: false }).masked; // inline handlers and scripts: strings blanked only
  } else return facts;
  const rawLines = src.split('\n'); const maskedLines = masked.split('\n');
  rawLines.forEach((raw, i) => {
    if (!want(i + 1) || raw.length > 2000) return;
    lineFacts(maskedLines[i] || '', raw, (kind, off, text) => facts.push({ kind, file: rel, line: i + 1, text: String(text).replace(/`/g, "'") }), { data });
  });
  return facts;
}

const skipPath = (rel) => rel.split('/').some((p) => SKIP_DIRS.has(p)) || SKIP_NAMES.test(path.basename(rel)) || TEST_FILE.test(rel);
const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

// What the change is compared with: { rev, label }, or { note } when --base names nothing.
function pickBase(git, wanted) {
  const commit = (ref) => { try { return git('rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`).trim(); } catch { return ''; } };
  const fork = (ref) => { try { return git('merge-base', commit(ref), 'HEAD').trim(); } catch { return ''; } };
  if (!commit('HEAD')) return { rev: EMPTY_TREE, label: 'the whole project (no commits yet)' };
  if (wanted) {
    const rev = commit(wanted) && fork(wanted);
    return rev ? { rev, label: `everything since ${wanted} (${rev.slice(0, 9)})` } : { note: `bugless facts: no common commit with "${wanted}"; no facts` };
  }
  let dirty = '';
  try { dirty = git('status', '--porcelain', '--', ':/', ':(top,exclude).bugless'); } catch {} // our own folder is not the work
  if (dirty.trim()) return { rev: 'HEAD', label: 'the uncommitted change' };
  // Nothing uncommitted: the work was committed on the way, so take the commits of this branch.
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    const rev = commit(ref) && fork(ref);
    if (rev && rev !== commit('HEAD')) return { rev, label: `the commits of this branch since ${ref} (${rev.slice(0, 9)})` };
  }
  return { rev: 'HEAD', label: 'the uncommitted change (there is none: name the commit before the work with --base)' };
}

// The change: { root, base, files: [{ rel, lines: Set|null }] }, or { note } when there is none to read.
function readChange(dir, wanted) {
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  let root;
  try { root = git('rev-parse', '--show-toplevel').trim(); } catch { return { note: `bugless facts: ${dir} is not a git repository; no facts` }; }
  const files = new Map();
  const base = pickBase(git, wanted);
  if (base.note) return base;
  let diff = '';
  try { diff = execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', 'diff', base.rev, '--no-color', '--no-ext-diff', '--no-renames', '-U0', '--src-prefix=a/', '--dst-prefix=b/', '--'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { diff = ''; }
  // Header lines are read only before the first hunk of a file, so a removed line `-- x` is not taken for one.
  // Git puts a tab after a name with a space in it.
  const name = (p) => (p === '/dev/null' ? null : p.replace(/\t$/, '').replace(/^"?[ab]\//, '').replace(/"$/, ''));
  let cur = null; let old = null; let line = 0; let hunk = false; 
  const removed = new Map(); const gaps = new Map(); // the old lines with their place in the new file; the places alone
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) { hunk = false; cur = old = null; continue; }
    if (l.startsWith('@@')) { hunk = true; const m = /\+(\d+)/.exec(l); line = m ? Number(m[1]) : 0; continue; }
    if (!hunk) {
      if (l.startsWith('--- ')) old = name(l.slice(4));
      else if (l.startsWith('+++ ')) { cur = name(l.slice(4)); if (cur && !files.has(cur)) files.set(cur, new Set()); }
      continue;
    }
    if (cur && l[0] === '+') files.get(cur).add(line++);
    else if (old && l[0] === '-') {
      if (!removed.has(old)) removed.set(old, []); removed.get(old).push({ text: l.slice(1), at: Math.max(1, line) });
      if (cur) { if (!gaps.has(cur)) gaps.set(cur, new Set()); gaps.get(cur).add(Math.max(1, line)); }
    }
  }
  let untracked = '';
  try { untracked = execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
  for (const rel of untracked.split('\0').filter(Boolean)) files.set(rel, null);
  return { root, base, removed, files: [...files].filter(([rel, lines]) => !skipPath(rel) && (lines === null || lines.size || gaps.has(rel))).map(([rel, lines]) => ({ rel, lines, gaps: gaps.get(rel) || new Set() })) };
}

// Names declared at the top of a file whose body the change touches: [{ name, line }]
const DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:public\s+|abstract\s+|final\s+)*(?:async\s+)?(?:function\*?|class|const|let|var|def|func|fn|interface|enum|trait|struct)\s+([A-Za-z_$][\w$]*)/;
// `gaps`: lines after which something was deleted; the deleted code was part of what stands there.
function changedNames(src, lines, gaps) {
  const out = new Map(); let cur = null;
  src.split('\n').forEach((l, i) => {
    const m = DECLARATION.exec(l);
    if (m) cur = { name: m[1], line: i + 1 };
    else if (/^(?:module\.)?exports\b|^import\b|^export\s*[{*]/.test(l)) cur = null;
    if (cur && l.trim() && (lines.has(i + 1) || (gaps.has(i + 1) && !/^[)\]}]/.test(l))) && cur.name.length >= 4 && !out.has(cur.name)) out.set(cur.name, cur);
  });
  return [...out.values()];
}

// Files the change did not touch that use a name whose code it changed. Languages with import paths must also
// name the changed file, so an unrelated function with the same name is not reported.
const NEEDS_IMPORT = /\.(m?[jt]s|c[jt]s|[jt]sx|vue|svelte|py)$/i;
function usesOf(change) {
  const touched = new Set(change.files.map((f) => f.rel)); const out = [];
  const read = (rel) => { try { return fs.readFileSync(path.join(change.root, rel), 'utf8'); } catch { return ''; } };
  // Names the change deleted and declares nowhere else: whoever still uses one is broken.
  const declared = (list) => list.map((l) => DECLARATION.exec(l)).filter(Boolean).map((m) => m[1]);
  const alive = new Set(change.files.flatMap(({ rel }) => (CODE_EXT.test(rel) ? declared(read(rel).split('\n')) : [])));
  const known = new Map(change.files.map((f) => [f.rel, f]));
  for (const rel of change.removed.keys()) if (!known.has(rel) && !skipPath(rel)) known.set(rel, { rel, lines: new Set(), gaps: new Set() });
  for (const { rel, lines, gaps } of known.values()) {
    if (!lines || DATA_FILE.test(rel) || !CODE_EXT.test(rel) || /\.json$/i.test(rel)) continue;
    const src = read(rel);
    if (src.length > MAX_FILE) continue;
    const gone = [...new Set(declared((change.removed.get(rel) || []).map((l) => l.text)))].filter((n) => n.length >= 4 && !alive.has(n));
    const names = [...gone.map((name) => ({ name, gone: true })), ...changedNames(src, lines, gaps)];
    const stem = path.basename(rel).replace(/\.[^.]+$/, '');
    const modules = /^(index|__init__)$/.test(stem) ? [path.basename(path.dirname(rel))] : [stem];
    for (const { name, gone: deleted } of names.slice(0, 20)) {
      let hits = '';
      try { hits = execFileSync('git', ['-C', change.root, '-c', 'core.quotePath=false', 'grep', '-nIwF', '-z', '-e', name, '--'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; } // no hits, or far too many
      const seen = new Set();
      for (const h of hits.split('\n')) {
        const [file, line, text] = h.split('\0');
        if (!text || touched.has(file) || seen.has(file) || skipPath(file) || !CODE_EXT.test(file) || /\.json$/i.test(file)) continue;
        if (/^\s*(\/\/|#|\*|import\b|from\b)/.test(text) || /\brequire\(/.test(text)) continue; // the use, not the import
        if (NEEDS_IMPORT.test(rel)) {
          let other = ''; try { other = fs.readFileSync(path.join(change.root, file), 'utf8'); } catch { continue; }
          if (!other.split('\n').some((l) => /\b(import|from|require)\b/.test(l) && modules.some((m) => new RegExp(`(^|[^\\w-])${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`).test(l)))) continue;
        }
        seen.add(file);
        out.push({ kind: 'uses', file, line: Number(line), text: `${name} from ${rel}`, ...(deleted ? { note: 'deleted by the change' } : {}) });
        if (seen.size >= 8) break;
      }
    }
  }
  return out;
}

function collect(dir, wanted) {
  const change = readChange(dir, wanted);
  if (change.note) return change;
  const facts = [];
  for (const { rel, lines } of change.files) {
    let buf;
    try { const st = fs.statSync(path.join(change.root, rel)); if (!st.isFile() || st.size > MAX_FILE) continue; buf = fs.readFileSync(path.join(change.root, rel)); } catch { continue; }
    if (isBinary(buf)) continue;
    try { facts.push(...fileFacts(rel, buf.toString('utf8'), lines)); } catch {}
  }
  // A text that a removed line already had was on the page before: only its line changed.
  // Whole texts are compared, in any file: a moved text is old, a new text that is part of an old one is new.
  const old = new Set(); const before = [];
  const deletedFiles = [...change.removed.keys()].filter((rel) => !skipPath(rel) && !change.files.some((f) => f.rel === rel));
  for (const [rel, lines] of change.removed) {
    if (skipPath(rel)) continue;
    try {
      for (const f of fileFacts(rel, lines.map((l) => l.text).join('\n'), null)) {
        if (f.kind === 'texts') old.add(f.text);
        before.push({ ...f, line: lines[f.line - 1]?.at || 1 });
      }
    } catch {}
  }
  // Gone means gone from every changed file: a line that was moved or only reindented took nothing away.
  const now = new Set();
  const key = (f) => `${f.kind} ${f.text.replace(/\s+/g, '')}`;
  if (before.length) for (const { rel } of change.files) {
    try { const src = fs.readFileSync(path.join(change.root, rel)); if (src.length <= MAX_FILE && !isBinary(src)) for (const f of fileFacts(rel, src.toString('utf8'), null)) now.add(key(f)); } catch {}
  }
  const lost = [];
  for (const f of before.filter((x) => !now.has(key(x))).sort((a, b) => REMOVED_KINDS.indexOf(a.kind) - REMOVED_KINDS.indexOf(b.kind))) {
    // `if (n > 5)` already says `n > 5`
    if (!lost.some((g) => g.file === f.file && g.line === f.line && g.text.includes(f.text))) lost.push(f);
  }
  lost.forEach((f) => facts.push({ kind: 'removed', file: f.file, line: f.line, text: `${f.kind}: ${f.text}`, ...(deletedFiles.includes(f.file) ? { note: 'the file is deleted' } : {}) }));
  try { facts.push(...usesOf(change)); } catch {}
  return { facts: facts.filter((f) => f.kind !== 'texts' || !old.has(f.text)), files: change.files.length + deletedFiles.length, base: change.base.label };
}

function render({ facts, files, base }) {
  const out = ['# Facts from the change', '', `Found by \`facts.js\` in the changed lines of ${files} file(s)${base ? `; compared: ${base}` : ''}. Not a judgement: a list to check the inventory against.`];
  let total = out.length; let cut = 0;
  for (const kind of KINDS) {
    const seen = new Map();
    for (const f of facts.filter((x) => x.kind === kind)) {
      const key = kind === 'uses' || kind === 'removed' ? `${f.file} ${f.text}` : f.text; // every old place counts, not only the first
      if (seen.has(key)) seen.get(key).more++;
      else seen.set(key, { ...f, more: 0 });
    }
    let list = [...seen.values()];
    if (!list.length) continue;
    const room = Math.max(0, Math.min(PER_KIND[kind], MAX_LINES - total - 3));
    if (list.length > room) { cut += list.length - room; list = list.slice(0, room); }
    if (!list.length) continue;
    out.push('', `## ${kind}: ${KIND_TITLES[kind]}`);
    for (const f of list) out.push(`- ${f.file}:${f.line} — ${kind}: \`${f.text}\`${f.note ? ` (${f.note})` : ''}${f.more ? ` (+${f.more} more)` : ''}`);
    total = out.length;
  }
  if (!facts.length) out.push('', 'No facts found in the changed lines.');
  if (cut) out.push('', `(${cut} more facts cut; read the code for the rest)`);
  return out.join('\n') + '\n';
}

// ---- used by server.js --check ----

const fold = (s) => norm(s).toLowerCase().replace(/ё/g, 'е');

// `texts` facts of a facts.md: [{ file, line, text }]
function parseTexts(md) {
  const out = [];
  for (const l of String(md).split('\n')) {
    const m = /^- (.+?):(\d+) — texts: `([^`]*)`/.exec(l);
    if (m) out.push({ file: m[1], line: Number(m[2]), text: m[3] });
  }
  return out;
}
const stringsOf = (v, acc = []) => {
  if (typeof v === 'string') acc.push(v);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) stringsOf(x, acc);
  return acc;
};
// The part of a text a step can quote: the longest piece without ${…}.
const literalPart = (text) => text.split(/\$\{(?:[^{}]|\{[^}]*\})*\}/).map((p) => p.trim().replace(/^[\s:;,.—–(\-]+|[\s:;,—–(\-]+$/g, '')).sort((a, b) => b.length - a.length)[0] || '';

// Texts from facts.md that neither a step, nor inventory.md, nor report.txt mentions.
function uncoveredTexts(md, haystacks) {
  const hay = fold(haystacks.join('\n'));
  const seen = new Set(); const out = [];
  for (const f of parseTexts(md)) {
    const part = fold(literalPart(f.text));
    if (!/\p{L}{2}/u.test(part) || seen.has(part)) continue;
    seen.add(part);
    if (!hay.includes(part)) out.push(f);
  }
  return out;
}

// All text files under a project, folded, for quote grounding. In a git repository the list is git's own (tracked
// and untracked, ignored left out), so a virtualenv or a build folder cannot use up the cap before the source is read.
function corpusOf(dirs, { maxFiles = 5000, maxBytes = 40 * 1024 * 1024 } = {}) {
  const parts = []; let files = 0; let bytes = 0;
  const full = () => files >= maxFiles || bytes >= maxBytes;
  const read = (p) => {
    if (/\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|mp4|webm|mov|woff2?|ttf|eot|lock)$/i.test(p)) return;
    try {
      const st = fs.statSync(p); if (!st.isFile() || st.size > MAX_FILE) return;
      const buf = fs.readFileSync(p); if (isBinary(buf)) return;
      files++; bytes += buf.length; parts.push(unescape(decode(buf.toString('utf8'))));
    } catch {}
  };
  const walk = (dir) => {
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (full()) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p); } else if (e.isFile()) read(p);
    }
  };
  for (const d of dirs) {
    let listed = [];
    try { listed = execFileSync('git', ['-C', d, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean); } catch {}
    // not a repository, or a folder git ignores as a whole (the run's own files): walk it
    if (!listed.length) { walk(d); continue; }
    for (const rel of listed) { if (full()) break; if (!rel.split('/').some((x) => SKIP_DIRS.has(x))) read(path.join(d, rel)); }
  }
  return fold(parts.join('\n'));
}

// Placeholders a step may quote in place of a value: DD.MM.YYYY, HH:MM, N.
const PLACEHOLDER = /^(дд|мм|гг|гггг|чч|сс|dd|mm|yy|yyyy|hh|ss|n|m|x)$/;
// The pieces of a quote that must be in the code: split at tokens with digits or placeholders (values filled in
// at run time) and at punctuation, so `Invoice INV-2026-0008` needs only `invoice` and an invented sentence fails.
const piecesOf = (f) => f.split(/\s+/).map((w) => (/\d/.test(w) || w.split(/[.:/-]/).every((p) => PLACEHOLDER.test(p)) ? '\n' : w)).join(' ')
  .split(/\n|[,;!?()«»"“”[\]]|[.:](?:\s|$)|\s[—–-]\s/).map((p) => p.trim()).filter((p) => /\p{L}{2}/u.test(p));
// Quoted fragments in step expects that are not in the code: [{ id, text }].
// A quote passes when it occurs in the code as is, or when each of its pieces does (numbers, codes and names filled
// in at run time differ, the words around them do not). `extra`: texts the tester types or is given.
// Code-like quotes (addresses, paths, identifiers) are skipped, and so are quotes in a non-Latin script when the
// code has no letters of one: its texts then come from elsewhere (a database, a translation service).
function ungroundedQuotes(steps, corpus, extra = '') {
  const hay = corpus + '\n' + fold(extra);
  const localized = NON_LATIN.test(corpus);
  const out = [];
  for (const sc of steps.scenarios || []) for (const st of sc.steps || []) {
    for (const m of String(st.expect || '').matchAll(/`([^`]+)`|«([^»]+)»|“([^”]+)”/g)) {
      const q = m[1] ?? m[2] ?? m[3];
      if (!/\p{L}{2}/u.test(q) || norm(q).length < 4) continue;
      if (!/\s/.test(q.trim()) && /[@/\\_=<>{}$#]|^\.|\.\w+$/.test(q)) continue;
      if (NON_LATIN.test(q) && !localized) continue;
      const f = fold(q);
      if (hay.includes(f)) continue;
      if (piecesOf(f).every((p) => hay.includes(p))) continue;
      out.push({ id: st.id, text: norm(q) });
    }
  }
  return out;
}

// Wording that leaves the person guessing (the smells manual test cases are studied for): [{ id, text, why }].
// Judged clause by clause; a clause with a quote, a value or a number in it says something definite and passes.
const WORD = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
const VAGUE = WORD('корректно|правильно|нормально|как (?:ожидается|ожидалось|положено|надо|нужно|следует|и должно быть)|вс[её] (?:хорошо|в порядке|ок|работает)|correctly|properly|as (?:expected|intended)|works? fine|looks? (?:good|ok|fine)');
const UNSURE = WORD('возможно|наверное|вероятно|скорее всего|может быть|должно быть|probably|maybe|perhaps|possibly');
const CHECK_IN_DO = WORD('убедитесь|удостоверьтесь|проверьте,? что|make sure|verify that|check that|ensure that');
function wordingIssues(steps) {
  const out = [];
  const clauses = (text) => String(text || '').replace(/`[^`]*`|«[^»]*»|“[^”]*”|"[^"\n]*"/g, '0').split(/[;,\n]|[.!?:](?:\s|$)/).map((c) => c.trim()).filter(Boolean);
  for (const sc of steps.scenarios || []) for (const st of sc.steps || []) {
    const say = (text, why) => out.push({ id: st.id, text: clip(text, 80), why });
    const expect = clauses(st.expect).filter((c) => !/\d/.test(c));
    const vague = expect.find((c) => VAGUE.test(c));
    if (vague) say(vague, 'expect does not say what is seen; name the text, value or place');
    const unsure = expect.find((c) => UNSURE.test(c));
    if (unsure) say(unsure, 'expect is a guess; read the code and say what happens');
    const doing = clauses(String(st.do || '').replace(/(проверьте), (?=что)/gi, '$1 '));
    const check = doing.find((c) => CHECK_IN_DO.test(c));
    if (check) say(check, 'do holds a check; an action goes in do, what must be seen in expect');
  }
  return out;
}

module.exports = { skipPath, DECLARATION, CODE_EXT, lex, fileFacts, collect, render, parseTexts, literalPart, uncoveredTexts, corpusOf, ungroundedQuotes, stringsOf, wordingIssues };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const at = args.indexOf('--base');
    const base = at < 0 ? undefined : args.splice(at, 2)[1];
    const [dir, runDir] = args;
    if (!dir || (at >= 0 && !base)) { console.log('usage: node facts.js <project dir> [run dir] [--base <branch or commit>]'); process.exit(0); }
    // The code as it is when the run begins: a recheck finds by it which steps a fix touched (touched.js).
    if (runDir) { try { require('./touched.js').saveState(path.resolve(dir), runDir); } catch {} }
    const res = collect(path.resolve(dir), base);
    if (res.note) { console.log(res.note); process.exit(0); }
    const md = render(res);
    process.stdout.write(md);
    if (runDir) {
      try { fs.mkdirSync(runDir, { recursive: true }); fs.writeFileSync(path.join(runDir, 'facts.md'), md); } catch (e) { console.log(`bugless facts: could not write facts.md: ${e.message}`); }
    }
  } catch (e) {
    console.log(`bugless facts: stopped early: ${e && e.message}`);
  }
}

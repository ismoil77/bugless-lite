const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FACTS = path.join(__dirname, 'facts.js');
const { fileFacts, ungroundedQuotes, uncoveredTexts, literalPart, corpusOf, wordingIssues } = require('./facts.js');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' } });
const facts = (...args) => execFileSync(process.execPath, [FACTS, ...args], { encoding: 'utf8' });

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facts-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'diff.mnemonicPrefix', 'true'); // the diff then names files `w/…`, not `b/…`
  fs.writeFileSync(path.join(dir, 'server.js'), [
    "const menu = [{ label: 'Главная' }];",
    "route('GET', '/', (req, res) => send(res, 200, 'ok'));",
    '',
  ].join('\n'));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  // the change: one modified line, new lines in a tracked file, and an untracked file
  fs.writeFileSync(path.join(dir, 'server.js'), [
    "const menu = [{ label: 'Главная' }, { label: 'Корзина' }];",
    "route('GET', '/', (req, res) => send(res, 200, 'ok'));",
    'const MAX_QTY = 10;',
    "route('POST', '/api/cart/items', (req, res) => {",
    "  if (qty < 1 || qty > MAX_QTY) return sendJson(res, 422, { error: 'bad_qty' });",
    "  if (cart.issued) return sendJson(res, 409, { error: 'issued' });",
    '});',
    '',
  ].join('\n'));
  fs.mkdirSync(path.join(dir, 'static'));
  fs.writeFileSync(path.join(dir, 'static', 'cart.js'), [
    "import x from './lib/util.js';",
    "const money = (n) => n.toLocaleString('ru-RU') + ' сум';",
    "const ok = /^\\d+([.,]\\d{1,2})?$/.test(t) ? 'yes' : \"no\";",
    "box.innerHTML = '<p>Корзина пуста</p><button title=\"Очистить корзину\">Очистить</button><input maxlength=\"120\">';",
    'toast(`Промокод ${c.code} снят: сумма меньше 20 000 сум`);',
    "document.querySelector('.cart-row button').disabled = true;",
    "$('summary').hidden = !c.lines.length;",
    "input.value = '';",
    'const discount = Math.floor((subtotal * 10) / 100);',
    'setTimeout(() => el.remove(), 3000);',
    "if (!confirm('Удалить товар?')) return;",
    "const res = await fetch('/api/cart/promo', { method: 'POST' });",
    "localStorage.setItem('cart', '1');",
    "const items = list.slice(0, 15);",
    "const label = c.delivery ? money(c.delivery) : 'Бесплатно';",
    "msg.textContent = ERRORS[c.error] || 'Ошибка';",
    "el.className = 'toast toast-error';",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"name": "Не факт из lock файла"}');
  fs.writeFileSync(path.join(dir, 'seed.js'), "db.add({ name: 'Анна Иванова' });\n");
  return dir;
}

test('lists the facts of the uncommitted change by kind, with file:line', () => {
  const dir = repo();
  const out = facts(dir);
  const has = (re) => assert.match(out, re, out);
  has(/^## texts/m);
  has(/- server\.js:1 — texts: `Корзина`/);
  has(/static\/cart\.js:2 — texts: `сум`/);
  has(/texts: `Корзина пуста`/);
  has(/texts: `Очистить корзину`/);
  has(/texts: `Очистить`/);
  has(/texts: `Промокод \$\{c\.code\} снят: сумма меньше 20 000 сум`/);
  has(/texts: `Удалить товар\?`/);
  has(/texts: `Бесплатно`/);
  has(/server\.js:3 — limits: `MAX_QTY = 10`/);
  has(/limits: `<input maxlength="120">`/);
  has(/limits: `\.slice\(0, 15\)`/);
  has(/server\.js:5 — boundaries: `qty < 1`/);
  has(/boundaries: `qty > MAX_QTY`/);
  has(/rounding: `Math\.floor\(\(subtotal \* 10\) \/ 100\)`/);
  has(/rounding: `\.toLocaleString\('ru-RU'\)`/);
  has(/status: `sendJson\(res, 422, \{ error: 'bad_qty' \}\)`/);
  has(/status: `sendJson\(res, 409, \{ error: 'issued' \}\)`/);
  has(/ui: `\$\('summary'\)\.hidden = !c\.lines\.length`/);
  has(/ui: `input\.value = ''`/);
  has(/ui: `setTimeout 3000 ms`/);
  has(/ui: `confirm\('Удалить товар\?'\)`/);
  has(/ui: `fetch POST '\/api\/cart\/promo'`/);
  has(/ui: `localStorage\.setItem\('cart', '1'\)`/);
  has(/branches: `if \(qty < 1 \|\| qty > MAX_QTY\)`/);
  has(/branches: `c\.delivery \? …`/);
  has(/branches: `ERRORS\[c\.error\] \|\| 'Ошибка' \(fallback\)`/);
  has(/routes: `POST \/api\/cart\/items`/);
  // not facts: the unchanged route and text, imports, selectors, class lists, a regex, lock files, seed data
  const texts = out.split('\n').filter((l) => / — texts: /.test(l)).join('\n');
  assert.doesNotMatch(texts, /Главная|util\.js|cart-row|toast|\[\.,\]|yes|lock файла|Анна/, texts);
  assert.doesNotMatch(out, /GET \/|200|lock файла|Анна/, out);
  for (const l of out.split('\n').filter((x) => x.startsWith('- '))) assert.match(l, /^- [\w./-]+:\d+ — \w+: `[^`]*`( \(\+\d+ more\))?$/, l);
});

test('writes facts.md into the run dir', () => {
  const dir = repo();
  const run = path.join(dir, '.bugless', 'threads', 'r1');
  const out = facts(dir, run);
  assert.equal(fs.readFileSync(path.join(run, 'facts.md'), 'utf8'), out);
});

test('a folder that is not a git repo gets one line and exit 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nogit-'));
  const out = facts(dir);
  assert.match(out, /^bugless facts: .* is not a git repository; no facts\n$/);
});

test('a repo with no commits: every file counts as added', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facts-'));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.js'), "alert('Готово, всё сохранено');\n");
  git(dir, 'add', '-A');
  assert.match(facts(dir), /a\.js:1 — texts: `Готово, всё сохранено`/);
});

test('a file name with a space; a new text that is part of a removed one; a moved text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facts-'));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'my file.js'), 'let a;\n');
  fs.writeFileSync(path.join(dir, 'a.js'), "x('Ошибка сети');\nx('Старый текст');\n-- y;\n");
  fs.writeFileSync(path.join(dir, 'b.js'), 'let b;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(dir, 'my file.js'), "let a;\nalert('Новый текст тут');\n");
  fs.writeFileSync(path.join(dir, 'a.js'), 'let c;\n');
  fs.writeFileSync(path.join(dir, 'b.js'), "let b;\ny('Ошибка');\ny('Старый текст');\n");
  const out = facts(dir);
  assert.match(out, /- my file\.js:2 — texts: `Новый текст тут`/, out);
  assert.match(out, /- b\.js:2 — texts: `Ошибка`/, out);
  assert.doesNotMatch(out, /Старый текст|— texts: `Ошибка сети/, out);
  assert.match(out, /- a\.js:1 — removed: `texts: Ошибка сети`/, out);
});

test('jsx: texts inside elements only, several closing tags on a line', () => {
  const texts = (src) => fileFacts('b.tsx', src, null).filter((x) => x.kind === 'texts').map((x) => x.text);
  assert.deepEqual(texts('<div><p>First text</p><span>Second text</span></div>'), ['First text', 'Second text']);
  assert.deepEqual(texts('const A = () => <li><a href="/x">Home page</a></li>;'), ['Home page']);
  assert.deepEqual(texts('export const B = () => <p>Hello world</p>; const C = (a: Array<string>, b: number) => <p>Bye now</p>;'), ['Hello world', 'Bye now']);
  assert.deepEqual(texts('<p>Click on <b>this link</b> to go on</p>'), ['Click on', 'this link', 'to go on']);
});

test('English templates are texts, class lists and addresses are not', () => {
  const texts = (src) => fileFacts('x.js', src, null).filter((x) => x.kind === 'texts').map((x) => x.text);
  assert.deepEqual(texts('toast(`Invoice ${inv.number} paid`);\nt = `Total ${n} items`;\nu = `${n} items selected`;'), ['Invoice ${inv.number} paid', 'Total ${n} items', '${n} items selected']);
  assert.deepEqual(texts('el.className = `btn ${kind}`;\nc = `btn btn-${kind} ${wide}`;\nu = `${a} ${b}`;\nq = `select * from t where id = ${id}`;'), []);
});

test('corpusOf in a git repo reads what git lists, not the ignored folders', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'env/\n');
  fs.mkdirSync(path.join(dir, 'env'));
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(dir, 'env', `a${i}.py`), "'Text from the virtualenv'");
  fs.writeFileSync(path.join(dir, 'tracked.js'), "'Tracked page text'");
  git(dir, 'add', 'tracked.js');
  fs.writeFileSync(path.join(dir, 'new.js'), "'Untracked page text'");
  const corpus = corpusOf([dir], { maxFiles: 3 });
  assert.match(corpus, /tracked page text/);
  assert.match(corpus, /untracked page text/);
  assert.doesNotMatch(corpus, /virtualenv/);
});

test('odd input does not throw', () => {
  for (const src of ['`unterminated ${', "'", '/* never closed', '<p>', 'if (', '"\\', 'a ? b', '<<<>>>', '\u0000']) {
    assert.doesNotThrow(() => fileFacts('x.js', src, null));
    assert.doesNotThrow(() => fileFacts('x.html', src, null));
  }
});

test('html files: texts between tags, attributes and form routes', () => {
  const f = fileFacts('page.html', '<form method="post" action="/login">\n<label>Пароль</label>\n<input placeholder="Не меньше 8 символов" minlength="8" required>\n</form>', null);
  const by = (k) => f.filter((x) => x.kind === k).map((x) => `${x.line} ${x.text}`);
  assert.deepEqual(by('texts'), ['2 Пароль', '3 Не меньше 8 символов']);
  assert.deepEqual(by('routes'), ['1 form POST /login']);
  assert.deepEqual(by('limits'), ['3 <input minlength="8" required>']);
});

test('literalPart takes the longest piece around ${}', () => {
  assert.equal(literalPart('Не больше ${MAX} строк за раз'), 'строк за раз');
  assert.equal(literalPart('Импортировано: ${n}'), 'Импортировано');
});

test('uncoveredTexts: texts no step, inventory or report line mentions', () => {
  const md = [
    '- a.js:1 — texts: `Корзина пуста`',
    '- a.js:2 — texts: `Промокод ${code} снят: сумма меньше 20 000 сум`',
    '- a.js:3 — texts: `Такого промокода нет`',
    '- a.js:4 — limits: `MAX = 3`',
  ].join('\n');
  const left = uncoveredTexts(md, ['видно «Корзина  пуста»', 'тост `Промокод SALE10 снят: сумма меньше 20 000 сум`']);
  assert.deepEqual(left.map((x) => x.text), ['Такого промокода нет']);
});

test('ungroundedQuotes: exact, dynamic and typed texts pass, invented ones do not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'));
  fs.writeFileSync(path.join(dir, 'page.js'), [
    "title = `Счёт ${inv.number}`", "`Комментарии (${n})`", "money = (n) => n + ' сум'", 'Срок оплаты не раньше сегодняшнего дня',
  ].join('\n'));
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), "'Счёт успешно оплачен'");
  const corpus = corpusOf([dir]);
  const steps = { scenarios: [{ id: 's1', steps: [
    { id: 's1-1', do: 'Введите `Отличная статья`', expect: '`Счёт INV-2026-0008`, `Комментарии (5)`, `84,75 сум`, «Срок оплаты не раньше сегодняшнего дня»' },
    { id: 's1-2', do: 'x', expect: 'появился `Отличная статья` от `ДД.ММ.ГГГГ`; `OK`; `ab`' },
    { id: 's1-3', do: 'x', expect: 'сообщение `Счёт успешно оплачен`' },
  ] }] };
  const extra = steps.scenarios[0].steps.map((s) => s.do).join('\n');
  assert.deepEqual(ungroundedQuotes(steps, corpus, extra), [{ id: 's1-3', text: 'Счёт успешно оплачен' }]);
});

test('ungroundedQuotes works for English page texts too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'));
  fs.writeFileSync(path.join(dir, 'page.js'), "h1.textContent = `Invoice ${inv.number}`;\nmsg.textContent = 'Due date cannot be in the past';\nc.textContent = `Comments (${n})`;\n");
  const corpus = corpusOf([dir]);
  const steps = { scenarios: [{ id: 's1', steps: [
    { id: 's1-1', do: 'Type `Great article`', expect: '`Invoice INV-2026-0008`; `Comments (5)`; `Due date cannot be in the past`; `Great article` dated `DD.MM.YYYY`' },
    { id: 's1-2', do: 'x', expect: 'Address `http://localhost:3000/orders`, file `orders_v2.csv`, message `Invoice paid successfully`' },
  ] }] };
  const extra = steps.scenarios[0].steps.map((s) => s.do).join('\n');
  assert.deepEqual(ungroundedQuotes(steps, corpus, extra), [{ id: 's1-2', text: 'Invoice paid successfully' }]);
});

test('ungroundedQuotes skips texts in a script the code does not have', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'));
  fs.writeFileSync(path.join(dir, 'page.js'), "t('cart.empty');\n");
  const steps = { scenarios: [{ id: 's1', steps: [{ id: 's1-1', do: 'x', expect: '`Корзина пуста`' }] }] };
  assert.deepEqual(ungroundedQuotes(steps, corpusOf([dir])), []);
});

test('a clean tree: the commits of the branch are the change; --base takes any commit; a wrong --base says so', () => {
  const dir = repo();
  git(dir, 'branch', '-M', 'main');
  git(dir, 'checkout', '-q', '-b', 'feature');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'feature');
  fs.mkdirSync(path.join(dir, '.bugless')); fs.writeFileSync(path.join(dir, '.bugless', 'rules.md'), 'x');
  assert.match(facts(dir), /commits of this branch since main[\s\S]*texts: `Корзина пуста`/);
  fs.writeFileSync(path.join(dir, 'late.js'), "toast('Поздний текст');\n");
  const dirty = facts(dir);
  assert.match(dirty, /the uncommitted change/);
  assert.doesNotMatch(dirty, /Корзина пуста/);
  const all = facts(dir, '--base', 'main');
  assert.match(all, /Корзина пуста/);
  assert.match(all, /Поздний текст/);
  assert.match(facts(dir, '--base', 'nope'), /no common commit with "nope"/);
  assert.match(facts(dir, '--base', '--output=x'), /no common commit/);
});

test('uses: old files that call a changed function, not strangers with the same name', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-uses-'));
  git(dir, 'init', '-q');
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  write('src/cart.js', 'export function calcTotal(items) {\n  return items.length;\n}\nexport function untouched() {\n  return 1;\n}\n');
  write('src/order.js', "import { calcTotal, untouched } from './cart.js';\nshow(calcTotal(list));\nuntouched();\n");
  write('src/other.js', 'const calcTotal = () => 5;\ncalcTotal();\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  write('src/cart.js', 'export function calcTotal(items) {\n  return items.length * 2;\n}\nexport function untouched() {\n  return 1;\n}\n');
  const out = facts(dir);
  assert.match(out, /src\/order\.js:2 — uses: `calcTotal from src\/cart\.js`/);
  assert.doesNotMatch(out, /other\.js|uses: `untouched/);
});

test('removed: a check, a limit and a route that are gone; moved code took nothing away; users of a deleted function', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-gone-'));
  git(dir, 'init', '-q');
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  write('api.js', "export function save(req, res) {\n  if (!req.user) return res.status(401);\n  const MAX_NAME = 50;\n  if (req.body.agree) keep();\n  store(req.body);\n}\n\nexport function formatName(x) {\n  return x.trim();\n}\n");
  write('list.js', "import { save, formatName } from './api.js';\nbutton.onclick = () => save(req, res);\nshow(formatName(user));\n");
  write('old.js', "route('GET', '/legacy', page);\n");
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  write('api.js', 'export function save(req, res) {\n  const MAX_NAME = 500;\n  store(req.body);\n}\n');
  write('agree.js', 'export const check = (req) => {\n    if (req.body.agree) keep();\n};\n');
  fs.rmSync(path.join(dir, 'old.js'));
  const out = facts(dir);
  assert.match(out, /api\.js:\d+ — removed: `branches: if \(!req\.user\)`/);
  assert.match(out, /— removed: `limits: MAX_NAME = 50`/);
  assert.match(out, /old\.js:1 — removed: `routes: GET \/legacy` \(the file is deleted\)/);
  assert.doesNotMatch(out, /removed: `branches: if \(req\.body\.agree/);
  assert.match(out, /list\.js:3 — uses: `formatName from api\.js` \(deleted by the change\)/);
  assert.match(out, /list\.js:2 — uses: `save from api\.js`\n/);
  assert.ok(out.indexOf('## removed') < out.indexOf('## limits'));
});

test('removed: a change that only deletes lines is a change too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-only-'));
  git(dir, 'init', '-q');
  const file = path.join(dir, 'pay.js');
  fs.writeFileSync(file, 'function pay(sum) {\n  if (sum > LIMIT) return refuse();\n  send(sum);\n}\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(file, 'function pay(sum) {\n  send(sum);\n}\n');
  assert.match(facts(dir), /in the changed lines of 1 file[\s\S]*pay\.js:1 — removed: `branches: if \(sum > LIMIT\)`/);
});

test('wordingIssues: vague, unsure and misplaced checks are named; definite clauses pass', () => {
  const step = (id, d, expect) => ({ id, do: d, expect });
  const found = wordingIssues({ scenarios: [{ steps: [
    step('s1-1', 'Нажмите «Сохранить»', 'Форма работает корректно'),
    step('s1-2', 'Click `Save`', 'The list is shown as expected'),
    step('s1-3', 'Откройте страницу и проверьте, что есть заголовок', 'Возможно, появится подсказка'),
    step('s1-4', 'Введите «Проверьте, что всё хорошо»', 'Итог посчитан правильно: `84,75`; надпись «Всё работает»; кнопка неактивна'),
    step('s1-5', 'Нажмите «Проверить»', 'Правильность не показана, строк 5, сумма 12 верно и нормально'),
  ] }] });
  assert.deepEqual(found.map((f) => `${f.id} ${f.why.split(' ').slice(0, 2).join(' ')}`), ['s1-1 expect does', 's1-2 expect does', 's1-3 expect is', 's1-3 do holds', 's1-4 expect does']);
});

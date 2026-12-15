// panel.html and launch.html: scripts parse, and the "- " list logic of expect.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const panel = fs.readFileSync(path.join(__dirname, 'panel.html'), 'utf8');
const launch = fs.readFileSync(path.join(__dirname, 'launch.html'), 'utf8');

test('every inline script parses', () => {
  for (const src of [panel, launch]) {
    const scripts = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length > 0);
    for (const s of scripts) assert.doesNotThrow(() => new Function(s));
  }
});

const code = panel.match(/const LIST_ITEM[\s\S]*?\n}\n/)[0];
const el = (tag, props, ...c) => ({ tag, c, append(...x) { this.c.push(...x); } });
const richLines = new Function('el', 'rich', code + 'return richLines;')(el, (t) => [t]);
const render = (t) => richLines(t).map((n) => n.tag + ':' + n.c.map((x) => (x.c ? x.c.join('') : x)).join('|'));

test('expect: "- " lines form one list, other lines stay separate', () => {
  assert.deepStrictEqual(render('Lead:\r\n- a\n\n- b c\r- \nEnd'), ['div:Lead:', 'ul:a|b c', 'div:- ', 'div:End']);
  assert.deepStrictEqual(render('-5 °C\na - b'), ['div:-5 °C', 'div:a - b']);
  assert.deepStrictEqual(render(undefined), []);
});

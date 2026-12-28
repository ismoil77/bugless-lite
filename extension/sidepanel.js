'use strict';
// Finds a running bugless-lite server on 127.0.0.1 (the ports server.js picks from), shows its panel in a frame,
// and does for the panel what a web page cannot: take a screenshot of the tab and open pages in it.
const FIRST = 4747;
const LAST = 4747 + 99 + 20; // preferredPort() range plus its 20 retries
const frame = document.getElementById('frame');
const wait = document.getElementById('wait');
let current = null; // { port, name, startedAt }
let misses = 0; // probes in a row without an answer
const params = new URLSearchParams(location.search);
const TAB = Number(params.get('tab')) || null; // the tab this panel belongs to
let wantPort = Number(params.get('port')) || null; // known when opened from the launcher: no scanning needed

async function probe(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/run`, { signal: AbortSignal.timeout(800), cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.bugless === 'lite' ? { port, ...j } : null;
  } catch {
    return null;
  }
}
async function scan() {
  const ports = [];
  for (let p = FIRST; p <= LAST; p++) ports.push(p);
  return (await Promise.all(ports.map(probe))).filter(Boolean).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

function show(run) {
  misses = 0;
  current = run;
  watching = false; // the page asks again when it has loaded
  frame.src = `http://127.0.0.1:${run.port}/panel?host=ext`;
  frame.hidden = false;
  wait.hidden = true;
}
function showWait(title, text, closable) {
  document.getElementById('close').hidden = !closable;
  current = null;
  watching = false;
  frame.hidden = true;
  frame.removeAttribute('src');
  wait.hidden = false;
  if (title) document.getElementById('wait-title').textContent = title;
  if (text) document.getElementById('wait-text').textContent = text;
}

async function loop() {
  if (document.hidden) return setTimeout(loop, 2000); // nothing to do while the panel is not seen
  if (current) {
    // The server exits on Finish: then the panel says so and can be closed.
    const alive = await probe(current.port);
    misses = alive ? 0 : misses + 1;
    // One slow answer (a busy computer, a laptop waking up) is not the end: the frame would lose what is being typed.
    if ((alive && alive.name !== current.name) || misses >= 4) showWait('Проверка остановлена', 'Если итог ещё не отправлен, продолжите её в Claude Code: /bugless-lite resume.', true);
  } else if (wantPort) {
    const run = await probe(wantPort);
    if (run) show(run);
  } else {
    const runs = await scan();
    const pick = document.getElementById('pick');
    if (runs.length === 1) show(runs[0]);
    else if (runs.length > 1) {
      // Several runs at once (two projects): let the person choose, newest first.
      pick.replaceChildren(...runs.map((r) => Object.assign(document.createElement('button'), {
        textContent: `${r.title} (порт ${r.port})`,
        onclick: () => { pick.hidden = true; show(r); },
      })));
      pick.hidden = false;
      document.getElementById('wait-title').textContent = 'Несколько проверок';
      document.getElementById('wait-text').textContent = 'Выбери, какую открыть.';
    } else pick.hidden = true;
  }
  setTimeout(loop, current || wantPort ? 3000 : 5000);
}

document.getElementById('close').addEventListener('click', async () => {
  if (TAB) await chrome.runtime.sendMessage({ type: 'close-panel', tab: TAB }).catch(() => {});
  window.close();
});

async function activeTab() {
  if (TAB) return chrome.tabs.get(TAB);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Requests and the window size of this panel's tab, passed on to the page in the frame once it asks for them.
let watching = false;
let early = []; // what happened before the page asked
let size = null; // { width, height, set } last told to the page; set = chosen by the reviewer, not the window's own
function emit(event) {
  if (watching && current) return frame.contentWindow.postMessage({ bugless: 'event', ...event }, `http://127.0.0.1:${current.port}`);
  early = [...early, event].slice(-200);
}
let chosen = null; // { width, height, touch } while another size is shown
let room = ''; // the tab's own size the chosen one was fitted into
async function tellSize(again) {
  if (!watching || !TAB) return;
  try {
    const real = await realSize(TAB);
    // The window was resized, or Chrome's bar took some of its height: fit the chosen size again.
    if (chosen && room !== JSON.stringify(real)) {
      room = JSON.stringify(real);
      await askSize(TAB, { type: 'set', ...chosen }, sizeReset);
    }
    const next = chosen ? { width: chosen.width, height: chosen.height, set: true } : { ...real, set: false };
    if (!again && JSON.stringify(next) === JSON.stringify(size)) return;
    size = next;
    emit({ event: 'size', ...size });
  } catch {} // the tab is closing
}
const sizeReset = () => { chosen = null; tellSize(); };
if (TAB) {
  watchTab(TAB, emit);
  setInterval(() => { if (!document.hidden) tellSize(); }, 1000);
}

window.addEventListener('message', async (e) => {
  if (!current || e.source !== frame.contentWindow || e.origin !== `http://127.0.0.1:${current.port}`) return;
  const m = e.data || {};
  const reply = (extra) => frame.contentWindow.postMessage({ reply: m.id, ...extra }, e.origin);
  try {
    if (m.bugless === 'capture') {
      if (chosen) return reply({ dataUrl: (await askSize(TAB, { type: 'shot' }, sizeReset)).dataUrl }); // the chosen size only, without the empty space around
      const tab = await activeTab();
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      reply({ dataUrl });
    } else if (m.bugless === 'open') {
      if (!/^https?:\/\//i.test(m.url)) throw new Error('only http and https');
      const tab = await activeTab();
      await chrome.tabs.update(tab.id, { url: m.url });
      reply({});
    } else if (m.bugless === 'watch') {
      if (!TAB) throw new Error('no tab');
      reply({});
      watching = true;
      early.splice(0).forEach(emit);
      tellSize(true);
    } else if (m.bugless === 'resize') {
      if (!TAB) throw new Error('no tab');
      if (m.size) {
        const { width, height, touch } = m.size;
        await askSize(TAB, { type: 'set', width, height, touch: !!touch }, sizeReset);
        chosen = { width, height, touch: !!touch };
      } else {
        if (chosen) await askSize(TAB, { type: 'clear' }, sizeReset);
        chosen = null;
      }
      reply({});
      tellSize(true);
    } else if (m.bugless === 'finished') {
      if (chosen) askSize(TAB, { type: 'clear' }, sizeReset).catch(() => {});
      chosen = null;
      wantPort = null;
      setTimeout(() => showWait('Готово', 'Итог ушёл в Claude Code. Панель можно закрыть.', true), 1500);
    }
  } catch (err) {
    reply({ error: String(err && err.message || err) });
  }
});

loop();

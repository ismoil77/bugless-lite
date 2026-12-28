'use strict';
// What the reviewer would otherwise open DevTools for: the tab's requests with their time, how long a page loaded, and the window size.
// Works only while the side panel is open and only for its own tab. Request and answer bodies are never read.

// Values that look like secrets are cut out here, before the address goes anywhere (the run's results are read by Claude).
const SECRET = /token|key|secret|pass|pwd|code|session|sid|auth|sig|jwt|email|phone/i;
function shortUrl(url, initiator) {
  const u = new URL(url);
  const query = [...u.searchParams].map(([k, v]) => `${k}=${SECRET.test(k) || v.length > 40 ? '…' : v}`).join('&');
  const path = u.pathname.split('/').map((p) => (p.length > 60 ? p.slice(0, 12) + '…' : p)).join('/');
  const text = (initiator === u.origin ? '' : u.host) + path + (query ? '?' + query : '');
  return text.length > 200 ? text.slice(0, 199) + '…' : text;
}

const DEV_NOISE = /\/favicon\.ico$|hot-update|\/@vite\/|webpack-hmr|\/__webpack/;
// Always shown: pages and the app's own calls. Pictures, styles and scripts only when they fail.
const MAIN_TYPES = new Set(['main_frame', 'xmlhttprequest']);

function watchTab(tabId, emit) {
  const started = new Map(); // requestId -> time of the first event (redirects keep the id)
  let loading = 0;
  const filter = { urls: ['<all_urls>'], tabId };
  chrome.webRequest.onBeforeRequest.addListener((d) => {
    if (!started.has(d.requestId)) started.set(d.requestId, d.timeStamp);
    if (d.type === 'main_frame') loading = started.get(d.requestId);
  }, filter);
  const done = (d, extra) => {
    const at = started.get(d.requestId) ?? d.timeStamp;
    started.delete(d.requestId);
    if (DEV_NOISE.test(d.url)) return;
    // Cancelled by the page itself (a newer search, leaving the page) or by an ad blocker: not a fault of the app.
    const stopped = extra.error === 'net::ERR_ABORTED' || extra.error === 'net::ERR_BLOCKED_BY_CLIENT';
    const failed = !stopped && (!!extra.error || extra.status >= 400);
    if (!failed && !MAIN_TYPES.has(d.type)) return;
    emit({ event: 'request', at, method: d.method, url: shortUrl(d.url, d.initiator), ms: Math.round(d.timeStamp - at), page: d.type === 'main_frame', failed, stopped, ...extra });
  };
  chrome.webRequest.onCompleted.addListener((d) => done(d, { status: d.statusCode }), filter);
  chrome.webRequest.onErrorOccurred.addListener((d) => done(d, { error: d.error }), filter);
  // The tab stops spinning: everything the page asked for at first is there.
  chrome.tabs.onUpdated.addListener((id, info) => {
    if (id !== tabId || info.status !== 'complete' || !loading) return;
    emit({ event: 'load', at: loading, ms: Math.round(Date.now() - loading) });
    loading = 0;
  });
}

// --- window size: the service worker holds the emulation (background.js), so it ends when this panel is gone
let port = null, seq = 0;
const answers = new Map();
function resizePort(tabId, onReset) {
  if (port) return port;
  port = chrome.runtime.connect({ name: 'size:' + tabId });
  port.onMessage.addListener((m) => {
    if (m.reset) return onReset();
    const a = answers.get(m.id);
    answers.delete(m.id);
    if (a) m.error ? a.reject(new Error(m.error)) : a.resolve(m);
  });
  port.onDisconnect.addListener(() => {
    port = null;
    for (const a of answers.values()) a.reject(new Error('расширение перезапустилось'));
    answers.clear();
    onReset();
  });
  return port;
}
function askSize(tabId, msg, onReset) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    answers.set(id, { resolve, reject });
    resizePort(tabId, onReset).postMessage({ ...msg, id });
  });
}
async function realSize(tabId) {
  const [tab, zoom] = await Promise.all([chrome.tabs.get(tabId), chrome.tabs.getZoom(tabId)]);
  return { width: Math.round(tab.width / zoom), height: Math.round(tab.height / zoom) };
}

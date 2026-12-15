// A tiny sign-in app to try bugless on. Zero dependencies.
// Two bugs are planted on purpose; FIXED=1 serves the fixed version (used by `node demo/run.js again`).
const http = require('http');

const FIXED = process.env.FIXED === '1';
const PORT = Number(process.env.PORT) || 3000;
const USER = { email: 'test@example.com', password: 'secret', name: 'Test' };

const page = (title, body) => `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
body{font:16px/1.5 system-ui,sans-serif;background:#f4f4f5;margin:0;display:grid;place-items:center;min-height:100vh}
.card{background:#fff;border-radius:14px;padding:32px;width:min(360px,90vw);box-shadow:0 1px 3px #0001}
h1{margin:0 0 20px;font-size:22px}label{display:block;font-size:14px;margin:12px 0 4px}
input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d4d4d8;border-radius:8px;font:inherit}
.hint{color:#dc2626;font-size:13px;min-height:18px}button{margin-top:18px;width:100%;padding:11px;border:0;border-radius:8px;background:#18181b;color:#fff;font:inherit;cursor:pointer}
button:disabled{opacity:.5;cursor:wait}.err{background:#fef2f2;color:#b91c1c;padding:10px 12px;border-radius:8px;margin-top:14px;display:none}
header{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px}
</style><body><div class="card">${body}</div></body></html>`;

const loginPage = page('Вход', `<h1>Вход</h1>
<form id="f" novalidate>
<label for="email">Email</label><input id="email" type="email" autocomplete="username"><div class="hint" id="email-hint"></div>
<label for="password">Пароль</label><input id="password" type="password" autocomplete="current-password"><div class="hint" id="password-hint"></div>
<button id="go">Войти</button><div class="err" id="err"></div></form>
<script>
const FIXED = ${FIXED};
const f = document.getElementById('f'), go = document.getElementById('go'), err = document.getElementById('err');
f.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.style.display = 'none';
  const email = f.email.value.trim(), password = f.password.value;
  if (FIXED) { // bug 1 fix: check empty fields before sending
    document.getElementById('email-hint').textContent = email ? '' : 'Введите email';
    document.getElementById('password-hint').textContent = password ? '' : 'Введите пароль';
    if (!email || !password) return;
    go.disabled = true; // bug 2 fix: one request at a time
  }
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.ok) return location.href = '/dashboard';
    err.textContent = r.status === 401 ? 'Неверный email или пароль' : 'Ошибка сервера (' + r.status + ')';
    err.style.display = 'block';
  } finally { go.disabled = false; }
});
</script>`);

let signedIn = false;
let requests = 0;

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && (url === '/' || url === '/login')) return send(res, 200, loginPage);
  if (req.method === 'GET' && url === '/dashboard') {
    if (!signedIn) return res.writeHead(302, { location: '/login' }).end();
    return send(res, 200, page('Дашборд', `<header><h1>Дашборд</h1><span>👤 ${USER.name}</span></header><p>Вы вошли как ${USER.email}.</p><p style="color:#71717a;font-size:14px">Запросов на вход: ${requests}</p><form method="post" action="/logout"><button>Выйти</button></form>`));
  }
  if (req.method === 'POST' && url === '/logout') { signedIn = false; return res.writeHead(302, { location: '/login' }).end(); }
  if (req.method === 'POST' && url === '/api/login') {
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => setTimeout(() => { // a slow server makes the double-click bug visible
      requests++;
      const { email, password } = JSON.parse(body || '{}');
      if (!email || !password) return FIXED ? send(res, 422, '{"error":"empty"}') : send(res, 500, '{"error":"Cannot read properties of undefined"}');
      if (email !== USER.email || password !== USER.password) return send(res, 401, '{"error":"bad credentials"}');
      signedIn = true;
      send(res, 200, '{"ok":true}');
    }, 800));
    return;
  }
  send(res, 404, 'not found');
}).listen(PORT, '127.0.0.1', () => console.log(`demo app${FIXED ? ' (fixed)' : ''}: http://localhost:${PORT}/login`));

function send(res, code, body) {
  res.writeHead(code, { 'content-type': body.startsWith('{') ? 'application/json' : 'text/html; charset=utf-8' }).end(body);
}

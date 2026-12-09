// Single admin password.
// The customer pages (catalog, tracking), their APIs, uploaded files and the
// token-protected MCP endpoint stay public; everything else needs a login.
const crypto = require('crypto');

const fs = require('fs');
const path = require('path');

// The password is either ADMIN_PASSWORD or a salted scrypt hash in <storage>/admin-password.json,
// written by `node set-password.js <password>`. The file wins, so it can be rotated without a redeploy.
const PASSWORD_FILE = path.join(process.env.STORAGE_DIR || path.join(__dirname, 'data'), 'admin-password.json');
const COOKIE = 'tcb_session';
const SESSION_DAYS = 30;
// The MCP endpoint calls this server's own API over loopback; it sends this key.
const INTERNAL_KEY = crypto.randomBytes(32).toString('hex');

function credential() {
  try {
    const { salt, hash } = JSON.parse(fs.readFileSync(PASSWORD_FILE, 'utf8'));
    if (salt && hash) return { salt, hash };
  } catch {}
  const p = process.env.ADMIN_PASSWORD;
  return p ? { plain: p } : null;
}
const hashPassword = (password, salt) => crypto.scryptSync(String(password), salt, 32).toString('hex');
// Sessions are signed with a key derived from the credential, so changing the password logs everyone out.
const signKey = (c) => crypto.createHash('sha256').update('tcb-session:' + (c.hash || c.plain)).digest();

if (!credential()) console.warn('No admin password set (run: node set-password.js <password>): the admin pages are locked.');

const PUBLIC = [
  /^\/(track|catalog)(\.html)?\/?$/,
  /^\/api\/track\//,
  /^\/api\/catalog(\/order)?$/,
  /^\/uploads\//,
  /^\/css\//,
  /^\/logo(-mark)?\.png$/,
  /^\/favicon\.ico$/,
  /^\/mcp(\/|$)/,
  /^\/(login|logout|healthz)$/,
];

const sign = (c, v) => crypto.createHmac('sha256', signKey(c)).update(v).digest('base64url');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function passwordOk(c, p) {
  if (c.plain) return safeEqual(crypto.createHash('sha256').update(String(p)).digest(), crypto.createHash('sha256').update(c.plain).digest());
  return safeEqual(hashPassword(p, c.salt), c.hash);
}

function readCookie(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : '';
}
function loggedIn(req) {
  const c = credential();
  if (!c) return false;
  const [exp, sig] = readCookie(req).split('.');
  return !!exp && !!sig && Number(exp) > Date.now() && safeEqual(sig, sign(c, exp));
}
const isHttps = (req) => req.secure || req.get('x-forwarded-proto') === 'https';

// Slow down password guessing: 10 failed tries per address per 15 minutes.
const fails = new Map();
const blocked = (ip) => { const f = fails.get(ip); return f && f.until > Date.now() && f.n >= 10; };
const failed = (ip) => {
  const f = fails.get(ip);
  if (!f || f.until < Date.now()) fails.set(ip, { n: 1, until: Date.now() + 15 * 60e3 });
  else f.n++;
};

const page = (error) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in · The Christmas Baker</title><link rel="icon" href="/logo-mark.png"><link rel="stylesheet" href="/css/style.css">
<style>body{display:grid;place-items:center;min-height:100vh;margin:0}form{width:min(340px,90vw);display:grid;gap:12px;text-align:center}
form img{width:140px;margin:0 auto 8px}form input{width:100%;box-sizing:border-box}.err{color:#b3261e;margin:0}</style></head>
<body><form method="post" action="/login"><img src="/logo.png" alt="The Christmas Baker">
<input type="password" name="password" placeholder="Admin password" autocomplete="current-password" autofocus required>
${error ? `<p class="err">${error}</p>` : ''}<button class="btn primary" type="submit">Sign in</button></form></body></html>`;

function install(app, express) {
  app.set('trust proxy', 1); // one reverse proxy (Mangrove) in front

  app.get('/healthz', (req, res) => res.send('ok'));
  app.get('/login', (req, res) => (loggedIn(req) ? res.redirect('/') : res.send(page())));
  app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
    const ip = req.ip;
    if (blocked(ip)) return res.status(429).send(page('Too many tries. Wait 15 minutes and try again.'));
    const c = credential();
    if (!c) return res.status(503).send(page('No admin password is set on the server.'));
    if (!passwordOk(c, req.body && req.body.password)) { failed(ip); return res.status(401).send(page('Wrong password.')); }
    fails.delete(ip);
    const exp = String(Date.now() + SESSION_DAYS * 864e5);
    res.cookie(COOKIE, `${exp}.${sign(c, exp)}`, { httpOnly: true, sameSite: 'lax', secure: isHttps(req), maxAge: SESSION_DAYS * 864e5, path: '/' });
    res.redirect('/');
  });
  app.all('/logout', (req, res) => { res.clearCookie(COOKIE, { path: '/' }); res.redirect('/login'); });

  app.use((req, res, next) => {
    if (PUBLIC.some((r) => r.test(req.path))) return next();
    const internal = req.get('x-internal-key');
    if (internal && safeEqual(internal, INTERNAL_KEY)) return next();
    if (loggedIn(req)) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Sign in again' });
    res.redirect('/login');
  });
}

module.exports = { install, INTERNAL_KEY, PASSWORD_FILE, hashPassword };

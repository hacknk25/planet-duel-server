// Player accounts: "Continue with Google" and the online save.
// Nothing personal is kept: only the number Google gives this game for the player, never the Gmail address or real name.
// Trophies: the server counts them itself, one row for each player (leagues). The phone can read them but never set them.
// Settings on Render: DATABASE_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. Without them the duels still work and accounts stay closed.
//
// Signing in: the game asks for a ticket (begin) and opens Google in the phone's browser. Google sends the player back here, and
// the page hands a short code to the game. The game trades ticket + its own secret + code for a key (finish). A stranger's link
// is useless this way: the code only shows up on the phone where Google was used, and only works with the secret of the game that asked.
const crypto = require('crypto'), express = require('express');

const TICKET = 10 * 60000, DAYS = 180, MAX_TICKETS = 5000;
const secret = (n = 32) => crypto.randomBytes(n).toString('base64url'), sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', shortCode = () => Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');

const TABLES = [
  'CREATE TABLE IF NOT EXISTS accounts (id BIGSERIAL PRIMARY KEY, google TEXT UNIQUE NOT NULL, made TIMESTAMPTZ NOT NULL DEFAULT now())',
  'CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, account BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, used TIMESTAMPTZ NOT NULL DEFAULT now())',
  'CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account)',
  'CREATE TABLE IF NOT EXISTS saves (account BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, rev INTEGER NOT NULL, data TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())',
  'CREATE TABLE IF NOT EXISTS leagues (account BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, n INTEGER NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, at TIMESTAMPTZ NOT NULL DEFAULT now())',
];

const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Planet Duel</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a1428;color:#e8f0ff;font:17px/1.5 system-ui,sans-serif;text-align:center}main{max-width:340px;padding:24px}h1{color:#f3c764;font-size:26px;margin:0 0 10px}a{display:block;margin:22px 0;padding:15px;border-radius:14px;background:#f3c764;color:#2a1600;font-weight:700;text-decoration:none}b.c{display:block;font-size:30px;letter-spacing:.12em;color:#fff}small{color:#a9b8d6}</style><main><h1>${title}</h1>${body}</main></html>`;

// db: { query(text, values) => { rows } }, or null while accounts are closed. base() = this server's own address. google: where Google answers
// cup: the rules for trophies (Cup in rules/referee.js)
function Accounts({ db, id, key, base, cup: Cup, clock = Date.now, google = { ask: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' } }) {
  const r = express.Router(), open = !!(db && id && key), tickets = new Map(), states = new Map(), hits = new Map(); let ready = null;
  const q = async (text, values) => { ready ||= (async () => { for (const t of TABLES) await db.query(t); })().catch(e => { ready = null; throw e; }); await ready; return (await db.query(text, values)).rows; };
  const no = (res, code, error) => res.status(code).json({ error });

  r.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Max-Age': '86400' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    const t = clock(), h = hits.get(req.ip); if (!h || t - h.at > 60000) { if (hits.size > 20000) hits.clear(); hits.set(req.ip, { at: t, n: 1 }); } else if (++h.n > 90) return no(res, 429, 'Too many tries. Wait a minute.');
    if (!open) return no(res, 503, 'closed'); next();
  });
  r.use(express.json({ limit: '40kb' }));
  const drop = k => { const t = tickets.get(k); if (t) states.delete(t.state); tickets.delete(k); };
  const ticket = k => { const t = typeof k === 'string' ? tickets.get(k) : null; if (t && clock() - t.at > TICKET) { drop(k); return null; } return t; };

  // ---- signing in
  r.post('/auth/begin', (req, res) => {
    for (const [k, t] of tickets) { if (clock() - t.at <= TICKET && tickets.size < MAX_TICKETS) break; drop(k); }   // the oldest come first
    const k = secret(16), t = { at: clock(), secret: secret(), state: secret(), nonce: secret(16), tries: 0 }; tickets.set(k, t); states.set(t.state, k);
    res.json({ ticket: k, secret: t.secret, url: `${base()}/auth/google?t=${k}` });
  });
  r.get('/auth/google', (req, res) => {
    const t = ticket(req.query.t); if (!t || t.code) return res.status(400).send(page('This link is too old', '<p>Go back to the game and tap Continue with Google again.</p>'));
    res.redirect(google.ask + '?' + new URLSearchParams({ client_id: id, redirect_uri: base() + '/auth/google/done', response_type: 'code', scope: 'openid', state: t.state, nonce: t.nonce, prompt: 'select_account' }));
  });
  r.get('/auth/google/done', async (req, res) => {
    const k = states.get(req.query.state), t = ticket(k); if (!t) return res.status(400).send(page('This link is too old', '<p>Go back to the game and tap Continue with Google again.</p>'));
    states.delete(t.state); if (typeof req.query.code !== 'string') { drop(k); return res.send(page('Not signed in', '<p>You can go back to the game. You can sign in any time in Settings.</p>')); }
    try {
      const a = await fetch(google.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: req.query.code, client_id: id, client_secret: key, redirect_uri: base() + '/auth/google/done', grant_type: 'authorization_code' }), signal: AbortSignal.timeout(15000) });
      if (!a.ok) throw new Error('Google answered ' + a.status);
      // this answer comes straight from Google over a safe connection, so its contents can be read as they are
      const c = JSON.parse(Buffer.from((await a.json()).id_token.split('.')[1], 'base64url').toString());
      if (c.aud !== id || !['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) || c.exp * 1000 < Date.now() || c.nonce !== t.nonce || typeof c.sub !== 'string' || !c.sub) throw new Error('the answer from Google does not fit');
      t.google = c.sub; t.code = shortCode();
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").send(page('You are signed in', `<p>One more step: go back to the game.</p><a href="intent://auth?code=${t.code}#Intent;scheme=planetduel;package=com.planetduel.game;end">Return to Planet Duel</a><small>Nothing happens? Type this code in the game:</small><b class="c">${t.code}</b><p><small>Only type it in your own game. Never give it to anyone.</small></p>`));
    } catch (e) { drop(k); console.error('sign-in:', e.message); res.status(502).send(page('That did not work', '<p>Go back to the game and try again.</p>')); }
  });
  r.post('/auth/finish', async (req, res) => {
    const b = req.body || {}, t = ticket(b.ticket); if (!t || typeof b.secret !== 'string' || !same(b.secret, t.secret)) return no(res, 400, 'old');
    if (!t.code) return no(res, 409, 'waiting'); if (++t.tries > 6) { drop(b.ticket); return no(res, 400, 'old'); }
    if (typeof b.code !== 'string' || !same(b.code.toUpperCase().replace(/[^A-Z0-9]/g, ''), t.code)) return no(res, 400, 'code');
    const [a] = await q('INSERT INTO accounts (google) VALUES ($1) ON CONFLICT (google) DO UPDATE SET google = EXCLUDED.google RETURNING id', [t.google]), k = secret();
    await q('INSERT INTO sessions (key, account) VALUES ($1, $2)', [sha(k), a.id]); drop(b.ticket); q(`DELETE FROM sessions WHERE used < now() - interval '${DAYS} days'`).catch(() => {});
    res.json({ key: k, ...await load(a.id) });
  });

  // ---- the online save. rev counts up with every save, so two phones can never silently overwrite each other
  const load = async account => { const [s] = await q('SELECT rev, data FROM saves WHERE account = $1', [account]); return s ? { rev: s.rev, save: JSON.parse(s.data) } : { rev: 0, save: null }; };
  const who = async (req, res, next) => {
    const m = /^Bearer ([\w-]{20,100})$/.exec(req.get('Authorization') || ''), [s] = m ? await q(`UPDATE sessions SET used = now() WHERE key = $1 AND used > now() - interval '${DAYS} days' RETURNING account`, [sha(m[1])]) : [];
    if (!s) return no(res, 401, 'signed out'); req.account = s.account; req.key = sha(m[1]); next();
  };
  r.get('/me/save', who, async (req, res) => res.json(await load(req.account)));
  r.put('/me/save', who, async (req, res) => {
    const { rev, save } = req.body || {}; if (!Number.isInteger(rev) || rev < 0 || !save || typeof save !== 'object' || Array.isArray(save)) return no(res, 400, 'bad save'); const data = JSON.stringify(save);
    const [s] = rev ? await q('UPDATE saves SET rev = rev + 1, data = $3, at = now() WHERE account = $1 AND rev = $2 RETURNING rev', [req.account, rev, data]) : await q('INSERT INTO saves (account, rev, data) VALUES ($1, 1, $2) ON CONFLICT (account) DO NOTHING RETURNING rev', [req.account, data]);
    if (s) res.json({ rev: s.rev }); else res.status(409).json(await load(req.account));
  });
  r.post('/me/out', who, async (req, res) => { await q('DELETE FROM sessions WHERE key = $1', [req.key]); res.json({ ok: true }); });
  r.delete('/me', who, async (req, res) => { await q('DELETE FROM accounts WHERE id = $1', [req.account]); res.json({ ok: true }); });   // takes the save and every signed-in phone with it

  // ---- trophies, for the referee
  const row = async account => { const [s] = await q('SELECT data, rev FROM leagues WHERE account = $1', [account]); return s && { rev: s.rev, cup: Cup.clean(JSON.parse(s.data)) }; };
  r.league = {
    // the player behind a key: { id, cup }. Somebody new here brings at most a few trophies from before signing in
    async who(k, claim) {
      if (!open || typeof k !== 'string' || !/^[\w-]{20,100}$/.test(k)) return null; const [s] = await q(`SELECT account FROM sessions WHERE key = $1 AND used > now() - interval '${DAYS} days'`, [sha(k)]); if (!s) return null; let w = await row(s.account);
      if (!w) { const c = Cup.fresh(Math.min(Cup.SEED, Number.isInteger(claim) && claim > 0 ? claim : 0)); await q('INSERT INTO leagues (account, n, data) VALUES ($1, $2, $3) ON CONFLICT (account) DO NOTHING', [s.account, c.n, JSON.stringify(c)]); w = await row(s.account); }
      return { id: String(s.account), cup: Cup.roll(w.cup) };
    },
    // a duel is decided. Returns the new standing, with change = the trophies won or lost
    async over(account, won) {
      for (let k = 0; k < 5; k++) { const w = await row(account); if (!w) return null; const { change, ...c } = Cup.next(w.cup, won), [s] = await q('UPDATE leagues SET n = $3, data = $4, rev = rev + 1, at = now() WHERE account = $1 AND rev = $2 RETURNING rev', [account, w.rev, c.n, JSON.stringify(c)]); if (s) return { ...c, change }; }
      throw new Error('busy');
    },
  };

  r.use((e, req, res, next) => { if (e.status >= 400 && e.status < 500) return no(res, e.status, 'bad request'); console.error('accounts:', e.message); no(res, 500, 'busy'); });
  return r;
}

// the database at Neon
function connect(url) {
  if (!url) return null; const { Pool } = require('pg'), pool = new Pool({ connectionString: url, max: 4, idleTimeoutMillis: 20000, connectionTimeoutMillis: 15000 });
  pool.on('error', e => console.error('database:', e.message));   // a sleeping database closes its connections; the next question opens a new one
  return pool;
}
module.exports = { Accounts, connect };

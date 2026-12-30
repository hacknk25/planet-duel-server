// Planet Duel online server: private rooms, quick match, and the referee.
// The phones only send button presses. This server plays the real rules (the game's own files, in ./rules) and decides everything.
const fs = require('fs'), path = require('path'), http = require('http');
const express = require('express'), { Server } = require('socket.io'), { Accounts, connect } = require('./accounts');

const PORT = process.env.PORT || 3000;
const rule = f => fs.readFileSync(path.join(__dirname, 'rules', f), 'utf8');
const { TUNE, Referee, Cup } = new Function(['data.js', 'sim.js', 'bot.js', 'referee.js'].map(rule).join('\n') + '\nreturn { TUNE, Referee, Cup };')();

const clock = () => performance.now();

// ---- web server
const app = express();
app.disable('x-powered-by'); app.set('trust proxy', 1);   // Render stands in front of this server
app.get('/health', (q, r) => r.json({ ok: true, players: io.engine.clientsCount, rooms: rooms.size }));
const E = process.env, home = (E.PUBLIC_URL || E.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const accounts = Accounts({ db: connect(E.DATABASE_URL), id: E.GOOGLE_CLIENT_ID, key: E.GOOGLE_CLIENT_SECRET, base: () => home, cup: Cup });
app.use((q, r, next) => /^\/(auth|me)\//.test(q.path + '/') ? accounts(q, r, next) : next());
if (process.env.TEST_PAGE !== 'off') app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
// The phone app is not a web site, so its address reads "null" or "file://". Other web sites are not let in.
const known = o => !o || o === 'null' || o === 'file://' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
const same = q => { try { return new URL(q.headers.origin).host === q.headers.host; } catch { return false; } };
const io = new Server(server, {
  cors: { origin: (o, cb) => cb(null, known(o)) }, allowRequest: (q, cb) => cb(null, known(q.headers.origin) || same(q)),
  maxHttpBufferSize: 10000, pingInterval: 5000, pingTimeout: 8000,
});
io.use((s, next) => { const v = s.handshake.auth?.rules; next(v === undefined || v === TUNE.rules ? undefined : new Error('update')); });

// ---- players: the game's own referee looks after the rooms and the duels
// Trophies: s.data.who is the signed-in player behind a connection. It fills itself in a moment later, when the database has answered
const { league } = accounts, rank = E.DATABASE_URL ? {
  of: w => w.cup,
  over(w, won, tell, rival) { w.busy = (w.busy || Promise.resolve()).then(async () => { if (!w.id || rival && rival.id === w.id) return; const c = await league.over(w.id, won); if (c) { w.cup = c; tell({ ...c, on: 1 }); } }).catch(e => { console.error('trophies:', e.message); tell({ on: 0 }); }); },
} : null;
const referee = Referee({ clock, count: () => io.engine.clientsCount, rank }), rooms = referee.rooms;
io.on('connection', s => {
  const a = s.handshake.auth || {}, w = s.data.who = rank && typeof a.key === 'string' ? { id: null, cup: null } : null; referee.connect(s);
  if (w) w.busy = league.who(a.key, a.cup).then(p => { if (p) { Object.assign(w, p); s.emit('league', { ...w.cup, on: 1 }); } }).catch(e => console.error('trophies:', e.message));
});
server.listen(PORT, () => console.log('Planet Duel server is running on port ' + PORT));

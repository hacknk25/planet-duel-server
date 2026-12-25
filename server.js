// Planet Duel online server: private rooms, quick match, and the referee.
// The phones only send button presses. This server plays the real rules (the game's own files, in ./rules) and decides everything.
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const express = require('express'), { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const rule = f => fs.readFileSync(path.join(__dirname, 'rules', f), 'utf8');
const { Duel, TUNE, SKILLS, TPS } = new Function(rule('data.js') + '\n' + rule('sim.js') + '\nreturn { Duel, TUNE, SKILLS, TPS };')();

const LATE = Math.round(.4 * TPS);      // a press may reach us this late and still count at the moment it was made
const EARLY = Math.round(.06 * TPS);    // phone clocks are never perfect
const COUNTDOWN = 3600, AWAY = 10000;   // ms before the ball moves; ms a player may lose the connection
const MAX_ROOMS = 500, ROOM_LIFE = 15 * 60000;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const QUICK = { hearts: 3, parts: 2, cooldown: 10 };
const clock = () => performance.now();

// ---- web server
const app = express();
app.disable('x-powered-by');
app.get('/health', (q, r) => r.json({ ok: true, players: io.engine.clientsCount, rooms: rooms.size }));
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

// ---- never trust what a phone sends
const obj = x => x && typeof x === 'object' ? x : {};
const whole = (v, a, b, d) => Number.isFinite(+v) && v !== null && v !== '' ? Math.min(b, Math.max(a, Math.round(+v))) : d;
const cleanRules = c => { c = obj(c); return { hearts: whole(c.hearts, 3, 8, 3), parts: whole(c.parts, 0, 8, 0), cooldown: whole(c.cooldown, 4, 12, 12) }; };
const cleanMe = m => { m = obj(m); const word = (v, d) => /^[a-z]{1,12}$/.test(v) ? v : d;
  return { nick: (typeof m.nick === 'string' ? m.nick : '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 12) || 'Player', char: word(m.char, 'hero'), suit: whole(m.suit, 0, 99, 0), skill: Object.hasOwn(SKILLS, m.skill) ? m.skill : 'fire' }; };

// ---- rooms
const rooms = new Map(); let waiting = null;
function newCode() { for (;;) { const c = Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); if (!rooms.has(c)) return c; } }
function open(pub, cfg) { if (rooms.size >= MAX_ROOMS) return null; const r = { code: newCode(), pub, cfg, seats: [null, null], m: null, used: clock() }; rooms.set(r.code, r); return r; }
function sit(r, i, sock, me) { const seat = { token: crypto.randomUUID(), sock, me, ready: false, at: 0, gone: 0 }; r.seats[i] = seat; r.used = clock(); sock.data.room = r; sock.data.seat = seat; sock.emit('seat', { token: seat.token, code: r.code, you: i }); return seat; }
const send = (seat, ...m) => { if (seat && seat.sock) seat.sock.emit(...m); };
function tell(r) { r.seats.forEach((s, i) => send(s, 'room', { code: r.code, you: i, settings: r.cfg, seats: r.seats.map(q => q && { ...q.me, ready: q.ready }) })); }
function leave(sock) {
  if (waiting === sock) waiting = null;
  const { room: r, seat } = sock.data; sock.data.room = sock.data.seat = null; if (!r || r.seats.indexOf(seat) < 0) return;
  const i = r.seats.indexOf(seat), other = r.seats[1 - i], playing = !!r.m; r.seats[i] = null; r.m = null; seat.sock = null;
  if (other) other.ready = false; send(other, 'opponentLeft', { playing });
  if (r.pub || i === 0 || !other) close(r); else tell(r); // a private room stays open while its owner is there
}
function close(r) { rooms.delete(r.code); for (const s of r.seats) if (s && s.sock) s.sock.data.room = s.sock.data.seat = null; r.seats = [null, null]; r.m = null; }

// ---- the duel
function start(r) {
  const first = crypto.randomInt(2), planet = 1 + crypto.randomInt(10), at = clock() + COUNTDOWN, id = crypto.randomUUID().slice(0, 8);
  const duel = new Duel(r.seats.map(s => ({ ...r.cfg, name: s.me.nick, skill: s.me.skill })), { first }); duel.n = 0; duel.events = [];
  r.m = { id, duel, at, list: [], done: [], sent: 0 }; r.used = clock();
  r.seats.forEach((s, i) => { s.ready = false; s.at = 0; send(s, 'matchStart', { id, code: r.code, settings: r.cfg, you: i, first, planet, at }); });
}
const tickNow = m => Math.floor((clock() - m.at) * TPS / 1000);
// Play the duel up to the moment both phones have reported (or up to LATE ago, if one of them has gone quiet).
function settle(r) {
  const m = r.m; if (!m) return; const d = m.duel, n = tickNow(m), to = Math.min(n, Math.max(n - LATE, Math.min(r.seats[0].at, r.seats[1].at))); if (to <= d.n) return;
  const done = []; while (m.list.length && m.list[0].t < to) done.push(m.list.shift());
  d.runTo(to, [...done]); d.events = []; m.done.push(...done);
  if (!m.done.length && !d.over && to - m.sent < TPS / 20) return;
  report(r);
  if (d.over) { r.m = null; r.used = clock(); for (const s of r.seats) { s.ready = false; send(s, 'matchOver', { id: m.id, winner: d.over.winner }); } tell(r); r.seats.forEach(s => { if (!s.sock) drop(r, s); }); }
}
function report(r) { const m = r.m, d = m.duel; for (const s of r.seats) send(s, 'sync', { id: m.id, to: d.n, in: m.done, h: d.p.map(p => p.hearts), s: d.serial }); m.sent = d.n; m.done = []; }
function drop(r, seat) { leave({ data: { room: r, seat } }); }
const state = r => { report(r); return { id: r.m.id, duel: r.m.duel.save(), got: r.m.list }; };
setInterval(() => { const t = clock(); for (const r of [...rooms.values()]) {
  settle(r); for (const s of r.seats) if (s && !s.sock && t - s.gone > AWAY) { drop(r, s); break; }
  if (!r.m && t - r.used > ROOM_LIFE) { r.seats.forEach(s => send(s, 'roomClosed')); close(r); }
} }, 25);

// ---- players
io.on('connection', sock => {
  sock.data.room = sock.data.seat = null; let tokens = 90, last = clock(), acts = [], tries = [];
  // every message goes through here: a flood is cut off, and bad data can never stop the server
  const on = (name, f) => sock.on(name, (...a) => {
    const t = clock(); tokens = Math.min(90, tokens + (t - last) * .06); last = t; if (--tokens < 0) { sock.disconnect(true); return; }
    const cb = typeof a[a.length - 1] === 'function' ? a.pop() : () => {};
    try { f(a, cb); } catch (e) { console.error(name, e.message); cb({ ok: false, error: 'Something went wrong. Please try again.' }); }
  });
  on('ping', (a, cb) => cb({ t: clock(), players: io.engine.clientsCount }));
  on('createRoom', ([settings, me], cb) => { leave(sock); const r = open(false, cleanRules(settings)); if (!r) return cb({ ok: false, error: 'The server is full. Please try again soon.' }); sit(r, 0, sock, cleanMe(me)); cb({ ok: true, code: r.code }); tell(r); });
  on('joinRoom', ([code, me], cb) => {
    const t = clock(); tries = tries.filter(x => t - x < 60000); if (tries.length >= 15) return cb({ ok: false, error: 'Too many tries. Wait a minute.' }); tries.push(t);
    const r = rooms.get(String(code ?? '').trim().toUpperCase().slice(0, 9));
    if (!r || r.pub || !r.seats[0]) return cb({ ok: false, error: 'No room has that code.' });
    if (sock.data.room === r) return cb({ ok: false, error: 'You are already in this room.' });
    if (r.seats[1]) return cb({ ok: false, error: 'That room is full.' });
    leave(sock); r.seats[0].ready = false; sit(r, 1, sock, cleanMe(me)); cb({ ok: true, code: r.code }); tell(r);
  });
  on('findPublicMatch', ([me], cb) => {
    leave(sock); sock.data.me = cleanMe(me); const mate = waiting; if (!mate || !mate.connected) { waiting = sock; return cb({ ok: true, matched: false }); }
    waiting = null; const r = open(true, { ...QUICK }); if (!r) { waiting = mate; return cb({ ok: false, error: 'The server is full. Please try again soon.' }); }
    sit(r, 0, mate, mate.data.me); sit(r, 1, sock, sock.data.me); cb({ ok: true, matched: true, code: r.code }); for (const s of r.seats) send(s, 'matched', { code: r.code }); tell(r);
  });
  on('leaveRoom', (a, cb) => { leave(sock); cb({ ok: true }); });
  on('setRules', ([settings]) => { const { room: r, seat } = sock.data; if (!r || r.m || r.pub || r.seats[0] !== seat) return; r.cfg = cleanRules(settings); r.seats.forEach(s => s && (s.ready = false)); tell(r); });
  on('setReady', ([v]) => { const { room: r, seat } = sock.data; if (!r || r.m || seat.ready === !!v) return; seat.ready = !!v; tell(r); if (r.seats.every(s => s && s.ready && s.sock)) start(r); });
  on('at', ([t]) => { const { room: r, seat } = sock.data; if (!r || !r.m || !Number.isInteger(t)) return; seat.at = Math.max(seat.at, Math.min(t, tickNow(r.m) + EARLY)); settle(r); });
  on('action', ([q], cb) => {
    q = obj(q); const { room: r, seat } = sock.data, no = why => cb({ ok: false, error: why }), t = clock(); if (!r || !r.m) return no('No duel is running.');
    if (!['hit', 'crouch', 'skill'].includes(q.type)) return no('Unknown button.'); const m = r.m, now = tickNow(m); if (now < 0) return no('Not started.');
    acts = acts.filter(x => t - x < 1000); if (acts.length >= 20) return no('Too fast.'); acts.push(t);
    const i = r.seats.indexOf(seat), at = Math.max(m.duel.n, seat.at, Math.min(Number.isInteger(q.tick) ? q.tick : now, now + EARLY)), p = { i, k: q.type, t: at, n: whole(q.n, 0, 1e9, 0) };
    m.list.push(p); m.list.sort(Duel.order); seat.at = at; cb({ ok: true, tick: at });
    send(r.seats[1 - i], 'opponentAction', { id: m.id, type: p.k, tick: at, n: p.n, serverTime: t }); settle(r);
  });
  // a phone that lost its connection for a moment takes its seat again
  on('resume', ([token], cb) => {
    for (const r of rooms.values()) for (const s of r.seats) if (s && typeof token === 'string' && s.token === token) {
      if (s.sock && s.sock !== sock) { s.sock.data.room = s.sock.data.seat = null; s.sock.disconnect(true); } leave(sock); s.sock = sock; s.gone = 0; sock.data.room = r; sock.data.seat = s; cb({ ok: true, state: r.m ? state(r) : null }); tell(r); return;
    }
    cb({ ok: false });
  });
  on('state', (a, cb) => { const r = sock.data.room; cb({ ok: !!(r && r.m), state: r && r.m ? state(r) : null }); });
  sock.on('disconnect', why => { const { room: r, seat } = sock.data; if (waiting === sock) waiting = null; if (!r) return; if (why === 'client namespace disconnect') leave(sock); else { seat.sock = null; seat.gone = clock(); seat.ready = false; if (!r.m) tell(r); } });
});
server.listen(PORT, () => console.log('Planet Duel server is running on port ' + PORT));

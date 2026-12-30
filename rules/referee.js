// The referee: rooms, quick match, and the duel itself, played with the real rules. Players only send button presses.
// The online server runs it (server/server.js), and so does the phone that hosts a Same Wi-Fi game (lan.js).
// clock() = milliseconds, count() = how many players are connected. connect(sock) adds a player.
// rank (only on the online server) keeps the trophies of signed-in players: of(who) = their league, over(who, won, tell) = a quick match is decided.

// ---- trophies and leagues. Quick match only. The server counts for signed-in players; for a guest the phone counts by itself
const LEAGUES = [{ name: 'Bronze', at: 0, coins: 100, gems: 0, c: '#d98a4e' }, { name: 'Silver', at: 150, coins: 200, gems: 2, c: '#cfdcf0' }, { name: 'Gold', at: 350, coins: 300, gems: 4, c: '#ffc93c' }, { name: 'Crystal', at: 600, coins: 400, gems: 7, c: '#6fe6ff' }, { name: 'Storm', at: 900, coins: 500, gems: 10, c: '#c08bff' }, { name: 'Planet Master', at: 1300, coins: 800, gems: 15, c: '#ff6a5a' }];
// a player's standing: n trophies, peak = the most this month, streak = wins in a row (below 0: losses in a row), last = how the month before ended
const Cup = {
  SEED: 400, // the most trophies a guest can bring along when signing in
  month: (t = Date.now()) => new Date(t).toISOString().slice(0, 7), rank: n => LEAGUES.findLastIndex(l => n >= l.at),
  fresh(n = 0, t) { return { n, peak: n, month: this.month(t), streak: 0, last: null }; },
  clean(c, t) { const n = (v, a, b) => Number.isInteger(v) ? Math.min(b, Math.max(a, v)) : 0, m = v => /^\d{4}-\d\d$/.test(v) ? v : null; if (!c || typeof c !== 'object' || !m(c.month)) return this.fresh(0, t); return { n: n(c.n, 0, 99999), peak: Math.max(n(c.n, 0, 99999), n(c.peak, 0, 99999)), month: c.month, streak: n(c.streak, -99, 9999), last: m(c.last?.month) ? { month: c.last.month, peak: n(c.last.peak, 0, 99999) } : null }; },
  // a new month: everything above Silver's first step shrinks a little
  roll(c, t) { const m = this.month(t); if (m <= c.month) return c; const s = LEAGUES[1].at, n = c.n <= s ? c.n : s + Math.floor((c.n - s) * .6); return { n, peak: n, month: m, streak: c.streak, last: { month: c.month, peak: c.peak } }; },
  step: (run, won) => won ? Math.max(1, run + 1) : Math.min(-1, run - 1),
  next(c, won, t) { c = this.roll(c, t); const streak = this.step(c.streak, won), add = won ? 20 + 2 * Math.min(5, streak - 1) : c.n < LEAGUES[1].at ? -6 : c.n < LEAGUES[3].at ? -12 : -16, n = Math.max(0, c.n + add); return { ...c, n, peak: Math.max(c.peak, n), streak, change: n - c.n }; },
};

// ---- computer players for quick match, when nobody else is there: a name, a look and faces like any player's.
// Each win in a row makes the next one stronger; after a lost duel it starts again from an easier one.
const Stand = {
  WAIT: 15000,
  NAMES: 'Arjun Rohan Kabir Meera Anaya Dev Ishaan Riya Leo Mia Noah Luna Kai Zoe Max Nina Omar Yuki Diego Sofia Ravi Tara Aman Neel Zara Milo Ivy Finn Aria Hugo Blaze Shadow Nova Pixel Storm Viper Falcon Comet Ghost Ninja Rocket Turbo Frost Panda Tiger Echo Orbit Raven Bolt Koda'.split(' '),
  LOOKS: [['hero', 0], ['hero', 26], ['hero', 44], ['hero', 50], ['rival', 0], ['aria', 0], ['aria', 0], ['queen', 0], ['zaki', 0], ['kitty', 0], ['hero', 9], ['hero', 10], ['hero', 11], ['hero', 12], ['hero', 13], ['princess', 0], ['crimson', 0], ['rabbit', 0], ['queencasual', 0], ['queenscythe', 0], ['zakihood', 0], ['zakicasual', 0], ['kittygothic', 0], ['kittycoffee', 0]], // from the twelfth on: outfits that must be earned or bought
  // 0 = first robot of the story, 1 = Lord Noctis; it may go a little beyond him
  level: (run, league) => Math.min(1.4, Math.max(.05, .16 + .06 * league + (run > 0 ? .1 * run : .06 * Math.max(-3, run)))),
  me(n, run, league, not) { // n(k) = a random whole number below k
    const pick = a => a[n(a.length)]; let nick; do { const w = pick(this.NAMES), d = 1 + n(98); nick = [w, w, w.toLowerCase(), w + d, w.toLowerCase() + d, w + '_' + d, 'x' + w + 'x', w + 'OP', w + 'GG'][n(9)].slice(0, 12); } while (nick === not);
    const [c, suit] = this.LOOKS[n(run + league * 2 > 2 ? this.LOOKS.length : 13)], sparks = c.length < 11 && n(3) === 0 ? '_' + (n(6) * 6 + n(6)).toString(36) : '';
    return { nick, char: (sparks === '_0' ? '' : sparks) + c, suit, skill: pick(Object.keys(SKILLS)), title: n(2) ? 0 : 1 + n(Math.min(19, 5 + league * 3)), lv: n(3 + league * 2), cup: Math.max(0, Math.min(LEAGUES.length - 1, league + pick([0, 0, 0, 1, -1]))) };
  },
};

function Referee({ clock, count, rank }) {
  const LATE = Math.round(.4 * TPS);      // a press may reach us this late and still count at the moment it was made
  const EARLY = Math.round(.06 * TPS);    // phone clocks are never perfect
  const COUNTDOWN = 3600, AWAY = 10000;   // ms before the ball moves; ms a player may lose the connection
  const MAX_ROOMS = 500, ROOM_LIFE = 15 * 60000;
  const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const QUICK = { hearts: 3, parts: 2, cooldown: 10 };
  const pickOne = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; }, secret = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');

  // ---- never trust what a phone sends
  const obj = x => x && typeof x === 'object' ? x : {};
  const whole = (v, a, b, d) => Number.isFinite(+v) && v !== null && v !== '' ? Math.min(b, Math.max(a, Math.round(+v))) : d;
  const cleanRules = c => { c = obj(c); return { hearts: whole(c.hearts, 3, 8, 3), parts: whole(c.parts, 0, 8, 0), cooldown: whole(c.cooldown, 4, 12, 12) }; };
  const cleanMe = m => { m = obj(m); const word = (v, d) => /^[a-z0-9_]{1,12}$/.test(v) ? v : d;
    return { nick: (typeof m.nick === 'string' ? m.nick : '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 12) || 'Player', char: word(m.char, 'hero'), suit: whole(m.suit, 0, 99, 0), skill: Object.prototype.hasOwnProperty.call(SKILLS, m.skill) ? m.skill : 'fire', title: whole(m.title, 0, 99, 0), lv: whole(m.lv, 0, 10, 0), cup: whole(m.cup, 0, LEAGUES.length - 1, 0) }; };

  // ---- rooms
  const rooms = new Map(); let waiting = null;
  function newCode() { for (;;) { const c = Array.from({ length: 5 }, () => LETTERS[pickOne(LETTERS.length)]).join(''); if (!rooms.has(c)) return c; } }
  function open(pub, cfg) { if (rooms.size >= MAX_ROOMS) return null; const r = { code: newCode(), pub, cfg, seats: [null, null], m: null, used: clock() }; rooms.set(r.code, r); return r; }
  function sit(r, i, sock, me) { const seat = { token: secret(), sock, me, ready: false, at: 0, gone: 0, who: sock.data.who || null, run: standing(sock).streak }; r.seats[i] = seat; r.used = clock(); sock.data.room = r; sock.data.seat = seat; sock.emit('seat', { token: seat.token, code: r.code, you: i }); return seat; }
  const send = (seat, ...m) => { if (seat && seat.sock) seat.sock.emit(...m); };
  function tell(r) { r.seats.forEach((s, i) => send(s, 'room', { code: r.code, you: i, settings: r.cfg, seats: r.seats.map(q => q && { ...q.me, ready: q.ready }) })); }
  const standing = s => rank && s.data.who && rank.of(s.data.who) || { streak: s.data.run || 0, n: LEAGUES[s.data.me?.cup || 0].at };
  // a quick match is decided: trophies for signed-in players
  function result(r, win) { if (!r.pub) return; r.seats.forEach((s, i) => { if (!s || s.bot) return; const k = s.sock, o = r.seats[1 - i]; s.run = Cup.step(s.run, i === win); if (rank && s.who && s.who !== o?.who) rank.over(s.who, i === win, m => k?.emit('league', m), o?.who); }); }
  function leave(sock) {
    if (waiting === sock) waiting = null;
    const { room: r, seat } = sock.data; sock.data.room = sock.data.seat = null; if (!r || r.seats.indexOf(seat) < 0) return;
    const i = r.seats.indexOf(seat), other = r.seats[1 - i], playing = !!r.m; if (playing) result(r, 1 - i); r.seats[i] = null; r.m = null; seat.sock = null;
    if (other) other.ready = false; send(other, 'opponentLeft', { playing });
    if (r.pub || i === 0 || !other) close(r); else tell(r); // a private room stays open while its owner is there
  }
  function close(r) { rooms.delete(r.code); for (const s of r.seats) if (s && s.sock) s.sock.data.room = s.sock.data.seat = null; r.seats = [null, null]; r.m = null; }

  // ---- the duel
  function start(r) {
    const first = pickOne(2), planet = 1 + pickOne(10), at = clock() + COUNTDOWN, id = secret().slice(0, 8);
    const duel = new Duel(r.seats.map(s => ({ ...r.cfg, name: s.me.nick, skill: s.me.skill })), { first }); duel.n = 0; duel.events = [];
    r.m = { id, duel, at, list: [], done: [], sent: 0 }; r.used = clock(); const b = r.seats[1].bot; if (b) hand(r, b);
    r.seats.forEach((s, i) => { s.ready = false; s.at = s.bot ? Infinity : 0; send(s, 'matchStart', { id, code: r.code, settings: r.cfg, you: i, first, planet, at }); });
  }
  const tickNow = m => Math.floor((clock() - m.at) * TPS / 1000);
  // Play the duel up to the moment both phones have reported (or up to LATE ago, if one of them has gone quiet).
  function settle(r) {
    const m = r.m; if (!m) return; const d = m.duel, n = tickNow(m), to = Math.min(n, Math.max(n - LATE, Math.min(r.seats[0].at, r.seats[1].at))); if (to <= d.n) return;
    const done = []; while (m.list.length && m.list[0].t < to) done.push(m.list.shift());
    if (m.bot) play(m, to, done); else { d.runTo(to, [...done]); m.done.push(...done); } d.events = [];
    if (!m.done.length && !d.over && to - m.sent < TPS / 20) return;
    report(r);
    if (d.over) { result(r, d.over.winner); r.m = null; r.used = clock(); if (r.seats[1].bot) after(r, d.over.winner); for (const s of r.seats) { s.ready = false; send(s, 'matchOver', { id: m.id, winner: d.over.winner }); } tell(r); r.seats.forEach(s => { if (!s.sock) drop(r, s); }); }
  }
  function report(r) { const m = r.m, d = m.duel; for (const s of r.seats) send(s, 'sync', { id: m.id, to: d.n, in: m.done, h: d.p.map(p => p.hearts), s: d.serial }); m.sent = d.n; m.done = []; }

  // ---- the computer player sits in seat 1
  function stand(sock) {
    const r = open(true, { ...QUICK }), t = clock(); if (!r) { sock.data.since = t; return; } waiting = null; const c = standing(sock), league = Cup.rank(c.n); sit(r, 0, sock, sock.data.me);
    const s = sit(r, 1, { connected: true, data: {}, emit() {} }, Stand.me(pickOne, c.streak, league, sock.data.me.nick)); s.bot = { league, ready: t + 1200 + pickOne(2600), go: 0, say: [], said: -1e9, n: 0 }; if (pickOne(4) === 0) face(s.bot, [12, 18, 24], 1500);
    send(r.seats[0], 'matched', { code: r.code }); tell(r);
  }
  // its hands: every press is dated like a phone's, so the rival's phone replays exactly the same duel
  function hand(r, b) { const d = r.m.duel, out = [], v = Object.create(d); for (const [f, k] of [['pressHit', 'hit'], ['pressCrouch', 'crouch'], ['pressSkill', 'skill']]) v[f] = () => { out.push({ i: 1, k, t: d.n, n: ++b.n }); return true; }; r.m.bot = new Bot(v, 1, Stand.level(r.seats[0].run, b.league)); r.m.out = out; r.m.face = b; }
  function play(m, to, list) {
    const d = m.duel, h = d.p.map(p => p.hearts); while (d.n < to && !d.over) { m.bot.update(); const end = Math.min(to, d.n + 4), now = [...m.out.splice(0)]; while (list.length && list[0].t < end) now.push(list.shift()); now.sort(Duel.order); m.done.push(...now); d.runTo(end, [...now]); } m.done.push(...list); if (d.over) d.n = Math.max(d.n, to);
    if (!d.over) { if (d.p[0].hearts < h[0] && pickOne(6) === 0) face(m.face, [0, 0, 3, 8, 9], 500); if (d.p[1].hearts < h[1] && pickOne(6) === 0) face(m.face, [1, 2, 10, 6], 500); }
  }
  function face(b, list, ms) { const t = clock() + ms + pickOne(1200); if (t > b.said + 6000) { b.said = t; b.say.push({ t, n: list[pickOne(list.length)] }); } }
  // after a duel most of them want a rematch, some have had enough
  function after(r, win) { const b = r.seats[1].bot, t = clock(), more = pickOne(5) > 0; b.ready = more ? t + 2500 + pickOne(3500) : 0; b.go = more ? t + 45000 : t + 4000 + pickOne(4000); if (pickOne(2)) face(b, win === 1 ? [0, 3, 3, 4] : [3, 3, 2, 1], 2300); }
  function botBeat(r, t) {
    const s = r.seats[1], b = s?.bot; if (!b) return; while (b.say.length && t >= b.say[0].t) send(r.seats[0], 'emote', { n: b.say.shift().n }); if (r.m) return;
    if (b.go && t > b.go) { drop(r, s); return; } if (b.ready && t > b.ready) { b.ready = 0; s.ready = true; tell(r); go(r); }
  }
  const go = r => { if (r.seats.every(s => s && s.ready && s.sock)) start(r); };
  function drop(r, seat) { leave({ data: { room: r, seat } }); }
  const state = r => { report(r); return { id: r.m.id, duel: r.m.duel.save(), got: r.m.list }; };
  const beat = setInterval(() => { const t = clock(); if (waiting && t - waiting.data.since > waiting.data.wait) stand(waiting); for (const r of [...rooms.values()]) {
    settle(r); botBeat(r, t); for (const s of r.seats) if (s && !s.sock && t - s.gone > AWAY) { drop(r, s); break; }
    if (!r.m && t - r.used > ROOM_LIFE) { r.seats.forEach(s => send(s, 'roomClosed')); close(r); }
  } }, 25);

  // ---- players
  function connect(sock) {
    sock.data.room = sock.data.seat = null; let tokens = 90, last = clock(), acts = [], tries = [];
    // every message goes through here: a flood is cut off, and bad data can never stop the server
    const on = (name, f) => sock.on(name, (...a) => {
      const t = clock(); tokens = Math.min(90, tokens + (t - last) * .06); last = t; if (--tokens < 0) { sock.disconnect(true); return; }
      const cb = typeof a[a.length - 1] === 'function' ? a.pop() : () => {};
      try { f(a, cb); } catch (e) { console.error(name, e.message); cb({ ok: false, error: 'Something went wrong. Please try again.' }); }
    });
    on('ping', (a, cb) => cb({ t: clock(), players: count(), emotes: 1, league: rank ? 1 : 0 }));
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
      leave(sock); sock.data.me = cleanMe(me); sock.data.run = whole(obj(me).run, -9, 99, 0); sock.data.since = clock(); sock.data.wait = whole(obj(me).wait, 0, Stand.WAIT, Stand.WAIT); const mate = waiting; if (!mate || !mate.connected) { waiting = sock; return cb({ ok: true, matched: false, soon: 1 }); }
      waiting = null; const r = open(true, { ...QUICK }); if (!r) { waiting = mate; return cb({ ok: false, error: 'The server is full. Please try again soon.' }); }
      sit(r, 0, mate, mate.data.me); sit(r, 1, sock, sock.data.me); cb({ ok: true, matched: true, code: r.code }); for (const s of r.seats) send(s, 'matched', { code: r.code }); tell(r);
    });
    on('leaveRoom', (a, cb) => { leave(sock); cb({ ok: true }); });
    on('setRules', ([settings]) => { const { room: r, seat } = sock.data; if (!r || r.m || r.pub || r.seats[0] !== seat) return; r.cfg = cleanRules(settings); r.seats.forEach(s => s && (s.ready = false)); tell(r); });
    on('setReady', ([v]) => { const { room: r, seat } = sock.data; if (!r || r.m || seat.ready === !!v) return; seat.ready = !!v; tell(r); if (seat.ready && r.seats[1]?.bot) r.seats[1].bot.go = 0; go(r); });
    on('at', ([t]) => { const { room: r, seat } = sock.data; if (!r || !r.m || !Number.isInteger(t)) return; seat.at = Math.max(seat.at, Math.min(t, tickNow(r.m) + EARLY)); settle(r); });
    on('action', ([q], cb) => {
      q = obj(q); const { room: r, seat } = sock.data, no = why => cb({ ok: false, error: why }), t = clock(); if (!r || !r.m) return no('No duel is running.');
      if (!['hit', 'crouch', 'skill'].includes(q.type)) return no('Unknown button.'); const m = r.m, now = tickNow(m); if (now < 0) return no('Not started.');
      acts = acts.filter(x => t - x < 1000); if (acts.length >= 20) return no('Too fast.'); acts.push(t);
      const i = r.seats.indexOf(seat), at = Math.max(m.duel.n, seat.at, Math.min(Number.isInteger(q.tick) ? q.tick : now, now + EARLY)), p = { i, k: q.type, t: at, n: whole(q.n, 0, 1e9, 0) };
      m.list.push(p); m.list.sort(Duel.order); seat.at = at; cb({ ok: true, tick: at });
      send(r.seats[1 - i], 'opponentAction', { id: m.id, type: p.k, tick: at, n: p.n, serverTime: t }); settle(r);
    });
    // a face for the rival, in a duel or after it. Only its number is passed on, and not too often
    on('emote', ([n]) => { const { room: r, seat } = sock.data, t = clock(); if (!r || !Number.isInteger(n) || n < 0 || n > 99 || t < (seat.emo || -1e9) + 2000) return; seat.emo = t; const o = r.seats[1 - r.seats.indexOf(seat)]; if (o?.bot) { if (pickOne(2)) face(o.bot, n % 6 === 0 && n > 11 ? [12, 18, 24] : [0, 1, 3, 3, 9, 11], 900); } else send(o, 'emote', { n }); });
    // a phone that lost its connection for a moment takes its seat again
    on('resume', ([token], cb) => {
      for (const r of rooms.values()) for (const s of r.seats) if (s && typeof token === 'string' && s.token === token) {
        if (s.sock && s.sock !== sock) { s.sock.data.room = s.sock.data.seat = null; s.sock.disconnect(true); } leave(sock); s.sock = sock; s.gone = 0; sock.data.room = r; sock.data.seat = s; cb({ ok: true, state: r.m ? state(r) : null }); tell(r); return;
      }
      cb({ ok: false });
    });
    on('state', (a, cb) => { const r = sock.data.room; cb({ ok: !!(r && r.m), state: r && r.m ? state(r) : null }); });
    sock.on('disconnect', why => { const { room: r, seat } = sock.data; if (waiting === sock) waiting = null; if (!r) return; if (why === 'client namespace disconnect') leave(sock); else { seat.sock = null; seat.gone = clock(); seat.ready = false; if (!r.m) tell(r); } });
  }

  return { connect, rooms, stop() { clearInterval(beat); } };
}
if (typeof module !== 'undefined') module.exports = { Referee, LEAGUES, Cup, Stand };

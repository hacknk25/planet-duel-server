// The duel itself: pure rules, no drawing. Angles are in laps: 0 = top of the planet, 0.5 = bottom, clockwise positive.
const TPS = 240; // ticks per second online
const mod1 = x => ((x % 1) + 1) % 1;

class Duel {
  constructor(players, opt = {}) {
    this.t = 0; this.events = []; this.serial = 0; this.rally = 0; this.point = 0; this.best = 0;
    this.rng = opt.rng || Math.random; this.grace = opt.grace || 0; this.over = null;
    this.p = players.map((q, i) => ({
      i, pos: i ? .5 : 0, name: q.name, hearts: q.hearts, maxHearts: q.hearts, parts: q.parts || 0, skill: q.skill || null,
      cooldown: q.cooldown || 12, cd: 0, charges: TUNE.maxCharges, boss: q.boss || null, bossCd: 5, remote: !!q.remote, unsure: false,
      busy: 0, crouch: -1, crouchAt: -9, swingAt: -9, buffer: false, whiff: null, free: 0, lock: 0,
      shield: -1, perfect: -1, flash: false, chain: [], hitDir: 1, hurtAt: -9,
      stats: { hits: 0, perfects: 0, passes: 0, skills: 0 },
    }));
    this.zones = []; this.sand = null; this.ghost = -1; this.timers = [];
    this.hold(opt.first ?? 0);
  }
  emit(type, d = {}) { this.events.push({ type, t: this.t, ...d }); }
  window(i) { return TUNE.hitWindow + (swingTime(0) - swingTime(this.p[i].parts)) * .25; } // faster swings are a little kinder
  late(i) { return this.window(i) + this.grace; }

  hold(i) {
    this.ball = { state: 'held', holder: i, th: this.p[i].pos, dir: 1, lap: TUNE.baseLap, mods: [], fire: -1, ignite: null, root: 0, target: null, pending: null, since: this.t };
    this.zones = []; this.sand = null; this.ghost = -1; this.timers = []; this.rally = 0;
    for (const p of this.p) { p.buffer = false; p.whiff = null; p.free = 0; p.flash = false; p.chain = []; p.lock = 0; p.busy = 0; p.crouch = -1; p.next = null; }
    this.emit('hold', { i });
  }
  launch(i, dir) {
    const b = this.ball; if (b.state !== 'held' || b.holder !== i) return false;
    b.state = 'live'; b.dir = dir || (this.point % 2 ? -1 : 1); b.th = this.p[i].pos; b.target = 1 - i; b.lap = TUNE.baseLap; this.serial++;
    this.swing(i); this.emit('launch', { i, dir: b.dir }); return true;
  }

  // ---- ball motion
  speed(th = this.ball.th) {
    let v = 1 / this.ball.lap; for (const m of this.ball.mods) v *= m.k;
    for (const z of this.zones) if (this.t < z.until && Math.abs(mod1(th - z.c + .5) - .5) < z.half) v *= z.k;
    return v;
  }
  dist(i) { return mod1((this.p[i].pos - this.ball.th) * this.ball.dir); }
  timeTo(i) {
    const b = this.ball, d = this.dist(i), n = 24; let s = Math.max(0, b.root - this.t);
    if (!this.zones.length) return s + d / this.speed();
    for (let k = 0; k < n; k++) s += d / n / this.speed(b.th + b.dir * d * (k + .5) / n);
    return s;
  }
  step(dt) {
    const end = this.t + dt;
    while (this.t < end - 1e-9 && !this.over) this.tick(Math.min(1 / 240, end - this.t));
    if (this.over) this.t = end;
  }
  tick(h) {
    this.t += h; const b = this.ball, t = this.t;
    for (const p of this.p) if (p.cd > 0) p.cd = Math.max(0, p.cd - h);
    for (let k = 0; k < this.timers.length; k++) if (t >= this.timers[k].t) { const f = this.timers.splice(k--, 1)[0]; f.f(); if (this.ball !== b) return; }
    if (b.state === 'dead') { if (t >= b.until) { this.point++; this.hold(b.next); } return; }
    if (b.state === 'held') { if (!this.p[b.holder].remote && !this.p[b.holder].unsure && t - b.since > TUNE.autoServe) this.launch(b.holder); return; }
    this.zones = this.zones.filter(z => t < z.until);
    if (b.ignite && t >= b.ignite.t) {
      const v = 1 - b.ignite.owner;
      if (b.fire < 0 && !b.pending && !this.p[v].buffer && !(b.target === v && this.timeTo(v) < TUNE.fireMinWarning)) {
        b.fire = b.ignite.owner; b.ignite = null; this.p[v].free = 1; this.serial++; this.emit('ignite', { i: b.fire });
      }
    }
    if (b.pending) {
      const { i, at } = b.pending, p = this.p[i];
      if (p.remote || p.unsure) { /* the other device decides */ }
      else if (t - at > this.late(i)) { this.miss(i, p.whiff || 'late'); return; }
    }
    if (t < b.root) return;
    if (b.pending && (this.p[b.pending.i].remote || this.p[b.pending.i].unsure) && t - b.pending.at > .3 * b.lap) return; // waiting for the other device
    const before = b.target === null ? 1 : this.dist(b.target), v = this.speed() * h;
    for (const z of this.zones) if (z.exit) { const d = Math.abs(mod1(b.th - z.c + .5) - .5) < z.half; if (z.was && !d) { b.mods.push({ k: z.exit, left: .5 }); z.until = 0; this.emit('snap', {}); } z.was = d; }
    for (const m of b.mods) m.left -= v; if (b.mods.length) b.mods = b.mods.filter(m => m.left > 0);
    b.th = mod1(b.th + b.dir * v);
    if (before <= v) this.arrive(b.target);
  }
  arrive(i) {
    const b = this.ball, p = this.p[i];
    if (p.remote) { b.pending = { i, at: this.t }; b.target = 1 - i; return; }
    if (p.crouch > this.t) return this.pass(i);
    const burning = b.fire === 1 - i;
    if (p.perfect > this.t && !burning) { p.buffer = false; this.swing(i); return this.hit(i, 0, true); }
    if (p.buffer) { const off = p.swingAt - this.t; return burning ? this.miss(i, 'fire') : this.hit(i, off); }
    if (p.whiff) return this.miss(i, p.whiff);
    b.pending = { i, at: this.t }; b.target = 1 - i;
  }

  // ---- buttons
  swing(i) { const p = this.p[i]; p.swingAt = this.t; p.busy = this.t + swingTime(p.parts); p.hitDir = this.ball.dir; }
  pressHit(i) {
    const b = this.ball, p = this.p[i]; if (this.over) return;
    if (b.state === 'held') return this.launch(i);
    if (b.state !== 'live' || p.busy > this.t || p.buffer || p.whiff) return;
    this.swing(i); this.emit('swing', { i });
    const burning = b.fire === 1 - i;
    if (b.pending && b.pending.i === i) return burning ? this.miss(i, 'fire') : this.hit(i, this.t - b.pending.at);
    if (b.target !== i) return;
    if (this.timeTo(i) <= this.window(i)) p.buffer = true;
    else if (this.dist(i) < TUNE.commitArc) p.whiff = 'early';
  }
  pressCrouch(i) {
    const b = this.ball, p = this.p[i]; if (this.over || b.state !== 'live' || p.busy > this.t || p.whiff || p.buffer) return;
    const free = p.free > 0 && b.fire === 1 - i;
    if (!free && p.charges - (p.lock > this.t ? 1 : 0) <= 0) { this.emit('empty', { i }); return; }
    if (free) p.free = 0; else p.charges--;
    p.crouchAt = this.t; p.crouch = p.busy = this.t + TUNE.crouchTime; this.emit('crouch', { i, free });
    if (b.pending && b.pending.i === i && this.t - b.pending.at <= TUNE.crouchGrace + this.grace) this.pass(i);
  }
  pressSkill(i) {
    const p = this.p[i]; if (this.over || !p.skill || p.cd > 0 || this.ball.state !== 'live') return false;
    p.cd = p.cooldown; p.stats.skills++; this.cast(i, p.skill); return true;
  }
  cast(i, kind, at = this.t) {
    const p = this.p[i], b = this.ball;
    if (kind === 'fire') b.ignite = { owner: i, t: at + TUNE.fireDelay };
    if (kind === 'snow') this.zones.push({ kind: 'snow', c: p.pos, half: .125, k: TUNE.snowSlow, until: at + TUNE.snowTime });
    if (kind === 'shield') p.shield = at + TUNE.shieldTime;
    if (kind === 'perfect') { p.perfect = at + TUNE.perfectTime; }
    if (kind === 'flash') p.flash = true;
    this.emit('cast', { i, kind });
  }

  // ---- outcomes
  hit(i, off = 0, auto = false) {
    const b = this.ball, p = this.p[i], o = 1 - i; let steps = 1, special = null;
    if (p.flash) { steps = 2; p.flash = false; special = 'flash'; }
    if (p.chain.length) { special = p.chain.shift(); if (special === 'flash') steps = 2; else b.ignite = { owner: i, t: this.t + .12 }; }
    b.th = p.pos; p.hitDir = b.dir; b.dir *= -1; b.lap = Math.max(TUNE.minLap, b.lap - TUNE.lapStep * steps); b.pending = null; b.target = o;
    p.buffer = false; p.whiff = null; p.charges = Math.min(TUNE.maxCharges, p.charges + 1);
    this.serial++; this.rally++; this.best = Math.max(this.best, this.rally); p.stats.hits++;
    const perfect = auto || Math.abs(off) <= .045; if (perfect) p.stats.perfects++;
    if (p.next) { const f = p.next; p.next = null; f(); }
    this.emit('hit', { i, off, auto, perfect, special });
  }
  pass(i) {
    const b = this.ball, p = this.p[i]; b.pending = null; b.target = 1 - i; p.whiff = null; p.buffer = false; this.serial++; p.stats.passes++;
    const burned = b.fire === 1 - i; if (burned) { b.fire = -1; p.free = 0; }
    this.emit('pass', { i, burned });
  }
  miss(i, why) {
    const b = this.ball, p = this.p[i], blocked = p.shield > this.t, fire = b.fire === 1 - i;
    if (!blocked) { p.hearts--; p.hurtAt = this.t; }
    this.ball = { ...b, state: 'dead', until: this.t + (blocked ? .7 : TUNE.pointPause), next: i, pending: null, target: null, fire: -1, ignite: null, mods: [], th: p.pos };
    this.zones = []; this.timers = []; this.ghost = -1; this.sand = null; this.serial++;
    this.emit(blocked ? 'block' : 'miss', { i, why, fire, rally: this.rally });
    if (p.hearts <= 0) { this.over = { winner: 1 - i, loser: i }; this.emit('over', this.over); }
  }

  // ---- boss powers
  after(s, f) { this.timers.push({ t: this.t + s, f }); }
  bossPower(i, kind) {
    const b = this.ball, p = this.p[i], o = 1 - i; if (b.state !== 'live') return;
    const say = (k, d = {}) => this.emit('boss', { i, kind: k, ...d });
    if (kind === 'sand') { this.sand = { until: this.t + 2, from: this.p[i].pos, dir: b.dir }; say('sand'); }
    if (kind === 'root') { p.next = () => { const q = this.ball; q.root = this.t + .5; q.mods.push({ k: 1.3, left: .5 }); say('root'); }; }
    if (kind === 'glacier') { this.zones.push({ kind: 'glacier', c: mod1(this.p[o].pos - b.dir * .2), half: .085, k: .4, until: this.t + 3.2, exit: 1.35 }); say('glacier'); }
    if (kind === 'ember') { const real = this.rng() < .55; say('ember', { real }); if (real) this.after(.55, () => { this.ball.ignite = { owner: i, t: this.t }; }); }
    if (kind === 'tempo') { const k = this.rng() < .5 ? .55 : 1.4; say('tempo', { k }); this.after(1, () => { this.ball.mods.push({ k, left: 1 }); this.emit('tempo', { k }); }); }
    if (kind === 'mirage') { this.ghost = this.t + 4.5; say('mirage'); }
    if (kind === 'tailwind') { p.next = () => { this.ball.mods.push({ k: 1.5, left: .5 }); say('tailwind'); }; }
    if (kind === 'overload') { this.p[o].lock = this.t + 4; say('overload'); }
    if (kind === 'chain') { p.chain = ['flash', 'fire']; say('chain'); }
    if (kind === 'eclipse') {
      const ph = p.hearts / p.maxHearts > .67 ? 0 : p.hearts / p.maxHearts > .34 ? 1 : 2; say('eclipse', { phase: ph });
      this.bossPower(i, ph === 0 ? 'mirage' : ph === 1 ? 'tempo' : 'ember'); if (ph === 2 && this.rng() < .45) this.bossPower(i, 'mirage');
    }
  }
  // ---- online with a game server: whole ticks and dated presses, so the server and both phones work out exactly the same duel.
  // `list` holds presses {i, k, t, n} in order; `all` also plays the ones that belong to the tick we stop on.
  press(i, k) { if (k === 'hit') this.pressHit(i); else if (k === 'crouch') this.pressCrouch(i); else if (k === 'skill') this.pressSkill(i); }
  runTo(to, list = [], all = false) {
    this.n ||= 0; const due = () => { while (list.length && list[0].t <= this.n) { const q = list.shift(); this.press(q.i, q.k); } };
    while (this.n < to && !this.over) { due(); this.tick(1 / TPS); this.n++; }
    if (all) due(); if (this.over) this.n = Math.max(this.n, to);
  }
  static order(a, b) { return a.t - b.t || a.i - b.i || a.n - b.n; }
  save() { return JSON.stringify({ ...this, rng: undefined, events: [], timers: [] }); }
  static load(s) { return Object.assign(Object.create(Duel.prototype), typeof s === 'string' ? JSON.parse(s) : s, { rng: Math.random }); }

  // ---- online: the receiving player judges their own timing and publishes the result
  snapshot() { const b = this.ball; return { state: b.state, th: b.th, dir: b.dir, lap: b.lap, mods: b.mods.map(m => ({ ...m })), fire: b.fire, ignite: b.ignite, target: b.target, holder: b.holder ?? null, until: b.until ?? 0, next: b.next ?? null, since: b.since ?? 0, root: 0, pending: null }; }
  adopt(i, ep) {
    const now = this.t, p = this.p[i], cds = this.p.map(q => q.cd), o = this.p[1 - i];
    this.ball = { ...ep.b, mods: ep.b.mods || [] }; this.rally = ep.rally; this.best = Math.max(this.best, ep.rally); this.point = ep.point; p.hearts = ep.h; p.charges = ep.c; p.stats = ep.s || p.stats;
    if (ep.k === 'miss') p.hurtAt = now; if (ep.k === 'miss' || ep.k === 'block') { this.zones = []; } if (ep.b.fire === i && !o.free) o.free = 1; if (ep.b.fire < 0) o.free = 0;
    if (ep.k === 'launch' || ep.k === 'hit') { o.whiff = null; o.buffer = false; }
    this.serial++; this.emit(ep.k, { ...ep.e, i, far: true });
    if (p.hearts <= 0 && !this.over) { this.over = { winner: 1 - i, loser: i }; this.emit('over', this.over); return; }
    if (now > ep.t) { this.t = ep.t; this.step(Math.min(1.5, now - ep.t)); this.t = now; } this.p.forEach((q, k) => { q.cd = cds[k]; });
  }
}
if (typeof module !== 'undefined') module.exports = { Duel, mod1 };

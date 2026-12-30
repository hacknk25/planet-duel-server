// Computer players. `brain` runs from 0 (first Scout) to 1 (Lord Noctis): steadier timing, better reads, smarter skills.
var Bot = class {
  constructor(duel, i, brain, rng = Math.random) { Object.assign(this, { d: duel, i, s: brain, rng, seen: -1, plan: null, serveAt: 0, think: 0 }); }
  gauss() { return Math.sqrt(-2 * Math.log(1 - this.rng())) * Math.cos(2 * Math.PI * this.rng()); }
  update() {
    const d = this.d, b = d.ball, me = d.p[this.i], t = d.t; if (d.over) return;
    if (b.state === 'held') {
      if (b.holder === this.i) { if (!this.serveAt) this.serveAt = t + .7 + this.rng() * .8; if (t > this.serveAt) { this.serveAt = 0; d.pressHit(this.i); } }
      return;
    }
    if (b.state !== 'live') { this.plan = null; return; }
    const mine = b.target === this.i || (b.pending && b.pending.i === this.i);
    if (d.serial !== this.seen) { this.seen = d.serial; this.plan = mine ? this.decide() : null; }
    this.powers(mine);
    const p = this.plan; if (!mine || !p || p.done || me.perfect > t && b.fire !== 1 - this.i) return;
    const lead = b.pending && b.pending.i === this.i ? b.pending.at - t : d.timeTo(this.i);
    if (lead <= p.lead) { p.done = true; p.act === 'hit' ? d.pressHit(this.i) : d.pressCrouch(this.i); }
  }
  decide() {
    const d = this.d, b = d.ball, me = d.p[this.i], s = this.s, v = TUNE.baseLap * d.speed();   // 1 = opening pace, 3.2 = top speed
    const wob = (.094 - .034 * s) * (1 + (v - 1) * (.62 - .24 * s)), can = me.charges - (me.lock > d.t ? 1 : 0) > 0;
    if (b.fire === 1 - this.i) return this.rng() < .55 + .42 * s ? { act: 'crouch', lead: .26 + this.gauss() * wob } : { act: 'hit', lead: this.gauss() * wob };
    if (can && this.rng() < .12 + .10 * s + (v > 2 ? .15 * s : 0)) return { act: 'crouch', lead: .25 + this.gauss() * wob * 1.3 };
    return { act: 'hit', lead: this.gauss() * wob };
  }
  powers(mine) {
    const d = this.d, me = d.p[this.i], b = d.ball, t = d.t; if (t < this.think) return; this.think = t + .12;
    if (me.boss) {
      me.bossCd -= .12; if (me.bossCd > 0) return;
      const need = { sand: !mine, glacier: !mine && d.timeTo(1 - this.i) > .6, ember: !mine && d.timeTo(1 - this.i) > .5, overload: true, mirage: true, tempo: true, eclipse: true, root: mine, tailwind: mine, chain: mine }[me.boss];
      if (!need) return; d.bossPower(this.i, me.boss); me.bossCd = 9.5 - 3.6 * this.s + this.rng() * 2; return;
    }
    if (!me.skill || me.cd > 0) return;
    const lead = mine ? d.timeTo(this.i) : 9, danger = b.fire === 1 - this.i, fast = b.lap < 1.7, go = this.rng() < .10 + .5 * this.s;
    const want = { fire: !mine && d.rally > 1 && d.timeTo(1 - this.i) > .6, snow: mine && fast && lead < .7, shield: mine && lead < .3 && (danger || b.lap < 1.4), perfect: mine && lead < .5 && !danger && fast, flash: mine && lead < .6 && d.rally > 2 }[me.skill];
    if (want && go) d.pressSkill(this.i);
  }
}
if (typeof module !== 'undefined') module.exports = { Bot };

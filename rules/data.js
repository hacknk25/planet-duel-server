// Planet Duel content and tuning. Values come from the Game Design Document and the Art & Design Bible.
const TUNE = {
  baseLap: 2.4,        // seconds per 360 degree lap
  lapStep: 0.10,       // each hit makes a lap this much shorter
  minLap: 0.75,        // fastest lap
  hitWindow: 0.14,     // +/- seconds around the character's centre
  crouchTime: 0.5,     // crouch lasts exactly this long
  crouchGrace: 0.06,   // a crouch this late still counts
  maxCharges: 3,
  commitArc: 0.25,     // a whiffed swing with the ball this close (in laps) cannot be taken back
  fireDelay: 0.35,     // cast to ignition
  fireMinWarning: 0.45,// a fireball never ignites closer than this to its victim
  snowSlow: 0.45, snowTime: 4,
  shieldTime: 2, perfectTime: 2,
  pointPause: 1.35, autoServe: 6,
  rules: 1,            // raise this whenever a rule changes: the game server only accepts phones with the same rules
  netGrace: 0.05,      // extra lateness forgiven online
};

// The eight parts of the hero's armour, in the order the bosses give them. Beating a ninth boss brings out his max form.
const PARTS = [
  { key: 'boots', name: 'Titan Boots', text: 'Heavy plate boots with glowing blue seams.' },
  { key: 'bracer', name: 'Sunsteel Bracers', text: 'Riveted forearm guards that steady every swing.' },
  { key: 'skirt', name: 'Royal Battle Skirt', text: 'A plated belt over deep blue cloth.' },
  { key: 'shoulder', name: 'Skyward Shoulders', text: 'Golden winged shoulder plates.' },
  { key: 'chest', name: 'Core Aegis Chestplate', text: 'A strong breastplate around a glowing diamond.' },
  { key: 'cape', name: 'Starlight Cape', text: 'A royal blue cape with golden wing clasps.' },
  { key: 'shield', name: 'Rune Wing Shield', text: 'A golden shield covered in blue runes.' },
  { key: 'sword', name: 'Astral Sword', text: 'The last part: a shining blade of light.' },
];
const MAX_FORM = { key: 'max', name: 'Max Level Hero', text: 'All eight parts awaken and shine as one.' };
// Skin colours for the character creator. c = the button; r = how much red, green and blue change compared with the painted pictures.
const TONES = [
  { name: 'Porcelain', c: '#f7ddce', r: [1.01, 1.08, 1.19] }, { name: 'Warm Fair', c: '#f3c3ad', r: null }, { name: 'Golden Fair', c: '#f6cfa6', r: [1, .985, .87] }, { name: 'Beige', c: '#dba780', r: [.88, .80, .73] },
  { name: 'Olive', c: '#cea468', r: [.83, .79, .59] }, { name: 'Caramel', c: '#b77a4d', r: [.74, .59, .44] }, { name: 'Brown', c: '#7c4f30', r: [.53, .41, .32] }, { name: 'Deep Brown', c: '#5b3824', r: [.40, .30, .235] },
];
const FULL = 9; // parts value of the glowing max form
// Every part makes the swing faster: 0.26 s with none, 0.14 s with all eight.
const swingTime = n => .26 - .015 * Math.min(8, n || 0);
const swingTrail = n => n >= 8 ? ['#ffffff', '#6fd8ff'] : n >= 6 ? ['#d9fbff', '#29b6f6'] : n >= 3 ? ['#fff0b0', '#ffc24a'] : ['#ffffff', '#b9c6d8'];

const SKILLS = {
  fire: { name: 'Fireball', color: '#ff6d00', text: 'The ball catches fire. Your rival cannot hit it and must crouch, but gets one free crouch.', limit: 'Heart Shield stops it.' },
  snow: { name: 'Snow Field', color: '#4fc3f7', text: 'An icy dome over your quarter of the planet slows the ball while it is inside.', limit: 'Lasts 4 seconds.' },
  shield: { name: 'Heart Shield', color: '#f06292', text: 'For 2 seconds you cannot lose a heart. The ball restarts from you.', limit: 'Bad timing wastes it.' },
  perfect: { name: 'Perfect Hit', color: '#f5b731', text: 'For 2 seconds you return every normal ball with perfect timing.', limit: 'Cannot return a Fireball.' },
  flash: { name: 'Flash Hit', color: '#7df9ff', text: 'Your next hit adds the speed of two normal hits.', limit: 'One hit only.' },
};
const SKILL_KEYS = Object.keys(SKILLS);

const BOT_TIERS = ['Scout', 'Trooper', 'Vanguard'];

const CHAPTERS = [
  { planet: 'Solis Ruins', biome: 'Golden dunes, oasis pools and a sandstone pyramid', color: '#f5c46b',
    boss: 'Khepri-1', title: 'Scarab Golem', kind: 'sand', power: 'Sand Gust', tell: 'Swirling sand hides the ball for 2 seconds.', tip: 'Follow the glowing core and listen for the chime.', bossH: .68, face: [.52, .22, .30] },
  { planet: 'Vireon Canopy', biome: 'Moss, ancient trees and twin waterfalls', color: '#8fdc5a',
    boss: 'Bramba', title: 'Vine Ape Warden', kind: 'root', power: 'Root Snare', tell: 'Roots hold the ball for a moment, then fling it.', tip: 'Wait for the pulse. Delay your hit or use Snow Field.', bossH: .66, face: [.5, .24, .30] },
  { planet: 'Cryos Shard', biome: 'Glacial slabs, cyan crystals and frozen arches', color: '#8be4ff',
    boss: 'Boreas', title: 'Frost Yeti Knight', kind: 'glacier', power: 'Glacier Slide', tell: 'Ice on your side slows the ball, then snaps it forward.', tip: 'Watch for the burst when the ball leaves the ice.', bossH: .7, face: [.5, .27, .30] },
  { planet: 'Pyra Forge', biome: 'Basalt plates, lava fissures and smoke vents', color: '#ff7a3c',
    boss: 'Ignis Taurus', title: 'Magma Bull', kind: 'ember', power: 'Ember Fakeout', tell: 'A puff of flame that may or may not be a real Fireball.', tip: 'Crouch only when the full orange shell appears.', bossH: .74, face: [.46, .30, .30] },
  { planet: 'Chronos Cog', biome: 'A brass shell of gears and steam chimneys', color: '#e0ac5a',
    boss: 'Major Gearwright', title: 'Clockwork Officer', kind: 'tempo', power: 'Tempo Shift', tell: 'The ball halves or boosts its speed for one lap.', tip: 'The clock ticks 1 second before the change.', bossH: .68, face: [.47, .25, .30] },
  { planet: 'Myco Glow', biome: 'Purple soil, glowing mushrooms and spores', color: '#c58bff',
    boss: 'Spore Sage Myx', title: 'Mushroom Mage', kind: 'mirage', power: 'Mirage Orb', tell: 'A ghost ball trails a quarter lap behind the real one.', tip: 'Ignore the faded purple copy. Hit the solid ball.', bossH: .62, face: [.6, .34, .32] },
  { planet: 'Aurelia Spire', biome: 'Marble temples, gold colonnades and a cloud ring', color: '#ffe08a',
    boss: 'Sentinel Aquila', title: 'Sky Sentinel', kind: 'tailwind', power: 'Tailwind Dive', tell: 'The return flies at one and a half times the speed.', tip: 'React early, or answer with Flash Hit or Snow Field.', bossH: .86, face: [.52, .40, .24] },
  { planet: 'Rusthaven Pit', biome: 'Scrap plates, a crane and neon green pools', color: '#9be04a',
    boss: 'Grinder MK-IV', title: 'Scrap Titan', kind: 'overload', power: 'Scrap Overload', tell: 'Locks one of your crouch charges for 4 seconds.', tip: 'Rely on clean hits, or on Perfect Hit.', bossH: .7, face: [.42, .33, .30] },
  { planet: 'Voltaic Eye', biome: 'Storm clouds, ionised rings and crackling arcs', color: '#7fd4ff',
    boss: 'Valkor the Stormblade', title: 'Best warrior of the Overlord', kind: 'chain', power: 'Arc Chain', tell: 'He alternates a Flash Hit and a Fireball.', tip: 'Cyan blade means hit. Fiery blade means crouch.', bossH: .68, face: [.32, .25, .26] },
  { planet: 'Obsidian Crown', biome: 'Black stone, crimson lava and a spiked fortress', color: '#ff5a5a',
    boss: 'Lord Noctis', title: 'The Overlord', kind: 'eclipse', power: 'Eclipse Phase', tell: 'Three phases: Mirage, then Tempo, then Fireball.', tip: 'Save Heart Shield or Snow Field for the last phase.', bossH: .92, face: [.62, .37, .22] },
];
const COOL_CHAPTERS = [1, 2, 3, 5, 6, 7, 9, 10]; // level 5 of these shortens the skill cooldown by 1 s

// Dialogue between levels. The opening scene is in wedding.js.
const STORY = {
  c4: [
    { who: 'noctis', name: 'Lord Noctis', text: 'Three planets gone. That knight is coming for us.' },
    { who: 'noctis', name: 'Lord Noctis', text: 'Ignis Taurus! Stop that knight before another planet falls.' },
    { who: 'boss4', name: 'Ignis Taurus', text: 'Every knight learns to fear my smoke, my lord.' },
  ],
  c8: [
    { who: 'noctis', name: 'Lord Noctis', text: 'Seven planets. Seven! Send me my best warrior.' },
    { who: 'boss9', name: 'Valkor', text: 'I will be waiting inside the storm.' },
    { who: 'hero', name: 'Hero', text: 'Hold on, Lyra. I am almost there.' },
  ],
  end: [
    { who: 'lyra_shock', name: 'Princess Lyra', text: 'You broke ten planets to find me?', named: '{hero}! You broke ten planets to find me?' },
    { who: 'hero', name: 'Hero', text: 'I would have broken eleven.' },
    { who: 'lyra_win', name: 'Princess Lyra', text: 'Then let us go home. We have a wedding to finish.' },
  ],
};

// How-to-play tips. The duel stops while one is shown, and each appears once.
const TIPS = {
  launch: { icon: 'hit', title: 'Launch the ball', text: 'You have the ball. Press HIT to send it around the planet.' },
  hit: { icon: 'hit', title: 'Hit it back', text: 'The ball is coming to you. Press HIT when it enters your blue arc. Too early or too late costs a heart.' },
  crouch: { icon: 'crouch', title: 'Or duck under it', text: 'Press CROUCH just before the ball arrives and it flies over you. Each crouch uses a charge. Each hit gives one back.' },
  skill: { icon: 'skill', title: 'Use your skill', text: 'The middle button is your skill. Press it while the ball is moving, then wait for it to recharge.' },
  fire: { icon: 'fire', title: 'Burning ball!', text: 'You cannot hit a burning ball. CROUCH under it. This crouch is free.' },
};

// What a saved game has earned so far.
function gear(done) {
  const parts = Array.from({ length: FULL }, (_, i) => (done[i] || 0) >= 10).filter(Boolean).length; // one for each boss beaten in chapters 1 to 9
  return { parts, hearts: 3 + Math.ceil(parts / 2), cooldown: 12 - COOL_CHAPTERS.filter(c => (done[c - 1] || 0) >= 5).length };
}

// Opponent for a story level.
function foe(ch, lv) {
  const c = CHAPTERS[ch - 1], boss = lv === 10, tier = boss ? 0 : lv <= 3 ? 1 : lv <= 6 ? 2 : 3;
  // One strength scale for the whole story. Level 1 of a chapter starts exactly where level 8 of the last one was.
  // Each level adds STEP(ch); the steps shrink a little per chapter so strength reaches 1 at the very end.
  const STEP = c => .0239 - (c - 1) * .00216; let s = (lv - 1) * STEP(ch) + (boss ? (ch === 9 ? -.08 : .03) : 0); for (let c = 1; c < ch; c++) s += 7 * STEP(c); s = Math.min(1, s);
  return {
    name: boss ? c.boss.replace(' the Stormblade', '') : BOT_TIERS[tier - 1],
    char: boss ? `boss${ch}` : `bot${ch}_${tier}`, boss: boss ? c.kind : null, tier, level: (ch - 1) * 10 + lv,
    hearts: boss ? Math.min(8, 3 + Math.ceil(ch / 2)) : 3 + Math.floor((tier === 1 ? ch - 1 : ch) / 2), // from level 4 bots match the hero's hearts
    parts: Math.min(8, ch - 1), brain: s,
    skill: !boss && (ch > 1 || tier >= 2) ? SKILL_KEYS[(ch * 3 + lv) % 5] : null, cooldown: Math.max(5, 14 - ch * .8),
  };
}
if (typeof module !== 'undefined') module.exports = { TUNE, PARTS, swingTime, SKILLS, SKILL_KEYS, CHAPTERS, foe, gear };

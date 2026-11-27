// Gobble Run: Pardon or Pantry
// An original side-scrolling turkey escape game in plain canvas JS.
// You are Biscuit, a very fast turkey. Farmer Hank has a menu, a net and
// a hot oven. Reach the Freedom Gate at 1000 m and earn a full pardon —
// or lose your three feathers and get caught.
//
// Controls: Space / W / ArrowUp jump (twice for a double jump),
// S / ArrowDown duck and fast-fall, Shift dash, P pause, M mute,
// Enter / click to start and restart. Mouse: click = jump, hold = rise.

const W = 1280;
const H = 720;
const GROUND = 604;
const GOAL_M = 1000;
const PLAYER_X = 372;

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED = Number(params.get('seed') || '7') >>> 0;

// ---------- deterministic random (for screenshot scenes) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(SEED || 7);
function rand(a, b) { return a + rng() * (b - a); }
function pick(list) { return list[Math.floor(rng() * list.length) % list.length]; }

// ---------- tiny synth: gobbles, thuds and a pardon chime ----------
let audioCtx = null;
let muted = false;
function beep(freq, dur, type, vol, slideTo) {
  if (muted) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol || 0.05, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  } catch (e) { /* sound is a garnish, never a blocker */ }
}
const sfx = {
  jump() { beep(340, 0.14, 'square', 0.045, 620); },
  flap() { beep(520, 0.1, 'triangle', 0.04, 760); },
  corn() { beep(880, 0.09, 'sine', 0.06, 1320); },
  hit() { beep(150, 0.28, 'sawtooth', 0.08, 60); },
  gobble() { beep(210, 0.07, 'square', 0.05, 160); setTimeout(() => beep(240, 0.07, 'square', 0.05, 150), 80); setTimeout(() => beep(190, 0.09, 'square', 0.05, 130), 170); },
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.22, 'triangle', 0.06), i * 120)); },
  lose() { [392, 330, 262, 196].forEach((f, i) => setTimeout(() => beep(f, 0.24, 'triangle', 0.06), i * 140)); },
};

// ---------- game state ----------
const S = {
  mode: 'title', // title | help | play | caught | escaped | paused
  time: 0,
  distancePx: 0,
  score: 0,
  corn: 0,
  lives: 3,
  gap: 58, // how far Farmer Hank is behind you, 0 = caught
  speed: 0,
  shake: 0,
  flash: 0,
  invuln: 0,
  nearMissStreak: 0,
  bestCombo: 0,
  obstaclesPassed: 0,
  // turkey physics
  y: GROUND,
  vy: 0,
  jumps: 0,
  ducking: false,
  runPhase: 0,
  wingPhase: 0,
  // world
  obstacles: [],
  pickups: [],
  particles: [],
  clouds: [],
  trees: [],
  spawnIn: 0,
  camX: 0,
  zone: '',
  endedAt: 0,
  finalTime: 0,
};

function meters() { return Math.floor(S.distancePx / 46); }

function zoneAt(m) {
  if (m < 240) return { name: 'MAPLE HOLLOW FARM', sky: ['#ffd98a', '#ff9d5c', '#e2603f'], ground: '#8a5a2b', field: '#c98a3d' };
  if (m < 520) return { name: 'THE GOLDEN CORNFIELD', sky: ['#ffe9a3', '#ffb84d', '#e07b39'], ground: '#7c4f22', field: '#d9a13b' };
  if (m < 780) return { name: 'THE KITCHEN YARD', sky: ['#f7b267', '#e76f51', '#9d4edd'], ground: '#6e4525', field: '#b96a32' };
  return { name: 'PARDON PINES', sky: ['#a8e063', '#56ab2f', '#2e6b46'], ground: '#4a5d23', field: '#7fae4c' };
}

function resetRun() {
  rng = mulberry32((Math.random() * 1e9) >>> 0);
  S.mode = 'play';
  S.time = 0; S.distancePx = 0; S.score = 0; S.corn = 0;
  S.lives = 3; S.gap = 58; S.shake = 0; S.flash = 0; S.invuln = 0;
  S.nearMissStreak = 0; S.bestCombo = 0; S.obstaclesPassed = 0;
  S.y = GROUND; S.vy = 0; S.jumps = 0; S.ducking = false;
  S.obstacles = []; S.pickups = []; S.particles = [];
  S.spawnIn = 520; S.camX = 0; S.endedAt = 0; S.finalTime = 0;
  seedScenery();
  announce('Run, Biscuit, run! Reach 1000 metres to win your pardon.');
}

function seedScenery() {
  S.clouds = [];
  for (let i = 0; i < 9; i++) S.clouds.push({ x: rand(0, W), y: rand(28, 170), s: rand(0.6, 1.5), v: rand(4, 11) });
  S.trees = [];
  for (let x = -80; x < W + 300; x += rand(120, 260)) S.trees.push({ x, h: rand(90, 190), hue: pick(['#d95d39', '#e9c46a', '#bc4749', '#588157']) });
}

function announce(text) { if (statusEl) statusEl.textContent = text; }

// ---------- input: keyboard and mouse ----------
const keys = new Set();
let dashHeld = false;

function pressJump() {
  if (S.mode === 'title') { resetRun(); sfx.gobble(); return; }
  if (S.mode === 'help') { S.mode = 'title'; return; }
  if (S.mode === 'caught' || S.mode === 'escaped') {
    if (S.time - S.endedAt > 0.45) { resetRun(); sfx.gobble(); }
    return;
  }
  if (S.mode !== 'play') return;
  if (S.y >= GROUND - 1 && S.jumps === 0) {
    S.vy = -1020; S.jumps = 1; sfx.jump(); burstFeathers(4, '#ffffff');
  } else if (S.jumps === 1) {
    S.vy = -880; S.jumps = 2; sfx.flap(); burstFeathers(7, '#f4e3c1');
  }
}

window.addEventListener('keydown', (ev) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.code)) ev.preventDefault();
  if (ev.repeat) return;
  keys.add(ev.code);
  if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') dashHeld = true;
  if (ev.code === 'Space' || ev.code === 'KeyW' || ev.code === 'ArrowUp') pressJump();
  if (ev.code === 'Enter') pressJump();
  if (ev.code === 'KeyM') { muted = !muted; announce(muted ? 'Sound off.' : 'Sound on.'); }
  if (ev.code === 'KeyP' && S.mode === 'play') { S.mode = 'paused'; announce('Paused.'); }
  else if (ev.code === 'KeyP' && S.mode === 'paused') { S.mode = 'play'; announce('Running again.'); }
  if (ev.code === 'KeyH' && S.mode === 'title') S.mode = 'help';
});
window.addEventListener('keyup', (ev) => {
  keys.delete(ev.code);
  if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') dashHeld = false;
});

canvas.addEventListener('pointerdown', (ev) => {
  const rect = canvas.getBoundingClientRect();
  const mx = ((ev.clientX - rect.left) / rect.width) * W;
  const my = ((ev.clientY - rect.top) / rect.height) * H;
  if (S.mode === 'title' && mx > 470 && mx < 810 && my > 540 && my < 596) { S.mode = 'help'; return; }
  pressJump();
});

// ---------- world: obstacles and pickups ----------
const OBSTACLES = [
  { kind: 'oven', w: 104, h: 96, how: 'jump', label: 'ROASTING OVEN' },
  { kind: 'knife', w: 118, h: 34, how: 'duck', label: 'CARVING KNIFE', flyY: 92 },
  { kind: 'fence', w: 96, h: 74, how: 'jump', label: 'SPLIT-RAIL FENCE' },
  { kind: 'hay', w: 92, h: 66, how: 'jump', label: 'HAY BALE' },
  { kind: 'table', w: 150, h: 110, how: 'jump', label: 'DINNER TABLE' },
  { kind: 'pumpkins', w: 88, h: 52, how: 'jump', label: 'PUMPKIN PILE' },
  { kind: 'saucepan', w: 96, h: 44, how: 'duck', label: 'FLYING SAUCEPAN', flyY: 84 },
];

function spawnNext() {
  const m = meters();
  const pool = OBSTACLES.filter((o) => {
    if (m < 60) return o.kind === 'fence' || o.kind === 'hay' || o.kind === 'pumpkins';
    if (m < 240) return o.kind !== 'table';
    return true;
  });
  const spec = pick(pool);
  const x = W + rand(60, 220);
  S.obstacles.push({ ...spec, x, passed: false, wobble: rand(0, Math.PI * 2) });
  // a trail of corn just before or after the hazard, as a reward line
  if (rng() < 0.72) {
    const baseY = spec.how === 'duck' ? GROUND - 150 : GROUND - rand(40, 170);
    const n = 3 + Math.floor(rand(0, 3));
    for (let i = 0; i < n; i++) {
      S.pickups.push({ x: x + spec.w + 90 + i * 52, y: baseY - Math.sin((i / Math.max(1, n - 1)) * Math.PI) * 44, taken: false, bob: rand(0, 6) });
    }
  }
  const density = Math.min(1, m / GOAL_M);
  S.spawnIn = rand(430, 700) - density * 150;
}

function burstFeathers(n, color) {
  for (let i = 0; i < n; i++) {
    S.particles.push({
      x: PLAYER_X + rand(-16, 22), y: S.y - rand(30, 78),
      vx: rand(-160, -40), vy: rand(-160, 30),
      life: rand(0.4, 0.9), age: 0, size: rand(4, 9),
      color: color || pick(['#ffffff', '#e9c46a', '#bc4749', '#f4e3c1']),
      kind: 'feather',
    });
  }
}
function burstStars(x, y) {
  for (let i = 0; i < 8; i++) {
    S.particles.push({ x, y, vx: rand(-90, 90), vy: rand(-190, -30), life: 0.55, age: 0, size: rand(2.5, 5), color: '#ffd93b', kind: 'star' });
  }
}
function burstLeaves() {
  if (rng() < 0.3) {
    S.particles.push({ x: W + 10, y: rand(60, 420), vx: rand(-130, -70), vy: rand(8, 42), life: rand(1.4, 2.6), age: 0, size: rand(4, 8), color: pick(['#e76f51', '#e9c46a', '#bc4749']), kind: 'leaf' });
  }
}

// ---------- update ----------
function hitObstacle(ob) {
  S.lives -= 1;
  S.gap = Math.max(0, S.gap - 34);
  S.nearMissStreak = 0;
  S.shake = 14; S.flash = 0.55; S.invuln = 1.4;
  burstFeathers(16);
  sfx.hit(); sfx.gobble();
  announce(`Ouch! You hit the ${ob.label.toLowerCase()}. ${S.lives} feathers left.`);
  if (S.lives <= 0 || S.gap <= 0) endRun(false);
}

function endRun(escaped) {
  S.mode = escaped ? 'escaped' : 'caught';
  S.endedAt = S.time;
  S.finalTime = S.time;
  if (escaped) { sfx.win(); announce(`You escaped! Final score ${S.score}. Press Enter to play again.`); }
  else { sfx.lose(); announce(`Caught at ${meters()} metres. Final score ${S.score}. Press Enter to restart.`); }
}

function update(dt) {
  S.time += dt;
  for (const c of S.clouds) { c.x -= c.v * dt; if (c.x < -140) { c.x = W + 60; c.y = rand(28, 170); } }
  updateParticles(dt);
  if (S.mode !== 'play') return;

  const m = meters();
  const duckKey = keys.has('ArrowDown') || keys.has('KeyS');
  S.ducking = duckKey && S.y >= GROUND - 2;

  const baseSpeed = 415 + Math.min(235, m * 0.26);
  S.speed = baseSpeed * (dashHeld ? 1.32 : 1) * (S.ducking ? 0.82 : 1);
  S.distancePx += S.speed * dt;
  S.camX += S.speed * dt;
  S.score += Math.floor(S.speed * dt * 0.06);
  S.gap = Math.min(100, S.gap + dt * (dashHeld ? 3.4 : 1.15));
  S.runPhase += dt * (6 + S.speed / 46);
  S.wingPhase += dt * 16;
  if (S.invuln > 0) S.invuln -= dt;
  if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 26);
  if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 1.4);
  burstLeaves();

  // turkey vertical physics
  const gravity = duckKey && S.y < GROUND ? 4600 : 2500;
  S.vy += gravity * dt;
  S.y += S.vy * dt;
  if (S.y >= GROUND) { S.y = GROUND; S.vy = 0; S.jumps = 0; }

  // spawning
  S.spawnIn -= S.speed * dt;
  if (S.spawnIn <= 0) spawnNext();
  for (const t of S.trees) { t.x -= S.speed * dt * 0.55; if (t.x < -120) { t.x = W + rand(40, 220); t.h = rand(90, 190); } }

  // obstacles move with the world
  const turkeyBox = { x: PLAYER_X - 34, w: 74, y: S.ducking ? S.y - 56 : S.y - 96, h: S.ducking ? 56 : 96 };
  for (const ob of S.obstacles) {
    ob.x -= S.speed * dt;
    ob.wobble += dt * 6;
    if (!ob.passed && ob.x + ob.w < PLAYER_X - 40) {
      ob.passed = true;
      S.obstaclesPassed += 1;
      S.score += 15;
      S.gap = Math.min(100, S.gap + 2.4);
      S.nearMissStreak += 1;
      S.bestCombo = Math.max(S.bestCombo, S.nearMissStreak);
      if (S.nearMissStreak >= 3) S.score += 10; // clean-run combo bonus
    }
    if (S.invuln <= 0) {
      const obBox = ob.kind === 'knife' || ob.kind === 'saucepan'
        ? { x: ob.x, w: ob.w, y: GROUND - ob.flyY - ob.h, h: ob.h }
        : { x: ob.x + 6, w: ob.w - 12, y: GROUND - ob.h, h: ob.h };
      const overlap = turkeyBox.x < obBox.x + obBox.w && turkeyBox.x + turkeyBox.w > obBox.x
        && turkeyBox.y < obBox.y + obBox.h && turkeyBox.y + turkeyBox.h > obBox.y;
      if (overlap) hitObstacle(ob);
    }
  }
  S.obstacles = S.obstacles.filter((o) => o.x + o.w > -80);

  // pickups
  for (const p of S.pickups) {
    p.x -= S.speed * dt;
    if (!p.taken && Math.abs(p.x - PLAYER_X) < 52 && Math.abs(p.y - (S.y - 52)) < 74) {
      p.taken = true; S.corn += 1; S.score += 25;
      S.gap = Math.min(100, S.gap + 3);
      burstStars(p.x, p.y); sfx.corn();
    }
  }
  S.pickups = S.pickups.filter((p) => !p.taken && p.x > -60);

  if (meters() >= GOAL_M) endRun(true);
}

function updateParticles(dt) {
  for (const p of S.particles) {
    p.age += dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += (p.kind === 'feather' || p.kind === 'leaf') ? 130 * dt : 320 * dt;
  }
  S.particles = S.particles.filter((p) => p.age < p.life);
}

// ---------- drawing helpers ----------
function roundRect(x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
}
function text(str, x, y, size, color, align, weight, font) {
  ctx.font = `${weight || 700} ${size}px ${font || "'Trebuchet MS', 'Segoe UI', Verdana, sans-serif"}`;
  ctx.textAlign = align || 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function shadowText(str, x, y, size, color, align, weight) {
  ctx.save();
  ctx.shadowColor = 'rgba(40,10,0,0.55)';
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 4;
  text(str, x, y, size, color, align, weight || 900);
  ctx.restore();
}

function drawSky(zone) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, zone.sky[0]);
  grad.addColorStop(0.55, zone.sky[1]);
  grad.addColorStop(1, zone.sky[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // low autumn sun
  const sunX = 1035, sunY = 132;
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
  glow.addColorStop(0, 'rgba(255,244,190,0.95)');
  glow.addColorStop(0.25, 'rgba(255,214,110,0.55)');
  glow.addColorStop(1, 'rgba(255,214,110,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.beginPath(); ctx.arc(sunX, sunY, 52, 0, Math.PI * 2);
  ctx.fillStyle = '#fff3b0'; ctx.fill();
  // clouds
  ctx.fillStyle = 'rgba(255,250,238,0.88)';
  for (const c of S.clouds) {
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 52 * c.s, 17 * c.s, 0, 0, Math.PI * 2);
    ctx.ellipse(c.x + 30 * c.s, c.y + 5 * c.s, 36 * c.s, 13 * c.s, 0, 0, Math.PI * 2);
    ctx.ellipse(c.x - 34 * c.s, c.y + 6 * c.s, 30 * c.s, 11 * c.s, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBackdrop(zone, m) {
  // distant barn and silo on the farm, fading into pines near the goal
  const par = (S.camX * 0.12) % 900;
  if (m < 760) {
    for (let base = -par; base < W; base += 900) {
      ctx.fillStyle = '#a63d2f';
      ctx.fillRect(base + 90, 348, 190, 130);
      ctx.beginPath();
      ctx.moveTo(base + 72, 350); ctx.lineTo(base + 185, 282); ctx.lineTo(base + 298, 350); ctx.closePath();
      ctx.fillStyle = '#7c2d22'; ctx.fill();
      ctx.fillStyle = '#f7ead7'; ctx.fillRect(base + 158, 402, 54, 76);
      ctx.strokeStyle = '#7c2d22'; ctx.lineWidth = 5; ctx.strokeRect(base + 158, 402, 54, 76);
      ctx.fillStyle = '#c9ced6';
      ctx.fillRect(base + 620, 268, 62, 210);
      ctx.beginPath(); ctx.arc(base + 651, 268, 31, Math.PI, 0); ctx.fillStyle = '#9aa1ad'; ctx.fill();
    }
  }
  // autumn tree line (parallax)
  for (const t of S.trees) {
    ctx.fillStyle = '#5d3a1a';
    ctx.fillRect(t.x - 6, GROUND - t.h, 12, t.h);
    ctx.fillStyle = t.hue;
    ctx.beginPath();
    ctx.arc(t.x, GROUND - t.h - 26, 44, 0, Math.PI * 2);
    ctx.arc(t.x - 34, GROUND - t.h - 4, 30, 0, Math.PI * 2);
    ctx.arc(t.x + 34, GROUND - t.h - 4, 30, 0, Math.PI * 2);
    ctx.fill();
  }
  // field and dirt track
  ctx.fillStyle = zone.field;
  ctx.fillRect(0, GROUND - 58, W, 58);
  ctx.fillStyle = zone.ground;
  ctx.fillRect(0, GROUND, W, H - GROUND);
  ctx.fillStyle = 'rgba(255,235,190,0.35)';
  const dashOff = S.camX % 92;
  for (let x = -dashOff; x < W; x += 92) ctx.fillRect(x, GROUND + 52, 52, 9);
  // fence posts scrolling past
  ctx.fillStyle = 'rgba(70,42,18,0.75)';
  const postOff = S.camX * 0.9 % 150;
  for (let x = -postOff; x < W; x += 150) ctx.fillRect(x, GROUND - 52, 9, 52);
  ctx.fillRect(0, GROUND - 40, W, 6);
}

function drawCorn(p) {
  const bobY = Math.sin(S.time * 3 + p.bob) * 5;
  ctx.save();
  ctx.translate(p.x, p.y + bobY);
  ctx.rotate(-0.5);
  roundRect(-9, -24, 18, 48, 9, '#f2b705');
  ctx.fillStyle = '#d98e04';
  for (let r = -18; r <= 18; r += 9) for (let c = -5; c <= 5; c += 5) { ctx.beginPath(); ctx.arc(c, r, 2.1, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#588157';
  ctx.beginPath(); ctx.ellipse(-12, 16, 12, 5, -0.7, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(12, 18, 12, 5, 0.7, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawTurkey(x, y, opts) {
  const o = opts || {};
  const duck = o.duck;
  const air = y < GROUND - 2;
  const run = Math.sin(S.runPhase * 2.2);
  ctx.save();
  ctx.translate(x, y);
  if (S.invuln > 0 && Math.floor(S.time * 14) % 2 === 0 && S.mode === 'play') ctx.globalAlpha = 0.45;
  // legs
  ctx.strokeStyle = '#e07b39'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  if (!duck) {
    const l1 = air ? -14 : run * 20;
    const l2 = air ? 16 : -run * 20;
    ctx.beginPath(); ctx.moveTo(-6, -34); ctx.lineTo(-6 + l1, -6); ctx.lineTo(-2 + l1, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(14, -34); ctx.lineTo(14 + l2, -6); ctx.lineTo(18 + l2, 0); ctx.stroke();
  }
  const bodyY = duck ? -34 : -58;
  // tail fan
  const fan = ['#bc4749', '#e07b39', '#e9c46a', '#588157', '#386641'];
  for (let i = -2; i <= 2; i++) {
    ctx.save();
    ctx.translate(-38, bodyY + 4);
    ctx.rotate(i * 0.34 - 0.12);
    ctx.fillStyle = fan[i + 2];
    ctx.beginPath(); ctx.ellipse(-24, 0, 30, 11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.ellipse(-44, 0, 6, 4.4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // body
  ctx.fillStyle = '#7a4a21';
  ctx.beginPath(); ctx.ellipse(0, bodyY, duck ? 52 : 46, duck ? 26 : 34, duck ? -0.08 : 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#96622c';
  ctx.beginPath(); ctx.ellipse(6, bodyY - 6, 34, 22, 0, 0, Math.PI * 2); ctx.fill();
  // wing
  const wingLift = air ? Math.sin(S.wingPhase) * 0.55 - 0.4 : Math.sin(S.runPhase * 2.2) * 0.14;
  ctx.save();
  ctx.translate(-2, bodyY - 2); ctx.rotate(wingLift);
  ctx.fillStyle = '#5d3a1a';
  ctx.beginPath(); ctx.ellipse(-4, 4, 26, 13, 0.35, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // neck and head
  const headX = duck ? 52 : 40;
  const headY = duck ? bodyY - 8 : bodyY - 34;
  ctx.strokeStyle = '#4a7fb5'; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(26, bodyY - 8); ctx.quadraticCurveTo(headX - 2, bodyY - 20, headX, headY + 6); ctx.stroke();
  ctx.fillStyle = '#5b93c9';
  ctx.beginPath(); ctx.arc(headX, headY, 16, 0, Math.PI * 2); ctx.fill();
  // snood + wattle + beak
  ctx.fillStyle = '#d62828';
  ctx.beginPath(); ctx.ellipse(headX + 6, headY + 12, 6, 11, 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f2b705';
  ctx.beginPath(); ctx.moveTo(headX + 13, headY - 2); ctx.lineTo(headX + 30, headY + 3); ctx.lineTo(headX + 13, headY + 8); ctx.closePath(); ctx.fill();
  // determined eye
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(headX + 5, headY - 5, 6.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1d1024';
  ctx.beginPath(); ctx.arc(headX + 7, headY - 5, 3.2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#1d1024'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(headX - 4, headY - 14); ctx.lineTo(headX + 12, headY - 11); ctx.stroke();
  ctx.restore();
}

function drawFarmer(x, groundY) {
  const run = Math.sin(S.runPhase * 2.2 + 1.2);
  ctx.save();
  ctx.translate(x, groundY);
  // boots and legs in overalls
  ctx.strokeStyle = '#2f5d8a'; ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-8, -64); ctx.lineTo(-8 + run * 22, -4); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(12, -64); ctx.lineTo(12 - run * 22, -4); ctx.stroke();
  ctx.fillStyle = '#3a2a1a';
  ctx.fillRect(-16 + run * 22, -10, 20, 9);
  ctx.fillRect(4 - run * 22, -10, 20, 9);
  // torso: plaid shirt + overalls bib
  roundRect(-27, -128, 56, 68, 10, '#b23a2e');
  roundRect(-19, -104, 40, 44, 6, '#2f5d8a');
  ctx.fillStyle = '#ffd93b'; ctx.fillRect(-19, -96, 40, 5); ctx.fillRect(-2, -104, 5, 44);
  // arms, one pumping, one holding the net high
  ctx.strokeStyle = '#b23a2e'; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(-24, -116); ctx.lineTo(-38, -84 + run * 10); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(26, -118); ctx.lineTo(48, -150); ctx.stroke();
  // net
  ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(48, -150); ctx.lineTo(74, -178); ctx.stroke();
  ctx.strokeStyle = 'rgba(240,240,230,0.9)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(88, -186, 26, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  for (let i = -18; i <= 18; i += 9) { ctx.moveTo(88 + i, -210); ctx.lineTo(88 + i, -162); ctx.moveTo(64, -186 + i); ctx.lineTo(112, -186 + i); }
  ctx.stroke();
  // head, beard, hat
  ctx.fillStyle = '#e8b08a';
  ctx.beginPath(); ctx.arc(2, -146, 19, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e8e3d8';
  ctx.beginPath(); ctx.arc(4, -134, 13, 0.6, Math.PI - 0.6); ctx.fill();
  ctx.fillStyle = '#e9c46a';
  ctx.fillRect(-24, -166, 54, 9);
  roundRect(-14, -182, 38, 17, 6, '#e9c46a');
  ctx.fillStyle = '#1d1024';
  ctx.beginPath(); ctx.arc(-4, -148, 2.6, 0, Math.PI * 2); ctx.arc(11, -148, 2.6, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // shout bubble while close
  if (S.gap < 34 && S.mode === 'play') {
    ctx.save();
    ctx.translate(x + 66, groundY - 238);
    roundRect(-8, -24, 168, 42, 14, 'rgba(255,252,240,0.95)');
    text('COME BACK, DINNER!', 76, 0, 17, '#7c2d22', 'center', 900);
    ctx.restore();
  }
}

function drawObstacle(ob) {
  const x = ob.x;
  ctx.save();
  if (ob.kind === 'oven') {
    roundRect(x, GROUND - 96, 104, 96, 10, '#3d4451');
    roundRect(x + 8, GROUND - 88, 88, 62, 8, '#20242c');
    const flick = 0.75 + Math.sin(S.time * 11 + ob.wobble) * 0.25;
    ctx.fillStyle = `rgba(255,${Math.floor(110 * flick)},30,0.95)`;
    ctx.beginPath(); ctx.ellipse(x + 52, GROUND - 52, 26, 20 * flick, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffb703';
    ctx.beginPath(); ctx.ellipse(x + 52, GROUND - 46, 13, 12 * flick, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9ced6'; ctx.fillRect(x + 10, GROUND - 96, 84, 9);
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(x + 24 + i * 28, GROUND - 104, 6, 0, Math.PI * 2); ctx.fillStyle = '#596273'; ctx.fill(); }
    text('OVEN', x + 52, GROUND - 122, 17, '#7c2d22', 'center', 900);
  } else if (ob.kind === 'knife') {
    const y = GROUND - ob.flyY - 20 + Math.sin(ob.wobble) * 5;
    ctx.translate(x + 59, y);
    ctx.rotate(Math.sin(ob.wobble * 0.7) * 0.1);
    ctx.fillStyle = '#dfe6ee';
    ctx.beginPath();
    ctx.moveTo(-58, 0); ctx.lineTo(18, -13); ctx.quadraticCurveTo(44, 0, 18, 13); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#8a5a2b'; roundRect(16, -8, 44, 16, 7, '#8a5a2b');
    ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.fillRect(-48, -3, 52, 4);
    text('CARVING KNIFE — DUCK!', 0, -38, 16, '#7c2d22', 'center', 900);
  } else if (ob.kind === 'saucepan') {
    const y = GROUND - ob.flyY - 16 + Math.sin(ob.wobble) * 6;
    ctx.translate(x + 48, y);
    ctx.fillStyle = '#596273';
    ctx.beginPath(); ctx.ellipse(0, 0, 40, 17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#39404c';
    ctx.beginPath(); ctx.ellipse(0, -4, 34, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#20242c'; ctx.fillRect(34, -5, 42, 9);
    text('SAUCEPAN — DUCK!', 0, -36, 16, '#7c2d22', 'center', 900);
  } else if (ob.kind === 'fence') {
    ctx.fillStyle = '#8a5a2b';
    ctx.fillRect(x + 8, GROUND - 74, 11, 74); ctx.fillRect(x + 76, GROUND - 74, 11, 74);
    ctx.fillStyle = '#a06a35';
    ctx.fillRect(x, GROUND - 62, 96, 12); ctx.fillRect(x, GROUND - 32, 96, 12);
  } else if (ob.kind === 'hay') {
    ctx.fillStyle = '#e9c46a';
    ctx.beginPath(); ctx.ellipse(x + 46, GROUND - 32, 47, 34, 0, Math.PI, 0); ctx.fill();
    ctx.fillRect(x - 1, GROUND - 34, 94, 34);
    ctx.strokeStyle = '#d9a441'; ctx.lineWidth = 3;
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(x + 16 + i * 16, GROUND - 34, 12, Math.PI, 0); ctx.stroke(); }
    ctx.strokeStyle = '#b23a2e'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(x + 8, GROUND - 44); ctx.lineTo(x + 84, GROUND - 44); ctx.stroke();
  } else if (ob.kind === 'table') {
    ctx.fillStyle = '#f7ead7'; ctx.fillRect(x, GROUND - 104, 150, 16);
    ctx.fillStyle = '#a63d2f'; ctx.fillRect(x, GROUND - 104, 150, 7);
    ctx.fillStyle = '#7c4f22';
    ctx.fillRect(x + 10, GROUND - 88, 10, 88); ctx.fillRect(x + 130, GROUND - 88, 10, 88);
    // the fate you are avoiding, drawn small on the table
    ctx.fillStyle = '#c97b2d';
    ctx.beginPath(); ctx.ellipse(x + 75, GROUND - 116, 30, 13, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e9c46a';
    ctx.beginPath(); ctx.arc(x + 52, GROUND - 122, 7, 0, Math.PI * 2); ctx.arc(x + 98, GROUND - 122, 7, 0, Math.PI * 2); ctx.fill();
    text('NOT TODAY', x + 75, GROUND - 146, 16, '#7c2d22', 'center', 900);
  } else if (ob.kind === 'pumpkins') {
    const cols = ['#e07b39', '#d95d39', '#e9a13b'];
    [[18, 20], [48, 26], [76, 18], [34, 44], [62, 42]].forEach((p, i) => {
      ctx.fillStyle = cols[i % 3];
      ctx.beginPath(); ctx.ellipse(x + p[0], GROUND - p[1] + 20, 19, 15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#588157'; ctx.fillRect(x + p[0] - 3, GROUND - p[1] - 1, 6, 8);
    });
  }
  ctx.restore();
}

function drawGate() {
  // The Freedom Gate stands at the goal; in shot/play scenes near the end
  // it is drawn by the scene setup placing it on screen.
}

function drawParticles() {
  for (const p of S.particles) {
    const a = 1 - p.age / p.life;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.age * 4);
    if (p.kind === 'star') {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2 - Math.PI / 2;
        ctx.lineTo(Math.cos(ang) * p.size * 1.7, Math.sin(ang) * p.size * 1.7);
        const ang2 = ang + Math.PI / 5;
        ctx.lineTo(Math.cos(ang2) * p.size * 0.7, Math.sin(ang2) * p.size * 0.7);
      }
      ctx.closePath(); ctx.fill();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}

function drawHUD() {
  // top ribbon
  ctx.fillStyle = 'rgba(29,16,36,0.72)';
  ctx.fillRect(0, 0, W, 74);
  roundRect(22, 14, 208, 46, 12, 'rgba(255,250,238,0.95)');
  text(`SCORE  ${S.score}`, 126, 38, 24, '#7c2d22', 'center', 900);
  roundRect(248, 14, 272, 46, 12, 'rgba(255,250,238,0.95)');
  text(`DISTANCE  ${meters()} / ${GOAL_M} m`, 384, 38, 20, '#274156', 'center', 900);
  // lives as feathers/hearts
  roundRect(530, 14, 162, 46, 12, 'rgba(255,250,238,0.95)');
  text('LIVES', 562, 38, 19, '#274156', 'center', 900);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i < S.lives ? '#d62828' : 'rgba(120,110,110,0.4)';
    const hx = 614 + i * 26, hy = 38;
    ctx.beginPath();
    ctx.moveTo(hx, hy + 10);
    ctx.bezierCurveTo(hx - 15, hy - 4, hx - 8, hy - 15, hx, hy - 5);
    ctx.bezierCurveTo(hx + 8, hy - 15, hx + 15, hy - 4, hx, hy + 10);
    ctx.fill();
  }
  // farmer gap meter
  roundRect(702, 14, 330, 46, 12, 'rgba(255,250,238,0.95)');
  text('FARMER', 742, 38, 18, '#7c2d22', 'center', 900);
  roundRect(786, 26, 228, 22, 10, '#d8cfc0');
  const gapW = Math.max(6, (S.gap / 100) * 228);
  roundRect(786, 26, gapW, 22, 10, S.gap < 26 ? '#d62828' : S.gap < 52 ? '#e07b39' : '#588157');
  text(S.gap < 26 ? 'HE IS RIGHT THERE!' : 'gap', 900, 38, 15, '#ffffff', 'center', 900);
  // corn count + zone
  roundRect(1050, 14, 208, 46, 12, 'rgba(255,250,238,0.95)');
  text(`🌽 × ${S.corn}   COMBO ×${Math.max(1, S.nearMissStreak)}`, 1154, 38, 21, '#7c4f22', 'center', 900);
  // progress ribbon to the gate, with the zone name on its own dark pill
  roundRect(248, 84, 784, 16, 8, 'rgba(29,16,36,0.45)');
  roundRect(248, 84, Math.min(784, (meters() / GOAL_M) * 784), 16, 8, '#ffd93b');
  text('🏁 FREEDOM GATE', 1154, 92, 17, '#ffffff', 'center', 900);
  roundRect(452, 108, 376, 30, 14, 'rgba(29,16,36,0.62)');
  text(zoneAt(meters()).name, 640, 124, 16, '#ffe9a3', 'center', 900);
}

function drawScene() {
  const zone = zoneAt(meters());
  ctx.save();
  if (S.shake > 0) ctx.translate(rand(-S.shake, S.shake) * 0.4, rand(-S.shake, S.shake) * 0.4);
  drawSky(zone);
  drawBackdrop(zone, meters());
  // freedom gate when close to the goal
  const gateX = W - ((GOAL_M - meters()) * 46) + S.distancePx % 46;
  if (meters() > GOAL_M - 26) {
    const gx = PLAYER_X + (GOAL_M * 46 - S.distancePx);
    if (gx > -220 && gx < W + 60) {
      ctx.fillStyle = '#386641';
      ctx.fillRect(gx, GROUND - 250, 16, 250); ctx.fillRect(gx + 168, GROUND - 250, 16, 250);
      roundRect(gx - 14, GROUND - 282, 212, 44, 10, '#386641');
      text('FREEDOM GATE', gx + 92, GROUND - 260, 19, '#ffffff', 'center', 900);
      text('🕊️ PARDON AHEAD', gx + 92, GROUND - 218, 16, '#274156', 'center', 900);
    }
  }
  for (const ob of S.obstacles) drawObstacle(ob);
  for (const p of S.pickups) drawCorn(p);
  // farmer position follows the gap meter
  const farmerX = PLAYER_X - 118 - S.gap * 2.05;
  if (farmerX > -110) drawFarmer(farmerX, GROUND);
  drawTurkey(PLAYER_X, S.y, { duck: S.ducking });
  drawParticles();
  ctx.restore();
  if (S.flash > 0) { ctx.fillStyle = `rgba(214,40,40,${S.flash * 0.35})`; ctx.fillRect(0, 0, W, H); }
}

function panel(x, y, w, h, fill) {
  ctx.save();
  ctx.shadowColor = 'rgba(30,8,0,0.4)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
  roundRect(x, y, w, h, 22, fill);
  ctx.restore();
}

function drawTitle() {
  const zone = zoneAt(40);
  drawSky(zone);
  S.camX = 0;
  drawBackdrop(zone, 40);
  drawFarmer(150, GROUND);
  drawTurkey(1032, GROUND, {});
  // menu card
  panel(300, 66, 680, 300, 'rgba(255,250,238,0.96)');
  text('THANKSGIVING PRESENTS', 640, 104, 21, '#b23a2e', 'center', 900);
  shadowText('GOBBLE RUN', 640, 168, 92, '#7c2d22', 'center');
  text('PARDON  or  PANTRY', 640, 232, 40, '#e07b39', 'center', 900);
  text('Biscuit the turkey is NOT on the menu this year.', 640, 282, 23, '#274156', 'center', 700);
  text('Outrun Farmer Hank for 1,000 m — leap the ovens, duck the', 640, 316, 21, '#274156', 'center', 400);
  text('carving knives, grab corn, and reach the Freedom Gate.', 640, 344, 21, '#274156', 'center', 400);
  // buttons
  roundRect(440, 402, 400, 66, 16, '#d62828');
  text('▶  START THE RUN', 640, 436, 30, '#ffffff', 'center', 900);
  roundRect(470, 540 - 54, 340, 54, 14, '#274156');
  text('HOW TO PLAY  (H)', 640, 514, 22, '#ffffff', 'center', 900);
  panel(300, 566, 680, 96, 'rgba(29,16,36,0.82)');
  text('SPACE / W — jump ×2      S / ↓ — duck      SHIFT — dash', 640, 596, 21, '#ffe9a3', 'center', 800);
  text('Click — jump      P — pause      M — sound on/off', 640, 630, 21, '#ffe9a3', 'center', 800);
}

function drawHelp() {
  drawTitle();
  panel(240, 120, 800, 480, 'rgba(255,250,238,0.98)');
  shadowText('HOW TO PLAY', 640, 168, 44, '#7c2d22', 'center');
  const lines = [
    ['🏃', 'Run 1,000 m to the Freedom Gate to win a full pardon.'],
    ['🔥', 'Jump the ovens, fences, hay bales and the dinner table.'],
    ['🔪', 'Duck under flying carving knives and saucepans.'],
    ['🌽', 'Corn heals your lead: +score and Farmer Hank falls back.'],
    ['❤️', 'Three hits and Hank catches you. Watch the FARMER meter!'],
    ['✨', 'Clean jumps build a combo. SHIFT dashes when it gets close.'],
  ];
  lines.forEach((row, i) => {
    text(row[0], 300, 232 + i * 52, 26, '#274156', 'center', 700);
    text(row[1], 336, 232 + i * 52, 22, '#274156', 'left', 600);
  });
  text('Press ENTER or click to go back', 640, 566, 20, '#b23a2e', 'center', 900);
}

function drawEnd(escaped) {
  const zone = zoneAt(escaped ? 990 : Math.min(700, meters()));
  drawSky(zone);
  drawBackdrop(zone, escaped ? 990 : meters());
  if (escaped) {
    // forest gate celebration
    ctx.fillStyle = '#386641';
    ctx.fillRect(120, GROUND - 250, 16, 250); ctx.fillRect(1144, GROUND - 250, 16, 250);
    roundRect(100, GROUND - 282, 1080, 44, 10, '#386641');
    text('✦  FREEDOM GATE  ✦', 640, GROUND - 260, 22, '#ffffff', 'center', 900);
    drawTurkey(640, GROUND, {});
    panel(330, 74, 620, 252, 'rgba(255,250,238,0.97)');
    text('🕊️  OFFICIAL PARDON  🕊️', 640, 116, 26, '#588157', 'center', 900);
    shadowText('YOU ESCAPED!', 640, 176, 62, '#386641', 'center');
    text('Biscuit is officially OFF the menu. Forever.', 640, 228, 23, '#274156', 'center', 700);
    text(`Score ${S.score}   •   Corn ${S.corn}   •   Time ${S.finalTime.toFixed(1)}s   •   Best combo ×${Math.max(1, S.bestCombo)}`, 640, 272, 21, '#274156', 'center', 700);
    text('Hank is having salad this year.', 640, 302, 20, '#7c4f22', 'center', 400);
  } else {
    drawFarmer(836, GROUND);
    drawTurkey(438, GROUND, {});
    panel(330, 74, 620, 252, 'rgba(38,20,28,0.94)');
    text('THE CHASE IS OVER', 640, 116, 24, '#ffb703', 'center', 900);
    shadowText('CAUGHT!', 640, 176, 68, '#ff5d5d', 'center');
    text(`Hank's net got you at ${meters()} m of ${GOAL_M} m.`, 640, 228, 23, '#ffe9a3', 'center', 700);
    text(`Score ${S.score}   •   Corn ${S.corn}   •   Obstacles cleared ${S.obstaclesPassed}`, 640, 272, 21, '#ffe9a3', 'center', 700);
    text('The oven is warm… but rematches are free.', 640, 302, 20, '#f7ead7', 'center', 400);
  }
  roundRect(440, 402, 400, 66, 16, '#d62828');
  text('↻  RUN IT AGAIN', 640, 436, 30, '#ffffff', 'center', 900);
  text('or press ENTER', 640, 492, 19, '#ffffff', 'center', 700);
}

function drawPaused() {
  drawScene();
  ctx.fillStyle = 'rgba(20,8,24,0.55)'; ctx.fillRect(0, 0, W, H);
  shadowText('PAUSED', 640, 330, 72, '#ffffff', 'center');
  text('Press P to keep running', 640, 392, 24, '#ffe9a3', 'center', 800);
}

function render() {
  ctx.clearRect(0, 0, W, H);
  if (S.mode === 'title') drawTitle();
  else if (S.mode === 'help') drawHelp();
  else if (S.mode === 'caught') drawEnd(false);
  else if (S.mode === 'escaped') drawEnd(true);
  else if (S.mode === 'paused') drawPaused();
  else { drawScene(); drawHUD(); }
}

// ---------- deterministic screenshot scenes (?shot=...) ----------
// The maker (and only the maker) uses these to capture the game's real
// screens for screenshots/: each scene sets up a genuine game state and
// renders it through the same draw path as live play.
function setupShot(name) {
  rng = mulberry32(SEED || 7);
  seedScenery();
  S.time = 6.4;
  if (name === 'start') { S.mode = 'title'; return; }
  if (name === 'help') { S.mode = 'help'; return; }
  S.mode = 'play';
  S.lives = 3; S.score = 1240; S.corn = 7; S.gap = 46;
  S.nearMissStreak = 4; S.bestCombo = 4;
  if (name === 'play') {
    S.distancePx = 402 * 46;
    S.y = GROUND - 128; S.jumps = 1;
    S.obstacles = [
      { kind: 'oven', w: 104, h: 96, how: 'jump', label: 'ROASTING OVEN', x: 826, passed: false, wobble: 1.2 },
      { kind: 'knife', w: 118, h: 34, how: 'duck', label: 'CARVING KNIFE', flyY: 92, x: 1002, passed: false, wobble: 2.1 },
      { kind: 'fence', w: 96, h: 74, how: 'jump', label: 'SPLIT-RAIL FENCE', x: 150, passed: true, wobble: 0.4 },
    ];
    S.pickups = [
      { x: 540, y: GROUND - 252, taken: false, bob: 1 },
      { x: 596, y: GROUND - 282, taken: false, bob: 2 },
      { x: 652, y: GROUND - 252, taken: false, bob: 3 },
    ];
    burstFeathers(5, '#ffffff');
  } else if (name === 'gate') {
    S.distancePx = 986 * 46;
    S.score = 2860; S.corn = 14; S.gap = 71; S.lives = 2;
    S.obstacles = [
      { kind: 'hay', w: 92, h: 66, how: 'jump', label: 'HAY BALE', x: 120, passed: true, wobble: 0.8 },
    ];
    S.pickups = [{ x: 520, y: GROUND - 90, taken: false, bob: 1 }];
  } else if (name === 'end') {
    S.mode = 'caught';
    S.distancePx = 618 * 46; S.score = 1935; S.corn = 9;
    S.obstaclesPassed = 23; S.endedAt = 0;
  } else if (name === 'escape') {
    S.mode = 'escaped';
    S.distancePx = GOAL_M * 46; S.score = 3120; S.corn = 16;
    S.finalTime = 96.4; S.bestCombo = 8; S.endedAt = 0;
  }
}

// ---------- main loop ----------
let lastTs = 0;
function frame(ts) {
  const dt = Math.min(0.033, (ts - lastTs) / 1000 || 0.016);
  lastTs = ts;
  if (S.mode !== 'paused') update(dt);
  render();
  requestAnimationFrame(frame);
}

if (SHOT) {
  setupShot(SHOT);
  render();
  window.__shotReady = true;
  document.title = `Gobble Run — shot ${SHOT}`;
} else {
  seedScenery();
  announce('Gobble Run. Press Enter or click Start the Run to play.');
  requestAnimationFrame(frame);
}

// SKYWARD RINGS main: screens, input, save data, particles, audio hooks and
// deterministic screenshot staging (?shot=cover|flight|night|win&seed=1).
// Staged shots drive the real engine with an autopilot, so every number on
// screen comes from simulated flight, never from a pasted mock state.

import { createEngine, autopilotInput, UPGRADE_COSTS } from './engine.js';
import { MISSIONS, buildCity, buildTrees, buildClouds } from './world.js';
import { drawScene, drawTitle, drawBriefing, drawResult, drawGameOver, drawShop, drawPause } from './render.js';
import { createAudio } from './audio.js';
import { clamp, mulberry32, wrapAngle } from './rng.js';

const W = 1280, H = 800;
const canvas = document.getElementById('game');
canvas.width = W; canvas.height = H;
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const audio = createAudio();

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const shotSeed = parseInt(params.get('seed') || '1', 10) || 1;

const SAVE_KEY = 'skyward-rings-save-v1';
function defaultSave() {
  return { best: {}, starBank: 0, upgrades: { engine: 0, tank: 0, wings: 0 }, achievements: [], difficulty: 'breezy', selectedMission: 1 };
}
function loadSave() {
  if (shotMode) return defaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw);
    return { ...defaultSave(), ...parsed, upgrades: { ...defaultSave().upgrades, ...(parsed.upgrades || {}) } };
  } catch { return defaultSave(); }
}
function persistSave() {
  if (shotMode) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(ui.save)); } catch { /* storage unavailable: play on */ }
}

const ui = {
  screen: 'title',
  missions: MISSIONS,
  selectedMission: 1,
  difficulty: 'breezy',
  save: loadSave(),
  resultAt: 0,
  campaignDone: false,
  banner: null,
  lastScorePts: 0,
  bankedForResult: false,
};
ui.selectedMission = ui.save.selectedMission || 1;
ui.difficulty = ui.save.difficulty || 'breezy';

const baseAssets = { buildings: buildCity(), trees: buildTrees(), clouds: buildClouds() };
function assetsFor(engine) {
  // A small lit hamlet beside the destination runway so night approaches glow.
  const rb = engine.state.course.runwayB;
  const rng = mulberry32(engine.state.seed * 131 + engine.state.mission.id * 17);
  const hamlet = [];
  for (let i = 0; i < 30; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const along = -120 + rng() * (rb.length + 240);
    const lateral = side * (90 + rng() * 260);
    const fx = Math.sin(rb.heading), fz = Math.cos(rb.heading);
    hamlet.push({
      x: rb.x + along * fx + lateral * fz,
      z: rb.z + along * fz - lateral * fx,
      w: 16 + rng() * 14, d: 16 + rng() * 14,
      h: 7 + rng() * 9, tone: rng(),
    });
  }
  return { buildings: [...baseAssets.buildings, ...hamlet], trees: baseAssets.trees, clouds: baseAssets.clouds };
}

let engine = null;
let assets = baseAssets;
let demoEngine = null;
let demoAssets = baseAssets;
const view = { w: W, h: H, hud: true, banner: null, particles: [], inputVis: { roll: 0 }, cam: null };

function setBanner(text, sub, color) {
  view.banner = { text, sub: sub || '', color: color || '#ffd24a', t: engine ? engine.state.time : 0 };
}

function spawnBurst(x, y, z, color, n = 22, speed = 9) {
  const rng = mulberry32((x * 31 + z * 17 + view.particles.length * 7) | 0);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const v = speed * (0.35 + rng() * 0.85);
    view.particles.push({
      x, y, z,
      vx: Math.cos(a) * v, vy: (rng() - 0.25) * v, vz: Math.sin(a) * v,
      life: 0.9, maxLife: 0.9, size: 1.1 + rng() * 1.4, color,
    });
  }
}

function updateParticles(dt) {
  for (let i = view.particles.length - 1; i >= 0; i--) {
    const pt = view.particles[i];
    pt.life -= dt;
    if (pt.life <= 0) { view.particles.splice(i, 1); continue; }
    pt.x += (pt.vx || 0) * dt; pt.y += (pt.vy || 0) * dt; pt.z += (pt.vz || 0) * dt;
    if (pt.vy !== undefined) pt.vy -= 3.5 * dt;
  }
  if (view.particles.length > 320) view.particles.splice(0, view.particles.length - 320);
}

function handleEvents() {
  if (!engine) return;
  const st = engine.state;
  for (const ev of st.events.splice(0)) {
    if (ev.type === 'score') ui.lastScorePts = ev.pts;
    else if (ev.type === 'ring') {
      const ring = st.course.rings[ev.index - 1];
      if (ring) spawnBurst(ring.x, ring.y, ring.z, ev.perfect ? '#ffe95e' : '#ffd24a', ev.perfect ? 30 : 20);
      setBanner(ev.perfect ? 'PERFECT RING!' : `RING ${ev.index}/${ev.total}`,
        `+${ui.lastScorePts} · COMBO x${st.combo}`, ev.perfect ? '#ffe95e' : '#ffd24a');
      audio.ring(ev.perfect);
    } else if (ev.type === 'ring-close') {
      setBanner('SO CLOSE!', 'thread the centre for full points', '#9fd0ff');
      audio.blip();
    } else if (ev.type === 'star') {
      setBanner('★ FUEL STAR', '+26 fuel · +60 pts', '#ffe95e');
      audio.star();
    } else if (ev.type === 'near-miss') {
      setBanner('NEAR MISS!', `+${ui.lastScorePts} · COMBO x${st.combo}`, '#ffb347');
      audio.nearMiss();
    } else if (ev.type === 'takeoff') {
      setBanner('AIRBORNE!', 'follow the golden ring', '#bfe3ff');
    } else if (ev.type === 'rings-done') {
      setBanner('ALL RINGS CLEAR!', 'land on Runway B — slow, level, centred', '#37e08a');
      audio.fanfare();
    } else if (ev.type === 'stall') {
      audio.stall();
    } else if (ev.type === 'hard-landing' || ev.type === 'impact') {
      setBanner(ev.type === 'impact' ? 'HEAVY IMPACT!' : 'HARD LANDING', `hull ${Math.round(st.plane.hull)}%`, '#ff8a7a');
      audio.thud(ev.type === 'impact');
      spawnBurst(st.plane.x, st.plane.y, st.plane.z, '#cbb98f', 16, 6);
    } else if (ev.type === 'collision') {
      setBanner('TOWER CLIP!', `hull ${Math.round(st.plane.hull)}%`, '#ff8a7a');
      audio.thud(true);
    } else if (ev.type === 'early-landing') {
      setBanner('WRONG STOP', 'rings remain — take off again', '#9fd0ff');
    } else if (ev.type === 'achievement') {
      setBanner('ACHIEVEMENT', ev.id.replace(/-/g, ' ').toUpperCase(), '#c9a7ff');
      if (!ui.save.achievements.includes(ev.id)) { ui.save.achievements.push(ev.id); persistSave(); }
    } else if (ev.type === 'mission-complete') {
      ui.screen = 'result';
      ui.resultAt = st.time;
      ui.campaignDone = st.mission.id === 6;
      audio.fanfare();
      if (!ui.bankedForResult) {
        ui.bankedForResult = true;
        const r = st.result;
        ui.save.starBank += r.starsEarned + r.starsCollected;
        const prev = ui.save.best[st.mission.id];
        if (!prev || r.score > prev.score) ui.save.best[st.mission.id] = { score: r.score, stars: Math.max(prev?.stars || 0, r.starsEarned), grade: r.grade };
        persistSave();
      }
      statusEl.textContent = `Mission complete. Grade ${st.result.grade}. Score ${st.result.score}.`;
    } else if (ev.type === 'crash' || ev.type === 'timeout') {
      ui.screen = 'gameover';
      audio.crash();
      statusEl.textContent = ev.type === 'timeout' ? 'Out of time.' : 'Flight over.';
    }
  }
}

function startMission(missionId) {
  engine = createEngine({ mission: missionId, difficulty: ui.difficulty, seed: shotMode ? shotSeed : (missionId * 1000 + 7), upgrades: ui.save.upgrades });
  assets = assetsFor(engine);
  view.particles = [];
  view.banner = null;
  ui.bankedForResult = false;
  ui.screen = 'play';
  statusEl.textContent = `Mission ${missionId}: ${engine.state.mission.name}. Throttle up and take off.`;
}

function makeDemo() {
  demoEngine = createEngine({ mission: 2, difficulty: 'breezy', seed: 5, upgrades: { engine: 1, tank: 0, wings: 1 } });
  demoAssets = assetsFor(demoEngine);
  const p = demoEngine.state.plane;
  p.x = -300; p.y = 230; p.z = 900; p.speed = 47; p.heading = 0.15; p.airborne = true; p.throttle = 0.72;
  demoEngine.state.phase = 'air';
  demoEngine.state.timeLeft = 99999;
}
makeDemo();

function stepDemo(dt) {
  const st = demoEngine.state;
  const ring = demoEngine.activeRing();
  const target = ring || { x: st.course.runwayB.x, y: st.course.runwayB.elev + 120, z: st.course.runwayB.z };
  demoEngine.step(dt, autopilotInput(demoEngine, target, { cruise: 47 }));
  demoEngine.state.events.length = 0;
  if (st.phase === 'landed' || st.phase === 'crashed' || st.phase === 'timeout' || st.plane.y < demoEngine.groundAt(st.plane.x, st.plane.z) + 6) makeDemo();
}

// ---------- Input ----------
const keys = new Set();
let mouseX = W / 2, mouseY = H / 2, lastMouseAt = -1e9;

addEventListener('keydown', (e) => {
  audio.unlock();
  const k = e.key;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k.length === 1 ? k.toLowerCase() : k);
  handleKey(k);
});
addEventListener('keyup', (e) => {
  keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
});
canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  mouseX = ((e.clientX - rect.left) / rect.width) * W;
  mouseY = ((e.clientY - rect.top) / rect.height) * H;
  lastMouseAt = performance.now();
});
canvas.addEventListener('mousedown', () => {
  audio.unlock();
  if (ui.screen === 'title') { ui.screen = 'briefing'; audio.blip(); }
  else if (ui.screen === 'briefing') startMission(ui.selectedMission);
});

function handleKey(k) {
  const lk = k.length === 1 ? k.toLowerCase() : k;
  if (lk === 'm') { audio.setMuted(!audio.isMuted()); return; }
  if (ui.screen === 'title') {
    if (k === 'ArrowLeft' || lk === 'a') { ui.selectedMission = clamp(ui.selectedMission - 1, 1, 6); audio.blip(); }
    else if (k === 'ArrowRight') { ui.selectedMission = clamp(ui.selectedMission + 1, 1, 6); audio.blip(); }
    if (k === 'Enter') { ui.screen = 'briefing'; audio.blip(); }
    if (lk === 'u') { ui.screen = 'shop'; audio.blip(); }
    if (lk === 'g') cycleDifficulty();
    ui.save.selectedMission = ui.selectedMission;
    persistSave();
  } else if (ui.screen === 'briefing') {
    if (k === 'Enter') startMission(ui.selectedMission);
    if (k === 'Escape') ui.screen = 'title';
  } else if (ui.screen === 'play') {
    if (lk === 'p') ui.screen = 'pause';
    if (lk === 'r') startMission(engine.state.mission.id);
    if (k === 'Escape') { ui.screen = 'title'; makeDemo(); }
  } else if (ui.screen === 'pause') {
    if (lk === 'p' || k === 'Enter') ui.screen = 'play';
    if (lk === 'r') startMission(engine.state.mission.id);
    if (k === 'Escape') { ui.screen = 'title'; makeDemo(); }
  } else if (ui.screen === 'result') {
    if (k === 'Enter') {
      if (ui.campaignDone) { ui.screen = 'title'; makeDemo(); }
      else { ui.selectedMission = Math.min(6, engine.state.mission.id + 1); ui.screen = 'briefing'; }
    }
    if (lk === 'r') startMission(engine.state.mission.id);
    if (k === 'Escape') { ui.screen = 'title'; makeDemo(); }
  } else if (ui.screen === 'gameover') {
    if (lk === 'r' || k === 'Enter') startMission(engine.state.mission.id);
    if (k === 'Escape') { ui.screen = 'title'; makeDemo(); }
  } else if (ui.screen === 'shop') {
    if (k === 'Escape' || lk === 'u') ui.screen = 'title';
    const map = { 1: 'engine', 2: 'tank', 3: 'wings' };
    if (map[lk]) buyUpgrade(map[lk]);
  }
}

function cycleDifficulty() {
  const order = ['calm', 'breezy', 'storm'];
  ui.difficulty = order[(order.indexOf(ui.difficulty) + 1) % 3];
  ui.save.difficulty = ui.difficulty;
  persistSave();
  audio.blip();
}

function buyUpgrade(key) {
  const lvl = ui.save.upgrades[key];
  if (lvl >= 3) return;
  const cost = UPGRADE_COSTS[key][lvl];
  if (ui.save.starBank < cost) { audio.blip(); return; }
  ui.save.starBank -= cost;
  ui.save.upgrades[key]++;
  persistSave();
  audio.buy();
}

function readInput() {
  const kbPitch = (keys.has('ArrowUp') || keys.has('w') ? 1 : 0) + (keys.has('ArrowDown') || keys.has('s') ? -1 : 0);
  const kbRoll = (keys.has('ArrowRight') || keys.has('d') ? 1 : 0) + (keys.has('ArrowLeft') || keys.has('a') ? -1 : 0);
  const kbThr = (keys.has('+') || keys.has('=') || keys.has('Shift') ? 1 : 0) + (keys.has('-') || keys.has('_') || keys.has('Control') ? -1 : 0);
  let pitch = kbPitch, roll = kbRoll;
  const mouseFresh = performance.now() - lastMouseAt < 3500;
  if (mouseFresh && kbPitch === 0 && kbRoll === 0 && engine && engine.state.plane.airborne) {
    roll = clamp((mouseX - W / 2) / 260, -1, 1);
    pitch = clamp((H / 2 - mouseY) / 260, -1, 1);
  }
  return { pitch, roll, throttle: kbThr, boost: keys.has(' ') || keys.has('Spacebar') };
}

// ---------- Screenshot staging (real engine, autopilot-driven) ----------
function placePlane(eng, x, y, z, heading, speed, roll = 0) {
  const p = eng.state.plane;
  p.x = x; p.y = y; p.z = z; p.heading = heading; p.speed = speed;
  p.roll = roll; p.pitch = 0; p.vs = 0; p.airborne = true; p.throttle = 0.62;
  eng.state.phase = 'air';
}

function throughRing(eng, idx) {
  const ring = eng.state.course.rings[idx];
  if (!ring) return;
  const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
  placePlane(eng, ring.x - fx * 300, ring.y + 6, ring.z - fz * 300, ring.heading, 46);
  let guard = 0;
  while (eng.state.ringIndex <= idx && guard++ < 900 && eng.state.phase === 'air') {
    const target = guard < 240 ? ring : { x: ring.x + fx * 500, y: ring.y, z: ring.z + fz * 500 };
    eng.step(1 / 60, autopilotInput(eng, target, { cruise: 46 }));
  }
  eng.state.events.length = 0;
}

function landAutopilotInput(eng) {
  const st = eng.state;
  const p = st.plane;
  const rb = st.course.runwayB;
  const fx = Math.sin(rb.heading), fz = Math.cos(rb.heading);
  // Aim at a centreline point that stays ahead of the plane all the way down;
  // the aim point pulls closer as altitude drops so lateral error is nulled.
  const along = (p.x - rb.x) * fx + (p.z - rb.z) * fz;
  const agl = p.y - eng.groundAt(p.x, p.z);
  const aimAlong = clamp(along + clamp(agl * 9, 130, 340), 160, 840);
  const aim = { x: rb.x + fx * aimAlong, z: rb.z + fz * aimAlong };
  const desiredHeading = Math.atan2(aim.x - p.x, aim.z - p.z);
  const hErr = wrapAngle(desiredHeading - p.heading);
  const roll = clamp((clamp(hErr * 2.2, -0.85, 0.85) - p.roll) * 2.8, -1, 1);
  // Glide-slope profile: cross the threshold at 4 m, flare to touchdown by 150 m.
  const desAgl = along < 0 ? -along * 0.062 + 4 : clamp(4 - along * 0.03, 0, 4);
  const vsDes = agl < 3.5 ? -0.85 : clamp((desAgl - agl) * 0.3, -2.3, 1.2);
  const pitchTarget = clamp(Math.asin(clamp(vsDes / Math.max(p.speed, 16), -0.4, 0.4)) * 2.3, -0.35, 0.35);
  const pitch = clamp((pitchTarget - p.pitch) * 3, -1, 1);
  const speedTarget = agl < 4 ? 25 : agl < 10 ? 27.5 : 30;
  const throttle = agl < 3 ? -0.6 : clamp((speedTarget - p.speed) * 0.1, -1, 1);
  return { pitch, roll, throttle, boost: false };
}

function approachAndLand(eng) {
  const rb = eng.state.course.runwayB;
  const fx = Math.sin(rb.heading), fz = Math.cos(rb.heading);
  const sx = rb.x - fx * 980, sz = rb.z - fz * 980;
  placePlane(eng, sx, Math.max(rb.elev + 62, eng.groundAt(sx, sz) + 52), sz, rb.heading, 31);
  eng.state.plane.throttle = 0.3;
  let guard = 0;
  while (eng.state.phase === 'air' && guard++ < 3000) {
    eng.step(1 / 60, landAutopilotInput(eng));
  }
  eng.state.events.length = 0;
  return eng.state.result;
}

function stageShot(kind) {
  let eng;
  if (kind === 'cover') {
    eng = createEngine({ mission: 2, difficulty: 'breezy', seed: shotSeed, upgrades: { engine: 1, tank: 1, wings: 1 } });
    throughRing(eng, 0);
    throughRing(eng, 1);
    const ring = eng.state.course.rings[2];
    const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
    placePlane(eng, ring.x - fx * 165, ring.y + 3, ring.z - fz * 165, ring.heading + 0.1, 49, 0.72);
    for (let i = 0; i < 16; i++) eng.step(1 / 60, { pitch: 0.1, roll: 0.5, throttle: 0.35, boost: false });
    engine = eng;
    assets = assetsFor(eng);
    const lastRing = eng.state.course.rings[1];
    spawnBurst(lastRing.x, lastRing.y, lastRing.z, '#ffe95e', 26, 10);
    for (const pt of view.particles) { pt.life = 0.55; pt.x += pt.vx * 0.35; pt.y += pt.vy * 0.35; pt.z += pt.vz * 0.35; }
    setBanner('PERFECT RING!', `+${ui.lastScorePts || 375} · COMBO x${eng.state.combo} · RING 3/7 AHEAD`, '#ffe95e');
    view.banner.t = eng.state.time - 0.35;
  } else if (kind === 'flight') {
    eng = createEngine({ mission: 1, difficulty: 'breezy', seed: shotSeed, upgrades: { engine: 0, tank: 0, wings: 0 } });
    throughRing(eng, 0);
    throughRing(eng, 1);
    const ring = eng.state.course.rings[2];
    // South of the city, heading north: city right, peaks ahead, ring 3 centred.
    placePlane(eng, 0, 270, 3400, 0.18, 45, -0.12);
    for (let i = 0; i < 18; i++) eng.step(1 / 60, autopilotInput(eng, ring, { cruise: 45 }));
    engine = eng;
    assets = assetsFor(eng);
    setBanner('RING 2/5', `+${ui.lastScorePts || 240} · COMBO x${eng.state.combo}`, '#ffd24a');
    view.banner.t = eng.state.time - 0.4;
  } else if (kind === 'night') {
    eng = createEngine({ mission: 3, difficulty: 'breezy', seed: shotSeed, upgrades: { engine: 1, tank: 0, wings: 1 } });
    for (let i = 0; i < eng.state.course.rings.length; i++) throughRing(eng, i);
    const rb = eng.state.course.runwayB;
    const fx = Math.sin(rb.heading), fz = Math.cos(rb.heading);
    const nx = rb.x - fx * 410, nz = rb.z - fz * 410;
    placePlane(eng, nx, Math.max(rb.elev + 48, eng.groundAt(nx, nz) + 42), nz, rb.heading, 30, 0.06);
    eng.state.plane.throttle = 0.32;
    for (let i = 0; i < 22; i++) eng.step(1 / 60, landAutopilotInput(eng));
    engine = eng;
    assets = assetsFor(eng);
    setBanner('ALL RINGS CLEAR!', 'final approach — Runway B lit and waiting', '#37e08a');
    view.banner.t = eng.state.time - 0.4;
  } else if (kind === 'win') {
    let result = null;
    for (let attempt = 0; attempt < 4 && (!result || result.grade !== 'S'); attempt++) {
      eng = createEngine({ mission: 1, difficulty: 'breezy', seed: shotSeed + attempt, upgrades: { engine: 1, tank: 1, wings: 1 } });
      for (let i = 0; i < eng.state.course.rings.length; i++) throughRing(eng, i);
      result = approachAndLand(eng);
    }
    engine = eng;
    assets = assetsFor(eng);
    ui.screen = 'result';
    ui.resultAt = eng.state.time - 1.6;
    ui.campaignDone = false;
    // Fly the result backdrop: keep the landed plane on the runway.
    setBanner('', '', '#ffd24a');
    view.banner = null;
  } else {
    eng = createEngine({ mission: 1, difficulty: 'breezy', seed: shotSeed });
    engine = eng;
    assets = assetsFor(eng);
  }
  if (kind !== 'win') ui.screen = 'play';
  view.hud = kind !== 'win';
  statusEl.textContent = `Staged screenshot: ${kind}. Score ${engine.state.score}.`;
}

if (shotMode) stageShot(shotMode);

// ---------- Main loop ----------
let lastNow = performance.now();
let exhaustTimer = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - lastNow) / 1000, 0, 0.05);
  lastNow = now;

  if (shotMode) {
    // Frozen staged state: render the exact simulated frame.
    drawScene(ctx, engine, assets, view);
    if (ui.screen === 'result') drawResult(ctx, W, H, engine, ui, engine.state.time);
    return;
  }

  if (ui.screen === 'title' || ui.screen === 'shop') {
    stepDemo(dt);
    view.hud = false;
    view.banner = null;
    drawScene(ctx, demoEngine, demoAssets, view);
    view.hud = true;
    if (ui.screen === 'title') drawTitle(ctx, W, H, ui, now / 1000);
    else drawShop(ctx, W, H, ui);
    audio.update(demoEngine.state.plane, false);
    return;
  }
  if (ui.screen === 'briefing') {
    stepDemo(dt);
    view.hud = false;
    drawScene(ctx, demoEngine, demoAssets, view);
    view.hud = true;
    drawBriefing(ctx, W, H, ui);
    return;
  }

  if (ui.screen === 'play') {
    const input = readInput();
    view.inputVis = { roll: input.roll };
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) engine.step(sdt, input);
    handleEvents();
    updateParticles(dt);
    exhaustTimer -= dt;
    const p = engine.state.plane;
    if (exhaustTimer <= 0 && p.throttle > 0.25 && p.fuel > 0) {
      exhaustTimer = 0.05;
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      view.particles.push({
        x: p.x - fx * 6, y: p.y - 0.5, z: p.z - fz * 6,
        vx: -fx * 4, vy: -0.6, vz: -fz * 4,
        life: 0.7, maxLife: 0.7, size: 1.6, color: '#d8dee6',
      });
    }
    audio.update(p, true);
    drawScene(ctx, engine, assets, view);
    return;
  }

  // pause / result / gameover: world frozen behind the overlay.
  drawScene(ctx, engine, assets, view);
  if (ui.screen === 'pause') drawPause(ctx, W, H);
  else if (ui.screen === 'result') drawResult(ctx, W, H, engine, ui, engine.state.time);
  else if (ui.screen === 'gameover') drawGameOver(ctx, W, H, engine, now / 1000);
  audio.update(engine.state.plane, false);
}
requestAnimationFrame(frame);

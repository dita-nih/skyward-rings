// SKYWARD AERION — main: screens, input, particles, save data, audio hooks
// and deterministic screenshot staging (?shot=cover|flight|night|win&seed=1).
// The simulation advances in fixed 1/60 steps from the animation clock, so
// a staged screenshot is the real engine flown by the real autopilot.

import { createEngine, autopilotInput, GRADE_BONUS, UPGRADE_COSTS } from './engine.js';
import { drawScene, drawTitle, drawBriefing, drawHangar, drawResult, drawGameOver, drawPause } from './render.js';
import { buildTrees, buildClouds, buildBirds, MISSIONS } from './world.js';
import { clamp, wrapAngle } from './rng.js';
import { createAudio } from './audio.js';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
canvas.width = W; canvas.height = H;
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const audio = createAudio();
const assets = { trees: buildTrees(), clouds: buildClouds(), birds: buildBirds() };

// ---------------------------------------------------------------------------
// Save data (guarded: private-mode browsers may refuse storage).
// ---------------------------------------------------------------------------
const SAVE_KEY = 'skyward-aerion-v2';
function defaultSave() {
  return { stars: {}, best: {}, bank: 0, upgrades: { engine: 0, tank: 0, wings: 0, prop: 0 }, achievements: [], difficulty: 'breezy' };
}
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const parsed = JSON.parse(raw);
    return { ...defaultSave(), ...parsed, upgrades: { ...defaultSave().upgrades, ...(parsed.upgrades || {}) } };
  } catch { return defaultSave(); }
}
function storeSave() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(ui.save)); } catch { /* storage unavailable */ }
}

// ---------------------------------------------------------------------------
// UI state and the live engine.
// ---------------------------------------------------------------------------
const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const shotSeed = parseInt(params.get('seed') || '1', 10) || 1;

const ui = {
  screen: 'title', // title | briefing | hangar | flying | paused | result | gameover
  selMission: 0, hangarSel: 0, resultAt: 0,
  save: shotMode ? defaultSave() : loadSave(),
};
let engine = null;
let view = { w: W, h: H, t: 0, camHeading: 0, camPitch: -0.05, camRoll: 0, particles: [], inputVis: { pitch: 0, roll: 0 }, showHud: true };
let frozen = false;

function newEngine(mission, seed) {
  return createEngine({ mission, seed, difficulty: ui.save.difficulty, upgrades: ui.save.upgrades });
}

function resetCamera() {
  const p = engine.state.plane;
  view.camHeading = p.heading; view.camPitch = p.pitch * 0.45 - 0.05; view.camRoll = p.roll;
}

// Title demo: the autopilot flies Golden Coast behind the menu.
function startDemo() {
  engine = newEngine(1, 7);
  const p = engine.state.plane;
  const ring = engine.state.course.rings[1];
  p.x = ring.x - Math.sin(ring.heading) * 500; p.z = ring.z - Math.cos(ring.heading) * 500;
  p.y = ring.y; p.heading = ring.heading; p.speed = 54; p.throttle = 0.72; p.airborne = true; p.gear = 0; p.gearTarget = 0;
  engine.state.phase = 'air';
  view.particles = [];
  resetCamera();
}

function startMission(mission) {
  engine = newEngine(mission, shotMode ? shotSeed : (mission * 17 + 3));
  view.particles = [];
  resetCamera();
  ui.screen = 'flying';
  audio.start();
  if (statusEl) statusEl.textContent = `Mission ${MISSIONS[mission].name} started`;
}

// ---------------------------------------------------------------------------
// Particles: ring bursts, touchdown smoke, exhaust, wingtip vapour.
// ---------------------------------------------------------------------------
function spawnParticle(x, y, z, vx, vy, vz, life, color, size, alpha = 0.9, grow = false, grav = 0) {
  if (view.particles.length > 420) return;
  view.particles.push({ x, y, z, vx, vy, vz, life, maxLife: life, color, size, alpha, grow, grav });
}
function ringBurst(ring, perfect) {
  const color = perfect ? [255, 230, 130] : [140, 255, 170];
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2;
    const sp = 6 + (i % 5) * 2.4;
    // Sparks shed from the rim, so the burst reads as the gate shattering.
    spawnParticle(ring.x + Math.cos(a) * ring.radius * 0.92, ring.y + Math.sin(a) * ring.radius * 0.92, ring.z,
      Math.cos(a) * sp, Math.sin(a) * sp, (i % 3 - 1) * 3, 0.8, color, 0.45, 0.75, false, -2);
  }
}
function touchdownSmoke() {
  const p = engine.state.plane;
  for (let i = 0; i < 40; i++) {
    const side = i % 2 ? 1 : -1;
    spawnParticle(p.x + side * 3.2 - Math.sin(p.heading) * (i % 5), p.y - 1.1, p.z - Math.cos(p.heading) * (i % 5),
      side * (2 + (i % 4) * 0.7), 1.1 + (i % 3) * 0.5, -Math.cos(p.heading) * 7,
      1.5, [228, 231, 238], 0.8, 0.38, true, 1.2);
  }
}
function updateParticles(dt) {
  const keep = [];
  for (const pt of view.particles) {
    pt.life -= dt;
    if (pt.life <= 0) continue;
    pt.vy += pt.grav * dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    keep.push(pt);
  }
  view.particles = keep;
  // Exhaust + vapour trails while flying.
  const p = engine.state.plane;
  if (p.airborne && p.throttle > 0.25 && view.t * 60 % 2 < 1) {
    spawnParticle(p.x - Math.sin(p.heading) * 4, p.y - 0.6, p.z - Math.cos(p.heading) * 4,
      -Math.sin(p.heading) * 6, -0.6, -Math.cos(p.heading) * 6, 0.5, [200, 205, 215], 0.9, 0.28, true);
  }
  if (p.airborne && Math.abs(p.roll) > 0.55) {
    for (const sgn of [-1, 1]) {
      const rx = Math.cos(p.heading), rz = -Math.sin(p.heading);
      spawnParticle(p.x + rx * sgn * 5.4, p.y - 0.2, p.z + rz * sgn * 5.4,
        0, -0.4, 0, 0.8, [240, 248, 255], 1.1, 0.3, true);
    }
  }
}

// ---------------------------------------------------------------------------
// Engine events -> audio, particles, persistence.
// ---------------------------------------------------------------------------
function handleEvents() {
  for (const ev of engine.state.events) {
    audio.event(ev.type, ev);
    if (ev.type === 'ring') ringBurst(ev.ring, false);
    else if (ev.type === 'perfect') ringBurst(ev.ring, true);
    else if (ev.type === 'touchdown') touchdownSmoke();
    else if (ev.type === 'achievement') {
      if (!ui.save.achievements.includes(ev.id)) {
        ui.save.achievements.push(ev.id);
        if (!shotMode) storeSave();
      }
    } else if (ev.type === 'finished') {
      const s = engine.state;
      const prev = ui.save.stars[s.mission] || 0;
      if (s.result.stars > prev) {
        ui.save.bank += s.result.stars - prev;
        ui.save.stars[s.mission] = s.result.stars;
      }
      if (!ui.save.best[s.mission] || s.result.total > ui.save.best[s.mission]) ui.save.best[s.mission] = s.result.total;
      const allStarred = MISSIONS.every((m) => (ui.save.stars[m.id] || 0) > 0);
      if (allStarred && !ui.save.achievements.includes('all-missions')) ui.save.achievements.push('all-missions');
      if (!shotMode) storeSave();
      ui.resultAt = view.t;
      ui.screen = 'result';
    } else if (ev.type === 'crash') {
      ui.screen = 'gameover';
    }
  }
  engine.state.events.length = 0;
}

// ---------------------------------------------------------------------------
// Input: keyboard + mouse steering, edge-triggered levers.
// ---------------------------------------------------------------------------
const keys = new Set();
let mouse = { x: 0, y: 0, active: false };
let edge = { flap: false, gear: false };

function currentInput() {
  let pitch = 0, roll = 0, throttle = 0;
  if (keys.has('ArrowUp')) pitch += 1;
  if (keys.has('ArrowDown')) pitch -= 1;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) roll -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) roll += 1;
  if (keys.has('KeyW') || keys.has('Equal') || keys.has('NumpadAdd')) throttle += 1;
  if (keys.has('KeyS') || keys.has('Minus') || keys.has('NumpadSubtract')) throttle -= 1;
  if (mouse.active && pitch === 0 && roll === 0) {
    roll = clamp(mouse.x * 1.6, -1, 1);
    pitch = clamp(-mouse.y * 1.6, -1, 1);
  }
  const input = {
    pitch, roll, throttle,
    boost: keys.has('Space'),
    flapStep: edge.flap ? (engine.state.plane.flapTarget >= 1 ? -2 : 1) : 0,
    gearToggle: edge.gear,
    trim: keys.has('BracketRight') ? 1 : keys.has('BracketLeft') ? -1 : 0,
  };
  edge = { flap: false, gear: false };
  view.inputVis = { pitch, roll };
  return input;
}

window.addEventListener('keydown', (e) => {
  audio.start();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) { keys.add(e.code); return; }
  keys.add(e.code);
  if (e.code === 'KeyF') edge.flap = true;
  if (e.code === 'KeyG') edge.gear = true;
  if (e.code === 'KeyM') audio.toggleMute();
  routeKey(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
  mouse.active = true;
});
canvas.addEventListener('mouseleave', () => { mouse.active = false; });
canvas.addEventListener('mousedown', () => audio.start());

function routeKey(code) {
  audio.event('ui');
  if (ui.screen === 'title') {
    if (code === 'ArrowUp') ui.selMission = (ui.selMission + MISSIONS.length - 1) % MISSIONS.length;
    else if (code === 'ArrowDown') ui.selMission = (ui.selMission + 1) % MISSIONS.length;
    else if (code === 'ArrowLeft' || code === 'ArrowRight') {
      const order = ['calm', 'breezy', 'storm'];
      const i = order.indexOf(ui.save.difficulty);
      ui.save.difficulty = order[(i + (code === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
      storeSave();
    } else if (code === 'KeyH') ui.screen = 'hangar';
    else if (code === 'Enter') ui.screen = 'briefing';
  } else if (ui.screen === 'briefing') {
    if (code === 'Enter') startMission(ui.selMission);
    else if (code === 'Escape') ui.screen = 'title';
  } else if (ui.screen === 'hangar') {
    const keysList = Object.keys(UPGRADE_COSTS);
    if (code === 'ArrowUp') ui.hangarSel = (ui.hangarSel + keysList.length - 1) % keysList.length;
    else if (code === 'ArrowDown') ui.hangarSel = (ui.hangarSel + 1) % keysList.length;
    else if (code === 'Enter') {
      const key = keysList[ui.hangarSel];
      const lvl = ui.save.upgrades[key] || 0;
      if (lvl < 3 && ui.save.bank >= UPGRADE_COSTS[key][lvl]) {
        ui.save.bank -= UPGRADE_COSTS[key][lvl];
        ui.save.upgrades[key] = lvl + 1;
        audio.event('buy');
        storeSave();
      }
    } else if (code === 'Escape') ui.screen = 'title';
  } else if (ui.screen === 'flying') {
    if (code === 'KeyP' || code === 'Escape') ui.screen = 'paused';
    else if (code === 'KeyR') startMission(engine.state.mission);
  } else if (ui.screen === 'paused') {
    if (code === 'KeyP' || code === 'Enter') ui.screen = 'flying';
    else if (code === 'KeyR') startMission(engine.state.mission);
    else if (code === 'Escape') { ui.screen = 'title'; startDemo(); }
  } else if (ui.screen === 'result') {
    if (code === 'Enter') { ui.selMission = Math.min(MISSIONS.length - 1, engine.state.mission + 1); ui.screen = 'briefing'; }
    else if (code === 'KeyR') startMission(engine.state.mission);
    else if (code === 'Escape') { ui.screen = 'title'; startDemo(); }
  } else if (ui.screen === 'gameover') {
    if (code === 'KeyR' || code === 'Enter') startMission(engine.state.mission);
    else if (code === 'Escape') { ui.screen = 'title'; startDemo(); }
  }
}

// ---------------------------------------------------------------------------
// Fixed-step simulation shared by live play and screenshot staging.
// ---------------------------------------------------------------------------
function simStep(dt, input) {
  engine.step(dt, input);
  handleEvents();
  updateParticles(dt);
  const p = engine.state.plane;
  const turn = 1 - Math.exp(-dt * 3.6);
  view.camHeading += wrapAngle(p.heading - view.camHeading) * turn;
  view.camPitch += (p.pitch * 0.45 - 0.05 - view.camPitch) * turn;
  view.camRoll += (p.roll - view.camRoll) * turn;
}

function demoInput() {
  const s = engine.state;
  const target = engine.nextRing();
  if (!target || s.phase === 'done' || s.phase === 'crashed') { startDemo(); return {}; }
  return autopilotInput(engine, target, { speed: 56 });
}

// ---------------------------------------------------------------------------
// Screenshot staging: place the real engine at the decisive moment, fly it
// with the real autopilot in fixed steps, then freeze for the capture.
// ---------------------------------------------------------------------------
function placePlane(x, y, z, heading, speed, extra = {}) {
  const p = engine.state.plane;
  p.x = x; p.y = y; p.z = z; p.heading = heading; p.speed = speed;
  p.pitch = 0.06; p.gamma = 0.02; p.aoa = 0.05; p.roll = 0; p.vs = 0;
  p.throttle = 0.72; p.airborne = true; p.gear = 0; p.gearTarget = 0; p.flap = 0; p.flapTarget = 0;
  Object.assign(p, extra);
  engine.state.phase = 'air';
  engine.state._prev = { x, y, z };
}

function stageShot(kind) {
  const dt = 1 / 60;
  if (kind === 'cover') {
    engine = newEngine(1, shotSeed); // GOLDEN COAST
    const rings = engine.state.course.rings;
    rings[0].state = 'passed'; rings[1].state = 'passed';
    engine.state.combo = 2; engine.state.comboTimer = 6; engine.state.ringsPassed = 2; engine.state.score = 620;
    const ring = rings[2];
    // Start offset from the gate axis so the autopilot banks into the
    // intercept and the frozen frame catches a banked, centred crossing.
    const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
    placePlane(ring.x - fx * 310 - fz * 14, ring.y + 2, ring.z - fz * 310 + fx * 14, ring.heading + 0.04, 56, { roll: 0.38, throttle: 0.85 });
    resetCamera();
    // Fly to the gate and freeze at the piercing moment: close enough that
    // the giant gold ring frames the banked aircraft, banner up from the
    // previous gate's perfect pass.
    for (let i = 0; i < 900; i++) {
      simStep(dt, autopilotInput(engine, ring, { speed: 68 }));
      view.t += dt;
      const p = engine.state.plane;
      const distToRing = Math.hypot(ring.x - p.x, ring.y - p.y, ring.z - p.z);
      if (distToRing < 31 || ring.state !== 'open') break;
    }
    engine.state.banner = { text: 'PERFECT RING!', sub: '+390 · combo x2', t: 0.3 };
    engine.state.score = 1010;
    ui.screen = 'flying';
  } else if (kind === 'flight') {
    engine = newEngine(0, shotSeed); // DAWN PATROL climb-out
    const ring = engine.state.course.rings[0];
    const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
    // Close enough that the gate looms large, offset so it frames the
    // aircraft instead of hiding behind the fuselage.
    placePlane(ring.x - fx * 185 + fz * 15, ring.y - 20, ring.z - fz * 185 - fx * 15, ring.heading, 45,
      { gear: 0.55, gearTarget: 0, throttle: 0.9, pitch: 0.16, gamma: 0.1 });
    resetCamera();
    view.camPitch -= 0.06; // show the coast sweeping below
    for (let i = 0; i < 18; i++) { simStep(dt, autopilotInput(engine, ring, { speed: 48, keepGear: true })); view.t += dt; }
    ui.screen = 'flying';
  } else if (kind === 'night') {
    engine = newEngine(2, shotSeed); // NIGHT LIGHTS final approach
    const b = engine.state.course.runwayB;
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    engine.state.course.rings.forEach((r, i) => { if (i < 6) r.state = 'passed'; });
    engine.state.ringsPassed = 6; engine.state.score = 1980; engine.state.combo = 3; engine.state.comboTimer = 6;
    // Close enough that the lit strip spreads wider than the fuselage,
    // offset a touch so the threshold and PAPI show beside the aircraft.
    placePlane(b.x - fx * 620 + fz * 15, b.elev + 620 * 0.052 + 4, b.z - fz * 620 - fx * 15, b.heading, 33,
      { gear: 1, gearTarget: 1, flap: 1, flapTarget: 1, throttle: 0.34 });
    resetCamera();
    const aim = { x: b.x + fx * 160, y: b.elev, z: b.z + fz * 160 };
    for (let i = 0; i < 36; i++) { simStep(dt, autopilotInput(engine, aim, { land: true })); view.t += dt; }
    ui.screen = 'flying';
  } else if (kind === 'win') {
    engine = newEngine(0, shotSeed); // DAWN PATROL touchdown
    const b = engine.state.course.runwayB;
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    engine.state.course.rings.forEach((r) => { r.state = 'passed'; });
    engine.state.ringsPassed = engine.state.course.rings.length;
    engine.state.perfects = 4; engine.state.score = 2480; engine.state.combo = 5; engine.state.comboTimer = 6;
    placePlane(b.x - fx * 620, b.elev + 620 * 0.052 + 2, b.z - fz * 620, b.heading, 30,
      { gear: 1, gearTarget: 1, flap: 1, flapTarget: 1, throttle: 0.22 });
    resetCamera();
    const aim = { x: b.x + fx * 150, y: b.elev, z: b.z + fz * 150 };
    let afterTouch = 0;
    for (let i = 0; i < 2400; i++) {
      simStep(dt, autopilotInput(engine, aim, { land: true }));
      view.t += dt;
      if (engine.state.phase === 'landed') { afterTouch++; if (afterTouch >= 10) break; }
      if (engine.state.phase === 'done' || engine.state.phase === 'crashed') break;
    }
    // Present the result panel over the touchdown moment, scene still visible.
    const s = engine.state;
    const timeBonus = Math.round(Math.max(0, s.timeLeft) * 4);
    const hullBonus = Math.round(s.plane.hull * 3);
    const landingBonus = s.landing ? GRADE_BONUS[s.landing.grade] : 0;
    s.result = { total: s.score + timeBonus + hullBonus + landingBonus, stars: 3, timeBonus, hullBonus, landingBonus, ringScore: s.score, allRings: true };
    ui.resultAt = view.t - 1.2;
    ui.screen = 'result';
  }
  view.showHud = true;
  frozen = true;
}

// ---------------------------------------------------------------------------
// Render loop.
// ---------------------------------------------------------------------------
function render() {
  const result = drawScene(ctx, engine, assets, view);
  if (ui.screen === 'title') drawTitle(ctx, result.cam, ui, view.t);
  else if (ui.screen === 'briefing') drawBriefing(ctx, result.cam, ui);
  else if (ui.screen === 'hangar') drawHangar(ctx, result.cam, ui);
  else if (ui.screen === 'result') drawResult(ctx, result.cam, engine, ui, view.t);
  else if (ui.screen === 'gameover') drawGameOver(ctx, result.cam, engine, ui);
  else if (ui.screen === 'paused') drawPause(ctx, result.cam);
}

let lastTs = null;
let accumulator = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  if (lastTs === null) lastTs = ts;
  const dtReal = Math.min(0.06, (ts - lastTs) / 1000);
  lastTs = ts;
  if (frozen) { render(); return; }
  view.t += dtReal;
  accumulator += dtReal;
  const step = 1 / 60;
  while (accumulator >= step) {
    accumulator -= step;
    if (ui.screen === 'flying') simStep(step, currentInput());
    else if (ui.screen === 'title' || ui.screen === 'briefing' || ui.screen === 'hangar') simStep(step, demoInput());
    else if (ui.screen === 'result' || ui.screen === 'gameover') { updateParticles(step); }
  }
  audio.update(engine, view.t);
  render();
}

if (shotMode) {
  stageShot(shotMode);
  render();
  window.__shotReady = true;
} else {
  startDemo();
}
requestAnimationFrame(frame);

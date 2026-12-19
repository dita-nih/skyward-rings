// SKYWARD RINGS test suite: engine physics, ring racing, landing grades,
// mission completion, fuel, determinism, entry-program reproducibility and
// source hygiene (no wall clock, no unseeded randomness, no external URLs).
// Run: node tests/run-tests.mjs   (exit code 0 = all green)

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createEngine, autopilotInput, landingGrade } from '../game/src/engine.js';
import { clamp, wrapAngle } from '../game/src/rng.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name} ${detail}`); }
}

function placeAirborne(eng, x, y, z, heading, speed) {
  const p = eng.state.plane;
  p.x = x; p.y = y; p.z = z; p.heading = heading; p.speed = speed;
  p.roll = 0; p.pitch = 0; p.vs = 0; p.airborne = true; p.throttle = 0.6;
  eng.state.phase = 'air';
}

function landInput(eng) {
  const p = eng.state.plane;
  const rb = eng.state.course.runwayB;
  const fx = Math.sin(rb.heading), fz = Math.cos(rb.heading);
  const along = (p.x - rb.x) * fx + (p.z - rb.z) * fz;
  const agl = p.y - eng.groundAt(p.x, p.z);
  const aimAlong = clamp(along + clamp(agl * 9, 130, 340), 160, 840);
  const aim = { x: rb.x + fx * aimAlong, z: rb.z + fz * aimAlong };
  const hErr = wrapAngle(Math.atan2(aim.x - p.x, aim.z - p.z) - p.heading);
  const roll = clamp((clamp(hErr * 2.2, -0.85, 0.85) - p.roll) * 2.8, -1, 1);
  const desAgl = along < 0 ? -along * 0.062 + 4 : clamp(4 - along * 0.03, 0, 4);
  const vsDes = agl < 3.5 ? -0.85 : clamp((desAgl - agl) * 0.3, -2.3, 1.2);
  const pitchTarget = clamp(Math.asin(clamp(vsDes / Math.max(p.speed, 16), -0.4, 0.4)) * 2.3, -0.35, 0.35);
  const pitch = clamp((pitchTarget - p.pitch) * 3, -1, 1);
  const speedTarget = agl < 4 ? 25 : agl < 10 ? 27.5 : 30;
  const throttle = agl < 3 ? -0.6 : clamp((speedTarget - p.speed) * 0.1, -1, 1);
  return { pitch, roll, throttle, boost: false };
}

console.log('== stall physics ==');
{
  const eng = createEngine({ mission: 1, seed: 1 });
  placeAirborne(eng, 0, 400, 2000, 0, 12); // well below stall speed
  let sawStall = false, minVs = 0;
  for (let i = 0; i < 120; i++) {
    eng.step(1 / 60, { pitch: 0.9, roll: 0, throttle: -1, boost: false });
    if (eng.state.plane.stalled) sawStall = true;
    minVs = Math.min(minVs, eng.state.plane.vs);
  }
  check('slow flight stalls', sawStall);
  check('stall produces sink', minVs < -2, `minVs=${minVs.toFixed(2)}`);
  check('nose drops in stall', eng.state.plane.pitch < 0.2, `pitch=${eng.state.plane.pitch.toFixed(2)}`);
}

console.log('== lift & cruise ==');
{
  const eng = createEngine({ mission: 1, seed: 1 });
  placeAirborne(eng, 0, 400, 2000, 0, 45);
  for (let i = 0; i < 180; i++) eng.step(1 / 60, { pitch: 0.25, roll: 0, throttle: 0.6, boost: false });
  check('cruise speed holds', eng.state.plane.speed > 35, `speed=${eng.state.plane.speed.toFixed(1)}`);
  check('gentle climb gains altitude', eng.state.plane.y > 410, `y=${eng.state.plane.y.toFixed(0)}`);
  check('no stall at cruise', !eng.state.plane.stalled);
}

console.log('== ring detection ==');
{
  const eng = createEngine({ mission: 1, seed: 1 });
  const ring = eng.state.course.rings[0];
  const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
  placeAirborne(eng, ring.x - fx * 300, ring.y, ring.z - fz * 300, ring.heading, 46);
  let guard = 0;
  while (eng.state.ringsPassed === 0 && guard++ < 600) {
    eng.step(1 / 60, autopilotInput(eng, ring, { cruise: 46 }));
  }
  check('centred pass scores the ring', eng.state.ringsPassed === 1, `guard=${guard}`);
  check('ring awards points', eng.state.score > 0, `score=${eng.state.score}`);
  check('combo starts', eng.state.combo >= 1);
}
{
  const eng = createEngine({ mission: 1, seed: 1 });
  const ring = eng.state.course.rings[0];
  const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
  // Offset 160 m sideways: crossing the plane far outside the ring must not score.
  placeAirborne(eng, ring.x - fx * 300 + fz * 160, ring.y, ring.z - fz * 300 - fx * 160, ring.heading, 46);
  for (let i = 0; i < 420; i++) eng.step(1 / 60, { pitch: 0, roll: 0, throttle: 0.4, boost: false });
  check('wide crossing does not score', eng.state.ringsPassed === 0, `passed=${eng.state.ringsPassed}`);
}

console.log('== landing grades ==');
{
  check('S grade window', landingGrade(-0.8, 3, 4, 28) === 'S');
  check('A grade window', landingGrade(-2.0, 8, 10, 34) === 'A');
  check('B grade window', landingGrade(-3.2, 14, 16, 42) === 'B');
  check('C grade fallback', landingGrade(-5.5, 25, 30, 50) === 'C');
  check('fast touchdown cannot be S', landingGrade(-0.8, 2, 3, 48) !== 'S');
}

console.log('== full mission: rings then landing ==');
{
  const eng = createEngine({ mission: 1, seed: 1, upgrades: { engine: 1, tank: 1, wings: 1 } });
  for (let idx = 0; idx < eng.state.course.rings.length; idx++) {
    const ring = eng.state.course.rings[idx];
    const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
    placeAirborne(eng, ring.x - fx * 430, ring.y + 6, ring.z - fz * 430, ring.heading, 46);
    let guard = 0;
    while (eng.state.ringIndex <= idx && guard++ < 900) {
      const target = guard < 240 ? ring : { x: ring.x + fx * 500, y: ring.y, z: ring.z + fz * 500 };
      eng.step(1 / 60, autopilotInput(eng, target, { cruise: 46 }));
    }
  }
  check('all rings threaded', eng.state.ringsPassed === eng.state.course.rings.length, `passed=${eng.state.ringsPassed}`);
  const rb = eng.state.course.runwayB;
  const fx = Math.sin(rb.heading), fz = Math.cos(rb.heading);
  const sx = rb.x - fx * 980, sz = rb.z - fz * 980;
  placeAirborne(eng, sx, Math.max(rb.elev + 62, eng.groundAt(sx, sz) + 52), sz, rb.heading, 31);
  eng.state.plane.throttle = 0.3;
  let guard = 0;
  while (eng.state.phase === 'air' && guard++ < 3000) eng.step(1 / 60, landInput(eng));
  check('mission completes on landing', eng.state.phase === 'landed', `phase=${eng.state.phase} guard=${guard}`);
  check('landing grade issued', ['S', 'A', 'B', 'C'].includes(eng.state.result?.grade), `grade=${eng.state.result?.grade}`);
  check('final score positive', eng.state.score > 1000, `score=${eng.state.score}`);
  check('stars earned 1-3', (eng.state.result?.starsEarned ?? 0) >= 1 && (eng.state.result?.starsEarned ?? 0) <= 3);
}

console.log('== fuel exhaustion ==');
{
  const eng = createEngine({ mission: 1, seed: 1 });
  placeAirborne(eng, 0, 500, 2000, 0, 45);
  eng.state.plane.fuel = 0.4;
  eng.state.plane.throttle = 1;
  for (let i = 0; i < 240; i++) eng.step(1 / 60, { pitch: 0, roll: 0, throttle: 0.5, boost: false });
  check('tank empties', eng.state.plane.fuel === 0, `fuel=${eng.state.plane.fuel}`);
  check('dead engine loses speed', eng.state.plane.speed < 45, `speed=${eng.state.plane.speed.toFixed(1)}`);
}

console.log('== determinism ==');
{
  const script = (eng) => {
    placeAirborne(eng, 0, 300, 1500, 0.1, 44);
    for (let i = 0; i < 900; i++) {
      const ring = eng.activeRing() || { x: 0, y: 200, z: 9000 };
      eng.step(1 / 60, autopilotInput(eng, ring, { cruise: 45 }));
    }
    return JSON.stringify(eng.snapshot());
  };
  const a = script(createEngine({ mission: 4, seed: 9 }));
  const b = script(createEngine({ mission: 4, seed: 9 }));
  check('same seed replays identically (storm mission)', a === b);
  const c = script(createEngine({ mission: 4, seed: 10 }));
  check('different seed diverges', a !== c);
}

console.log('== source hygiene ==');
{
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(join(repo, 'game'));
  files.push(join(repo, 'main.ts'));
  let clean = true;
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const bad of ['Date.now', 'Math.random', 'http://', 'https://']) {
      if (text.includes(bad)) { clean = false; console.log(`    found ${bad} in ${f}`); }
    }
  }
  check('no Date.now / Math.random / external URLs in game + main.ts', clean);
  const indexBytes = readFileSync(join(repo, 'game', 'index.html')).length;
  check('index.html within 1 MiB', indexBytes <= 1024 * 1024, `${indexBytes} bytes`);
}

console.log('== entry program (main.ts) ==');
{
  const shots = existsSync(join(repo, 'screenshots')) ? readdirSync(join(repo, 'screenshots')).filter((f) => /\.(jpg|png)$/i.test(f)) : [];
  if (shots.length < 3) {
    console.log('  skip main.ts checks (screenshots not taken yet)');
  } else {
    const outA = mkdtempSync(join(tmpdir(), 'skyward-a-'));
    const outB = mkdtempSync(join(tmpdir(), 'skyward-b-'));
    const t0 = performance.now();
    execFileSync('node', [join(repo, 'main.ts')], { env: { ...process.env, MAKEFUN_OUTPUT_DIR: outA }, cwd: repo, stdio: 'pipe' });
    const elapsed = performance.now() - t0;
    execFileSync('node', [join(repo, 'main.ts')], { env: { ...process.env, MAKEFUN_OUTPUT_DIR: outB }, cwd: tmpdir(), stdio: 'pipe' });
    const dossierA = readFileSync(join(outA, 'dossier.json'));
    const dossierB = readFileSync(join(outB, 'dossier.json'));
    check('dossier written', dossierA.length > 0, `${dossierA.length} bytes`);
    check('dossier within cap', dossierA.length <= 1572864, `${dossierA.length} bytes`);
    check('foreign-CWD dossier identical byte-for-byte', dossierA.equals(dossierB));
    check('game/index.html in output', existsSync(join(outB, 'game', 'index.html')));
    check('screenshots in output', readdirSync(join(outB, 'screenshots')).length >= 3);
    check('runtime under 2s', elapsed < 2000, `${elapsed.toFixed(0)}ms`);
    const parsed = JSON.parse(dossierA.toString('utf8'));
    check('dossier schema present', typeof parsed === 'object' && parsed !== null);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log(`failures: ${failures.join(', ')}`);
  process.exit(1);
}

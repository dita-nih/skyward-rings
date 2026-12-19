// SKYWARD AERION test suite: stall & spin recovery, lift and cruise, ring
// racing, landing grades (including crosswind), a full autopilot mission,
// fuel exhaustion, determinism, entry-program reproducibility and source
// hygiene (no wall clock, no unseeded randomness, no network references).
// Run: node tests/run-tests.mjs   (exit code 0 = all green)

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createEngine, autopilotInput, landingGrade } from '../game/src/engine.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
let passed = 0, failed = 0;

function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${detail}`); }
}

function placeAirborne(eng, x, y, z, heading, speed, extra = {}) {
  const p = eng.state.plane;
  p.x = x; p.y = y; p.z = z; p.heading = heading; p.speed = speed;
  p.roll = 0; p.pitch = 0.05; p.gamma = 0; p.aoa = 0.04; p.vs = 0;
  p.airborne = true; p.throttle = 0.6; p.gear = 0; p.gearTarget = 0;
  Object.assign(p, extra);
  eng.state.phase = 'air';
  eng.state._prev = { x, y, z };
}

console.log('== stall physics ==');
{
  const eng = createEngine({ mission: 0, seed: 1 });
  placeAirborne(eng, 0, 500, 0, 0, 13);
  let sawStall = false, minVs = 0;
  for (let i = 0; i < 150; i++) {
    eng.step(1 / 60, { pitch: 0.95, roll: 0, throttle: -1, boost: false });
    if (eng.state.plane.stalled) sawStall = true;
    minVs = Math.min(minVs, eng.state.plane.vs);
  }
  check('slow flight with the stick back stalls', sawStall);
  check('stall produces a real sink', minVs < -3, `minVs=${minVs.toFixed(2)}`);
  check('nose drops in the stall', eng.state.plane.pitch < 0.08, `pitch=${eng.state.plane.pitch.toFixed(2)}`);
}

console.log('== spin and recovery ==');
{
  const eng = createEngine({ mission: 0, seed: 1 });
  placeAirborne(eng, 0, 700, 0, 0, 15);
  let sawSpin = false;
  for (let i = 0; i < 200 && !sawSpin; i++) {
    eng.step(1 / 60, { pitch: 0.95, roll: 1, throttle: -1, boost: false });
    if (eng.state.plane.spin) sawSpin = true;
  }
  check('stalled + banked enters a spin', sawSpin);
  const dir = eng.state.plane.spinDir;
  for (let i = 0; i < 240; i++) {
    eng.step(1 / 60, { pitch: -0.85, roll: -dir, throttle: 0.2, boost: false });
  }
  check('nose-down + opposite roll recovers the spin', eng.state.stats.spinRecoveries >= 1 && !eng.state.plane.spin,
    `recoveries=${eng.state.stats.spinRecoveries}`);
  check('aircraft still flying after recovery', eng.state.phase === 'air');
}

console.log('== lift, cruise, flaps ==');
{
  const eng = createEngine({ mission: 0, seed: 1 });
  placeAirborne(eng, 0, 400, 0, 0, 48);
  for (let i = 0; i < 240; i++) eng.step(1 / 60, { pitch: 0.25, roll: 0, throttle: 0.7, boost: false });
  check('cruise speed holds', eng.state.plane.speed > 36, `speed=${eng.state.plane.speed.toFixed(1)}`);
  check('gentle climb gains altitude', eng.state.plane.y > 412, `y=${eng.state.plane.y.toFixed(0)}`);
  check('no stall at cruise', !eng.state.plane.stalled);
  const clean = eng.stallSpeed();
  eng.state.plane.flap = 1;
  check('flaps lower the stall speed', eng.stallSpeed() < clean - 2, `${clean.toFixed(1)} -> ${eng.stallSpeed().toFixed(1)}`);
}

console.log('== ring racing ==');
{
  const eng = createEngine({ mission: 1, seed: 1 });
  const ring = eng.state.course.rings[0];
  const fx = Math.sin(ring.heading), fz = Math.cos(ring.heading);
  placeAirborne(eng, ring.x - fx * 320, ring.y, ring.z - fz * 320, ring.heading, 47);
  for (let i = 0; i < 700; i++) eng.step(1 / 60, autopilotInput(eng, ring, { speed: 47 }));
  check('autopilot threads the ring', ring.state === 'passed' || ring.state === 'perfect', `state=${ring.state}`);
  check('ring scores points and combo', eng.state.score > 0 && eng.state.combo >= 1, `score=${eng.state.score}`);
}

console.log('== landing grades ==');
{
  check('greased centreline landing is S', landingGrade(-0.8, 2, 3, 28).grade === 'S');
  check('firm arrival is B or C', ['B', 'C'].includes(landingGrade(-2.6, 8, 12, 33).grade));
  check('slam is D', landingGrade(-5.2, 24, 30, 41).grade === 'D');
  const calm = landingGrade(-1.4, 6, 8, 31, 0, 0);
  const windy = landingGrade(-1.4, 6, 8, 31, 0, 12);
  check('crosswind mastery earns style points', windy.points > calm.points, `${calm.points} vs ${windy.points}`);
  check('bounces cost points', landingGrade(-1.4, 6, 8, 31, 2).points < calm.points);
}

console.log('== simulated landing ==');
{
  const eng = createEngine({ mission: 0, seed: 1 });
  const b = eng.state.course.runwayB;
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  placeAirborne(eng, b.x - fx * 1500, b.elev + 1500 * 0.052 + 4, b.z - fz * 1500, b.heading, 33,
    { gear: 1, gearTarget: 1, flap: 1, flapTarget: 1, throttle: 0.3 });
  const aim = { x: b.x + fx * 160, y: b.elev, z: b.z + fz * 160 };
  for (let i = 0; i < 3600; i++) {
    const input = eng.state.phase === 'landed' ? { pitch: 0, roll: 0, throttle: -1 } : autopilotInput(eng, aim, { land: true });
    eng.step(1 / 60, input);
    if (eng.state.phase === 'done' || eng.state.phase === 'crashed') break;
  }
  check('autopilot lands the aeroplane', !!eng.state.landing, `phase=${eng.state.phase}`);
  check('landing grade is respectable', eng.state.landing && ['S', 'A', 'B'].includes(eng.state.landing.grade),
    eng.state.landing ? `grade=${eng.state.landing.grade} pts=${eng.state.landing.points}` : 'no landing');
  check('airframe survives', eng.state.plane.hull > 40, `hull=${eng.state.plane.hull.toFixed(0)}`);
}

console.log('== crosswind crab ==');
{
  const eng = createEngine({ mission: 3, seed: 1 }); // STORM RUN wind
  placeAirborne(eng, 0, 500, 0, 0, 50);
  for (let i = 0; i < 240; i++) eng.step(1 / 60, autopilotInput(eng, { x: 0, y: 500, z: 4000 }, { speed: 50 }));
  check('crosswind produces a crab angle', Math.abs(eng.state.plane.crab) > 0.015, `crab=${eng.state.plane.crab.toFixed(3)}`);
}

console.log('== fuel exhaustion ==');
{
  const eng = createEngine({ mission: 0, seed: 1 });
  placeAirborne(eng, 0, 600, 0, 0, 52, { fuel: 0.002, throttle: 1 });
  for (let i = 0; i < 600; i++) eng.step(1 / 60, { pitch: 0.1, roll: 0, throttle: 1, boost: false });
  check('tank runs dry and is flagged', eng.state.plane.fuel <= 0 && eng.state.stats.fuelDry);
  check('dead-stick glide keeps flying', eng.state.phase === 'air' && eng.state.plane.speed > 18, `speed=${eng.state.plane.speed.toFixed(1)}`);
}

console.log('== full autopilot mission ==');
{
  const eng = createEngine({ mission: 0, seed: 1 });
  const b = eng.state.course.runwayB;
  const aim = { x: b.x + Math.sin(b.heading) * 160, y: b.elev, z: b.z + Math.cos(b.heading) * 160 };
  let steps = 0;
  while (steps < 30000) {
    const s = eng.state;
    let input;
    if (s.phase === 'landed') input = { pitch: 0, roll: 0, throttle: -1 };
    else {
      const target = eng.nextRing();
      input = target ? autopilotInput(eng, target, { speed: 54 }) : autopilotInput(eng, aim, { land: true });
    }
    eng.step(1 / 60, input);
    steps++;
    if (s.phase === 'done' || s.phase === 'crashed') break;
  }
  const s = eng.state;
  check('mission completes end to end', s.phase === 'done', `phase=${s.phase} reason=${s.failReason} steps=${steps}`);
  check('all rings threaded', s.ringsPassed === s.course.rings.length, `${s.ringsPassed}/${s.course.rings.length}`);
  check('mission earns stars', !!s.result && s.result.stars >= 1, s.result ? `stars=${s.result.stars} total=${s.result.total}` : 'no result');
}

console.log('== determinism ==');
{
  const run = () => {
    const eng = createEngine({ mission: 2, seed: 42 });
    placeAirborne(eng, -500, 420, -1000, 0.4, 50);
    for (let i = 0; i < 900; i++) {
      eng.step(1 / 60, { pitch: Math.sin(i * 0.011) * 0.5, roll: Math.cos(i * 0.007) * 0.6, throttle: 0.4, boost: i % 300 < 40 });
    }
    const p = eng.state.plane;
    return [p.x, p.y, p.z, p.speed, p.heading, eng.state.score].map((v) => v.toFixed(6)).join('|');
  };
  check('same seed + inputs replay identically', run() === run());
}

console.log('== entry program reproducibility ==');
{
  const out1 = mkdtempSync(join(tmpdir(), 'aerion-a-'));
  const out2 = mkdtempSync(join(tmpdir(), 'aerion-b-'));
  const env = { ...process.env };
  execFileSync('node', ['main.ts'], { cwd: repo, env: { ...env, MAKEFUN_OUTPUT_DIR: out1 }, stdio: 'pipe' });
  execFileSync('node', [join(repo, 'main.ts')], { cwd: tmpdir(), env: { ...env, MAKEFUN_OUTPUT_DIR: out2 }, stdio: 'pipe' });
  check('dossier written', existsSync(join(out1, 'dossier.json')) && existsSync(join(out2, 'dossier.json')));
  let diff = '';
  try { diff = execFileSync('diff', ['-r', out1, out2], { encoding: 'utf8' }); } catch (e) { diff = e.stdout || String(e); }
  check('two runs are byte-identical', diff === '', diff.slice(0, 200));
}

console.log('== source hygiene ==');
{
  const files = ['main.ts', ...readdirSync(join(repo, 'game/src')).map((f) => `game/src/${f}`), 'game/index.html'];
  let clean = true, offender = '';
  for (const f of files) {
    const src = readFileSync(join(repo, f), 'utf8');
    for (const bad of ['Date.now', 'Math.random', 'http://', 'https://', 'fetch(']) {
      if (src.includes(bad)) { clean = false; offender = `${f}: ${bad}`; }
    }
  }
  check('no wall clock, unseeded random or network refs', clean, offender);
  const vendor = readFileSync(join(repo, 'vendor/makefun-game.ts'), 'utf8');
  const kitVendor = readFileSync(join(repo, '..', 'flight-game-kit', 'best-flight-game-20261219-1200-kit', 'starter', 'vendor', 'makefun-game.ts'), 'utf8');
  check('vendored make.fun library is byte-identical to the kit', vendor === kitVendor);
  check('LICENSE carries the MIT SPDX id', readFileSync(join(repo, 'LICENSE'), 'utf8').includes('SPDX-License-Identifier: MIT'));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;

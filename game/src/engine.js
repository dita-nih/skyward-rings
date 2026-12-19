// SKYWARD AERION — flight engine. A pure, deterministic simulation: lift,
// drag, thrust, angle-of-attack stall with spin, flaps, gear, trim, boost,
// fuel, wind with gusts, ground effect, crosswind crab, ring racing with
// combos, near-miss bonuses and S/A/B/C/D landing grades. No DOM, no wall
// clock, no unseeded randomness — the same seed and inputs replay exactly.

import { clamp, lerp, wrapAngle, mulberry32 } from './rng.js';
import { buildCourse, buildCity, terrainHeight, terrainKind, runwayLocal, onRunway, MISSIONS, DIFFICULTIES, TOWER, LIGHTHOUSE } from './world.js';

export const FT = 3.28084;
export const KT = 1.94384;
const G = 9.81;
const MASS = 620;
const WING_S = 11.2;

export const GRADE_BONUS = { S: 1500, A: 1000, B: 600, C: 250, D: 60 };

// Landing grade from touchdown quality. Crosswind handled well earns style
// points back — crabbing a storm landing onto the centreline is mastery.
export function landingGrade(vs, alignDeg, offsetM, speedMs, bounces = 0, crosswindKt = 0) {
  let pts = 100;
  const sink = Math.abs(vs);
  if (sink > 1.1) pts -= (sink - 1.1) * 16;
  if (sink < 0.25) pts -= 3; // floating forever is not greasing it
  pts -= Math.max(0, alignDeg - 3) * 1.6;
  pts -= Math.max(0, offsetM - 4) * 0.9;
  const kt = speedMs * KT;
  if (kt > 62) pts -= (kt - 62) * 0.55;
  if (kt < 44) pts -= (44 - kt) * 0.4;
  pts -= bounces * 11;
  if (crosswindKt > 6 && pts > 55) pts += Math.min(8, crosswindKt * 0.5);
  pts = clamp(Math.round(pts), 0, 100);
  const grade = pts >= 92 ? 'S' : pts >= 80 ? 'A' : pts >= 62 ? 'B' : pts >= 40 ? 'C' : 'D';
  return { grade, points: pts };
}

export const UPGRADE_COSTS = { engine: [3, 6, 10], tank: [2, 5, 9], wings: [3, 6, 10], prop: [2, 5, 8] };
export const UPGRADE_INFO = {
  engine: { name: 'ENGINE', desc: '+14% thrust per level — climb out of trouble' },
  tank: { name: 'FUEL TANK', desc: '+30% endurance per level' },
  wings: { name: 'WINGS', desc: 'Lower stall speed, crisper turns' },
  prop: { name: 'PROPELLER', desc: 'Boost recharges faster, bites harder' },
};

export const ACHIEVEMENTS = [
  { id: 'first-ring', name: 'FIRST THREAD', desc: 'Fly through your first ring' },
  { id: 'perfect-5', name: 'NEEDLE & THREAD', desc: 'Five PERFECT rings in one sortie' },
  { id: 'combo-8', name: 'COMBO ACE', desc: 'Reach an x8 ring combo' },
  { id: 's-landing', name: 'BUTTER', desc: 'Land with an S grade' },
  { id: 'spin-save', name: 'SPIN DOCTOR', desc: 'Recover from a spin' },
  { id: 'low-pass', name: 'DECK HUGGER', desc: 'Score a low-pass bonus' },
  { id: 'tower-shave', name: 'TOWER SHAVE', desc: 'Near-miss the control tower' },
  { id: 'storm-master', name: 'STORM MASTER', desc: 'Finish Storm Run with 2+ stars' },
  { id: 'night-owl', name: 'NIGHT OWL', desc: 'Finish Night Lights with 2+ stars' },
  { id: 'speed-demon', name: 'SPEED DEMON', desc: 'Exceed 150 kt in level flight' },
  { id: 'fuel-miser', name: 'FUEL MISER', desc: 'Finish a mission with 40% fuel left' },
  { id: 'glide-home', name: 'DEAD-STICK', desc: 'Land after running the tank dry' },
  { id: 'crab-master', name: 'CRAB MASTER', desc: 'S/A landing in a 8+ kt crosswind' },
  { id: 'all-missions', name: 'SKYWARD LEGEND', desc: 'Earn a star in every mission' },
];

export function createEngine(opts = {}) {
  const mission = opts.mission ?? 0;
  const seed = opts.seed ?? 1;
  const difficulty = DIFFICULTIES[opts.difficulty || 'breezy'] || DIFFICULTIES.breezy;
  const upgrades = { engine: 0, tank: 0, wings: 0, prop: 0, ...(opts.upgrades || {}) };
  const course = buildCourse(mission, seed);
  const city = buildCity();
  const mDef = MISSIONS[mission] || MISSIONS[0];
  const rnd = mulberry32(seed * 31 + mission * 7 + 5);
  const gustPhases = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];

  const a = course.runwayA;
  const state = {
    mission, seed, difficulty, upgrades, course, city,
    phase: 'rollout', // rollout | air | landed | crashed | done
    time: 0, timeLeft: mDef.time, failed: false, failReason: '',
    score: 0, combo: 0, comboTimer: 0, maxCombo: 0,
    ringsPassed: 0, perfects: 0, nearMisses: 0,
    events: [],
    wind: { dir: mDef.windDir, speed: mDef.wind * difficulty.windScale, x: 0, z: 0, gust: 0 },
    plane: {
      x: a.x - Math.sin(a.heading) * (a.length / 2 - 90),
      y: a.elev + 1.7,
      z: a.z - Math.cos(a.heading) * (a.length / 2 - 90),
      heading: a.heading, pitch: 0, gamma: 0, aoa: 0.02, roll: 0,
      speed: 0, vs: 0, throttle: 0, boost: 1, boosting: false,
      fuel: 1, hull: 100, flap: 0, flapTarget: 0, gear: 1, gearTarget: 1,
      trim: 0, stalled: false, spin: 0, spinDir: 0, spinRecoverTimer: 0, stallTimer: 0,
      airborne: false, propAngle: 0, crab: 0,
    },
    landing: null, bounces: 0, result: null,
    stats: { spinRecoveries: 0, lowPasses: 0, towerShaves: 0, maxSpeedKt: 0, fuelDry: false, tookOff: false },
    banner: null, // {text, sub, t} for PERFECT RING etc.
    _lowPassCooldown: 0, _towerCooldown: 0, _prev: null,
  };
  state._prev = { x: state.plane.x, y: state.plane.y, z: state.plane.z };

  function emit(type, data = {}) { state.events.push({ type, ...data }); }
  function banner(text, sub = '') { state.banner = { text, sub, t: 0 }; }

  function rho() { return clamp(1.225 * (1 - state.plane.y * 0.000028), 0.72, 1.225); }
  function clMax() { return 1.42 + state.plane.flap * 0.55 + upgrades.wings * 0.07; }
  function stallSpeed() { return Math.sqrt((2 * MASS * G) / (rho() * WING_S * clMax())); }
  function groundAt(x, z) { return terrainHeight(x, z); }

  function windAt(t) {
    const w = state.wind;
    const g = difficulty.gustScale;
    const gust = (Math.sin(t * 0.9 + gustPhases[0]) * 0.5 + Math.sin(t * 2.3 + gustPhases[1]) * 0.3 + Math.sin(t * 5.1 + gustPhases[2]) * 0.2) * g;
    w.gust = gust;
    const sp = Math.max(0, w.speed * (1 + gust * 0.55));
    w.x = Math.sin(w.dir) * sp;
    w.z = Math.cos(w.dir) * sp;
    return w;
  }

  // ILS deviation for the Runway B approach: loc/gs in [-1, 1], dist in m.
  function ils() {
    const p = state.plane, b = course.runwayB;
    const loc = runwayLocal(b, p.x, p.z);
    const dist = -loc.along; // positive before threshold
    if (dist < -200 || dist > 5200) return null;
    const gsAlt = b.elev + Math.max(0, dist) * 0.0524; // 3 degree glidepath
    return {
      loc: clamp(loc.across / 90, -1, 1),
      gs: clamp((p.y - gsAlt) / 45, -1, 1),
      dist: Math.max(0, dist),
      crosswindKt: Math.abs(crosswindMs()) * KT,
    };
  }

  function crosswindMs() {
    const b = course.runwayB;
    const w = state.wind;
    const rel = wrapAngle(w.dir - b.heading);
    return Math.sin(rel) * w.speed;
  }

  function nearestRunway() {
    const p = state.plane;
    for (const rw of [course.runwayB, course.runwayA]) if (onRunway(rw, p.x, p.z, 30)) return rw;
    return null;
  }

  function touchdown(vsTouch) {
    const p = state.plane;
    const rw = nearestRunway();
    const kind = terrainKind(p.x, p.z, groundAt(p.x, p.z));
    if (!rw && (kind === 'sea' || kind === 'river')) {
      p.hull = 0; state.phase = 'crashed'; state.failReason = 'Ditched in the water';
      emit('crash', { reason: state.failReason }); return;
    }
    // Bounce: firm arrival with flying speed still on.
    if (vsTouch < -2.3 && p.speed > 33 && p.gear > 0.85 && state.bounces < 2) {
      state.bounces++;
      p.gamma = 0.07; p.aoa = 0.1; p.y += 1.2; p.hull -= 7;
      emit('bounce', { count: state.bounces });
      banner('BOUNCE!', 'settle her down gently');
      return;
    }
    const alignDeg = rw ? Math.abs(wrapAngle(p.heading - rw.heading)) * 180 / Math.PI : 40;
    const offsetM = rw ? Math.abs(runwayLocal(rw, p.x, p.z).across) : 60;
    const xw = Math.abs(crosswindMs()) * KT;
    const graded = landingGrade(vsTouch, alignDeg, offsetM, p.speed, state.bounces, xw);
    let damage = Math.max(0, (-vsTouch - 2.2) * 7) + (p.gear < 0.5 ? 26 : 0) + (rw ? 0 : 14);
    if (vsTouch < -6.4) damage = 100;
    p.hull -= damage;
    state.landing = { ...graded, vs: vsTouch, alignDeg, offsetM, speedKt: p.speed * KT, crosswindKt: xw, runway: rw ? rw.name : null, bounces: state.bounces };
    if (p.hull <= 0) {
      state.phase = 'crashed'; state.failReason = vsTouch < -6.4 ? 'Slammed into the ground' : 'Airframe broke up';
      emit('crash', { reason: state.failReason }); return;
    }
    state.phase = 'landed';
    emit('touchdown', { grade: graded.grade, points: graded.points });
    banner(`TOUCHDOWN — ${graded.grade}`, `${graded.points} pts · sink ${Math.abs(vsTouch).toFixed(1)} m/s`);
    if (graded.grade === 'S') emit('achievement', { id: 's-landing' });
    if (xw >= 8 && (graded.grade === 'S' || graded.grade === 'A')) emit('achievement', { id: 'crab-master' });
    if (state.stats.fuelDry) emit('achievement', { id: 'glide-home' });
  }

  function finishMission() {
    const p = state.plane;
    const allRings = state.ringsPassed >= course.rings.length;
    const timeBonus = state.failed ? 0 : Math.round(Math.max(0, state.timeLeft) * 4);
    const hullBonus = Math.round(p.hull * 3);
    const landingBonus = state.landing ? GRADE_BONUS[state.landing.grade] : 0;
    const total = Math.round((state.score + timeBonus + hullBonus + landingBonus) * difficulty.scoreScale);
    let stars = 0;
    if (!state.failed && allRings) {
      if (total >= mDef.par[2]) stars = 3; else if (total >= mDef.par[1]) stars = 2; else if (total >= mDef.par[0]) stars = 1;
      if (mission === 7 && stars === 3 && (!state.landing || state.landing.grade !== 'S')) stars = 2;
    }
    state.result = { total, stars, timeBonus, hullBonus, landingBonus, ringScore: state.score, allRings };
    state.phase = 'done';
    emit('finished', { stars, total });
    if (mission === 3 && stars >= 2) emit('achievement', { id: 'storm-master' });
    if (mission === 2 && stars >= 2) emit('achievement', { id: 'night-owl' });
    if (p.fuel > 0.4 && stars > 0) emit('achievement', { id: 'fuel-miser' });
  }

  function checkRings(prev) {
    const p = state.plane;
    // Only the next open gate is judged: crossing a later gate's plane
    // extension while still flying to an earlier one is not a miss.
    const ring = course.rings.find((r) => r.state === 'open');
    if (!ring) return;
    {
      const ax = Math.sin(ring.heading), az = Math.cos(ring.heading);
      const d0 = (prev.x - ring.x) * ax + (prev.z - ring.z) * az;
      const d1 = (p.x - ring.x) * ax + (p.z - ring.z) * az;
      if (d0 < 0 && d1 >= 0) {
        const t = d0 / (d0 - d1 || -1);
        const cx = lerp(prev.x, p.x, t), cy = lerp(prev.y, p.y, t), cz = lerp(prev.z, p.z, t);
        const r = Math.hypot(cx - ring.x, cy - ring.y, cz - ring.z);
        if (r < ring.radius) {
          const perfect = r < ring.radius * 0.4;
          ring.state = perfect ? 'perfect' : 'passed'; ring.flash = 1;
          state.combo++; state.comboTimer = 6;
          state.maxCombo = Math.max(state.maxCombo, state.combo);
          state.ringsPassed++;
          if (perfect) state.perfects++;
          const mult = 1 + Math.min(state.combo, 10) * 0.15;
          const pts = Math.round((perfect ? 300 : 130) * mult);
          state.score += pts;
          emit(perfect ? 'perfect' : 'ring', { pts, combo: state.combo, ring });
          banner(perfect ? 'PERFECT RING!' : 'RING CLEAR', `+${pts} · combo x${state.combo}`);
          if (state.ringsPassed === 1) emit('achievement', { id: 'first-ring' });
          if (state.perfects === 5) emit('achievement', { id: 'perfect-5' });
          if (state.combo === 8) emit('achievement', { id: 'combo-8' });
        } else if (r < ring.radius * 1.4) {
          ring.state = 'missed'; ring.flash = 0.6;
          state.nearMisses++; state.score += 45;
          emit('nearmiss', { pts: 45, ring });
          banner('SO CLOSE!', 'near-miss +45 — the next ring still counts');
        } else {
          ring.state = 'missed'; ring.flash = 0.6;
          state.combo = 0; state.comboTimer = 0;
          emit('ringmissed', { ring });
        }
      }
    }
  }

  function step(dt, input = {}) {
    if (state.phase === 'done' || state.phase === 'crashed') return state;
    const p = state.plane;
    state._prev = { x: p.x, y: p.y, z: p.z };
    state.time += dt;
    if (state.phase === 'air' || state.phase === 'rollout') {
      state.timeLeft -= dt;
      if (state.timeLeft <= 0 && !state.failed) {
        state.failed = true; state.failReason = 'Out of time';
        emit('timeout', {}); banner('TIME UP', 'land safely to end the sortie');
      }
    }
    if (state.banner) { state.banner.t += dt; if (state.banner.t > 2.2) state.banner = null; }
    if (state.comboTimer > 0) { state.comboTimer -= dt; if (state.comboTimer <= 0) state.combo = 0; }
    state._lowPassCooldown = Math.max(0, state._lowPassCooldown - dt);
    state._towerCooldown = Math.max(0, state._towerCooldown - dt);
    for (const r of course.rings) r.flash = Math.max(0, r.flash - dt * 0.8);

    const inp = { pitch: 0, roll: 0, throttle: 0, boost: false, flapStep: 0, gearToggle: false, trim: 0, ...input };
    windAt(state.time);

    // Controls: throttle lever, flap steps, gear lever, trim wheel.
    p.throttle = clamp(p.throttle + inp.throttle * 0.85 * dt, 0, 1);
    if (inp.flapStep) p.flapTarget = clamp(p.flapTarget + inp.flapStep * 0.5, 0, 1);
    if (inp.gearToggle) p.gearTarget = p.gearTarget > 0.5 ? 0 : 1;
    p.flap += clamp(p.flapTarget - p.flap, -0.9 * dt, 0.9 * dt);
    p.gear += clamp(p.gearTarget - p.gear, -0.55 * dt, 0.55 * dt);
    p.trim = clamp(p.trim + inp.trim * 0.6 * dt, -1, 1);

    // Fuel and boost economy.
    const tankScale = (1 + upgrades.tank * 0.3) * difficulty.fuelScale;
    if (p.throttle > 0.02 && p.fuel > 0) p.fuel = Math.max(0, p.fuel - dt * (0.0016 + p.throttle * 0.0062) / tankScale);
    if (p.fuel <= 0 && !state.stats.fuelDry) { state.stats.fuelDry = true; emit('fuelEmpty', {}); banner('TANK DRY', 'glide her home'); }
    p.boosting = !!inp.boost && p.boost > 0.02 && p.fuel > 0;
    if (p.boosting) p.boost = Math.max(0, p.boost - dt * 0.32);
    else p.boost = Math.min(1, p.boost + dt * (0.05 + upgrades.prop * 0.025));

    const onGround = !p.airborne;
    const gh = groundAt(p.x, p.z);
    const agl = p.y - gh;
    const vspeed = stallSpeed();

    if (onGround) {
      // Ground roll: throttle accelerates, brakes bite when the lever is shut.
      const thrust = p.fuel > 0 ? p.throttle * 5200 * (1 + upgrades.engine * 0.14) : 0;
      const drag = 0.5 * rho() * p.speed * p.speed * WING_S * 0.05;
      const brake = p.throttle < 0.08 ? 3.2 : 0.7;
      p.speed = Math.max(0, p.speed + ((thrust - drag) / MASS - brake * (p.speed > 0.1 ? 1 : 0)) * dt);
      p.heading += inp.roll * dt * 0.55 * clamp(p.speed / 12, 0, 1);
      p.roll += (0 - p.roll) * Math.min(1, 6 * dt);
      p.gamma = 0; p.vs = 0;
      p.y = gh + 0.4 + p.gear * 1.3;
      p.aoa = 0.03 + Math.max(0, inp.pitch) * 0.12;
      p.pitch = p.aoa;
      const vx = Math.sin(p.heading) * p.speed + state.wind.x * 0.4;
      const vz = Math.cos(p.heading) * p.speed + state.wind.z * 0.4;
      p.x += vx * dt; p.z += vz * dt;
      // Rotate: flying speed plus a pull on the stick lifts her off.
      if (p.speed > vspeed * 1.06 && inp.pitch > 0.12) {
        p.airborne = true; p.gamma = 0.07; state.phase = 'air';
        if (!state.stats.tookOff) { state.stats.tookOff = true; emit('takeoff', {}); banner('AIRBORNE', 'gear up with G · chase the gold rings'); }
        else emit('takeoff', {});
      }
      if (state.phase === 'landed' && p.speed < 2.5) finishMission();
      p.propAngle += dt * (4 + p.throttle * 46);
      return state;
    }

    // --- Airborne flight model -------------------------------------------
    const aoaCrit = 0.235 + p.flap * 0.035;
    let desiredAoa = clamp(inp.pitch, -1, 1) * 0.27 + p.trim * 0.05;
    p.stalled = p.aoa > aoaCrit || p.speed < vspeed * 0.97;
    if (p.stalled) {
      p.stallTimer += dt;
      desiredAoa = Math.min(desiredAoa, 0.02); // the nose drops on its own
      if (p.stallTimer > 0.22 && Math.abs(p.roll) > 0.5 && !p.spin) {
        p.spin = 1; p.spinDir = Math.sign(p.roll); p.spinRecoverTimer = 0;
        emit('spin', {}); banner('SPIN!', 'push nose down + opposite rudder-roll');
      }
    } else p.stallTimer = 0;

    if (p.spin) {
      p.heading += p.spinDir * 2.7 * dt;
      p.gamma += (-0.52 - p.gamma) * Math.min(1, 2.2 * dt);
      p.roll += (p.spinDir * 0.9 - p.roll) * Math.min(1, 3 * dt);
      const recovering = inp.pitch < -0.25 && Math.sign(inp.roll || -p.spinDir) !== p.spinDir;
      p.spinRecoverTimer = recovering ? p.spinRecoverTimer + dt : 0;
      if (p.spinRecoverTimer > 0.65) {
        p.spin = 0; p.aoa = 0.05; state.stats.spinRecoveries++;
        emit('spinRecovery', {}); emit('achievement', { id: 'spin-save' });
        banner('RECOVERED!', 'spin broken — ease out of the dive');
      }
    } else {
      p.aoa += (desiredAoa - p.aoa) * Math.min(1, 3.4 * dt);
      const rollTarget = clamp(inp.roll, -1, 1) * 1.08;
      p.roll += (rollTarget - p.roll) * Math.min(1, 2.7 * dt);
      // Storm turbulence shakes the airframe.
      if (mDef.theme === 'storm' || difficulty.gustScale > 1.2) {
        p.roll += Math.sin(state.time * 7.3 + gustPhases[1]) * 0.012 * difficulty.gustScale;
        p.aoa += Math.sin(state.time * 9.1 + gustPhases[2]) * 0.0022 * difficulty.gustScale;
      }
      const turnRate = (G * Math.tan(clamp(p.roll, -1.2, 1.2))) / Math.max(p.speed, 14);
      p.heading += turnRate * dt * (p.stalled ? 0.35 : 1);
    }

    const r = rho();
    let cl = 0.34 + 4.7 * p.aoa;
    if (p.aoa > aoaCrit) cl = clMax() * Math.max(0.32, 1 - (p.aoa - aoaCrit) * 2.6);
    cl = clamp(cl, -0.6, clMax());
    let lift = 0.5 * r * p.speed * p.speed * WING_S * cl;
    const inGroundEffect = agl < 13;
    if (inGroundEffect) lift *= 1.1;
    const cd = 0.03 + 0.052 * cl * cl * (inGroundEffect ? 0.55 : 1) + p.flap * 0.05 + p.gear * 0.03 + (p.spin ? 0.12 : 0);
    const drag = 0.5 * r * p.speed * p.speed * WING_S * cd;
    let thrust = p.fuel > 0 ? p.throttle * 5200 * (1 + upgrades.engine * 0.14) * clamp(1 - p.speed / 150, 0.25, 1) : 0;
    if (p.boosting) thrust *= 1.5 + upgrades.prop * 0.08;

    const accel = (thrust - drag) / MASS - G * Math.sin(p.gamma);
    p.speed = clamp(p.speed + accel * dt, 0, 120);
    if (!p.spin) {
      const gammaRate = (lift * Math.cos(p.roll) - MASS * G * Math.cos(p.gamma)) / (MASS * Math.max(p.speed, 9));
      p.gamma = clamp(p.gamma + gammaRate * dt, -0.65, 0.55);
    }
    p.pitch = p.gamma + p.aoa;
    p.vs = Math.sin(p.gamma) * p.speed;
    state.stats.maxSpeedKt = Math.max(state.stats.maxSpeedKt, p.speed * KT);
    if (state.stats.maxSpeedKt > 150) emit('achievement', { id: 'speed-demon' });

    const vx = Math.sin(p.heading) * Math.cos(p.gamma) * p.speed + state.wind.x;
    const vz = Math.cos(p.heading) * Math.cos(p.gamma) * p.speed + state.wind.z;
    p.crab = wrapAngle(Math.atan2(vx, vz) - p.heading);
    p.x += vx * dt; p.z += vz * dt; p.y += p.vs * dt;
    p.propAngle += dt * (6 + p.throttle * 52 + p.speed * 0.22);

    checkRings(state._prev);

    // Low-pass and tower-shave bonuses reward bold flying.
    if (agl < 20 && agl > 2 && p.speed > 42 && state._lowPassCooldown <= 0 && !onRunway(course.runwayA, p.x, p.z, 60) && !onRunway(course.runwayB, p.x, p.z, 60)) {
      state._lowPassCooldown = 5; state.stats.lowPasses++; state.score += 60;
      emit('lowpass', { pts: 60 }); emit('achievement', { id: 'low-pass' });
      banner('LOW PASS +60', 'the crowd loves it');
    }
    const towerD = Math.hypot(p.x - TOWER.x, p.z - TOWER.z);
    if (towerD > TOWER.r + 6 && towerD < 75 && p.y < groundAt(TOWER.x, TOWER.z) + TOWER.h + 24 && state._towerCooldown <= 0) {
      state._towerCooldown = 8; state.stats.towerShaves++; state.score += 80;
      emit('towermiss', { pts: 80 }); emit('achievement', { id: 'tower-shave' });
      banner('TOWER SHAVE +80', 'that was close');
    }

    // Collisions: tower, lighthouse, city blocks, terrain.
    const hitCylinder = (cx, cz, cr, ch) => Math.hypot(p.x - cx, p.z - cz) < cr && p.y < groundAt(cx, cz) + ch;
    if (hitCylinder(TOWER.x, TOWER.z, TOWER.r + 3, TOWER.h) || hitCylinder(LIGHTHOUSE.x, LIGHTHOUSE.z, LIGHTHOUSE.r + 3, LIGHTHOUSE.h)) {
      p.hull = 0; state.phase = 'crashed'; state.failReason = 'Flew into a tower';
      emit('crash', { reason: state.failReason }); return state;
    }
    for (const b of city) {
      if (Math.abs(p.x - b.x) < b.w / 2 + 3 && Math.abs(p.z - b.z) < b.dpt / 2 + 3 && p.y < groundAt(b.x, b.z) + b.h) {
        p.hull = 0; state.phase = 'crashed'; state.failReason = 'Clipped a city tower';
        emit('crash', { reason: state.failReason }); return state;
      }
    }
    const gearH = 0.4 + p.gear * 1.3;
    if (p.y <= groundAt(p.x, p.z) + gearH) {
      const vsTouch = p.vs;
      p.y = groundAt(p.x, p.z) + gearH;
      if (vsTouch < -6.4 && !nearestRunway()) {
        p.hull = 0; state.phase = 'crashed'; state.failReason = 'Flew into the terrain';
        emit('crash', { reason: state.failReason }); return state;
      }
      touchdown(vsTouch);
      if (state.phase === 'landed') { p.airborne = false; p.gamma = 0; }
      else if (state.phase === 'air' || p.airborne) { /* bounced: stay airborne */ }
    }
    return state;
  }

  // The next ring the pilot should chase (first still open).
  function nextRing() { return course.rings.find((r) => r.state === 'open') || null; }

  return { state, step, groundAt, stallSpeed, nextRing, ils, crosswindMs, nearestRunway };
}

// PD autopilot: steers the real engine toward a target point. Used by the
// title-screen demo flight, the deterministic screenshot staging and tests.
export function autopilotInput(engine, target, opts = {}) {
  const s = engine.state, p = s.plane;
  const desiredSpeed = opts.speed ?? 52;
  // Fly-through aiming: near a ring, aim beyond its centre along the gate
  // axis so the crossing happens centred instead of corner-cut.
  let aimX = target.x, aimZ = target.z;
  const rawDist = Math.hypot(target.x - p.x, target.z - p.z);
  if (target.heading !== undefined && rawDist < 420) {
    aimX = target.x + Math.sin(target.heading) * 90;
    aimZ = target.z + Math.cos(target.heading) * 90;
  }
  const agl = p.y - engine.groundAt(p.x, p.z);
  let desiredGamma;
  let dist = rawDist;
  if (opts.land) {
    // Intercept the runway axis well out, then track the 3° glidepath to
    // the touchdown zone and flare in the last metres.
    const rw = s.course.runwayB;
    const fx = Math.sin(rw.heading), fz = Math.cos(rw.heading);
    const along = (p.x - rw.x) * fx + (p.z - rw.z) * fz;
    const aimAlong = along < -750 ? -750 : 170;
    aimX = rw.x + fx * aimAlong;
    aimZ = rw.z + fz * aimAlong;
    dist = Math.hypot(aimX - p.x, aimZ - p.z);
    const gsAlt = rw.elev + Math.max(0, -along) * 0.0524;
    desiredGamma = clamp(Math.atan2(gsAlt - p.y, 320), -0.16, 0.09);
    if (agl < 7) desiredGamma = clamp(desiredGamma + 0.055, -0.055, 0.04); // flare
  }
  const dx = aimX - p.x, dz = aimZ - p.z;
  let desiredHeading = Math.atan2(dx, dz);
  // Crab into the wind so the ground track, not just the nose, points at
  // the aim point — without this a crosswind walks the aircraft off-axis.
  const windCross = s.wind.x * Math.cos(desiredHeading) - s.wind.z * Math.sin(desiredHeading);
  desiredHeading -= Math.asin(clamp(windCross / Math.max(p.speed, 20), -0.35, 0.35));
  const hErr = wrapAngle(desiredHeading - p.heading);
  const roll = clamp((clamp(hErr * 2.7, -1.05, 1.05) - p.roll) * 3.4, -1, 1);

  const targetY = target.y ?? p.y;
  if (!opts.land) {
    desiredGamma = clamp(Math.atan2(targetY - p.y, Math.max(dist, 60)), -0.3, 0.32);
    if (agl < 75) desiredGamma = Math.max(desiredGamma, 0.05); // terrain clearance
  }
  // Bank compensation: pull harder in a turn so the nose does not drop.
  const bankPull = clamp(Math.abs(p.roll) * 0.38, 0, 0.42);
  let pitch = clamp((desiredGamma - p.gamma) * 4.2 + (desiredGamma > 0 ? 0.12 : 0) + bankPull, -1, 1);
  const vs = engine.stallSpeed();
  // Climb-out: hold a positive attitude until safely above the ground;
  // speed protection (nose down) only applies once there is height to trade.
  // Never during a landing approach, where the flare owns the last metres.
  const climbingOut = !opts.land && (!p.airborne || agl < 28);
  if (climbingOut) {
    pitch = p.speed > vs * 1.02 ? 0.62 : 0.05;
  } else if (p.speed < vs * 1.28 && !opts.land) {
    pitch = Math.min(pitch, -0.35);
  }
  if (p.stalled && agl >= 28) pitch = -0.6;
  if (p.spin) return { pitch: -0.8, roll: -p.spinDir * 0.8, throttle: 0.2, boost: false };

  let speedT = desiredSpeed;
  if (opts.land) speedT = agl < 8 ? 27 : agl < 25 ? 30 : 34;
  else if (Math.abs(hErr) > 0.55) speedT = Math.min(speedT, 42); // slow for tight turns
  let throttle = clamp((speedT - p.speed) * 0.09 + (desiredGamma > 0.05 ? 0.35 : 0), -1, 1);
  if (climbingOut) throttle = 1;
  if (opts.land && agl < 4) throttle = -1;

  // Configure for landing when close to the runway.
  let flapStep = 0, gearToggle = false;
  if (opts.land) {
    if (p.gearTarget < 0.5) gearToggle = true;
    if (dist < 2600 && p.flapTarget < 0.5) flapStep = 1;
    if (dist < 1100 && p.flapTarget < 1) flapStep = 1;
  } else if (p.airborne && agl > 60 && p.gearTarget > 0.5 && !opts.keepGear) gearToggle = true;

  return { pitch, roll, throttle, boost: !!opts.boost, flapStep, gearToggle, trim: 0 };
}

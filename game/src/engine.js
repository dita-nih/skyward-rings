// SKYWARD RINGS flight engine: pure, deterministic simulation (no DOM, no wall clock).
// A small prop plane with lift, drag, stall, banking turns, wind, fuel, damage,
// ring racing, near-miss bonuses, landing grades and a six-mission campaign.

import { mulberry32, clamp, lerp, wrapAngle, TAU } from './rng.js';
import { MISSIONS, DIFFICULTIES, RUNWAY_A, TOWER, CITY, buildCourse, terrainHeight, runwayLocal, onRunway } from './world.js';

export const FT = 3.28084;
export const KT = 1.94384;

export function landingGrade(vs, alignDeg, offsetM, speed) {
  const a = Math.abs(vs), al = Math.abs(alignDeg), off = Math.abs(offsetM);
  if (a <= 1.3 && al <= 6 && off <= 7 && speed >= 20 && speed <= 36) return 'S';
  if (a <= 2.3 && al <= 10 && off <= 12 && speed <= 40) return 'A';
  if (a <= 3.6 && al <= 16 && off <= 18 && speed <= 46) return 'B';
  return 'C';
}

export const GRADE_BONUS = { S: 1200, A: 800, B: 450, C: 200 };

export function createEngine(opts = {}) {
  const mission = MISSIONS[(opts.mission ?? 1) - 1] || MISSIONS[0];
  const diff = DIFFICULTIES[opts.difficulty || 'breezy'];
  const seed = opts.seed ?? 1;
  const upgrades = opts.upgrades || { engine: 0, tank: 0, wings: 0 };
  const course = buildCourse(mission, seed);
  const rng = mulberry32(seed * 2654435761 + mission.id * 97);

  const maxFuel = 100 + upgrades.tank * 35;
  const power = 15.5 + upgrades.engine * 2.2; // m/s^2 at full throttle, sea level
  const stallSpeed = 19 - upgrades.wings * 1.6;
  const turnBoost = 1 + upgrades.wings * 0.14;

  const state = {
    mission, diff, seed, course,
    time: 0,
    timeLeft: mission.time * diff.timeMul,
    plane: {
      x: RUNWAY_A.x, y: RUNWAY_A.elev + 2.2, z: RUNWAY_A.z + 60,
      heading: RUNWAY_A.heading, pitch: 0, roll: 0,
      speed: 0, vs: 0, throttle: 0, boost: 100,
      fuel: maxFuel, hull: 100, airborne: false, stalled: false,
      propAngle: 0, gearDown: true,
    },
    score: 0, combo: 0, comboTimer: 0, bestCombo: 0,
    ringIndex: 0, ringsPassed: 0, perfects: 0, nearMisses: 0,
    stars: 0, starPickups: [],
    phase: 'ground', // ground | air | landed | crashed | timeout
    result: null,
    events: [],
    windX: Math.sin(mission.windDir) * mission.wind * diff.windMul,
    windZ: Math.cos(mission.windDir) * mission.wind * diff.windMul,
    gustPhase: rng() * TAU,
    damageTaken: 0,
    prevSide: null,
    nearMissCooldown: 0,
    achievements: [],
  };

  for (const r of course.rings) {
    if (r.star) state.starPickups.push({ x: r.x + 55, y: r.y - 6, z: r.z + 40, taken: false });
  }

  const groundAt = (x, z) => terrainHeight(x, z, course.flats);
  const emit = (type, data = {}) => state.events.push({ type, t: state.time, ...data });
  const achieve = (id) => { if (!state.achievements.includes(id)) { state.achievements.push(id); emit('achievement', { id }); } };

  function addScore(base, label) {
    const mult = 1 + Math.min(state.combo, 10) * 0.25;
    const pts = Math.round(base * mult * diff.scoreMul);
    state.score += pts;
    emit('score', { pts, label });
    return pts;
  }

  function finishMission(grade, vs, alignDeg, offsetM) {
    const timeBonus = Math.round(Math.max(0, state.timeLeft) * 4 * diff.scoreMul);
    const gradeBonus = Math.round(GRADE_BONUS[grade] * diff.scoreMul);
    const hullBonus = Math.round(state.plane.hull * 3 * diff.scoreMul);
    state.score += timeBonus + gradeBonus + hullBonus;
    const thresholds = [2600, 4200, 5800];
    let starsEarned = 1;
    for (const t of thresholds) if (state.score >= t * diff.scoreMul) starsEarned++;
    starsEarned = clamp(starsEarned, 1, 3);
    state.phase = 'landed';
    state.result = {
      grade, vs, alignDeg, offsetM, timeBonus, gradeBonus, hullBonus,
      score: state.score, starsEarned, starsCollected: state.stars,
      rings: state.ringsPassed, perfects: state.perfects, nearMisses: state.nearMisses,
      bestCombo: state.bestCombo, hull: state.plane.hull,
      deadStick: state.plane.fuel <= 0.01,
    };
    if (grade === 'S') achieve('s-landing');
    if (state.damageTaken === 0) achieve('flawless');
    if (state.result.deadStick) achieve('dead-stick');
    emit('mission-complete', { grade });
  }

  function crash(reason) {
    state.phase = 'crashed';
    state.result = { crashed: true, reason, score: state.score, rings: state.ringsPassed };
    emit('crash', { reason });
  }

  function step(dt, input = {}) {
    if (state.phase === 'landed' || state.phase === 'crashed' || state.phase === 'timeout') return state;
    const p = state.plane;
    const pitchIn = clamp(input.pitch ?? 0, -1, 1);
    const rollIn = clamp(input.roll ?? 0, -1, 1);
    const thrDelta = clamp(input.throttle ?? 0, -1, 1);
    const boostIn = !!input.boost;

    state.time += dt;
    state.timeLeft -= dt;
    if (state.timeLeft <= 0) {
      state.timeLeft = 0;
      state.phase = 'timeout';
      state.result = { timeout: true, score: state.score, rings: state.ringsPassed };
      emit('timeout', {});
      return state;
    }
    if (state.comboTimer > 0) { state.comboTimer -= dt; if (state.comboTimer <= 0) state.combo = 0; }
    if (state.nearMissCooldown > 0) state.nearMissCooldown -= dt;

    // Throttle and boost.
    p.throttle = clamp(p.throttle + thrDelta * dt * 0.7, 0, 1);
    let boostAccel = 0;
    if (boostIn && p.boost > 0 && p.fuel > 0) { boostAccel = 6.5; p.boost = Math.max(0, p.boost - dt * 26); }
    else p.boost = Math.min(100, p.boost + dt * 5);

    // Fuel burn proportional to throttle (boost burns extra).
    if (p.fuel > 0) p.fuel = Math.max(0, p.fuel - dt * (0.22 + p.throttle * 1.15 + (boostAccel > 0 ? 0.8 : 0)));
    const engineOn = p.fuel > 0;

    // Attitude: roll and pitch chase the pilot's targets.
    const maxRoll = 1.05;
    const rollTarget = rollIn * maxRoll;
    p.roll += clamp(rollTarget - p.roll, -dt * 2.6, dt * 2.6);
    // In a stall the nose drops no matter how hard the pilot pulls.
    const pitchTarget = p.stalled ? Math.min(pitchIn * 0.42, -0.12) : pitchIn * 0.42;
    p.pitch += clamp(pitchTarget - p.pitch, -dt * 1.5, dt * 1.5);

    // Turbulence: seeded jitter scaled by mission weather.
    const turb = mission.turb * diff.turbMul;
    let turbPitch = 0, turbRoll = 0;
    if (turb > 0 && p.airborne) {
      turbPitch = (rng() - 0.5) * 0.16 * turb;
      turbRoll = (rng() - 0.5) * 0.22 * turb;
    }
    const gust = 1 + Math.sin(state.time * 0.7 + state.gustPhase) * 0.35 * turb;

    // Airspeed: thrust vs drag vs gravity along the flight path.
    const dragK = 0.0042;
    const thrust = engineOn ? power * p.throttle + boostAccel : 0;
    const pathAngle = p.pitch + turbPitch;
    const accel = thrust - dragK * p.speed * p.speed - 9.81 * Math.sin(pathAngle) * 0.55;
    p.speed = clamp(p.speed + accel * dt, 0, 92);

    // Lift and stall.
    const liftF = clamp((p.speed / stallSpeed) * (p.speed / stallSpeed), 0, 1.25);
    p.stalled = p.airborne && p.speed < stallSpeed;
    let vsTarget = p.speed * Math.sin(pathAngle) * Math.min(liftF, 1);
    if (p.stalled) {
      vsTarget -= (stallSpeed - p.speed) * 0.55 + 2.5;
      p.pitch = Math.max(p.pitch - dt * 0.9, -0.35); // nose drops
      if (!state._stallWarned) { emit('stall', {}); state._stallWarned = true; }
    } else state._stallWarned = false;

    // Ground effect: extra lift within a wingspan of the surface.
    const ground = groundAt(p.x, p.z);
    const agl = p.y - ground;
    if (p.airborne && agl < 9 && vsTarget < 0) vsTarget *= 0.55;

    p.vs = lerp(p.vs, vsTarget, clamp(dt * 3.2, 0, 1));

    // Heading from banked turn.
    if (p.airborne) {
      const turnRate = (9.81 * Math.tan(clamp(p.roll + turbRoll, -1.2, 1.2)) / Math.max(p.speed, 16)) * 0.62 * turnBoost;
      p.heading = wrapAngle(p.heading + turnRate * dt);
    } else {
      p.heading = wrapAngle(p.heading + rollIn * dt * 0.25 * clamp(p.speed / 12, 0, 1));
    }

    // Integrate position (wind pushes the ground track).
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    const prevX = p.x, prevY = p.y, prevZ = p.z;
    p.x += (fx * p.speed + state.windX * gust) * dt;
    p.z += (fz * p.speed + state.windZ * gust) * dt;
    if (p.airborne) p.y += p.vs * dt;
    p.propAngle = (p.propAngle + dt * (4 + p.throttle * 46 + p.speed * 0.35)) % TAU;

    // Ground handling: takeoff, landing, collisions.
    const gNow = groundAt(p.x, p.z);
    const gearY = gNow + 2.2;
    if (!p.airborne) {
      p.y = gearY;
      p.vs = 0;
      if (p.speed >= stallSpeed * 1.12 && pitchIn > 0.12) {
        p.airborne = true;
        state.phase = 'air';
        p.vs = 1.2;
        emit('takeoff', {});
      }
    } else if (p.y <= gearY + 0.01) {
      p.y = gearY;
      const vsTouch = p.vs;
      const runwayB = course.runwayB;
      const onB = onRunway(runwayB, p.x, p.z, 6);
      const onA = onRunway(RUNWAY_A, p.x, p.z, 6);
      const alignDeg = Math.abs(wrapAngle(p.heading - runwayB.heading)) * 180 / Math.PI;
      const { lateral } = runwayLocal(runwayB, p.x, p.z);
      const gentle = vsTouch > -7 && p.speed < 52 && Math.abs(p.roll) < 0.5;
      if (onB && state.ringIndex >= course.rings.length && gentle && alignDeg < 35) {
        p.airborne = false;
        p.vs = 0;
        const grade = landingGrade(vsTouch, alignDeg, lateral, p.speed);
        finishMission(grade, vsTouch, alignDeg, lateral);
        return state;
      }
      if (gentle && (onA || onB || vsTouch > -4.5)) {
        // Touch-and-go / rough field landing: damage if hard, keep flying or roll out.
        const dmg = clamp((-vsTouch - 2.2) * 7, 0, 40);
        if (dmg > 0) { p.hull -= dmg; state.damageTaken += dmg; emit('hard-landing', { dmg }); }
        if (p.hull <= 0) { crash('The airframe gave up on touchdown.'); return state; }
        if (onB && state.ringIndex < course.rings.length) emit('early-landing', {});
        p.airborne = false;
        p.vs = 0;
        state.phase = 'ground';
        p.pitch = 0;
      } else {
        const dmg = clamp((-vsTouch) * 9 + Math.max(0, p.speed - 45) * 1.2, 18, 130);
        p.hull -= dmg; state.damageTaken += dmg;
        emit('impact', { dmg });
        if (p.hull <= 0 || vsTouch < -13) { crash(vsTouch < -13 ? 'You hit the ground far too hard.' : 'The airframe broke apart.'); return state; }
        p.airborne = false;
        p.vs = 0;
        state.phase = 'ground';
        p.speed *= 0.4;
      }
    }

    // Obstacle collision: control tower and tall city blocks.
    if (p.airborne) {
      const obstacles = [{ x: TOWER.x, z: TOWER.z, h: groundAt(TOWER.x, TOWER.z) + TOWER.h, r: TOWER.r + 6, name: 'tower' }];
      for (const ob of obstacles) {
        const d = Math.hypot(p.x - ob.x, p.z - ob.z);
        if (d < ob.r + 4 && p.y < ob.h) {
          p.hull -= 34; state.damageTaken += 34;
          p.y = ob.h + 3; p.vs = Math.abs(p.vs) + 2;
          emit('collision', { name: ob.name });
          if (p.hull <= 0) { crash('You clipped the control tower.'); return state; }
        } else if (d < ob.r + 34 && p.y < ob.h + 12 && state.nearMissCooldown <= 0) {
          state.nearMissCooldown = 4;
          state.nearMisses++;
          state.combo = Math.min(state.combo + 1, 12);
          state.comboTimer = 6;
          state.bestCombo = Math.max(state.bestCombo, state.combo);
          addScore(90, 'NEAR MISS');
          emit('near-miss', { name: ob.name });
        }
      }
    }

    // Ring racing: crossing the active ring's plane inside its radius scores.
    const ring = course.rings[state.ringIndex];
    if (ring && p.airborne) {
      const nx = Math.sin(ring.heading), nz = Math.cos(ring.heading);
      const sidePrev = (prevX - ring.x) * nx + (prevZ - ring.z) * nz;
      const sideNow = (p.x - ring.x) * nx + (p.z - ring.z) * nz;
      if (sidePrev < 0 && sideNow >= 0) {
        const t = sideNow - sidePrev === 0 ? 0 : -sidePrev / (sideNow - sidePrev);
        const cxp = lerp(prevX, p.x, t), cyp = lerp(prevY, p.y, t), czp = lerp(prevZ, p.z, t);
        // Radial distance in the ring plane (lateral + vertical offsets).
        const lat = (cxp - ring.x) * nz - (czp - ring.z) * nx;
        const vert = cyp - ring.y;
        const radial = Math.hypot(lat, vert);
        if (radial <= ring.r) {
          ring.passed = true;
          state.ringsPassed++;
          state.ringIndex++;
          const perfect = radial <= ring.r * 0.34;
          state.combo = Math.min(state.combo + 1, 12);
          state.comboTimer = 7;
          state.bestCombo = Math.max(state.bestCombo, state.combo);
          if (state.combo >= 5) achieve('combo-5');
          const centerBonus = Math.round((1 - radial / ring.r) * 120);
          addScore(160 + centerBonus + (perfect ? 140 : 0), perfect ? 'PERFECT RING' : 'RING');
          if (perfect) { state.perfects++; achieve('perfect-ring'); }
          achieve('first-ring');
          emit('ring', { index: state.ringIndex, total: course.rings.length, perfect, radial });
          if (state.ringIndex >= course.rings.length) emit('rings-done', {});
        } else if (radial <= ring.r * 1.7) {
          addScore(35, 'SO CLOSE');
          emit('ring-close', { radial });
        } else {
          state.combo = 0;
          emit('ring-miss', { radial });
        }
      }
    }

    // Star (fuel) pickups.
    for (const s of state.starPickups) {
      if (s.taken) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z);
      if (d < 34) {
        s.taken = true;
        state.stars++;
        p.fuel = Math.min(maxFuel, p.fuel + 26);
        addScore(60, 'FUEL STAR');
        emit('star', { stars: state.stars });
      }
    }

    return state;
  }

  function activeRing() {
    return course.rings[state.ringIndex] || null;
  }

  function snapshot() {
    const p = state.plane;
    return {
      x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
      heading: +p.heading.toFixed(4), speed: +p.speed.toFixed(2), vs: +p.vs.toFixed(2),
      score: state.score, rings: state.ringsPassed, phase: state.phase,
      fuel: +p.fuel.toFixed(2), time: +state.time.toFixed(2),
    };
  }

  return { state, step, activeRing, groundAt, snapshot, maxFuel, stallSpeed };
}

// Simple autopilot used for the title-screen demo and deterministic screenshot staging:
// steers the real engine toward a target point with throttle management.
export function autopilotInput(engine, target, opts = {}) {
  const p = engine.state.plane;
  const cruise = opts.cruise ?? 44;
  const dx = target.x - p.x, dz = target.z - p.z;
  const dist = Math.hypot(dx, dz);
  const desiredHeading = Math.atan2(dx, dz);
  const hErr = wrapAngle(desiredHeading - p.heading);
  const rollTarget = clamp(hErr * 1.5, -0.95, 0.95);
  const roll = clamp((rollTarget - p.roll) * 2.4, -1, 1);
  const altErr = (target.y ?? p.y) - p.y;
  const climbRate = clamp(altErr * 0.12, -6, 6);
  const pitchTarget = clamp(Math.asin(clamp(climbRate / Math.max(p.speed, 18), -0.5, 0.5)) * 1.6, -0.4, 0.4);
  const pitch = clamp((pitchTarget - p.pitch) * 2.6, -1, 1);
  const speedTarget = opts.approach && dist < 700 ? 29 : cruise;
  const throttle = clamp((speedTarget - p.speed) * 0.08, -1, 1);
  return { pitch, roll, throttle, boost: false };
}

export const UPGRADE_COSTS = { engine: [3, 6, 10], tank: [2, 5, 9], wings: [3, 6, 10] };
export const UPGRADE_INFO = {
  engine: { label: 'Engine', desc: 'More thrust, faster climbs and cruises.' },
  tank: { label: 'Fuel Tank', desc: 'A bigger tank for long storm legs.' },
  wings: { label: 'Wings', desc: 'Lower stall speed, sharper turns.' },
};
export const ACHIEVEMENTS = {
  'first-ring': 'First Ring — thread your first golden ring',
  'perfect-ring': 'Bullseye — pass through a ring dead centre',
  'combo-5': 'On a Roll — reach a x5 combo',
  's-landing': 'Greased It — earn an S-grade landing',
  'flawless': 'Flawless — finish a mission with no damage',
  'dead-stick': 'Dead Stick — land safely with an empty tank',
};

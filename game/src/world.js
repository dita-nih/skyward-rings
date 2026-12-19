// SKYWARD RINGS world: seeded terrain (coast, sea, peaks, city, fields, river),
// runways, ring courses and the six-mission campaign definition.

import { mulberry32, hash2, clamp, lerp, smoothNoise } from './rng.js';

export const WORLD_SEED = 20261219;

export const PEAKS = [
  { x: -1800, z: 11500, h: 640, r: 2100 },
  { x: 600, z: 12800, h: 760, r: 2400 },
  { x: 2600, z: 11200, h: 560, r: 1900 },
  { x: -900, z: 14200, h: 820, r: 2600 },
  { x: 1800, z: 14800, h: 690, r: 2200 },
  { x: -3200, z: 9000, h: 430, r: 1700 },
  { x: 3400, z: 8600, h: 390, r: 1600 },
  { x: -2600, z: 5200, h: 240, r: 1400 },
  { x: 3000, z: 3600, h: 210, r: 1300 },
];

export const CITY = { x: 1500, z: 4600, r: 950 };
export const RUNWAY_A = { x: 0, z: 0, heading: 0, length: 900, width: 46, elev: 14 };
export const TOWER = { x: 2100, z: 5300, h: 150, r: 14 };

export function coastX(z) {
  return -700 + 320 * Math.sin(z * 0.00035) + 140 * Math.sin(z * 0.0011 + 1.7);
}

export function riverX(z) {
  return 950 + 380 * Math.sin(z * 0.00055 + 0.4);
}

function rawHeight(x, z) {
  const cx = coastX(z);
  if (x < cx - 60) return -9 + smoothNoise(x, z, 900, 7) * 3; // sea bed
  let h = 14 + smoothNoise(x, z, 1500, 11) * 26 + smoothNoise(x, z, 420, 13) * 9;
  for (const p of PEAKS) {
    const dx = x - p.x, dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    const r2 = p.r * p.r;
    if (d2 < r2 * 2.2) h += p.h * Math.exp(-d2 / (r2 * 0.55));
  }
  const dc = Math.hypot(x - CITY.x, z - CITY.z);
  if (dc < CITY.r + 500) h = lerp(12, h, clamp((dc - CITY.r * 0.55) / 500, 0, 1));
  const dr = Math.abs(x - riverX(z));
  if (dr < 130 && x > cx) h = lerp(4, h, clamp((dr - 40) / 90, 0, 1));
  const beach = clamp((x - (cx - 60)) / 160, 0, 1);
  return lerp(1.5, h, beach);
}

const flatSpots = [
  { x: RUNWAY_A.x, z: RUNWAY_A.z + 450, r: 800, h: RUNWAY_A.elev },
];

export function terrainHeight(x, z, extraFlats = []) {
  let h = rawHeight(x, z);
  for (const f of flatSpots) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.r) h = lerp(f.h, h, clamp((d - f.r * 0.45) / (f.r * 0.55), 0, 1));
  }
  for (const f of extraFlats) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.r) h = lerp(f.h, h, clamp((d - f.r * 0.45) / (f.r * 0.55), 0, 1));
  }
  return h;
}

export function terrainKind(x, z, h) {
  if (x < coastX(z) - 40) return 'sea';
  if (h < 3.2) return 'sand';
  if (Math.abs(x - riverX(z)) < 46) return 'river';
  if (Math.hypot(x - CITY.x, z - CITY.z) < CITY.r * 0.92) return 'city';
  if (h > 400) return 'snow';
  if (h > 210) return 'rock';
  const block = hash2(Math.floor(x / 750), Math.floor(z / 750), 31);
  if (block > 0.72) return 'wheat';
  if (block > 0.5) return 'field';
  if (block > 0.34) return 'meadow';
  return 'forest';
}

export const MISSIONS = [
  { id: 1, name: 'First Flight', theme: 'day', rings: 5, time: 260, wind: 2, windDir: 0.6, turb: 0.1, courseBias: 500, altBase: 150, blurb: 'A gentle hop over the fields. Learn the rings, grease the landing.' },
  { id: 2, name: 'Golden Coast', theme: 'sunset', rings: 7, time: 280, wind: 4, windDir: 2.4, turb: 0.18, courseBias: -650, altBase: 170, blurb: 'Chase the sun down the shoreline. The sea turns to gold below you.' },
  { id: 3, name: 'Night Lights', theme: 'night', rings: 8, time: 300, wind: 3, windDir: 4.2, turb: 0.12, courseBias: 900, altBase: 190, blurb: 'The city glows, the runway lights beckon. Instruments bright, eyes sharp.' },
  { id: 4, name: 'Storm Run', theme: 'storm', rings: 9, time: 300, wind: 10, windDir: 5.3, turb: 1, courseBias: -200, altBase: 210, blurb: 'Crosswinds and rain. Hold your line, mind the gusts, land it anyway.' },
  { id: 5, name: 'The High Peaks', theme: 'morning', rings: 10, time: 330, wind: 6, windDir: 1.1, turb: 0.35, courseBias: 0, altBase: 330, blurb: 'Thread the passes between snow peaks. Thin air, tall rings, no shortcuts.' },
  { id: 6, name: 'Festival Final', theme: 'festival', rings: 12, time: 360, wind: 5, windDir: 3.3, turb: 0.25, courseBias: -350, altBase: 200, blurb: 'Fireworks over the coast for the finale. Twelve rings, one perfect landing.' },
];

export const DIFFICULTIES = {
  calm: { label: 'Calm', windMul: 0.5, timeMul: 1.25, scoreMul: 1, turbMul: 0.5 },
  breezy: { label: 'Breezy', windMul: 1, timeMul: 1, scoreMul: 1.25, turbMul: 1 },
  storm: { label: 'Storm', windMul: 1.6, timeMul: 0.9, scoreMul: 1.6, turbMul: 1.7 },
};

// Build a deterministic ring course for a mission: rings snake north from runway A,
// the destination runway B sits beyond the last ring, aligned with the final leg.
export function buildCourse(mission, seed) {
  const rng = mulberry32(seed * 7919 + mission.id * 104729);
  const rings = [];
  let x = 0, z = 1600, alt = mission.altBase;
  let heading = 0;
  for (let i = 0; i < mission.rings; i++) {
    const leg = 1250 + rng() * 550;
    heading += (rng() - 0.5) * 0.85;
    // Steer back toward the themed corridor (coast, city, peaks) so the
    // course scenery matches the mission's story.
    heading += clamp((mission.courseBias - x) * 0.00035, -0.25, 0.25);
    heading = clamp(heading, -0.75, 0.75);
    x += Math.sin(heading) * leg;
    x += (mission.courseBias - x) * 0.3;
    z += Math.cos(heading) * leg;
    x = clamp(x, -2600, 2800);
    alt = clamp(alt + (rng() - 0.45) * 130, 110, mission.id === 5 ? 560 : 380);
    const ground = terrainHeight(x, z);
    const y = Math.max(ground + 90, alt);
    rings.push({ x, y, z, r: 27, heading, passed: false, star: i % 2 === 1 });
  }
  const last = rings[rings.length - 1];
  const bz = last.z + 2300;
  const bx = clamp(last.x + Math.sin(last.heading) * 400, -2200, 2400);
  const runwayB = { x: bx, z: bz, heading: last.heading, length: 950, width: 46, elev: 16 };
  const bfx = Math.sin(runwayB.heading), bfz = Math.cos(runwayB.heading);
  // Flatten the field and a gentle approach corridor so final approach is flyable.
  const flats = [
    { x: bx, z: bz, r: 850, h: runwayB.elev },
    { x: bx - bfx * 700, z: bz - bfz * 700, r: 780, h: runwayB.elev + 8 },
    { x: bx - bfx * 1500, z: bz - bfz * 1500, r: 800, h: runwayB.elev + 26 },
  ];
  // Re-seat ring altitudes above the flattened destination area.
  for (const r of rings) r.y = Math.max(r.y, terrainHeight(r.x, r.z, flats) + 85);
  return { rings, runwayB, flats };
}

export function buildCity() {
  const rng = mulberry32(WORLD_SEED ^ 0x51ab);
  const buildings = [];
  for (let i = 0; i < 150; i++) {
    const a = rng() * Math.PI * 2;
    const d = Math.sqrt(rng()) * CITY.r * 0.88;
    const x = CITY.x + Math.cos(a) * d;
    const z = CITY.z + Math.sin(a) * d;
    const tall = d < CITY.r * 0.4;
    buildings.push({
      x, z,
      w: 26 + rng() * 30,
      d: 26 + rng() * 30,
      h: tall ? 45 + rng() * 55 : 14 + rng() * 30,
      tone: rng(),
    });
  }
  buildings.sort((a, b) => b.h - a.h);
  return buildings;
}

export function buildTrees() {
  const rng = mulberry32(WORLD_SEED ^ 0x77c3);
  const trees = [];
  let guard = 0;
  while (trees.length < 520 && guard++ < 6000) {
    const x = -3400 + rng() * 7200;
    const z = -600 + rng() * 15000;
    const h = terrainHeight(x, z);
    const kind = terrainKind(x, z, h);
    if (kind !== 'forest' && kind !== 'meadow') continue;
    trees.push({ x, z, h, s: 0.8 + rng() * 0.9, tone: rng() });
  }
  return trees;
}

export function buildClouds() {
  const rng = mulberry32(WORLD_SEED ^ 0x2f9d);
  const clouds = [];
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: -4500 + rng() * 9000,
      z: -1000 + rng() * 16000,
      y: 520 + rng() * 320,
      s: 180 + rng() * 320,
      tone: rng(),
    });
  }
  return clouds;
}

export function runwayLocal(runway, x, z) {
  // Returns along-track (0 at threshold, +length at far end) and lateral offset.
  const dx = x - runway.x, dz = z - runway.z;
  const fx = Math.sin(runway.heading), fz = Math.cos(runway.heading);
  const along = dx * fx + dz * fz;
  const lateral = dx * fz - dz * fx;
  return { along, lateral };
}

export function onRunway(runway, x, z, pad = 0) {
  const { along, lateral } = runwayLocal(runway, x, z);
  return along >= -pad && along <= runway.length + pad && Math.abs(lateral) <= runway.width / 2 + pad;
}

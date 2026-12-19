// SKYWARD AERION — the island world: analytic terrain, two runways, a lit
// coastal city, ring courses and the eight-mission campaign. Pure functions
// of position and seed; the renderer and the flight engine share this map.

import { clamp, lerp, smoothstep, fbm, hash2, mulberry32, wrapAngle } from './rng.js';

export const WORLD_SEED = 20261220;

// The island runs south->north (+z). Sea lies west of the coastline, the
// city sits mid-island on the shore, snow peaks guard the north-east.
export const RUNWAY_A = { x: -200, z: -2600, heading: 0.12, length: 980, width: 52, elev: 16, name: '01' };
export const RUNWAY_B = { x: 1500, z: 3300, heading: 0.48, length: 1040, width: 56, elev: 22, name: '03' };
export const CITY = { x: 450, z: 2450, r: 950 };
export const TOWER = { x: 620, z: 2050, h: 165, r: 16 };
export const LIGHTHOUSE = { x: -1750, z: 2400, h: 74, r: 12 };

export const PEAKS = [
  { x: 3400, z: 5200, h: 980, r: 1900 },
  { x: 4400, z: 3400, h: 760, r: 1500 },
  { x: 2600, z: 6600, h: 860, r: 1700 },
  { x: 5200, z: 6000, h: 640, r: 1300 },
  { x: 1800, z: 5600, h: 520, r: 1100 },
  { x: -3200, z: 6800, h: 420, r: 1200 },
];

// Winding coastline: x of the shoreline at a given z.
export function coastX(z) {
  return -1500 + 420 * Math.sin(z * 0.00035 + 1.2) + 180 * Math.sin(z * 0.0011);
}

// The river snakes from the peaks down to the sea near the city.
export function riverX(z) {
  return 1400 + 700 * Math.sin(z * 0.0006 - 0.6) - z * 0.16;
}

function runwayLocalRaw(rw, x, z) {
  const fx = Math.sin(rw.heading), fz = Math.cos(rw.heading);
  const dx = x - rw.x, dz = z - rw.z;
  return { along: dx * fx + dz * fz, across: dx * fz - dz * fx };
}

// Terrain height in metres. Sea floor slopes away west of the coast; the
// city shelf and both runway pads are flattened so landings read cleanly.
export function terrainHeight(x, z) {
  const cx = coastX(z);
  const shore = x - cx; // >0 inland
  let h;
  if (shore < 0) {
    h = -6 - Math.min(60, -shore * 0.05) + fbm(x, z, 900, 31) * 3;
  } else {
    h = 4 + smoothstep(0, 700, shore) * 26;
    h += (fbm(x, z, 1500, 11) - 0.5) * 46 * smoothstep(60, 500, shore);
    h += (fbm(x, z, 420, 23) - 0.5) * 14 * smoothstep(30, 300, shore);
    for (const p of PEAKS) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r * 1.6) {
        const t = Math.max(0, 1 - d / p.r);
        h += p.h * t * t * (0.75 + 0.45 * fbm(x, z, 500, 41));
      }
    }
    // River carve.
    const rd = Math.abs(x - riverX(z));
    if (z > -800 && z < 6800) h -= 9 * Math.exp(-(rd * rd) / (2 * 70 * 70));
    // City shelf.
    const cd = Math.hypot(x - CITY.x, z - CITY.z);
    h = lerp(18, h, smoothstep(CITY.r * 0.55, CITY.r * 1.25, cd));
  }
  // Runway pads (blend radius keeps a smooth apron).
  for (const rw of [RUNWAY_A, RUNWAY_B]) {
    const loc = runwayLocalRaw(rw, x, z);
    const dAlong = Math.max(0, Math.abs(loc.along) - rw.length / 2);
    const dAcross = Math.max(0, Math.abs(loc.across) - rw.width / 2);
    const d = Math.hypot(dAlong, dAcross);
    h = lerp(rw.elev, h, smoothstep(0, 260, d));
  }
  return h;
}

// Surface kind drives both colour and (for water) crash handling.
export function terrainKind(x, z, h) {
  if (h <= 0.4) return 'sea';
  if (onRunway(RUNWAY_A, x, z, 8) || onRunway(RUNWAY_B, x, z, 8)) return 'runway';
  const shore = x - coastX(z);
  if (shore < 90) return 'sand';
  const cd = Math.hypot(x - CITY.x, z - CITY.z);
  if (cd < CITY.r * 0.92) return 'city';
  if (h > 430) return 'snow';
  if (h > 210) return 'rock';
  const rd = Math.abs(x - riverX(z));
  if (z > -800 && z < 6800 && rd < 46) return 'river';
  const patch = fbm(x, z, 620, 53);
  if (patch > 0.62) return 'forest';
  if (patch < 0.34) return 'field';
  return 'grass';
}

export function runwayLocal(rw, x, z) { return runwayLocalRaw(rw, x, z); }

export function onRunway(rw, x, z, pad = 0) {
  const loc = runwayLocalRaw(rw, x, z);
  return Math.abs(loc.along) <= rw.length / 2 + pad && Math.abs(loc.across) <= rw.width / 2 + pad;
}

// ---------------------------------------------------------------------------
// Campaign: eight sorties, each with its own light, weather and par score.
// ---------------------------------------------------------------------------
export const MISSIONS = [
  { id: 0, name: 'DAWN PATROL', theme: 'dawn', rings: 6, time: 300, wind: 2.5, windDir: 0.7, par: [1400, 2300, 3200],
    blurb: 'First light over the bay. Learn the Aerion: climb, thread six easy rings, grease the landing at 03.' },
  { id: 1, name: 'GOLDEN COAST', theme: 'golden', rings: 8, time: 300, wind: 4, windDir: 1.1, par: [2000, 3200, 4400],
    blurb: 'Sunset along the shore. Chase the glitter path, bank through the coast rings and bring her home glowing.' },
  { id: 2, name: 'NIGHT LIGHTS', theme: 'night', rings: 8, time: 320, wind: 3, windDir: 2.2, par: [2100, 3400, 4700],
    blurb: 'The city is a carpet of lamps. Fly the dark course and ride the ILS needles onto the lit runway.' },
  { id: 3, name: 'STORM RUN', theme: 'storm', rings: 9, time: 300, wind: 11, windDir: 2.9, par: [2300, 3700, 5100],
    blurb: 'Rain, gusts and a hard crosswind. Crab into the rings, mind the turbulence, land sideways-true.' },
  { id: 4, name: 'HIGH PEAKS', theme: 'peaks', rings: 9, time: 330, wind: 6, windDir: 0.4, par: [2400, 3900, 5400],
    blurb: 'Thread the snow gaps between the great peaks. Thin air, long glides, no room for a lazy turn.' },
  { id: 5, name: 'CANYON SLALOM', theme: 'golden', rings: 11, time: 300, wind: 5, windDir: 1.6, par: [2800, 4500, 6200],
    blurb: 'Low and fast down the river canyon. Eleven tight rings, near-miss bonuses for the brave.' },
  { id: 6, name: 'FESTIVAL FINAL', theme: 'festival', rings: 10, time: 320, wind: 4.5, windDir: 2.5, par: [2700, 4400, 6100],
    blurb: 'Fireworks over the harbour. A victory lap through the whole island under bursting colour.' },
  { id: 7, name: 'S-GRADE EXAM', theme: 'dawn', rings: 12, time: 300, wind: 8, windDir: 3.4, par: [3400, 5400, 7400],
    blurb: 'The examiner watches: twelve rings, a crosswind, and only an S landing earns the third star.' },
];

export const DIFFICULTIES = {
  calm: { label: 'CALM', windScale: 0.55, gustScale: 0.4, scoreScale: 1, fuelScale: 1.15 },
  breezy: { label: 'BREEZY', windScale: 1, gustScale: 1, scoreScale: 1.15, fuelScale: 1 },
  storm: { label: 'STORM', windScale: 1.5, gustScale: 1.7, scoreScale: 1.35, fuelScale: 0.9 },
};

// A ring course is a smooth ribbon of waypoints from Runway A, out over the
// mission's showcase terrain, and back to a final approach at Runway B.
export function buildCourse(mission, seed) {
  const m = MISSIONS[mission] || MISSIONS[0];
  const rnd = mulberry32(seed * 7919 + mission * 131 + 17);
  const themeAnchors = {
    dawn: [[-900, 150, -900], [200, 210, 100], [600, 260, 800], [-100, 300, 1250]],
    golden: [[-2100, 170, -600], [-2400, 220, 700], [-1400, 260, 1500], [-100, 300, 1250]],
    night: [[-600, 240, -700], [500, 280, 500], [850, 250, 1100], [100, 320, 1200]],
    storm: [[-1300, 200, -800], [-200, 300, 400], [1000, 260, 1100], [150, 340, 1250]],
    peaks: [[600, 420, -600], [2200, 620, 700], [3000, 760, 1900], [2450, 620, 2750]],
    festival: [[-1600, 230, -500], [-400, 300, 700], [800, 320, 1300], [150, 350, 1250]],
  };
  const anchors = themeAnchors[m.theme] || themeAnchors.dawn;
  const pts = [];
  const a = RUNWAY_A, b = RUNWAY_B;
  pts.push({ x: a.x + Math.sin(a.heading) * 1500, y: a.elev + 150, z: a.z + Math.cos(a.heading) * 1500 });
  for (const [x, y, z] of anchors) pts.push({ x, y, z });
  // Approach gate: aligned with Runway B, 1600 m out on the glidepath.
  const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
  pts.push({ x: b.x - fx * 1900, y: b.elev + 190, z: b.z - fz * 1900 });
  pts.push({ x: b.x - fx * 900, y: b.elev + 95, z: b.z - fz * 900 });

  // Smooth the ribbon (two averaging passes) so gate headings swing
  // gradually instead of snapping at anchor corners.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < pts.length - 1; i++) {
      pts[i] = {
        x: (pts[i - 1].x + pts[i].x * 2 + pts[i + 1].x) / 4,
        y: (pts[i - 1].y + pts[i].y * 2 + pts[i + 1].y) / 4,
        z: (pts[i - 1].z + pts[i].z * 2 + pts[i + 1].z) / 4,
      };
    }
  }

  // Resample the ribbon into `rings` evenly spaced gates with seeded sway.
  const rings = [];
  const totalSegs = pts.length - 1;
  for (let i = 0; i < m.rings; i++) {
    const t = (i + 0.5) / m.rings;
    const segF = t * totalSegs;
    const seg = Math.min(totalSegs - 1, Math.floor(segF));
    const ft = segF - seg;
    const p0 = pts[seg], p1 = pts[seg + 1];
    const sway = (rnd() - 0.5) * 150;
    const dirx = p1.x - p0.x, dirz = p1.z - p0.z;
    const dl = Math.hypot(dirx, dirz) || 1;
    const x = lerp(p0.x, p1.x, ft) + (-dirz / dl) * sway;
    const z = lerp(p0.z, p1.z, ft) + (dirx / dl) * sway;
    let y = lerp(p0.y, p1.y, ft) + (rnd() - 0.5) * 46;
    y = Math.max(y, terrainHeight(x, z) + 55);
    rings.push({
      x, y, z,
      heading: Math.atan2(dirx, dirz),
      radius: mission === 5 ? 24 : 30,
      state: 'open', // open | passed | perfect | missed
      flash: 0,
    });
  }
  return { rings, runwayA: RUNWAY_A, runwayB: RUNWAY_B, mission: m };
}

// City blocks: seeded grid of towers inside CITY, taller near the centre.
export function buildCity() {
  const rnd = mulberry32(4242);
  const blocks = [];
  const step = 150;
  for (let gx = -7; gx <= 7; gx++) {
    for (let gz = -7; gz <= 7; gz++) {
      const x = CITY.x + gx * step + (rnd() - 0.5) * 40;
      const z = CITY.z + gz * step + (rnd() - 0.5) * 40;
      const d = Math.hypot(x - CITY.x, z - CITY.z);
      if (d > CITY.r * 0.88) continue;
      if (rnd() < 0.22) continue; // parks and plazas
      let h = 26 + rnd() * 60 + Math.max(0, 90 * (1 - d / CITY.r)) * rnd();
      // Obstacle clearance: a clear zone on the Runway 03 approach axis,
      // with towers beside it height-capped on a shallow slope, so the
      // glidepath stays flyable between the rooftops.
      const loc = runwayLocalRaw(RUNWAY_B, x, z);
      if (loc.along > -2600 && loc.along < 300) {
        if (Math.abs(loc.across) < 140) continue;
        if (Math.abs(loc.across) < 360) h = Math.min(h, 14 + Math.max(0, -loc.along - 250) * 0.034);
      }
      blocks.push({ x, z, w: 52 + rnd() * 44, dpt: 52 + rnd() * 44, h, seed: (rnd() * 1e9) | 0 });
    }
  }
  return blocks;
}

// Tree clusters scattered over forest patches (deterministic lattice).
export function buildTrees() {
  const trees = [];
  const step = 95;
  for (let gx = -60; gx <= 70; gx++) {
    for (let gz = -45; gz <= 85; gz++) {
      const x = gx * step + hash2(gx, gz, 77) * 60;
      const z = gz * step + hash2(gx, gz, 78) * 60;
      const h = terrainHeight(x, z);
      if (h <= 2 || h > 300) continue;
      if (terrainKind(x, z, h) !== 'forest') continue;
      if (hash2(gx, gz, 79) < 0.45) continue;
      trees.push({ x, z, y: h, s: 0.8 + hash2(gx, gz, 80) * 0.9 });
    }
  }
  return trees;
}

// Drifting cloud puffs at cruising altitude.
export function buildClouds() {
  const rnd = mulberry32(991);
  const clouds = [];
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: -5200 + rnd() * 10800, z: -4200 + rnd() * 11800,
      y: 480 + rnd() * 340, r: 260 + rnd() * 420, seed: (rnd() * 1e9) | 0,
    });
  }
  return clouds;
}

// A few seeded birds circling thermals near the coast.
export function buildBirds() {
  const rnd = mulberry32(31337);
  const birds = [];
  for (let i = 0; i < 9; i++) {
    birds.push({ cx: -1200 + rnd() * 2600, cz: -1500 + rnd() * 5200, cy: 190 + rnd() * 160, r: 90 + rnd() * 140, sp: 0.25 + rnd() * 0.3, ph: rnd() * 6.28 });
  }
  return birds;
}

export { wrapAngle };

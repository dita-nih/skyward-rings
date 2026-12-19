// SKYWARD RINGS renderer: pseudo-3D chase view on Canvas 2D.
// Projects a seeded world (coast, sea, peaks, city, fields, river, runways, rings)
// behind a detailed prop plane, with a full flight HUD and all game screens.

import { clamp, lerp, hash2, wrapAngle, TAU } from './rng.js';
import { RUNWAY_A, TOWER, CITY, PEAKS, terrainHeight, terrainKind, coastX } from './world.js';
import { FT, KT, UPGRADE_COSTS, UPGRADE_INFO, ACHIEVEMENTS } from './engine.js';

export const THEMES = {
  day: { skyTop: '#2e6fd8', skyMid: '#6fb3ec', skyBot: '#cfeaff', sun: '#fff3c4', sunX: 0.72, sunY: 0.16, sunR: 46, fog: [198, 226, 248], light: [1, 1, 1], stars: 0, cloud: 'rgba(255,255,255,0.85)', night: 0 },
  sunset: { skyTop: '#372a63', skyMid: '#b44a6e', skyBot: '#ff9a4a', sun: '#ffd27a', sunX: 0.3, sunY: 0.42, sunR: 62, fog: [242, 165, 107], light: [1.08, 0.82, 0.66], stars: 0.25, cloud: 'rgba(255,190,160,0.7)', night: 0.15 },
  night: { skyTop: '#04081a', skyMid: '#0a1730', skyBot: '#16304f', sun: '#e8f1ff', sunX: 0.78, sunY: 0.14, sunR: 30, fog: [13, 27, 48], light: [0.34, 0.42, 0.62], stars: 1, cloud: 'rgba(40,60,95,0.55)', night: 1 },
  storm: { skyTop: '#39454f', skyMid: '#66798a', skyBot: '#9db2bd', sun: '#d7e2e8', sunX: 0.6, sunY: 0.2, sunR: 34, fog: [147, 167, 177], light: [0.82, 0.88, 0.92], stars: 0, cloud: 'rgba(90,105,120,0.9)', night: 0.1 },
  morning: { skyTop: '#3d84c6', skyMid: '#8fc3e8', skyBot: '#ffe9bd', sun: '#fff0b8', sunX: 0.22, sunY: 0.2, sunR: 50, fog: [216, 232, 239], light: [1.05, 1, 0.9], stars: 0, cloud: 'rgba(255,250,238,0.85)', night: 0 },
  festival: { skyTop: '#272457', skyMid: '#7a3a6e', skyBot: '#ff7e5f', sun: '#ffb37a', sunX: 0.5, sunY: 0.46, sunR: 54, fog: [230, 140, 120], light: [0.95, 0.72, 0.72], stars: 0.5, cloud: 'rgba(255,170,150,0.6)', night: 0.35 },
};

const KIND_COLORS = {
  sea: [26, 96, 160], sand: [226, 199, 142], river: [52, 130, 190], city: [122, 124, 132],
  snow: [240, 246, 252], rock: [128, 116, 104], wheat: [214, 178, 84], field: [140, 186, 92],
  meadow: [96, 168, 86], forest: [52, 122, 66],
};

function rgb(c, mul = 1, fogMix = 0, fog = [200, 220, 240]) {
  const r = clamp(Math.round(lerp(c[0] * mul, fog[0], fogMix)), 0, 255);
  const g = clamp(Math.round(lerp(c[1] * mul, fog[1], fogMix)), 0, 255);
  const b = clamp(Math.round(lerp(c[2] * mul, fog[2], fogMix)), 0, 255);
  return `rgb(${r},${g},${b})`;
}

function litColor(c, theme, mul, fogMix) {
  return rgb([c[0] * theme.light[0], c[1] * theme.light[1], c[2] * theme.light[2]], mul, fogMix, theme.fog);
}

export function makeCamera(plane, w, h) {
  const dist = 27 + plane.speed * 0.06;
  const fx = Math.sin(plane.heading), fz = Math.cos(plane.heading);
  const camPitch = -0.055 + plane.pitch * 0.32;
  const cx = plane.x - fx * dist;
  const cy = plane.y + 7.5 - Math.sin(plane.pitch) * dist * 0.4;
  const cz = plane.z - fz * dist;
  const fwd = { x: fx * Math.cos(camPitch), y: Math.sin(camPitch), z: fz * Math.cos(camPitch) };
  let right = { x: fwd.z, y: 0, z: -fwd.x };
  const rl = Math.hypot(right.x, right.z) || 1;
  right = { x: right.x / rl, y: 0, z: right.z / rl };
  // Camera up = fwd x right (right-handed basis with fwd pointing north).
  let up = {
    x: fwd.y * right.z - fwd.z * right.y,
    y: fwd.z * right.x - fwd.x * right.z,
    z: fwd.x * right.y - fwd.y * right.x,
  };
  const rollA = plane.roll * 0.38;
  const cr = Math.cos(rollA), sr = Math.sin(rollA);
  const r2 = { x: right.x * cr + up.x * sr, y: right.y * cr + up.y * sr, z: right.z * cr + up.z * sr };
  const u2 = { x: -right.x * sr + up.x * cr, y: -right.y * sr + up.y * cr, z: -right.z * sr + up.z * cr };
  return {
    x: cx, y: cy, z: cz, fwd, right: r2, up: u2,
    focal: h * 0.82, w, h,
    project(px, py, pz) {
      const dx = px - cx, dy = py - cy, dz = pz - cz;
      const czd = dx * fwd.x + dy * fwd.y + dz * fwd.z;
      if (czd < 1.2) return null;
      const cxd = dx * r2.x + dy * r2.y + dz * r2.z;
      const cyd = dx * u2.x + dy * u2.y + dz * u2.z;
      return { x: w / 2 + (cxd / czd) * this.focal, y: h / 2 - (cyd / czd) * this.focal, d: czd };
    },
  };
}

function drawSky(ctx, theme, w, h, t, heading) {
  const g = ctx.createLinearGradient(0, 0, 0, h * 0.72);
  g.addColorStop(0, theme.skyTop);
  g.addColorStop(0.55, theme.skyMid);
  g.addColorStop(1, theme.skyBot);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Stars (night / dusk).
  if (theme.stars > 0) {
    ctx.fillStyle = '#ffffff';
    const off = heading * 220;
    for (let i = 0; i < 130; i++) {
      const sx = ((hash2(i, 7, 5) * w * 1.6 - off) % w + w) % w;
      const sy = hash2(i, 13, 5) * h * 0.42;
      const tw = 0.5 + 0.5 * Math.sin(t * 2 + i * 1.7);
      ctx.globalAlpha = theme.stars * (0.35 + 0.65 * tw);
      ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.globalAlpha = 1;
  }
  // Sun / moon with glow.
  const sx = w * theme.sunX - heading * 60, sy = h * theme.sunY;
  const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, theme.sunR * 4.2);
  glow.addColorStop(0, theme.sun);
  glow.addColorStop(0.25, 'rgba(255,220,150,0.35)');
  glow.addColorStop(1, 'rgba(255,220,150,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sx - theme.sunR * 4.2, sy - theme.sunR * 4.2, theme.sunR * 8.4, theme.sunR * 8.4);
  ctx.fillStyle = theme.sun;
  ctx.beginPath(); ctx.arc(sx, sy, theme.sunR, 0, TAU); ctx.fill();
  if (theme.night > 0.8) { // moon shading
    ctx.fillStyle = 'rgba(160,175,200,0.5)';
    ctx.beginPath(); ctx.arc(sx - 8, sy - 4, 6, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(sx + 9, sy + 8, 4.5, 0, TAU); ctx.fill();
  }
}

// Distant snow-peak silhouettes beyond the detailed terrain grid, so the
// northern range is always on the horizon.
function drawDistantPeaks(ctx, cam, theme) {
  const items = [];
  for (const p of PEAKS) {
    const d = Math.hypot(p.x - cam.x, p.z - cam.z);
    if (d < 2400 || d > 19000) continue;
    items.push({ p, d });
  }
  items.sort((a, b) => b.d - a.d);
  for (const { p, d } of items) {
    const topY = p.h + 70;
    const top = cam.project(p.x, topY, p.z);
    const left = cam.project(p.x - p.r * 0.95, 0, p.z);
    const right = cam.project(p.x + p.r * 0.95, 0, p.z);
    if (!top || !left || !right) continue;
    const fogMix = clamp(1 - Math.exp(-d / 5200), 0.25, 0.94);
    ctx.fillStyle = litColor([110, 118, 132], theme, 0.95, fogMix);
    ctx.beginPath();
    ctx.moveTo(left.x, left.y); ctx.lineTo(top.x, top.y); ctx.lineTo(right.x, right.y);
    ctx.closePath(); ctx.fill();
    // Snow cap.
    const capL = { x: lerp(top.x, left.x, 0.3), y: lerp(top.y, left.y, 0.3) };
    const capR = { x: lerp(top.x, right.x, 0.3), y: lerp(top.y, right.y, 0.3) };
    ctx.fillStyle = litColor([242, 247, 252], theme, 1, fogMix * 0.7);
    ctx.beginPath();
    ctx.moveTo(capL.x, capL.y); ctx.lineTo(top.x, top.y); ctx.lineTo(capR.x, capR.y);
    ctx.lineTo(lerp(capR.x, capL.x, 0.5), lerp(capR.y, capL.y, 0.5) + (capL.y - top.y) * 0.12);
    ctx.closePath(); ctx.fill();
  }
}

function drawTerrain(ctx, cam, theme, engine, t) {
  const p = engine.state.plane;
  const cell = 170;
  const R = 2900;
  const gx0 = Math.floor((p.x - R) / cell), gx1 = Math.floor((p.x + R) / cell);
  const gz0 = Math.floor((p.z - R) / cell), gz1 = Math.floor((p.z + R) / cell);
  const quads = [];
  const hCache = new Map();
  const H = (ix, iz) => {
    const k = ix * 100000 + iz;
    let v = hCache.get(k);
    if (v === undefined) { v = terrainHeight(ix * cell, iz * cell, engine.state.course.flats); hCache.set(k, v); }
    return v;
  };
  for (let iz = gz0; iz < gz1; iz++) {
    for (let ix = gx0; ix < gx1; ix++) {
      const x0 = ix * cell, z0 = iz * cell, x1 = x0 + cell, z1 = z0 + cell;
      const cxp = x0 + cell / 2, czp = z0 + cell / 2;
      const dx = cxp - cam.x, dz = czp - cam.z;
      const dist = Math.hypot(dx, dz);
      if (dist > R + cell) continue;
      const c00 = cam.project(x0, H(ix, iz), z0);
      const c10 = cam.project(x1, H(ix + 1, iz), z0);
      const c11 = cam.project(x1, H(ix + 1, iz + 1), z1);
      const c01 = cam.project(x0, H(ix, iz + 1), z1);
      if (!c00 || !c10 || !c11 || !c01) continue;
      const hc = (H(ix, iz) + H(ix + 1, iz + 1)) / 2;
      quads.push({ c00, c10, c11, c01, dist, hc, cxp, czp, ix, iz });
    }
  }
  quads.sort((a, b) => b.dist - a.dist);
  for (const q of quads) {
    const kind = terrainKind(q.cxp, q.czp, q.hc);
    const base = KIND_COLORS[kind] || KIND_COLORS.meadow;
    const fogMix = clamp(1 - Math.exp(-q.dist / 2400), 0, 0.92);
    const shade = clamp(0.86 + q.hc * 0.0006 + hash2(q.ix, q.iz, 3) * 0.07, 0.66, 1.12);
    ctx.fillStyle = litColor(base, theme, shade, fogMix);
    ctx.beginPath();
    ctx.moveTo(q.c00.x, q.c00.y); ctx.lineTo(q.c10.x, q.c10.y); ctx.lineTo(q.c11.x, q.c11.y); ctx.lineTo(q.c01.x, q.c01.y);
    ctx.closePath(); ctx.fill();
    if (kind === 'sea') {
      const bucket = Math.floor(t * 1.6);
      if (hash2(q.ix, q.iz, bucket) > 0.9) {
        const c = cam.project(q.cxp, 0.5, q.czp);
        if (c) {
          ctx.fillStyle = theme.night > 0.5 ? 'rgba(180,210,255,0.5)' : 'rgba(255,255,230,0.55)';
          const s = clamp(2600 / c.d, 1, 7);
          ctx.fillRect(c.x - s, c.y, s * 2, Math.max(1, s * 0.4));
        }
      }
    }
    if (kind === 'city' && theme.night > 0.3) {
      // Street glow speckle under the buildings.
      if (hash2(q.ix, q.iz, 21) > 0.55) {
        const c = cam.project(q.cxp, q.hc + 1, q.czp);
        if (c) {
          ctx.fillStyle = 'rgba(255,190,90,0.35)';
          const s = clamp(3200 / c.d, 1, 9);
          ctx.fillRect(c.x - s / 2, c.y - 1, s, 2);
        }
      }
    }
  }
}

function runwayPoint(rw, along, lateral) {
  const fx = Math.sin(rw.heading), fz = Math.cos(rw.heading);
  return { x: rw.x + along * fx + lateral * fz, z: rw.z + along * fz - lateral * fx };
}

function drawRunway(ctx, cam, theme, rw, isDest, ringsDone, t) {
  const elev = rw.elev + 0.4;
  const hw = rw.width / 2;
  const corners = [
    runwayPoint(rw, 0, -hw), runwayPoint(rw, rw.length, -hw),
    runwayPoint(rw, rw.length, hw), runwayPoint(rw, 0, hw),
  ].map((pt) => cam.project(pt.x, elev, pt.z));
  if (corners.some((c) => !c)) return;
  ctx.fillStyle = litColor([58, 60, 68], theme, 1, 0.1);
  ctx.beginPath();
  corners.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.closePath(); ctx.fill();
  // Threshold bars and centreline dashes.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (let i = -2; i <= 2; i++) {
    const a = runwayPoint(rw, 14, i * 8), b = runwayPoint(rw, 52, i * 8);
    const pa = cam.project(a.x, elev + 0.2, a.z), pb = cam.project(b.x, elev + 0.2, b.z);
    if (pa && pb) { ctx.lineWidth = clamp(500 / pa.d, 1, 5); ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); }
  }
  for (let along = 90; along < rw.length - 40; along += 70) {
    const a = runwayPoint(rw, along, 0), b = runwayPoint(rw, along + 34, 0);
    const pa = cam.project(a.x, elev + 0.2, a.z), pb = cam.project(b.x, elev + 0.2, b.z);
    if (pa && pb) { ctx.lineWidth = clamp(420 / pa.d, 1, 4); ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); }
  }
  // Edge lights.
  const lit = theme.night > 0.2 || isDest;
  for (let along = 0; along <= rw.length; along += 95) {
    for (const side of [-hw - 3, hw + 3]) {
      const pt = runwayPoint(rw, along, side);
      const c = cam.project(pt.x, elev + 1, pt.z);
      if (!c) continue;
      const r = clamp(560 / c.d, 1.2, 5.5);
      ctx.fillStyle = lit ? '#ffe9a8' : '#cfd6dd';
      ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.fill();
      if (theme.night > 0.4) {
        ctx.fillStyle = 'rgba(255,220,140,0.3)';
        ctx.beginPath(); ctx.arc(c.x, c.y, r * 3.8, 0, TAU); ctx.fill();
      }
    }
  }
  if (isDest && ringsDone) {
    // Green threshold + light pillar guiding the final approach.
    const a = runwayPoint(rw, 0, -hw), b = runwayPoint(rw, 0, hw);
    const pa = cam.project(a.x, elev + 1, a.z), pb = cam.project(b.x, elev + 1, b.z);
    if (pa && pb) {
      ctx.strokeStyle = '#37e08a'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    }
    const mid = runwayPoint(rw, 60, 0);
    const base = cam.project(mid.x, elev, mid.z);
    const top = cam.project(mid.x, elev + 260, mid.z);
    if (base && top) {
      const grd = ctx.createLinearGradient(0, top.y, 0, base.y);
      grd.addColorStop(0, 'rgba(55,224,138,0)');
      grd.addColorStop(1, 'rgba(55,224,138,0.4)');
      ctx.fillStyle = grd;
      const wdt = clamp(9000 / base.d, 4, 60);
      ctx.fillRect(base.x - wdt / 2, top.y, wdt, base.y - top.y);
    }
    void t;
  }
}

function drawBuildings(ctx, cam, theme, buildings, plane) {
  const items = [];
  for (const b of buildings) {
    const d = Math.hypot(b.x - plane.x, b.z - plane.z);
    if (d > 4200) continue;
    items.push({ b, d });
  }
  items.sort((a, b2) => b2.d - a.d);
  for (const { b } of items) {
    const gy = terrainHeight(b.x, b.z);
    const hw = b.w / 2, hd = b.d / 2;
    const top = [
      cam.project(b.x - hw, gy + b.h, b.z - hd), cam.project(b.x + hw, gy + b.h, b.z - hd),
      cam.project(b.x + hw, gy + b.h, b.z + hd), cam.project(b.x - hw, gy + b.h, b.z + hd),
    ];
    const bot = [
      cam.project(b.x - hw, gy, b.z - hd), cam.project(b.x + hw, gy, b.z - hd),
      cam.project(b.x + hw, gy, b.z + hd), cam.project(b.x - hw, gy, b.z + hd),
    ];
    if (top.some((c) => !c) || bot.some((c) => !c)) continue;
    const base = b.tone > 0.6 ? [168, 150, 138] : b.tone > 0.3 ? [140, 146, 160] : [118, 126, 142];
    const fogMix = clamp(1 - Math.exp(-Math.hypot(b.x - cam.x, b.z - cam.z) / 2400), 0, 0.9);
    // Two visible side faces + roof (faces toward camera chosen by quadrant).
    const faces = [
      { pts: [bot[0], bot[1], top[1], top[0]], mul: 0.78, side: 0 },
      { pts: [bot[1], bot[2], top[2], top[1]], mul: 0.9, side: 1 },
      { pts: [bot[2], bot[3], top[3], top[2]], mul: 0.66, side: 2 },
      { pts: [bot[3], bot[0], top[0], top[3]], mul: 0.84, side: 3 },
    ];
    for (const f of faces) {
      ctx.fillStyle = litColor(base, theme, f.mul, fogMix);
      ctx.beginPath();
      f.pts.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
      ctx.closePath(); ctx.fill();
      if (theme.night > 0.25) {
        // Lit windows: small warm rects on a seeded grid, mapped on the face.
        const cols = 4, rows = clamp(Math.round(b.h / 11), 2, 7);
        for (let rI = 0; rI < rows; rI++) {
          for (let cI = 0; cI < cols; cI++) {
            if (hash2(Math.round(b.x) + f.side * 17, rI * 31 + cI * 7 + Math.round(b.z), 9) < 0.45) continue;
            const u = (cI + 0.5) / cols, v = (rI + 0.5) / rows;
            const x0 = lerp(f.pts[0].x, f.pts[1].x, u), y0 = lerp(f.pts[0].y, f.pts[1].y, u);
            const x1 = lerp(f.pts[3].x, f.pts[2].x, u), y1 = lerp(f.pts[3].y, f.pts[2].y, u);
            const wx = lerp(x0, x1, v), wy = lerp(y0, y1, v);
            const ws = clamp(160 / (top[0].d || 800), 1, 4);
            ctx.fillStyle = 'rgba(255,205,110,0.95)';
            ctx.fillRect(wx - ws / 2, wy - ws / 2, ws, ws * 1.3);
          }
        }
      }
    }
    ctx.fillStyle = litColor(base, theme, 1.08, fogMix);
    ctx.beginPath();
    top.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
    ctx.closePath(); ctx.fill();
  }
  // Control tower.
  const tg = terrainHeight(TOWER.x, TOWER.z);
  const tb = cam.project(TOWER.x, tg, TOWER.z);
  const tt = cam.project(TOWER.x, tg + TOWER.h, TOWER.z);
  if (tb && tt) {
    ctx.strokeStyle = litColor([190, 196, 206], theme, 0.95, 0.2);
    ctx.lineWidth = clamp(900 / tb.d, 2, 10);
    ctx.beginPath(); ctx.moveTo(tb.x, tb.y); ctx.lineTo(tt.x, tt.y); ctx.stroke();
    ctx.fillStyle = theme.night > 0.3 ? '#ffd98a' : '#7fb2d9';
    const cab = clamp(1400 / tb.d, 3, 16);
    ctx.fillRect(tt.x - cab / 2, tt.y - cab * 0.4, cab, cab * 0.7);
    const blink = (Math.floor(performance.now() / 700) % 2 === 0);
    ctx.fillStyle = blink ? '#ff4d4d' : 'rgba(255,77,77,0.3)';
    ctx.beginPath(); ctx.arc(tt.x, tt.y - cab * 0.55, clamp(300 / tb.d, 1.5, 4), 0, TAU); ctx.fill();
  }
}

function drawTrees(ctx, cam, theme, trees, plane) {
  let drawn = 0;
  for (const tr of trees) {
    if (drawn > 170) break;
    const d = Math.hypot(tr.x - plane.x, tr.z - plane.z);
    if (d > 1800) continue;
    const base = cam.project(tr.x, tr.h, tr.z);
    const top = cam.project(tr.x, tr.h + 11 * tr.s, tr.z);
    if (!base || !top) continue;
    const wdt = clamp(1500 / base.d, 1.5, 16) * tr.s;
    ctx.fillStyle = litColor([38, 104, 52], theme, 0.85 + tr.tone * 0.3, clamp(d / 2600, 0, 0.8));
    ctx.beginPath();
    ctx.moveTo(base.x - wdt, base.y); ctx.lineTo(top.x, top.y); ctx.lineTo(base.x + wdt, base.y);
    ctx.closePath(); ctx.fill();
    drawn++;
  }
}

function drawClouds(ctx, cam, theme, clouds, plane, t) {
  const items = [];
  for (const c of clouds) {
    // Wrap clouds in a tile around the plane so the sky never empties.
    const tile = 9000;
    let x = c.x, z = c.z;
    x = plane.x + (((x - plane.x) % tile) + tile * 1.5) % tile - tile / 2;
    z = plane.z + (((z - plane.z) % tile) + tile * 1.5) % tile - tile / 2;
    const d = Math.hypot(x - plane.x, z - plane.z);
    if (d > 5200) continue;
    items.push({ x, z, y: c.y, s: c.s, tone: c.tone, d });
  }
  items.sort((a, b) => b.d - a.d);
  for (const c of items) {
    const ctr = cam.project(c.x + Math.sin(t * 0.02 + c.tone * 9) * 30, c.y, c.z);
    if (!ctr) continue;
    const scale = (cam.focal * c.s) / ctr.d;
    ctx.fillStyle = theme.cloud;
    for (let i = 0; i < 5; i++) {
      const ox = (hash2(i, Math.round(c.tone * 100), 4) - 0.5) * scale * 1.5;
      const oy = (hash2(i, 3, 4) - 0.5) * scale * 0.3;
      const r = scale * (0.34 + hash2(i, 8, 4) * 0.3);
      ctx.beginPath(); ctx.ellipse(ctr.x + ox, ctr.y + oy, r, r * 0.42, 0, 0, TAU); ctx.fill();
    }
  }
}

function drawRings(ctx, cam, theme, engine, t) {
  const rings = engine.state.course.rings;
  const active = engine.state.ringIndex;
  const order = rings.map((r, i) => ({ r, i, d: Math.hypot(r.x - cam.x, r.z - cam.z) })).sort((a, b) => b.d - a.d);
  for (const { r, i, d } of order) {
    if (d > 5200) continue;
    const isActive = i === active;
    const passed = r.passed;
    const pulse = isActive ? 1 + Math.sin(t * 4.2) * 0.045 : 1;
    const R = r.r * pulse;
    const rx = Math.cos(r.heading), rz = -Math.sin(r.heading);
    const pts = [];
    let ok = true;
    for (let k = 0; k < 26; k++) {
      const a = (k / 26) * TAU;
      const px = r.x + rx * Math.cos(a) * R;
      const pz = r.z + rz * Math.cos(a) * R;
      const py = r.y + Math.sin(a) * R;
      const pr = cam.project(px, py, pz);
      if (!pr) { ok = false; break; }
      pts.push(pr);
    }
    if (!ok) continue;
    const ctr = cam.project(r.x, r.y, r.z);
    if (!ctr) continue;
    if (isActive) {
      // Light pillar to the ground.
      const gy = terrainHeight(r.x, r.z, engine.state.course.flats);
      const base = cam.project(r.x, gy, r.z);
      if (base) {
        const grd = ctx.createLinearGradient(0, ctr.y, 0, base.y);
        grd.addColorStop(0, 'rgba(255,210,74,0.32)');
        grd.addColorStop(1, 'rgba(255,210,74,0)');
        ctx.fillStyle = grd;
        const wdt = clamp(6000 / ctr.d, 3, 34);
        ctx.fillRect(ctr.x - wdt / 2, ctr.y, wdt, base.y - ctr.y);
      }
    }
    const lw = clamp(2600 / ctr.d, 2, 15);
    ctx.lineJoin = 'round';
    if (isActive) {
      ctx.strokeStyle = 'rgba(255,190,40,0.35)';
      ctx.lineWidth = lw * 2.6;
      ctx.beginPath();
      pts.forEach((pt, k) => (k === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath(); ctx.stroke();
    }
    ctx.strokeStyle = passed ? 'rgba(80,220,140,0.55)' : isActive ? '#ffd24a' : 'rgba(150,220,235,0.5)';
    ctx.lineWidth = lw;
    ctx.beginPath();
    pts.forEach((pt, k) => (k === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
    ctx.closePath(); ctx.stroke();
    if (isActive) {
      // Sparkle at ring centre + number label.
      ctx.fillStyle = '#fff6d8';
      const s = clamp(1400 / ctr.d, 2, 9);
      ctx.beginPath();
      ctx.moveTo(ctr.x, ctr.y - s * 1.6); ctx.lineTo(ctr.x + s * 0.45, ctr.y - s * 0.45); ctx.lineTo(ctr.x + s * 1.6, ctr.y);
      ctx.lineTo(ctr.x + s * 0.45, ctr.y + s * 0.45); ctx.lineTo(ctr.x, ctr.y + s * 1.6); ctx.lineTo(ctr.x - s * 0.45, ctr.y + s * 0.45);
      ctx.lineTo(ctr.x - s * 1.6, ctr.y); ctx.lineTo(ctr.x - s * 0.45, ctr.y - s * 0.45);
      ctx.closePath(); ctx.fill();
    }
    if (ctr.d < 2600) {
      ctx.font = `700 ${clamp(9000 / ctr.d, 11, 30)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = isActive ? '#ffd24a' : 'rgba(220,240,250,0.8)';
      ctx.fillText(String(i + 1), ctr.x, ctr.y - clamp(5200 / ctr.d, 14, 64));
    }
    void theme;
  }
  // Fuel stars.
  for (const s of engine.state.starPickups) {
    if (s.taken) continue;
    const c = cam.project(s.x, s.y + Math.sin(t * 2.4 + s.x) * 2.5, s.z);
    if (!c || c.d > 3200) continue;
    const r = clamp(2200 / c.d, 3, 15);
    ctx.fillStyle = '#ffe95e';
    ctx.strokeStyle = 'rgba(255,180,40,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU - Math.PI / 2;
      const rr = k % 2 === 0 ? r : r * 0.45;
      const x = c.x + Math.cos(a) * rr, y = c.y + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}

function drawBirds(ctx, cam, plane, t) {
  for (let flock = 0; flock < 2; flock++) {
    const bx = plane.x + Math.sin(t * 0.05 + flock * 2.4) * 700 + flock * 300;
    const bz = plane.z + 900 + Math.cos(t * 0.04 + flock) * 500;
    const by = plane.y + 40 + flock * 30;
    for (let i = 0; i < 7; i++) {
      const c = cam.project(bx + (i % 4) * 16 - 24, by + Math.sin(t * 3 + i) * 2, bz + Math.floor(i / 4) * 18);
      if (!c) continue;
      const s = clamp(500 / c.d, 2, 8);
      const flap = Math.sin(t * 9 + i * 1.3) * s * 0.5;
      ctx.strokeStyle = 'rgba(30,35,45,0.85)';
      ctx.lineWidth = Math.max(1.4, s * 0.22);
      ctx.beginPath();
      ctx.moveTo(c.x - s, c.y + flap); ctx.quadraticCurveTo(c.x - s * 0.3, c.y - s * 0.4, c.x, c.y);
      ctx.quadraticCurveTo(c.x + s * 0.3, c.y - s * 0.4, c.x + s, c.y + flap);
      ctx.stroke();
    }
  }
}

export function drawPlane(ctx, w, h, plane, inputVis, t) {
  const s = h / 800;
  const cx = w / 2;
  const cy = h * 0.585 - plane.pitch * 60 * s + Math.sin(t * 2.1) * 1.5 * s;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.roll * 0.82);
  ctx.scale(s, s);
  const pitchSquash = 1 - Math.abs(plane.pitch) * 0.18;
  ctx.scale(1, pitchSquash);

  // Main wing: broad chord, slight taper, red tips (chase view from behind-above).
  const wingGrad = ctx.createLinearGradient(-245, 0, 245, 0);
  wingGrad.addColorStop(0, '#d8433a'); wingGrad.addColorStop(0.16, '#f6ead2');
  wingGrad.addColorStop(0.5, '#fdf6e3'); wingGrad.addColorStop(0.84, '#f6ead2'); wingGrad.addColorStop(1, '#d8433a');
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(-248, 34); ctx.lineTo(-248, 2); ctx.lineTo(-36, -30); ctx.lineTo(36, -30);
  ctx.lineTo(248, 2); ctx.lineTo(248, 34); ctx.lineTo(36, 16); ctx.lineTo(-36, 16);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(90,40,30,0.45)'; ctx.lineWidth = 2; ctx.stroke();
  // Wing panel shading: leading-edge highlight + rib lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-240, 6); ctx.lineTo(-40, -24); ctx.moveTo(240, 6); ctx.lineTo(40, -24); ctx.stroke();
  ctx.strokeStyle = 'rgba(140,110,70,0.35)'; ctx.lineWidth = 1.4;
  for (const rx of [-190, -140, -90, 90, 140, 190]) {
    ctx.beginPath(); ctx.moveTo(rx, -8 + Math.abs(rx) * 0.05); ctx.lineTo(rx, 22); ctx.stroke();
  }
  // Ailerons deflect with roll input.
  const ail = (inputVis.roll || 0) * 8;
  ctx.fillStyle = '#e8d9ba';
  ctx.beginPath(); ctx.moveTo(-240, 34); ctx.lineTo(-118, 26); ctx.lineTo(-118, 34 + ail); ctx.lineTo(-240, 42 + ail); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(240, 34); ctx.lineTo(118, 26); ctx.lineTo(118, 34 - ail); ctx.lineTo(240, 42 - ail); ctx.closePath(); ctx.fill();
  // Roundels.
  for (const sx of [-168, 168]) {
    ctx.fillStyle = '#2e6fd8'; ctx.beginPath(); ctx.arc(sx, 6, 19, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(sx, 6, 12.5, 0, TAU); ctx.fill();
    ctx.fillStyle = '#d8433a'; ctx.beginPath(); ctx.arc(sx, 6, 6, 0, TAU); ctx.fill();
  }
  // Wingtip lights.
  ctx.fillStyle = '#ff3b30'; ctx.beginPath(); ctx.arc(-248, 18, 5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#30d158'; ctx.beginPath(); ctx.arc(248, 18, 5, 0, TAU); ctx.fill();

  // Tailplane + fin.
  ctx.fillStyle = '#f6ead2';
  ctx.beginPath();
  ctx.moveTo(-104, 152); ctx.lineTo(-104, 128); ctx.lineTo(104, 128); ctx.lineTo(104, 152); ctx.lineTo(22, 142); ctx.lineTo(-22, 142);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#d8433a';
  ctx.beginPath();
  ctx.moveTo(-9, 156); ctx.lineTo(0, 92); ctx.lineTo(9, 156);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(0, 126, 7, 0, TAU); ctx.fill();

  // Fuselage: wide cowling at the nose tapering to the tail.
  const fusGrad = ctx.createLinearGradient(-24, 0, 24, 0);
  fusGrad.addColorStop(0, '#b9322c'); fusGrad.addColorStop(0.5, '#ef5a44'); fusGrad.addColorStop(1, '#b9322c');
  ctx.fillStyle = fusGrad;
  ctx.beginPath();
  ctx.moveTo(-19, 158); ctx.lineTo(-21, 30); ctx.lineTo(-17, -58); ctx.lineTo(-13, -116);
  ctx.quadraticCurveTo(0, -140, 13, -116);
  ctx.lineTo(17, -58); ctx.lineTo(21, 30); ctx.lineTo(19, 158);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(80,20,16,0.5)'; ctx.stroke();
  // Cream cheatline + cowling panel.
  ctx.fillStyle = '#fdf6e3';
  ctx.beginPath();
  ctx.moveTo(-12, 154); ctx.lineTo(-13, 34); ctx.lineTo(-10, -52); ctx.lineTo(10, -52); ctx.lineTo(13, 34); ctx.lineTo(12, 154);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#c73e33';
  ctx.beginPath(); ctx.ellipse(0, -112, 14, 18, 0, 0, TAU); ctx.fill();
  // Canopy + pilot.
  ctx.fillStyle = '#17324e';
  ctx.beginPath(); ctx.ellipse(0, -70, 14.5, 36, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(150,210,255,0.55)';
  ctx.beginPath(); ctx.ellipse(-4, -82, 6, 19, -0.2, 0, TAU); ctx.fill();
  ctx.fillStyle = '#f2c79b';
  ctx.beginPath(); ctx.arc(0, -56, 7.5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#7a4a21';
  ctx.beginPath(); ctx.arc(0, -59.5, 7.5, Math.PI, TAU); ctx.fill();
  // Exhaust stubs.
  ctx.fillStyle = '#4a4a4a';
  ctx.fillRect(-19, -102, 6, 13); ctx.fillRect(13, -102, 6, 13);

  // Propeller: blurred disc with motion arcs + spinning blades.
  ctx.save();
  ctx.translate(0, -134);
  ctx.fillStyle = 'rgba(40,40,48,0.16)';
  ctx.beginPath(); ctx.ellipse(0, 0, 72, 15, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(40,40,48,0.28)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(0, 0, 66, 13, 0, 0.3, 2.4); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(0, 0, 66, 13, 0, Math.PI + 0.3, Math.PI + 2.4); ctx.stroke();
  ctx.strokeStyle = 'rgba(30,30,36,0.8)';
  ctx.lineWidth = 6;
  const pa = plane.propAngle;
  ctx.beginPath();
  ctx.moveTo(Math.cos(pa) * -64, Math.sin(pa) * 12); ctx.lineTo(Math.cos(pa) * 64, Math.sin(pa) * -12);
  ctx.stroke();
  ctx.fillStyle = '#ffd24a';
  ctx.beginPath(); ctx.ellipse(Math.cos(pa) * -64, Math.sin(pa) * 12, 5, 3, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(Math.cos(pa) * 64, Math.sin(pa) * -12, 5, 3, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#8a8f96';
  ctx.beginPath(); ctx.ellipse(0, 0, 8, 6, 0, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.restore();

  // Strobe flash on tail (screen-space, after rotation restore we approximate position).
  if (Math.floor(t * 1.4) % 2 === 0 && plane.airborne) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); ctx.arc(cx, cy + 150 * s, 3.2 * s, 0, TAU); ctx.fill();
  }
}

function panel(ctx, x, y, w, h, alpha = 0.55) {
  ctx.fillStyle = `rgba(8,16,30,${alpha})`;
  ctx.strokeStyle = 'rgba(160,200,240,0.4)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fill(); ctx.stroke();
}

function bar(ctx, x, y, w, h, frac, color, label, valueText) {
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 4); ctx.fill();
  ctx.fillStyle = color;
  const fw = clamp(frac, 0, 1) * w;
  if (fw > 2) { ctx.beginPath(); ctx.roundRect(x, y, fw, h, 4); ctx.fill(); }
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(220,238,255,0.9)';
  ctx.fillText(label, x, y - 4);
  ctx.textAlign = 'right';
  ctx.fillText(valueText, x + w, y - 4);
}

export function drawHUD(ctx, engine, w, h, view) {
  const st = engine.state;
  const p = st.plane;
  const t = st.time;
  ctx.textBaseline = 'alphabetic';

  // --- Compass strip (top centre) ---
  const cw = 440, cx0 = w / 2 - cw / 2, cy0 = 14;
  panel(ctx, cx0, cy0, cw, 46, 0.5);
  const hdgDeg = ((p.heading * 180 / Math.PI) % 360 + 360) % 360;
  ctx.save();
  ctx.beginPath(); ctx.rect(cx0 + 4, cy0 + 3, cw - 8, 40); ctx.clip();
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let d = -60; d <= 60; d += 5) {
    const deg = Math.round((hdgDeg + d) / 5) * 5;
    const x = w / 2 + (deg - hdgDeg) * 3.4;
    const norm = ((deg % 360) + 360) % 360;
    const major = norm % 45 === 0;
    ctx.strokeStyle = 'rgba(200,230,255,0.8)';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath(); ctx.moveTo(x, cy0 + 30); ctx.lineTo(x, cy0 + (major ? 18 : 24)); ctx.stroke();
    if (major) {
      const label = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[norm] || String(norm);
      ctx.fillStyle = norm === 0 ? '#ffd24a' : '#dff1ff';
      ctx.fillText(label, x, cy0 + 15);
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffd24a';
  ctx.beginPath(); ctx.moveTo(w / 2 - 6, cy0 + 44); ctx.lineTo(w / 2 + 6, cy0 + 44); ctx.lineTo(w / 2, cy0 + 36); ctx.closePath(); ctx.fill();
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`HDG ${String(Math.round(hdgDeg)).padStart(3, '0')}°`, w / 2, cy0 + 72);

  // --- Mission / score (top left) ---
  panel(ctx, 14, 14, 252, 108);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd24a';
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.fillText(`M${st.mission.id} · ${st.mission.name.toUpperCase()}`, 26, 38);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px system-ui, sans-serif';
  ctx.fillText(st.score.toLocaleString('en-US'), 26, 68);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,226,250,0.85)';
  ctx.fillText('SCORE', 26, 84);
  const mm = Math.floor(st.timeLeft / 60), ss = Math.floor(st.timeLeft % 60);
  ctx.font = '800 20px system-ui, sans-serif';
  ctx.fillStyle = st.timeLeft < 30 ? '#ff6b5e' : '#ffffff';
  ctx.textAlign = 'right';
  ctx.fillText(`${mm}:${String(ss).padStart(2, '0')}`, 254, 68);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,226,250,0.85)';
  ctx.fillText('TIME', 254, 84);
  ctx.textAlign = 'left';
  ctx.font = '800 15px system-ui, sans-serif';
  if (st.combo > 1) {
    ctx.fillStyle = '#ffb347';
    ctx.fillText(`COMBO x${st.combo}`, 26, 108);
  }
  ctx.fillStyle = '#ffe95e';
  ctx.textAlign = 'right';
  ctx.fillText(`★ ${st.stars}`, 254, 108);

  // --- Minimap (top right) ---
  const mw = 168, mx = w - mw - 14, my = 14;
  panel(ctx, mx, my, mw, mw + 22);
  const rings = st.course.rings;
  const rb = st.course.runwayB;
  let minX = -400, maxX = 400, minZ = -300, maxZ = rb.z + 600;
  for (const r of rings) { minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x); }
  const sx = (x) => mx + 10 + ((x - minX) / (maxX - minX)) * (mw - 20);
  const sz = (z) => my + mw - 6 - ((z - minZ) / (maxZ - minZ)) * (mw - 22);
  ctx.strokeStyle = 'rgba(120,190,240,0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx(RUNWAY_A.x), sz(RUNWAY_A.z));
  for (const r of rings) ctx.lineTo(sx(r.x), sz(r.z));
  ctx.lineTo(sx(rb.x), sz(rb.z));
  ctx.stroke();
  // Coast hint.
  ctx.strokeStyle = 'rgba(90,160,230,0.45)';
  ctx.beginPath();
  for (let z = minZ; z <= maxZ; z += 600) {
    const x = sx(coastX(z)), y = sz(z);
    if (z === minZ) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = '#8fd0ff';
  ctx.fillRect(sx(RUNWAY_A.x) - 4, sz(RUNWAY_A.z) - 2, 8, 4);
  ctx.fillStyle = '#37e08a';
  ctx.fillRect(sx(rb.x) - 4, sz(rb.z) - 2, 8, 4);
  rings.forEach((r, i) => {
    ctx.fillStyle = r.passed ? '#37e08a' : i === st.ringIndex ? '#ffd24a' : 'rgba(180,220,240,0.7)';
    ctx.beginPath(); ctx.arc(sx(r.x), sz(r.z), i === st.ringIndex ? 4.5 : 3, 0, TAU); ctx.fill();
  });
  // Plane marker.
  ctx.save();
  ctx.translate(sx(p.x), sz(p.z));
  ctx.rotate(p.heading);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 5); ctx.lineTo(0, 2); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(200,226,250,0.9)';
  ctx.fillText('COURSE · N ↑', mx + mw / 2, my + mw + 16);

  // --- Speed (left) ---
  const spdKt = Math.round(p.speed * KT);
  panel(ctx, 14, h - 196, 168, 182);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px system-ui, sans-serif';
  ctx.fillText(String(spdKt), 26, h - 152);
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,226,250,0.9)';
  ctx.fillText('KT', 26, h - 134);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText(p.stalled ? 'STALL!' : p.airborne ? 'AIRBORNE' : 'ON GROUND', 76, h - 134);
  bar(ctx, 26, h - 112, 144, 10, p.throttle, '#57c8ff', 'THROTTLE', `${Math.round(p.throttle * 100)}%`);
  bar(ctx, 26, h - 84, 144, 10, p.boost / 100, '#ffb347', 'BOOST', `${Math.round(p.boost)}%`);
  // Mini artificial horizon.
  const hx = 98, hy = h - 44, hr = 23;
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, TAU); ctx.clip();
  ctx.translate(hx, hy);
  ctx.rotate(-p.roll);
  const off = clamp(p.pitch * 46, -hr, hr);
  ctx.fillStyle = '#3d84c6'; ctx.fillRect(-hr * 1.6, -hr * 1.6 + off, hr * 3.2, hr * 1.6);
  ctx.fillStyle = '#8a6b42'; ctx.fillRect(-hr * 1.6, off, hr * 3.2, hr * 1.6);
  ctx.restore();
  ctx.strokeStyle = 'rgba(200,230,255,0.7)';
  ctx.beginPath(); ctx.arc(hx, hy, hr, 0, TAU); ctx.stroke();
  ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(hx - 14, hy); ctx.lineTo(hx - 4, hy); ctx.moveTo(hx + 4, hy); ctx.lineTo(hx + 14, hy); ctx.stroke();

  // --- Altitude (right) ---
  const altFt = Math.round(p.y * FT);
  const aglFt = Math.round((p.y - engine.groundAt(p.x, p.z)) * FT);
  panel(ctx, w - 182, h - 196, 168, 182);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px system-ui, sans-serif';
  ctx.fillText(altFt.toLocaleString('en-US'), w - 26, h - 152);
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,226,250,0.9)';
  ctx.fillText('FT ALT', w - 26, h - 134);
  const vsFpm = Math.round(p.vs * FT * 60);
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillStyle = vsFpm < -900 ? '#ff8a7a' : '#bfe3ff';
  ctx.fillText(`${vsFpm >= 0 ? '▲' : '▼'} ${Math.abs(vsFpm).toLocaleString('en-US')} fpm`, w - 26, h - 114);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,226,250,0.8)';
  ctx.fillText(`AGL ${aglFt.toLocaleString('en-US')} ft`, w - 26, h - 98);
  bar(ctx, w - 170, h - 76, 144, 10, p.fuel / engine.maxFuel, p.fuel < 18 ? '#ff6b5e' : '#37e08a', 'FUEL', `${Math.round(p.fuel)}`);
  bar(ctx, w - 170, h - 48, 144, 10, p.hull / 100, p.hull < 35 ? '#ff6b5e' : '#9fd0ff', 'HULL', `${Math.round(p.hull)}%`);

  // --- Next objective marker ---
  const ring = engine.activeRing();
  const target = ring || { x: rb.x, y: rb.elev + 30, z: rb.z };
  const label = ring ? `RING ${st.ringIndex + 1}/${rings.length}` : 'LAND · RUNWAY';
  const dist = Math.round(Math.hypot(target.x - p.x, target.z - p.z));
  const proj = view.cam.project(target.x, target.y, target.z);
  const onScreen = proj && proj.x > 30 && proj.x < w - 30 && proj.y > 90 && proj.y < h - 60;
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  if (onScreen) {
    ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 2.4;
    ctx.save(); ctx.translate(proj.x, proj.y); ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-10, -10, 20, 20); ctx.restore();
    ctx.fillStyle = '#ffd24a';
    ctx.fillText(`${label} · ${dist} m`, proj.x, proj.y - 22);
  } else {
    // Edge arrow toward the objective.
    const bearing = Math.atan2(target.x - p.x, target.z - p.z);
    const rel = wrapAngle(bearing - p.heading);
    const ax = w / 2 + Math.sin(rel) * (w * 0.34);
    const ay = h * 0.42 - Math.cos(rel) * 40 + clamp((target.y - p.y) * -0.6, -70, 70);
    ctx.save();
    ctx.translate(clamp(ax, 50, w - 50), clamp(ay, 120, h - 140));
    ctx.rotate(rel);
    ctx.fillStyle = '#ffd24a';
    ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(10, 8); ctx.lineTo(0, 3); ctx.lineTo(-10, 8); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ffd24a';
    ctx.fillText(`${label} · ${dist} m`, clamp(ax, 80, w - 80), clamp(ay, 120, h - 140) + 30);
  }

  // --- Centre flight-path marker ---
  const fpmY = h * 0.5 - clamp(p.vs * 4.2, -60, 60);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(w / 2, fpmY, 9, 0, TAU); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(w / 2 - 22, fpmY); ctx.lineTo(w / 2 - 11, fpmY);
  ctx.moveTo(w / 2 + 11, fpmY); ctx.lineTo(w / 2 + 22, fpmY);
  ctx.stroke();

  // --- Banner + warnings ---
  if (view.banner && t - view.banner.t < 2.6) {
    const age = t - view.banner.t;
    const alpha = age < 0.15 ? age / 0.15 : age > 2.1 ? clamp((2.6 - age) / 0.5, 0, 1) : 1;
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.font = '900 40px system-ui, sans-serif';
    ctx.fillStyle = view.banner.color || '#ffd24a';
    ctx.strokeStyle = 'rgba(10,16,30,0.65)'; ctx.lineWidth = 6;
    ctx.strokeText(view.banner.text, w / 2, h * 0.3);
    ctx.fillText(view.banner.text, w / 2, h * 0.3);
    if (view.banner.sub) {
      ctx.font = '700 19px system-ui, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.strokeText(view.banner.sub, w / 2, h * 0.3 + 30);
      ctx.fillText(view.banner.sub, w / 2, h * 0.3 + 30);
    }
    ctx.globalAlpha = 1;
  }
  if (p.stalled && Math.floor(t * 3) % 2 === 0) {
    ctx.textAlign = 'center';
    ctx.font = '900 30px system-ui, sans-serif';
    ctx.fillStyle = '#ff4d3d';
    ctx.strokeStyle = 'rgba(10,16,30,0.7)'; ctx.lineWidth = 5;
    ctx.strokeText('STALL — NOSE DOWN · ADD POWER', w / 2, h * 0.38);
    ctx.fillText('STALL — NOSE DOWN · ADD POWER', w / 2, h * 0.38);
  }
  if (p.fuel < 18 && p.airborne) {
    ctx.textAlign = 'center';
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.fillStyle = '#ffb347';
    ctx.fillText(p.fuel <= 0.01 ? 'ENGINE OUT — GLIDE TO THE RUNWAY' : 'LOW FUEL — GRAB A ★ STAR', w / 2, h * 0.44);
  }
  if (!p.airborne && st.phase === 'ground') {
    ctx.textAlign = 'center';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(10,16,30,0.6)'; ctx.lineWidth = 4;
    const msg = p.speed < 5 ? 'THROTTLE UP ( + ) · PULL UP ( ↑ ) AT 55 KT' : 'ROTATE — PULL UP ( ↑ )';
    ctx.strokeText(msg, w / 2, h * 0.44);
    ctx.fillText(msg, w / 2, h * 0.44);
  }

  // Controls hint.
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(220,238,255,0.65)';
  ctx.fillText('↑↓ pitch · ←→ bank · + / − throttle · SPACE boost · P pause · R restart · M mute', w / 2, h - 12);
}

export function drawScene(ctx, engine, assets, view) {
  const { w, h } = view;
  const st = engine.state;
  const theme = THEMES[st.mission.theme] || THEMES.day;
  const cam = makeCamera(st.plane, w, h);
  view.cam = cam;
  const t = st.time;
  drawSky(ctx, theme, w, h, t, st.plane.heading);
  // Ground haze base: fills below the horizon so steep pitch never shows sky under the terrain.
  const horizonPt = cam.project(
    st.plane.x + cam.fwd.x * 4200, st.plane.y * 0.35, st.plane.z + cam.fwd.z * 4200,
  );
  const horizonY = horizonPt ? clamp(horizonPt.y, h * 0.2, h) : h * 0.55;
  ctx.fillStyle = rgb(theme.fog, 0.92);
  ctx.fillRect(0, horizonY, w, h - horizonY);
  drawDistantPeaks(ctx, cam, theme);
  drawTerrain(ctx, cam, theme, engine, t);
  drawRunway(ctx, cam, theme, RUNWAY_A, false, false, t);
  drawRunway(ctx, cam, theme, st.course.runwayB, true, st.ringIndex >= st.course.rings.length, t);
  drawBuildings(ctx, cam, theme, assets.buildings, st.plane);
  drawTrees(ctx, cam, theme, assets.trees, st.plane);
  drawRings(ctx, cam, theme, engine, t);
  drawClouds(ctx, cam, theme, assets.clouds, st.plane, t);
  drawBirds(ctx, cam, st.plane, t);
  // Plane ground shadow.
  const gy = engine.groundAt(st.plane.x, st.plane.z);
  const sh = cam.project(st.plane.x, gy + 0.6, st.plane.z);
  if (sh) {
    const agl = st.plane.y - gy;
    const sc = clamp(2400 / sh.d, 3, 42) * clamp(1 - agl / 900, 0.25, 1);
    ctx.fillStyle = `rgba(10,20,30,${clamp(0.42 - agl / 1600, 0.08, 0.42)})`;
    ctx.beginPath(); ctx.ellipse(sh.x, sh.y, sc * 1.7, sc * 0.42, 0, 0, TAU); ctx.fill();
  }
  drawParticles(ctx, cam, view);
  drawPlane(ctx, w, h, st.plane, view.inputVis || {}, t);
  if (st.mission.theme === 'storm') drawRain(ctx, w, h, t, st.plane.speed);
  if (st.mission.theme === 'festival') drawFireworks(ctx, cam, st.plane, t);
  if (view.hud !== false) drawHUD(ctx, engine, w, h, view);
}

function drawParticles(ctx, cam, view) {
  if (!view.particles) return;
  for (const pt of view.particles) {
    const c = cam.project(pt.x, pt.y, pt.z);
    if (!c) continue;
    const r = clamp((pt.size * cam.focal) / c.d, 1, 26);
    ctx.fillStyle = pt.color;
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1) * 0.5;
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawRain(ctx, w, h, t, speed) {
  ctx.strokeStyle = 'rgba(200,225,245,0.4)';
  ctx.lineWidth = 1.4;
  const n = 90;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = ((hash2(i, 41, 6) * w + t * (180 + speed * 4)) % w + w) % w;
    const y = ((hash2(i, 43, 6) * h + t * 620) % h + h) % h;
    ctx.moveTo(x, y);
    ctx.lineTo(x - 4 - speed * 0.06, y + 15);
  }
  ctx.stroke();
}

function drawFireworks(ctx, cam, plane, t) {
  for (let burst = 0; burst < 3; burst++) {
    const cycle = 4.6;
    const phase = (t + burst * 1.7) % cycle;
    if (phase > 1.5) continue;
    const bx = plane.x + Math.sin(burst * 2.1 + 1) * 900;
    const bz = plane.z + 1300 + burst * 350;
    const by = plane.y + 190 + burst * 40;
    const c = cam.project(bx, by, bz);
    if (!c) continue;
    const colors = ['#ffd24a', '#ff6b9d', '#57c8ff'];
    ctx.fillStyle = colors[burst % 3];
    const spread = phase * 90;
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * TAU + burst;
      const x = c.x + Math.cos(a) * spread * (0.6 + hash2(i, burst, 8) * 0.5);
      const y = c.y + Math.sin(a) * spread * 0.7 + phase * phase * 26;
      ctx.globalAlpha = clamp(1 - phase / 1.5, 0, 1);
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// ---------- Screens ----------

function dim(ctx, w, h, alpha = 0.45) {
  ctx.fillStyle = `rgba(6,10,22,${alpha})`;
  ctx.fillRect(0, 0, w, h);
}

export function drawTitle(ctx, w, h, ui, t) {
  const grd = ctx.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, 'rgba(6,10,22,0.25)');
  grd.addColorStop(0.55, 'rgba(6,10,22,0.05)');
  grd.addColorStop(1, 'rgba(6,10,22,0.72)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.font = '900 96px system-ui, sans-serif';
  ctx.strokeStyle = 'rgba(10,16,30,0.75)'; ctx.lineWidth = 10;
  ctx.strokeText('SKYWARD RINGS', w / 2, 128);
  const tg = ctx.createLinearGradient(0, 50, 0, 130);
  tg.addColorStop(0, '#fff3c4'); tg.addColorStop(0.55, '#ffd24a'); tg.addColorStop(1, '#ff9a3d');
  ctx.fillStyle = tg;
  ctx.fillText('SKYWARD RINGS', w / 2, 128);
  ctx.font = '700 21px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(10,16,30,0.6)'; ctx.lineWidth = 4;
  const sub = 'Sunset flight adventure · thread the golden rings · grease the landing';
  ctx.strokeText(sub, w / 2, 164);
  ctx.fillText(sub, w / 2, 164);

  // Mission cards.
  const missions = ui.missions;
  const cardW = 184, gap = 12;
  const totalW = missions.length * cardW + (missions.length - 1) * gap;
  const x0 = w / 2 - totalW / 2, y0 = h - 252;
  missions.forEach((m, i) => {
    const x = x0 + i * (cardW + gap);
    const sel = ui.selectedMission === m.id;
    ctx.fillStyle = sel ? 'rgba(255,210,74,0.92)' : 'rgba(8,16,30,0.72)';
    ctx.strokeStyle = sel ? '#ffffff' : 'rgba(160,200,240,0.45)';
    ctx.lineWidth = sel ? 3 : 1.2;
    ctx.beginPath(); ctx.roundRect(x, y0, cardW, 128, 12); ctx.fill(); ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = sel ? '#24304a' : '#ffd24a';
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.fillText(`MISSION ${m.id}`, x + 12, y0 + 24);
    ctx.fillStyle = sel ? '#141d30' : '#ffffff';
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.fillText(m.name, x + 12, y0 + 48);
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillStyle = sel ? '#3a4763' : 'rgba(200,226,250,0.85)';
    ctx.fillText(`${m.rings} rings · ${Math.floor(m.time / 60)}:${String(m.time % 60).padStart(2, '0')}`, x + 12, y0 + 70);
    ctx.fillText(`wind ${m.wind} m/s · ${m.theme}`, x + 12, y0 + 88);
    const best = ui.save.best[m.id];
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillStyle = sel ? '#8a5a00' : '#ffe95e';
    const stars = best ? '★'.repeat(best.stars) + '☆'.repeat(3 - best.stars) : '☆☆☆';
    ctx.fillText(best ? `${stars}  ${best.score.toLocaleString('en-US')}` : `${stars}  not flown`, x + 12, y0 + 112);
  });

  // Difficulty + bank + prompts.
  ctx.textAlign = 'center';
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  const diffLabel = { calm: 'CALM ×1.0', breezy: 'BREEZY ×1.25', storm: 'STORM ×1.6' }[ui.difficulty];
  ctx.fillText(`Difficulty: ${diffLabel}    ·    ★ bank: ${ui.save.starBank}    ·    Upgrades: E${ui.save.upgrades.engine} T${ui.save.upgrades.tank} W${ui.save.upgrades.wings}`, w / 2, h - 92);
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillStyle = '#ffd24a';
  const blink = Math.floor(t * 1.6) % 2 === 0;
  if (blink) ctx.fillText('ENTER — FLY', w / 2, h - 60);
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.8)';
  ctx.fillText('← → choose mission · G difficulty · U upgrades · ↑↓ pitch · ←→ bank · +/− throttle · SPACE boost · mouse steers too', w / 2, h - 32);
}

export function drawBriefing(ctx, w, h, ui) {
  dim(ctx, w, h, 0.55);
  const m = ui.missions[ui.selectedMission - 1];
  panel(ctx, w / 2 - 330, 120, 660, 430, 0.82);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd24a';
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText(`MISSION ${m.id} · ${m.theme.toUpperCase()}`, w / 2, 168);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillText(m.name, w / 2, 216);
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.92)';
  ctx.fillText(m.blurb, w / 2, 252);
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.fillStyle = '#bfe3ff';
  ctx.fillText(`${m.rings} golden rings   ·   ${Math.floor(m.time / 60)}:${String(m.time % 60).padStart(2, '0')} on the clock   ·   wind ${m.wind} m/s`, w / 2, 296);
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.85)';
  const lines = [
    'Take off from Runway A, thread every ring in order, then land on Runway B.',
    'Centre hits and combos multiply your score. ★ stars refill fuel.',
    'Mind the stall: slow + nose-high = falling. Land slow, level and centred for an S.',
  ];
  lines.forEach((ln, i) => ctx.fillText(ln, w / 2, 340 + i * 26));
  ctx.font = '800 20px system-ui, sans-serif';
  ctx.fillStyle = '#ffd24a';
  ctx.fillText('ENTER — TAKE OFF      ESC — BACK', w / 2, 482);
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.7)';
  ctx.fillText('↑↓ pitch · ←→ bank · +/− throttle · SPACE boost · P pause · R restart', w / 2, 514);
}

export function drawResult(ctx, w, h, engine, ui, t) {
  dim(ctx, w, h, 0.5);
  const r = engine.state.result;
  const st = engine.state;
  panel(ctx, w / 2 - 320, 92, 640, 520, 0.85);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#37e08a';
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.fillText(ui.campaignDone ? 'CAMPAIGN COMPLETE!' : 'MISSION COMPLETE', w / 2, 150);
  ctx.fillStyle = 'rgba(220,238,255,0.9)';
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillText(`M${st.mission.id} · ${st.mission.name} · ${st.diff.label}`, w / 2, 178);
  // Grade letter with pop-in.
  const pop = clamp((t - (ui.resultAt || 0)) * 3, 0.2, 1);
  ctx.save();
  ctx.translate(w / 2 - 200, 290);
  ctx.scale(pop, pop);
  ctx.font = '900 150px system-ui, sans-serif';
  ctx.fillStyle = { S: '#ffd24a', A: '#37e08a', B: '#57c8ff', C: '#ffb347' }[r.grade] || '#ffffff';
  ctx.strokeStyle = 'rgba(10,16,30,0.7)'; ctx.lineWidth = 8;
  ctx.strokeText(r.grade, 0, 52);
  ctx.fillText(r.grade, 0, 52);
  ctx.restore();
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.85)';
  ctx.fillText('LANDING GRADE', w / 2 - 200, 382);
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText(`${Math.abs(r.vs * FT * 60).toFixed(0)} fpm · align ${r.alignDeg.toFixed(0)}° · off ${Math.abs(r.offsetM).toFixed(0)} m`, w / 2 - 200, 404);
  if (r.deadStick) {
    ctx.fillStyle = '#ffb347';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillText('DEAD-STICK LANDING!', w / 2 - 200, 428);
  }
  // Score breakdown.
  const rows = [
    ['Rings threaded', `${r.rings}  (perfect ${r.perfects})`],
    ['Near misses', String(r.nearMisses)],
    ['Best combo', `x${r.bestCombo}`],
    ['Time bonus', `+${r.timeBonus.toLocaleString('en-US')}`],
    ['Landing bonus', `+${r.gradeBonus.toLocaleString('en-US')}`],
    ['Hull bonus', `+${r.hullBonus.toLocaleString('en-US')}`],
  ];
  ctx.textAlign = 'left';
  rows.forEach(([k, v], i) => {
    const y = 224 + i * 34;
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(220,238,255,0.88)';
    ctx.fillText(k, w / 2 - 30, y);
    ctx.textAlign = 'right';
    ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(v, w / 2 + 290, y);
    ctx.textAlign = 'left';
  });
  ctx.strokeStyle = 'rgba(160,200,240,0.4)';
  ctx.beginPath(); ctx.moveTo(w / 2 - 30, 432); ctx.lineTo(w / 2 + 290, 432); ctx.stroke();
  ctx.font = '800 18px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.9)';
  ctx.fillText('TOTAL', w / 2 - 30, 462);
  ctx.textAlign = 'right';
  ctx.font = '900 26px system-ui, sans-serif';
  ctx.fillStyle = '#ffd24a';
  ctx.fillText(r.score.toLocaleString('en-US'), w / 2 + 290, 462);
  // Stars.
  ctx.textAlign = 'center';
  ctx.font = '900 40px system-ui, sans-serif';
  for (let i = 0; i < 3; i++) {
    const earned = i < r.starsEarned;
    const appear = clamp((t - (ui.resultAt || 0) - 0.4 - i * 0.35) * 4, 0, 1);
    ctx.save();
    ctx.translate(w / 2 - 60 + i * 60, 522);
    ctx.scale(Math.max(appear, 0.001), Math.max(appear, 0.001));
    ctx.fillStyle = earned ? '#ffe95e' : 'rgba(160,180,200,0.35)';
    ctx.fillText('★', 0, 14);
    ctx.restore();
  }
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`+${r.starsEarned + r.starsCollected} ★ banked (incl. ${r.starsCollected} collected)`, w / 2, 562);
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillStyle = '#ffd24a';
  ctx.fillText(ui.campaignDone ? 'ENTER — TITLE      R — FLY IT AGAIN' : 'ENTER — NEXT MISSION      R — RETRY      ESC — TITLE', w / 2, 596);
}

export function drawGameOver(ctx, w, h, engine, t) {
  dim(ctx, w, h, 0.55);
  const r = engine.state.result || {};
  panel(ctx, w / 2 - 300, 190, 600, 330, 0.85);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff6b5e';
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillText(r.timeout ? 'OUT OF TIME' : 'FLIGHT OVER', w / 2, 262);
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.92)';
  ctx.fillText(r.timeout ? 'The clock ran out over the course.' : (r.reason || 'The flight ended early.'), w / 2, 300);
  ctx.font = '700 20px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`Score ${engine.state.score.toLocaleString('en-US')}  ·  Rings ${engine.state.ringsPassed}/${engine.state.course.rings.length}`, w / 2, 348);
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(200,226,250,0.85)';
  ctx.fillText('Tip: keep speed above 55 kt, flare gently, and land into the wind.', w / 2, 384);
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillStyle = '#ffd24a';
  if (Math.floor(t * 1.6) % 2 === 0) ctx.fillText('R — RETRY MISSION      ESC — TITLE', w / 2, 446);
}

export function drawShop(ctx, w, h, ui) {
  dim(ctx, w, h, 0.6);
  panel(ctx, w / 2 - 340, 130, 680, 440, 0.86);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd24a';
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText('HANGAR UPGRADES', w / 2, 190);
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.fillStyle = '#ffe95e';
  ctx.fillText(`★ bank: ${ui.save.starBank}`, w / 2, 222);
  const keys = ['engine', 'tank', 'wings'];
  keys.forEach((k, i) => {
    const y = 262 + i * 92;
    const lvl = ui.save.upgrades[k];
    const cost = lvl < 3 ? UPGRADE_COSTS[k][lvl] : null;
    panel(ctx, w / 2 - 300, y, 600, 78, 0.5);
    ctx.textAlign = 'left';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${i + 1} · ${UPGRADE_INFO[k].label}`, w / 2 - 280, y + 32);
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(200,226,250,0.85)';
    ctx.fillText(UPGRADE_INFO[k].desc, w / 2 - 280, y + 56);
    ctx.textAlign = 'right';
    ctx.font = '800 18px system-ui, sans-serif';
    ctx.fillStyle = '#ffd24a';
    ctx.fillText('●'.repeat(lvl) + '○'.repeat(3 - lvl), w / 2 + 280, y + 32);
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.fillStyle = cost === null ? '#37e08a' : ui.save.starBank >= cost ? '#ffe95e' : '#ff8a7a';
    ctx.fillText(cost === null ? 'MAXED' : `cost ${cost} ★`, w / 2 + 280, y + 56);
  });
  ctx.textAlign = 'center';
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(220,238,255,0.85)';
  ctx.fillText('Press 1 / 2 / 3 to buy · ESC back · Earn ★ from missions and fuel stars', w / 2, 548);
  if (ui.save.achievements.length) {
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(200,226,250,0.7)';
    ctx.fillText(`Achievements: ${ui.save.achievements.map((a) => ACHIEVEMENTS[a]?.split(' — ')[0] || a).join(' · ')}`, w / 2, 574);
  }
}

export function drawPause(ctx, w, h) {
  dim(ctx, w, h, 0.5);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 52px system-ui, sans-serif';
  ctx.fillText('PAUSED', w / 2, h / 2 - 10);
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.fillStyle = '#ffd24a';
  ctx.fillText('P — resume · R — restart · ESC — title', w / 2, h / 2 + 34);
}

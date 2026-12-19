// SKYWARD AERION — renderer. A true perspective chase camera over a shaded
// terrain mesh: glittering sea, sandy shore, patchwork fields, a window-lit
// city, snow peaks in haze, marked runways with PAPI and approach lights,
// giant glowing rings, and a big rear-three-quarter aircraft with a lit
// instrument panel. Canvas 2D only; every frame is projected from the same
// world the engine flies.

import { clamp, lerp, wrapAngle, hash2, mixRgb, rgbCss, TAU } from './rng.js';
import { terrainHeight, terrainKind, coastX, runwayLocal, PEAKS, CITY, TOWER, LIGHTHOUSE } from './world.js';
import { FT, KT, UPGRADE_INFO, UPGRADE_COSTS, ACHIEVEMENTS } from './engine.js';
import { MISSIONS } from './world.js';

// ---------------------------------------------------------------------------
// Light themes: one per mission mood. Sun direction drives terrain shading
// and the sea-glitter path; fog melts the mesh edge into the horizon.
// ---------------------------------------------------------------------------
export const THEMES = {
  dawn: {
    sky: [[38, 52, 96], [112, 118, 168], [238, 166, 116], [252, 214, 160]],
    sunAz: 0.9, sunEl: 0.16, sun: [255, 196, 130], sunGlow: [255, 170, 100],
    fog: [226, 178, 140], fogFar: 5200, light: 0.95, night: 0,
    sea: [38, 92, 128], seaDeep: [24, 62, 96], cloud: [255, 226, 200], stars: 0.15,
  },
  golden: {
    sky: [[52, 44, 104], [150, 84, 128], [244, 130, 84], [255, 196, 110]],
    sunAz: -1.15, sunEl: 0.1, sun: [255, 176, 92], sunGlow: [255, 140, 70],
    fog: [238, 160, 110], fogFar: 5000, light: 1, night: 0,
    sea: [44, 96, 132], seaDeep: [28, 66, 100], cloud: [255, 210, 180], stars: 0.05,
  },
  night: {
    sky: [[4, 6, 20], [10, 16, 44], [22, 30, 66], [34, 42, 78]],
    sunAz: 2.4, sunEl: 0.42, sun: [220, 232, 255], sunGlow: [140, 170, 255],
    fog: [16, 22, 48], fogFar: 4600, light: 0.34, night: 1,
    sea: [10, 26, 52], seaDeep: [6, 16, 36], cloud: [52, 62, 96], stars: 1,
  },
  storm: {
    sky: [[30, 38, 54], [62, 74, 94], [104, 116, 132], [138, 148, 156]],
    sunAz: 0.4, sunEl: 0.5, sun: [200, 210, 220], sunGlow: [160, 175, 195],
    fog: [110, 122, 134], fogFar: 3400, light: 0.62, night: 0.25,
    sea: [34, 66, 88], seaDeep: [22, 48, 68], cloud: [88, 98, 114], stars: 0,
  },
  peaks: {
    sky: [[46, 84, 150], [96, 140, 196], [168, 204, 232], [216, 236, 248]],
    sunAz: 0.7, sunEl: 0.55, sun: [255, 244, 214], sunGlow: [255, 236, 190],
    fog: [196, 220, 240], fogFar: 6400, light: 1.05, night: 0,
    sea: [40, 104, 148], seaDeep: [26, 74, 112], cloud: [255, 255, 255], stars: 0,
  },
  festival: {
    sky: [[16, 12, 44], [44, 26, 84], [96, 44, 104], [150, 70, 110]],
    sunAz: -0.6, sunEl: 0.08, sun: [255, 180, 120], sunGlow: [255, 150, 100],
    fog: [70, 44, 88], fogFar: 4800, light: 0.55, night: 0.7,
    sea: [20, 44, 84], seaDeep: [12, 30, 62], cloud: [96, 70, 120], stars: 0.7,
  },
};

// ---------------------------------------------------------------------------
// Camera: behind and above the aircraft, looking past it. The world rolls
// with most of the bank; the aircraft keeps the rest, so turns feel physical.
// ---------------------------------------------------------------------------
export function makeCamera(plane, w, h, view) {
  const heading = view.camHeading ?? plane.heading;
  const pitch = view.camPitch ?? (plane.pitch * 0.45 - 0.05);
  const roll = (view.camRoll ?? plane.roll) * 0.55;
  const fx = Math.sin(heading), fz = Math.cos(heading);
  const dist = 27, height = 8.5;
  const cam = {
    x: plane.x - fx * dist, y: plane.y + height, z: plane.z - fz * dist,
    heading, pitch, roll, w, h,
    cx: w / 2, cy: h * 0.46,
    f: h * 0.94,
    sinH: fx, cosH: fz, sinP: Math.sin(pitch), cosP: Math.cos(pitch),
    sinR: Math.sin(roll), cosR: Math.cos(roll),
  };
  return cam;
}

// Project a world point. Returns {x, y, scale, depth} or null when behind.
export function project(cam, x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const rx = dx * cam.cosH - dz * cam.sinH;
  const rz = dx * cam.sinH + dz * cam.cosH;
  const ry2 = dy * cam.cosP - rz * cam.sinP;
  const rz2 = dy * cam.sinP + rz * cam.cosP;
  if (rz2 < 2.5) return null;
  const rx3 = rx * cam.cosR - ry2 * cam.sinR;
  const ry3 = rx * cam.sinR + ry2 * cam.cosR;
  const s = cam.f / rz2;
  return { x: cam.cx + rx3 * s, y: cam.cy - ry3 * s, scale: s, depth: rz2 };
}

// Like project(), but clamps points behind the camera instead of dropping
// them, so ground polygons fill the frame edge instead of leaving holes.
function projectClamped(cam, x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const rx = dx * cam.cosH - dz * cam.sinH;
  const rz = dx * cam.sinH + dz * cam.cosH;
  const ry2 = dy * cam.cosP - rz * cam.sinP;
  const rz2 = Math.max(2.5, dy * cam.sinP + rz * cam.cosP);
  const rx3 = rx * cam.cosR - ry2 * cam.sinR;
  const ry3 = rx * cam.sinR + ry2 * cam.cosR;
  const s = cam.f / rz2;
  return { x: cam.cx + rx3 * s, y: cam.cy - ry3 * s, scale: s, depth: rz2 };
}

function fogMix(theme, depth) { return clamp(depth / theme.fogFar, 0, 1); }

function poly(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

function text(ctx, str, x, y, size, color, align = 'center', weight = 'bold') {
  ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillText(str, x + 2, y + 2);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// Sky: gradient stops, sun or moon with glow, stars, drifting cloud layers.
// ---------------------------------------------------------------------------
function drawSky(ctx, cam, theme, t, clouds) {
  const { w, h } = cam;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, rgbCss(theme.sky[0]));
  g.addColorStop(0.42, rgbCss(theme.sky[1]));
  g.addColorStop(0.68, rgbCss(theme.sky[2]));
  g.addColorStop(0.82, rgbCss(theme.sky[3]));
  g.addColorStop(1, rgbCss(theme.fog));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Stars (night-weighted), fixed to the sky sphere so they parallax slowly.
  if (theme.stars > 0.03) {
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 130; i++) {
      const az = hash2(i, 7, 5) * TAU;
      const el = 0.12 + hash2(i, 8, 5) * 1.1;
      const rel = wrapAngle(az - cam.heading);
      if (Math.abs(rel) > 1.2) continue;
      const sx = cam.cx + Math.tan(rel) * cam.f;
      const sy = cam.cy - Math.tan(el - cam.pitch) * cam.f;
      if (sy < 0 || sy > h * 0.75) continue;
      const tw = 0.5 + 0.5 * Math.sin(t * 2 + i * 1.7);
      ctx.globalAlpha = theme.stars * (0.35 + 0.65 * tw) * hash2(i, 9, 5);
      ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  // Sun / moon disc with layered glow.
  const rel = wrapAngle(theme.sunAz - cam.heading);
  if (Math.abs(rel) < 1.5) {
    const sx = cam.cx + Math.tan(rel) * cam.f;
    const sy = cam.cy - Math.tan(theme.sunEl - cam.pitch) * cam.f;
    const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, h * 0.55);
    glow.addColorStop(0, rgbCss(theme.sunGlow, 0.55));
    glow.addColorStop(0.25, rgbCss(theme.sunGlow, 0.22));
    glow.addColorStop(1, rgbCss(theme.sunGlow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    ctx.arc(sx, sy, theme.night > 0.8 ? 26 : 34, 0, TAU);
    ctx.fillStyle = rgbCss(theme.sun);
    ctx.fill();
    if (theme.night > 0.8) { // moon shading
      ctx.beginPath(); ctx.arc(sx + 9, sy - 5, 22, 0, TAU);
      ctx.fillStyle = rgbCss(theme.sky[1], 0.85); ctx.fill();
    }
  }

  // Distant cloud layer (parallax billboards), then near puffs after terrain.
  drawClouds(ctx, cam, theme, clouds, t, true);
}

function drawClouds(ctx, cam, theme, clouds, t, farLayer) {
  for (const c of clouds) {
    const drift = (t * 3.2 + c.seed % 500) % 9000;
    const cx = c.x + drift * 0.4;
    const p = project(cam, cx, c.y, c.z);
    if (!p) continue;
    const isFar = p.depth > 2600;
    if (isFar !== farLayer) continue;
    const r = c.r * p.scale;
    if (r < 6 || p.x < -r * 2 || p.x > cam.w + r * 2 || p.y < -r || p.y > cam.h) continue;
    const alpha = farLayer ? 0.5 : 0.82;
    for (let i = 0; i < 5; i++) {
      const ox = (hash2(c.seed, i, 3) - 0.5) * r * 1.5;
      const oy = (hash2(c.seed, i, 4) - 0.5) * r * 0.4;
      const rr = r * (0.4 + hash2(c.seed, i, 5) * 0.5);
      const g = ctx.createRadialGradient(p.x + ox, p.y + oy, 0, p.x + ox, p.y + oy, rr);
      g.addColorStop(0, rgbCss(theme.cloud, alpha));
      g.addColorStop(0.7, rgbCss(theme.cloud, alpha * 0.55));
      g.addColorStop(1, rgbCss(theme.cloud, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x + ox, p.y + oy, rr, 0, TAU); ctx.fill();
    }
  }
}

// ---------------------------------------------------------------------------
// Terrain mesh: painter's-algorithm quads shaded by slope and surface kind.
// ---------------------------------------------------------------------------
const KIND_COLORS = {
  grass: [96, 156, 74], field: [176, 150, 74], forest: [52, 104, 58],
  sand: [222, 196, 138], rock: [128, 112, 98], snow: [238, 244, 252],
  city: [96, 98, 108], river: [52, 120, 168], runway: [74, 76, 84],
};

function shadeColor(base, theme, light, depth) {
  const lit = mixRgb(base, [255, 255, 255], clamp((light - 0.72) * 0.5, 0, 0.3));
  const dim = mixRgb(lit, [8, 12, 28], clamp((0.72 - light) * 0.6, 0, 0.5) + theme.night * 0.55);
  return mixRgb(dim, theme.fog, fogMix(theme, depth) * 0.92);
}

function drawTerrain(ctx, cam, theme, t) {
  const cell = 115, half = 30;
  const centerX = Math.round((cam.x + cam.sinH * 1100) / cell) * cell;
  const centerZ = Math.round((cam.z + cam.cosH * 1100) / cell) * cell;
  const sunX = Math.sin(theme.sunAz) * Math.cos(theme.sunEl);
  const sunY = Math.sin(theme.sunEl) + 0.35;
  const sunZ = Math.cos(theme.sunAz) * Math.cos(theme.sunEl);
  const quads = [];
  for (let iz = -half; iz < half; iz++) {
    for (let ix = -half; ix < half; ix++) {
      const x0 = centerX + ix * cell, z0 = centerZ + iz * cell;
      const x1 = x0 + cell, z1 = z0 + cell;
      const mx = x0 + cell / 2, mz = z0 + cell / 2;
      const mh = terrainHeight(mx, mz);
      const depthApprox = (mx - cam.x) * cam.sinH + (mz - cam.z) * cam.cosH;
      if (depthApprox < -350 || depthApprox > theme.fogFar * 1.25) continue;
      quads.push({ x0, z0, x1, z1, mx, mz, mh, depth: depthApprox });
    }
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) {
    const sea = q.mh <= 0.4;
    const y00 = sea ? 0 : terrainHeight(q.x0, q.z0);
    const y10 = sea ? 0 : terrainHeight(q.x1, q.z0);
    const y11 = sea ? 0 : terrainHeight(q.x1, q.z1);
    const y01 = sea ? 0 : terrainHeight(q.x0, q.z1);
    const p00 = projectClamped(cam, q.x0, y00, q.z0), p10 = projectClamped(cam, q.x1, y10, q.z0);
    const p11 = projectClamped(cam, q.x1, y11, q.z1), p01 = projectClamped(cam, q.x0, y01, q.z1);
    if (p00.x < -60 && p10.x < -60 && p11.x < -60 && p01.x < -60) continue;
    if (p00.x > cam.w + 60 && p10.x > cam.w + 60 && p11.x > cam.w + 60 && p01.x > cam.w + 60) continue;
    let color;
    if (sea) {
      // Glitter path: bright where the view reflects the sun, sparkling by hash.
      const viewAz = Math.atan2(q.mx - cam.x, q.mz - cam.z);
      const azDiff = Math.abs(wrapAngle(viewAz - theme.sunAz));
      const glint = Math.exp(-(azDiff * azDiff) / 0.09) * (0.55 + 0.45 * hash2((q.mx / 60) | 0, (q.mz / 60) | 0, (t * 2) | 0));
      color = mixRgb(theme.seaDeep, theme.sea, 0.4 + 0.4 * hash2((q.mx / 300) | 0, (q.mz / 300) | 0, 9));
      color = mixRgb(color, theme.sun, clamp(glint * 0.85, 0, 0.9) * (1 - theme.night * 0.45));
      const shoreD = q.mx - coastX(q.mz);
      if (shoreD > -70) color = mixRgb(color, [235, 245, 250], clamp(1 + shoreD / 70, 0, 1) * 0.5); // foam edge
      color = mixRgb(color, theme.fog, fogMix(theme, q.depth) * 0.9);
    } else {
      const kind = terrainKind(q.mx, q.mz, q.mh);
      let base = KIND_COLORS[kind] || KIND_COLORS.grass;
      if (kind === 'field') { // crop rows
        const row = Math.sin(q.mx * 0.11 + q.mz * 0.02) > 0 ? 1 : 0.9;
        base = [base[0] * row, base[1] * row, base[2] * row];
        if (hash2((q.mx / 620) | 0, (q.mz / 620) | 0, 61) > 0.6) base = [150, 168, 86];
      }
      if (kind === 'grass') {
        const v = 0.95 + hash2((q.mx / 300) | 0, (q.mz / 300) | 0, 63) * 0.1;
        base = [base[0] * v, base[1] * v, base[2] * v];
      }
      if (kind === 'city') {
        const street = (Math.abs(((q.mx % 150) + 150) % 150) < 14 || Math.abs(((q.mz % 150) + 150) % 150) < 14);
        if (street) base = theme.night > 0.5 ? [70, 62, 58] : [58, 60, 68];
      }
      if (kind === 'snow' && q.mh > 640) base = [248, 250, 255];
      // Slope shading from a smoothed normal (central differences over two
      // cells) so gentle ground shades as a gradient, not a checkerboard.
      const nx = (terrainHeight(q.mx - cell, q.mz) - terrainHeight(q.mx + cell, q.mz)) / (2 * cell);
      const nz = (terrainHeight(q.mx, q.mz - cell) - terrainHeight(q.mx, q.mz + cell)) / (2 * cell);
      const nl = Math.hypot(nx, 1, nz);
      const light = clamp(((nx * sunX + sunY + nz * sunZ) / nl) * theme.light + 0.28, 0.15, 1.25);
      color = shadeColor(base, theme, light, q.depth);
      if (kind === 'river') color = mixRgb(color, theme.sun, 0.18);
    }
    ctx.fillStyle = rgbCss(color);
    poly(ctx, [p00, p10, p11, p01]);
    ctx.fill();
    // Hairline seam removal: stroke same colour thinly.
    ctx.strokeStyle = rgbCss(color);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

// Distant peak ridges beyond the mesh edge: jagged skylines hazed into the
// sky, with snow only near the summits.
function drawFarPeaks(ctx, cam, theme) {
  for (const pk of PEAKS) {
    const base = project(cam, pk.x, 0, pk.z);
    const top = project(cam, pk.x, pk.h, pk.z);
    if (!base || !top || base.depth < 2400) continue;
    const halfW = pk.r * base.scale * 0.95;
    const rise = base.y - top.y;
    const c = mixRgb([104, 116, 140], theme.fog, 0.5);
    ctx.fillStyle = rgbCss(c, 0.9);
    ctx.beginPath();
    ctx.moveTo(base.x - halfW, base.y);
    const steps = 7;
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      const profile = Math.sin(f * Math.PI) * (0.72 + hash2(pk.x | 0, i, 12) * 0.34);
      ctx.lineTo(base.x - halfW + f * halfW * 2, base.y - rise * profile);
    }
    ctx.lineTo(base.x + halfW, base.y);
    ctx.closePath(); ctx.fill();
    // Snow cap around the highest point.
    ctx.fillStyle = rgbCss([245, 248, 255], 0.92);
    ctx.beginPath();
    ctx.moveTo(top.x - halfW * 0.13, top.y + rise * 0.2);
    ctx.lineTo(top.x, top.y);
    ctx.lineTo(top.x + halfW * 0.13, top.y + rise * 0.2);
    ctx.lineTo(top.x + halfW * 0.05, top.y + rise * 0.13);
    ctx.lineTo(top.x - halfW * 0.04, top.y + rise * 0.16);
    ctx.closePath(); ctx.fill();
  }
}

// ---------------------------------------------------------------------------
// Runways: asphalt strip in perspective segments, piano-key thresholds,
// centreline, big numbers, edge lights, PAPI and approach light rows.
// ---------------------------------------------------------------------------
function runwayPoint(rw, along, across, lift = 0.4) {
  const fx = Math.sin(rw.heading), fz = Math.cos(rw.heading);
  return { x: rw.x + fx * along + fz * across, y: rw.elev + lift, z: rw.z + fz * along - fx * across };
}

function drawRunway(ctx, cam, theme, rw, t, isTarget, ilsInfo) {
  const L = rw.length / 2, W = rw.width / 2;
  const center = project(cam, rw.x, rw.elev, rw.z);
  if (!center || center.depth > theme.fogFar * 1.1) return;
  const segs = 14;
  for (let i = 0; i < segs; i++) {
    const a0 = -L + (i / segs) * rw.length, a1 = -L + ((i + 1) / segs) * rw.length;
    const c0 = runwayPoint(rw, a0, -W), c1 = runwayPoint(rw, a0, W);
    const c2 = runwayPoint(rw, a1, W), c3 = runwayPoint(rw, a1, -W);
    const p0 = projectClamped(cam, c0.x, c0.y, c0.z), p1 = projectClamped(cam, c1.x, c1.y, c1.z);
    const p2 = projectClamped(cam, c2.x, c2.y, c2.z), p3 = projectClamped(cam, c3.x, c3.y, c3.z);
    const shade = i % 2 ? 1 : 0.94;
    const col = shadeColor([66 * shade, 68 * shade, 78 * shade], theme, 0.95, center.depth);
    ctx.fillStyle = rgbCss(col);
    poly(ctx, [p0, p1, p2, p3]); ctx.fill();
  }
  const paint = (along0, along1, across0, across1, color) => {
    const c0 = runwayPoint(rw, along0, across0, 0.7), c1 = runwayPoint(rw, along0, across1, 0.7);
    const c2 = runwayPoint(rw, along1, across1, 0.7), c3 = runwayPoint(rw, along1, across0, 0.7);
    const p0 = projectClamped(cam, c0.x, c0.y, c0.z), p1 = projectClamped(cam, c1.x, c1.y, c1.z);
    const p2 = projectClamped(cam, c2.x, c2.y, c2.z), p3 = projectClamped(cam, c3.x, c3.y, c3.z);
    ctx.fillStyle = color;
    poly(ctx, [p0, p1, p2, p3]); ctx.fill();
  };
  const white = rgbCss(mixRgb([240, 244, 248], theme.fog, fogMix(theme, center.depth) * 0.6));
  // Threshold piano keys at both ends.
  for (const endSign of [-1, 1]) {
    const base = endSign * (L - 26);
    for (let k = -3; k <= 3; k++) {
      if (k === 0) continue;
      paint(base - 16, base + 16, k * 6.4 - 2.2, k * 6.4 + 2.2, white);
    }
  }
  // Centreline dashes + edge lines.
  for (let a = -L + 70; a < L - 60; a += 64) paint(a, a + 34, -1.1, 1.1, white);
  paint(-L + 8, L - 8, -W + 1.2, -W + 2.6, white);
  paint(-L + 8, L - 8, W - 2.6, W - 1.2, white);
  // Big runway numbers, lying on the asphalt.
  const numPos = runwayPoint(rw, -L + 120, 0, 0.9);
  const np = project(cam, numPos.x, numPos.y, numPos.z);
  if (np && np.depth < 2600) {
    const ahead = runwayPoint(rw, -L + 190, 0, 0.9);
    const ap = project(cam, ahead.x, ahead.y, ahead.z);
    if (ap) {
      ctx.save();
      ctx.translate(np.x, np.y);
      ctx.rotate(Math.atan2(ap.y - np.y, ap.x - np.x) + Math.PI / 2);
      ctx.scale(1, 0.62);
      text(ctx, rw.name, 0, 0, clamp(rw.width * np.scale * 0.62, 10, 90), white);
      ctx.restore();
    }
  }
  // Edge lights + approach lights (glow harder as light falls).
  const glowA = 0.35 + theme.night * 0.65;
  const lightDot = (pt, color, r) => {
    const p = project(cam, pt.x, pt.y, pt.z);
    if (!p || p.depth > 4200) return;
    const rad = clamp(r * p.scale, 2.2, 8);
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad * 4.2);
    g.addColorStop(0, rgbCss(color, glowA));
    g.addColorStop(1, rgbCss(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, rad * 4.2, 0, TAU); ctx.fill();
    ctx.fillStyle = rgbCss(color);
    ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, TAU); ctx.fill();
  };
  for (let a = -L; a <= L; a += 80) {
    lightDot(runwayPoint(rw, a, -W - 3, 1.2), [255, 240, 200], 1.1);
    lightDot(runwayPoint(rw, a, W + 3, 1.2), [255, 240, 200], 1.1);
  }
  if (isTarget) {
    // Centreline lights march down the strip after dark.
    if (theme.night > 0.3) {
      for (let a = -L + 40; a < L - 20; a += 55) lightDot(runwayPoint(rw, a, 0, 0.9), [235, 240, 255], 1.1);
    }
    for (let i = 1; i <= 7; i++) {
      const flash = ((t * 1.4 - i * 0.12) % 1 + 1) % 1 < 0.16;
      lightDot(runwayPoint(rw, -L - i * 60, 0, 1.4), flash ? [255, 255, 255] : [200, 220, 255], flash ? 2 : 1.2);
    }
    // PAPI: four boxes beside the threshold; red/white split follows glidepath.
    let reds = 2;
    if (ilsInfo) reds = ilsInfo.gs > 0.45 ? 0 : ilsInfo.gs > 0.12 ? 1 : ilsInfo.gs > -0.12 ? 2 : ilsInfo.gs > -0.45 ? 3 : 4;
    for (let i = 0; i < 4; i++) {
      lightDot(runwayPoint(rw, -L + 60, -W - 10 - i * 4.5, 1.6), i < reds ? [255, 70, 60] : [255, 250, 235], 1.5);
    }
    // Threshold greens.
    for (let k = -2; k <= 2; k++) lightDot(runwayPoint(rw, -L + 4, k * 8, 1.2), [80, 255, 150], 1.2);
  }
}

// ---------------------------------------------------------------------------
// Rings: giant glowing gates with light pillars and guiding chevrons.
// ---------------------------------------------------------------------------
function drawRings(ctx, cam, theme, course, nextRing, t) {
  const sorted = [...course.rings].sort((a, b) => {
    const da = Math.hypot(a.x - cam.x, a.z - cam.z), db = Math.hypot(b.x - cam.x, b.z - cam.z);
    return db - da;
  });
  for (const ring of sorted) {
    const p = project(cam, ring.x, ring.y, ring.z);
    if (!p || p.depth > theme.fogFar) continue;
    const rPx = ring.radius * p.scale;
    if (rPx < 3) continue;
    const isNext = ring === nextRing;
    // Light pillar down to the ground so gates read from far away.
    const gnd = project(cam, ring.x, terrainHeight(ring.x, ring.z), ring.z);
    if (gnd && ring.state === 'open') {
      const grad = ctx.createLinearGradient(p.x, p.y, gnd.x, gnd.y);
      const col = isNext ? [255, 205, 80] : [255, 180, 90];
      grad.addColorStop(0, rgbCss(col, isNext ? 0.34 : 0.16));
      grad.addColorStop(1, rgbCss(col, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(p.x - rPx * 0.32, p.y);
      ctx.lineTo(p.x + rPx * 0.32, p.y);
      ctx.lineTo(gnd.x + rPx * 0.5, gnd.y);
      ctx.lineTo(gnd.x - rPx * 0.5, gnd.y);
      ctx.closePath(); ctx.fill();
    }
    let color, alpha = 1;
    // A just-pierced gate flashes gold-white, then cools to green as it fades.
    if (ring.state === 'perfect') { color = mixRgb([110, 240, 160], [255, 242, 175], ring.flash); alpha = 0.4 + ring.flash * 0.6; }
    else if (ring.state === 'passed') { color = mixRgb([90, 220, 140], [255, 226, 140], ring.flash); alpha = 0.35 + ring.flash * 0.65; }
    else if (ring.state === 'missed') { color = [150, 120, 120]; alpha = 0.35; }
    else color = isNext ? [255, 214, 64] : [255, 176, 66];
    const pulse = isNext ? 1 + Math.sin(t * 5) * 0.045 : 1;
    // Inner glow wash.
    const glow = ctx.createRadialGradient(p.x, p.y, rPx * 0.2, p.x, p.y, rPx * 1.25);
    glow.addColorStop(0, rgbCss(color, 0.05 * alpha));
    glow.addColorStop(0.75, rgbCss(color, 0.16 * alpha));
    glow.addColorStop(1, rgbCss(color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(p.x, p.y, rPx * 1.25, 0, TAU); ctx.fill();
    // The torus itself: thick luminous band.
    ctx.beginPath(); ctx.arc(p.x, p.y, rPx * pulse, 0, TAU);
    ctx.strokeStyle = rgbCss(color, alpha);
    ctx.lineWidth = clamp(rPx * 0.16, 2.5, 26);
    ctx.shadowColor = rgbCss(color, 0.9 * alpha);
    ctx.shadowBlur = isNext ? 26 : 12;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.arc(p.x, p.y, rPx * pulse, 0, TAU);
    ctx.strokeStyle = rgbCss([255, 252, 235], alpha * 0.85);
    ctx.lineWidth = clamp(rPx * 0.05, 1, 8);
    ctx.stroke();
    // Rotating chevrons point the way through the next gate.
    if (isNext && ring.state === 'open') {
      ctx.fillStyle = rgbCss([255, 240, 180], 0.95);
      for (let i = 0; i < 4; i++) {
        const a = t * 1.8 + i * Math.PI / 2;
        const cxp = p.x + Math.cos(a) * rPx * 1.22, cyp = p.y + Math.sin(a) * rPx * 1.22;
        const s = clamp(rPx * 0.14, 4, 20);
        ctx.save(); ctx.translate(cxp, cyp); ctx.rotate(a + Math.PI / 2);
        ctx.beginPath(); ctx.moveTo(0, s); ctx.lineTo(-s * 0.6, -s * 0.6); ctx.lineTo(s * 0.6, -s * 0.6); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      // Outer pulse ring.
      ctx.beginPath(); ctx.arc(p.x, p.y, rPx * (1.25 + 0.12 * Math.sin(t * 3.2)), 0, TAU);
      ctx.strokeStyle = rgbCss(color, 0.4); ctx.lineWidth = 2; ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------------------
// City blocks, tower, lighthouse, trees: extruded boxes with lit windows.
// ---------------------------------------------------------------------------
function drawBox(ctx, cam, theme, b, groundY) {
  const hw = b.w / 2, hd = b.dpt / 2;
  const corners = [
    [b.x - hw, b.z - hd], [b.x + hw, b.z - hd], [b.x + hw, b.z + hd], [b.x - hw, b.z + hd],
  ];
  const top = corners.map(([x, z]) => project(cam, x, groundY + b.h, z));
  const bot = corners.map(([x, z]) => project(cam, x, groundY, z));
  if (top.some((p) => !p) || bot.some((p) => !p)) return;
  const depth = top[0].depth;
  const wallBase = [150 + hash2(b.seed, 1, 2) * 40, 140 + hash2(b.seed, 2, 2) * 30, 130 + hash2(b.seed, 3, 2) * 30];
  // Two visible side faces + roof, shaded apart.
  const face = (i0, i1, light) => {
    ctx.fillStyle = rgbCss(shadeColor(wallBase, theme, light, depth));
    poly(ctx, [bot[i0], bot[i1], top[i1], top[i0]]); ctx.fill();
  };
  const rel = wrapAngle(Math.atan2(b.x - cam.x, b.z - cam.z) - cam.heading);
  if (rel > -0.2) face(0, 3, 0.62); else face(1, 2, 0.62);
  if (rel <= 0.2) face(1, 2, 0.8); else face(0, 3, 0.8);
  face(3, 2, 0.5); face(0, 1, 0.72);
  ctx.fillStyle = rgbCss(shadeColor([90, 88, 96], theme, 1.05, depth));
  poly(ctx, top); ctx.fill();
  // Lit windows at dusk/night on the camera-facing walls.
  if (theme.night > 0.25 && top[0].scale > 0.35) {
    const floors = Math.max(2, Math.floor(b.h / 11));
    const cols = Math.max(2, Math.floor(b.w / 13));
    ctx.fillStyle = 'rgba(255,214,130,0.95)';
    for (let f = 0; f < floors; f++) {
      for (let c = 0; c < cols; c++) {
        if (hash2(b.seed + f * 31, c * 17, 8) < 0.45) continue;
        const u = (c + 0.5) / cols, v = (f + 0.5) / floors;
        const pA = lerp(bot[3].x, bot[2].x, u), pB = lerp(bot[3].y, bot[2].y, u);
        const pC = lerp(top[3].x, top[2].x, u), pD = lerp(top[3].y, top[2].y, u);
        const wx = lerp(pA, pC, v), wy = lerp(pB, pD, v);
        const s = clamp(2.4 * top[0].scale, 1.2, 5);
        ctx.fillRect(wx - s / 2, wy - s / 2, s, s * 1.3);
      }
    }
  }
}

function drawCity(ctx, cam, theme, city) {
  // Light-pollution dome over the city after dark.
  if (theme.night > 0.25) {
    const cp = project(cam, CITY.x, terrainHeight(CITY.x, CITY.z) + 60, CITY.z);
    if (cp) {
      const r = clamp(CITY.r * cp.scale * 1.15, 60, 900);
      const g = ctx.createRadialGradient(cp.x, cp.y, 0, cp.x, cp.y, r);
      g.addColorStop(0, `rgba(255,190,110,${0.16 * theme.night})`);
      g.addColorStop(1, 'rgba(255,190,110,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cp.x, cp.y, r, 0, TAU); ctx.fill();
    }
  }
  const near = city
    .map((b) => ({ b, d: Math.hypot(b.x - cam.x, b.z - cam.z) }))
    .filter((e) => e.d < 3800)
    .sort((a, b) => b.d - a.d)
    .slice(0, 150);
  for (const { b } of near) drawBox(ctx, cam, theme, b, terrainHeight(b.x, b.z));
  // Streetlight pools along the avenues after dark.
  if (theme.night > 0.3) {
    for (let gx = -6; gx <= 6; gx++) {
      for (let gz = -6; gz <= 6; gz++) {
        const x = CITY.x + gx * 150, z = CITY.z + gz * 150;
        if (Math.hypot(x - CITY.x, z - CITY.z) > CITY.r) continue;
        const p = project(cam, x, terrainHeight(x, z) + 6, z);
        if (!p || p.depth > 3000) continue;
        const r = clamp(2.2 * p.scale, 1.3, 4.5);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.6);
        g.addColorStop(0, 'rgba(255,205,120,0.55)');
        g.addColorStop(1, 'rgba(255,205,120,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.6, 0, TAU); ctx.fill();
      }
    }
  }
}

function drawTower(ctx, cam, theme, t) {
  const gy = terrainHeight(TOWER.x, TOWER.z);
  const base = project(cam, TOWER.x, gy, TOWER.z);
  const top = project(cam, TOWER.x, gy + TOWER.h, TOWER.z);
  if (!base || !top) return;
  const wBot = TOWER.r * base.scale, wTop = TOWER.r * 0.55 * top.scale;
  ctx.fillStyle = rgbCss(shadeColor([168, 160, 150], theme, 0.8, base.depth));
  ctx.beginPath();
  ctx.moveTo(base.x - wBot, base.y); ctx.lineTo(base.x + wBot, base.y);
  ctx.lineTo(top.x + wTop, top.y); ctx.lineTo(top.x - wTop, top.y);
  ctx.closePath(); ctx.fill();
  // Glass cab.
  const cabH = 14 * top.scale;
  ctx.fillStyle = theme.night > 0.4 ? 'rgba(255,220,150,0.95)' : 'rgba(150,210,240,0.9)';
  ctx.fillRect(top.x - wTop * 1.5, top.y - cabH, wTop * 3, cabH);
  ctx.fillStyle = rgbCss(shadeColor([60, 60, 70], theme, 0.7, base.depth));
  ctx.fillRect(top.x - wTop * 1.7, top.y - cabH - 4 * top.scale, wTop * 3.4, 4 * top.scale);
  // Beacon.
  const blink = (t % 1.6) < 0.18;
  if (blink) {
    const g = ctx.createRadialGradient(top.x, top.y - cabH - 8 * top.scale, 0, top.x, top.y - cabH - 8 * top.scale, 26);
    g.addColorStop(0, 'rgba(255,80,70,0.9)'); g.addColorStop(1, 'rgba(255,80,70,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(top.x, top.y - cabH - 8 * top.scale, 26, 0, TAU); ctx.fill();
  }
}

function drawLighthouse(ctx, cam, theme, t) {
  const gy = terrainHeight(LIGHTHOUSE.x, LIGHTHOUSE.z);
  const base = project(cam, LIGHTHOUSE.x, gy, LIGHTHOUSE.z);
  const top = project(cam, LIGHTHOUSE.x, gy + LIGHTHOUSE.h, LIGHTHOUSE.z);
  if (!base || !top) return;
  const wB = LIGHTHOUSE.r * base.scale, wT = LIGHTHOUSE.r * 0.7 * top.scale;
  for (let i = 0; i < 4; i++) {
    const y0 = lerp(base.y, top.y, i / 4), y1 = lerp(base.y, top.y, (i + 1) / 4);
    const w0 = lerp(wB, wT, i / 4), w1 = lerp(wB, wT, (i + 1) / 4);
    ctx.fillStyle = rgbCss(shadeColor(i % 2 ? [200, 60, 50] : [240, 238, 230], theme, 0.85, base.depth));
    ctx.beginPath();
    ctx.moveTo(base.x - w0, y0); ctx.lineTo(base.x + w0, y0);
    ctx.lineTo(base.x + w1, y1); ctx.lineTo(base.x - w1, y1);
    ctx.closePath(); ctx.fill();
  }
  if (theme.night > 0.3) {
    const a = t * 0.7;
    const beamLen = 900 * top.scale;
    ctx.fillStyle = 'rgba(255,240,180,0.16)';
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(top.x + Math.cos(a) * beamLen, top.y + Math.sin(a) * beamLen * 0.3 + 30);
    ctx.lineTo(top.x + Math.cos(a) * beamLen, top.y + Math.sin(a) * beamLen * 0.3 - 30);
    ctx.closePath(); ctx.fill();
  }
}

function drawTrees(ctx, cam, theme, trees) {
  const near = trees
    .map((tr) => ({ tr, d: Math.hypot(tr.x - cam.x, tr.z - cam.z) }))
    .filter((e) => e.d < 2400)
    .sort((a, b) => b.d - a.d)
    .slice(0, 240);
  for (const { tr } of near) {
    const p = project(cam, tr.x, tr.y, tr.z);
    if (!p) continue;
    const s = tr.s * p.scale;
    if (s < 0.4) continue;
    ctx.strokeStyle = rgbCss(shadeColor([90, 64, 40], theme, 0.6, p.depth));
    ctx.lineWidth = clamp(1.6 * s, 1, 5);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, p.y - 9 * s); ctx.stroke();
    ctx.fillStyle = rgbCss(shadeColor([44, 96, 50], theme, 0.85, p.depth));
    ctx.beginPath(); ctx.arc(p.x, p.y - 13 * s, 7.5 * s, 0, TAU); ctx.fill();
    ctx.fillStyle = rgbCss(shadeColor([62, 122, 62], theme, 1, p.depth));
    ctx.beginPath(); ctx.arc(p.x - 3 * s, p.y - 16 * s, 5 * s, 0, TAU); ctx.fill();
  }
}

function drawBirds(ctx, cam, theme, birds, t) {
  ctx.strokeStyle = theme.night > 0.6 ? 'rgba(200,210,230,0.7)' : 'rgba(30,36,48,0.8)';
  ctx.lineWidth = 2;
  for (const b of birds) {
    const a = t * b.sp + b.ph;
    const x = b.cx + Math.cos(a) * b.r, z = b.cz + Math.sin(a) * b.r;
    const y = b.cy + Math.sin(t * 0.9 + b.ph) * 6;
    const p = project(cam, x, y, z);
    if (!p || p.depth > 1600) continue;
    const s = clamp(3.2 * p.scale, 2, 14);
    const flap = Math.sin(t * 9 + b.ph * 3) * s * 0.5;
    ctx.beginPath();
    ctx.moveTo(p.x - s, p.y - flap);
    ctx.quadraticCurveTo(p.x - s * 0.3, p.y + s * 0.3, p.x, p.y);
    ctx.quadraticCurveTo(p.x + s * 0.3, p.y + s * 0.3, p.x + s, p.y - flap);
    ctx.stroke();
  }
}

function drawFireworks(ctx, cam, theme, t) {
  const cycle = Math.floor(t / 2.6);
  for (let k = 0; k < 3; k++) {
    const cyc = cycle - k;
    if (cyc < 0) continue;
    const age = t - cyc * 2.6;
    if (age > 2.4) continue;
    const cx = CITY.x + (hash2(cyc, 1, 4) - 0.5) * 1600;
    const cz = CITY.z + (hash2(cyc, 2, 4) - 0.5) * 1600;
    const cy = 420 + hash2(cyc, 3, 4) * 160;
    const center = project(cam, cx, cy, cz);
    if (!center) continue;
    const hue = hash2(cyc, 4, 4) * 360;
    const spread = age * 130 * center.scale;
    const alpha = clamp(1.2 - age / 2.2, 0, 1);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU + hash2(cyc, i, 6) * 0.2;
      const rr = spread * (0.75 + hash2(cyc, i, 7) * 0.35);
      const px = center.x + Math.cos(a) * rr;
      const py = center.y + Math.sin(a) * rr + age * age * 22 * center.scale;
      ctx.fillStyle = `hsla(${hue},95%,68%,${alpha})`;
      ctx.beginPath(); ctx.arc(px, py, clamp(2.6 * center.scale, 1, 4), 0, TAU); ctx.fill();
    }
  }
}

function drawParticles(ctx, cam, particles) {
  for (const pt of particles) {
    const p = project(cam, pt.x, pt.y, pt.z);
    if (!p) continue;
    const lifeF = clamp(pt.life / pt.maxLife, 0, 1);
    const r = clamp(pt.size * p.scale * (pt.grow ? (1.6 - lifeF) : 1), 1, 34);
    ctx.fillStyle = rgbCss(pt.color, pt.alpha * lifeF);
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
  }
}

function drawPlaneShadow(ctx, cam, engine) {
  const p = engine.state.plane;
  const gy = engine.groundAt(p.x, p.z);
  const agl = p.y - gy;
  if (agl > 260) return;
  const sp = project(cam, p.x, gy + 0.5, p.z);
  if (!sp) return;
  const wdt = clamp(16 * sp.scale, 4, 200);
  ctx.fillStyle = `rgba(8,12,20,${clamp(0.42 - agl * 0.0012, 0.06, 0.42)})`;
  ctx.beginPath(); ctx.ellipse(sp.x, sp.y, wdt, wdt * 0.22, 0, 0, TAU); ctx.fill();
}

// ---------------------------------------------------------------------------
// The aircraft: a big rear-three-quarter view — prop blur at the nose,
// glossy canopy, swept wings with moving ailerons and flaps, gear legs,
// nav lights and a gold-striped crimson livery.
// ---------------------------------------------------------------------------
function drawPlane(ctx, cam, engine, inputVis, t) {
  const p = engine.state.plane;
  const { w, h } = cam;
  const span = w * 0.6; // wingspan fills over half the frame
  const px = cam.cx;
  const pitchShift = clamp((p.pitch - cam.pitch) * h * 0.34, -h * 0.16, h * 0.16);
  const py = h * 0.6 - pitchShift;
  const rollVis = p.roll - cam.roll;
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(rollVis);
  const u = span / 2; // half-span unit
  const body = ctx.createLinearGradient(0, -u * 0.62, 0, u * 0.3);
  body.addColorStop(0, '#e8443a');
  body.addColorStop(0.45, '#c1271f');
  body.addColorStop(1, '#7e130e');

  // Wingtip vortex ribbons when pulling hard.
  const gLoad = Math.abs(p.roll) + Math.abs(p.aoa) * 1.6;
  if (gLoad > 0.55 && p.airborne) {
    ctx.strokeStyle = `rgba(240,248,255,${clamp((gLoad - 0.5) * 0.5, 0, 0.4)})`;
    ctx.lineWidth = 5;
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sgn * u * 0.98, -u * 0.05);
      ctx.quadraticCurveTo(sgn * u * 1.1, u * 0.22, sgn * u * 0.92, u * 0.5);
      ctx.stroke();
    }
  }

  // Propeller blur disc at the nose (far end, top centre).
  const noseY = -u * 0.44;
  const propR = u * 0.27;
  ctx.beginPath(); ctx.ellipse(0, noseY, propR, propR * 0.3, 0, 0, TAU);
  ctx.fillStyle = 'rgba(30,30,36,0.13)'; ctx.fill();
  ctx.strokeStyle = 'rgba(230,235,245,0.28)'; ctx.lineWidth = 1.6; ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const a = p.propAngle + i * (TAU / 3);
    ctx.strokeStyle = 'rgba(20,20,26,0.5)'; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * propR * 0.15, noseY + Math.sin(a) * propR * 0.06);
    ctx.lineTo(Math.cos(a) * propR, noseY + Math.sin(a) * propR * 0.32);
    ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, noseY, u * 0.045, 0, TAU);
  ctx.fillStyle = '#f4c542'; ctx.fill();

  // Wings with dihedral, sweep and taper (roots tuck under the fuselage).
  const flapDrop = p.flap * u * 0.05;
  const ail = (inputVis ? inputVis.roll : 0) * u * 0.03;
  for (const sgn of [-1, 1]) {
    const grad = ctx.createLinearGradient(0, -u * 0.2, 0, u * 0.08);
    grad.addColorStop(0, '#f05246'); grad.addColorStop(0.55, '#c1271f'); grad.addColorStop(1, '#7e130e');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(sgn * u * 0.05, -u * 0.17);
    ctx.lineTo(sgn * u * 0.99, -u * 0.115); // swept, dihedral-raised tip
    ctx.quadraticCurveTo(sgn * u * 1.03, -u * 0.085, sgn * u * 0.98, -u * 0.045);
    ctx.lineTo(sgn * u * 0.55, u * 0.035 + (sgn > 0 ? ail : -ail));
    ctx.lineTo(sgn * u * 0.3, u * 0.06 + flapDrop);
    ctx.lineTo(sgn * u * 0.05, u * 0.055);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(60,8,6,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
    // Top-surface sheen + panel line.
    ctx.strokeStyle = 'rgba(255,210,190,0.35)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sgn * u * 0.1, -u * 0.145); ctx.lineTo(sgn * u * 0.92, -u * 0.1); ctx.stroke();
    ctx.strokeStyle = 'rgba(60,8,6,0.35)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(sgn * u * 0.55, -u * 0.125); ctx.lineTo(sgn * u * 0.55, u * 0.03); ctx.stroke();
    // Cream wing band + gold tip.
    ctx.fillStyle = '#f6ead2';
    ctx.beginPath();
    ctx.moveTo(sgn * u * 0.62, -u * 0.128); ctx.lineTo(sgn * u * 0.76, -u * 0.118);
    ctx.lineTo(sgn * u * 0.76, u * 0.012); ctx.lineTo(sgn * u * 0.62, u * 0.028);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f4c542';
    ctx.beginPath();
    ctx.moveTo(sgn * u * 0.9, -u * 0.118); ctx.lineTo(sgn * u * 0.99, -u * 0.115);
    ctx.lineTo(sgn * u * 0.98, -u * 0.045); ctx.lineTo(sgn * u * 0.9, -u * 0.032);
    ctx.closePath(); ctx.fill();
    // Nav light: red left, green right.
    const nav = sgn < 0 ? [255, 60, 50] : [60, 255, 130];
    const ng = ctx.createRadialGradient(sgn * u * 0.99, -u * 0.08, 0, sgn * u * 0.99, -u * 0.08, u * 0.07);
    ng.addColorStop(0, rgbCss(nav, 0.95)); ng.addColorStop(1, rgbCss(nav, 0));
    ctx.fillStyle = ng;
    ctx.beginPath(); ctx.arc(sgn * u * 0.99, -u * 0.08, u * 0.07, 0, TAU); ctx.fill();
    ctx.fillStyle = rgbCss(nav);
    ctx.beginPath(); ctx.arc(sgn * u * 0.99, -u * 0.08, u * 0.016, 0, TAU); ctx.fill();
    // Gear leg + wheel.
    if (p.gear > 0.03) {
      const gy = u * 0.06 + p.gear * u * 0.13;
      ctx.strokeStyle = '#d8dde6'; ctx.lineWidth = u * 0.018;
      ctx.beginPath(); ctx.moveTo(sgn * u * 0.3, u * 0.06); ctx.lineTo(sgn * u * 0.33, gy); ctx.stroke();
      ctx.fillStyle = '#15161c';
      ctx.beginPath(); ctx.ellipse(sgn * u * 0.33, gy + u * 0.02, u * 0.028, u * 0.045, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#aeb6c4';
      ctx.beginPath(); ctx.arc(sgn * u * 0.33, gy + u * 0.02, u * 0.014, 0, TAU); ctx.fill();
    }
  }

  // Fuselage: tapered body from nose (far) to tail (near, bottom), with a
  // lit spine so the top surface reads as curved metal, not a flat column.
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-u * 0.06, noseY + u * 0.03);
  ctx.quadraticCurveTo(-u * 0.125, -u * 0.24, -u * 0.115, -u * 0.04);
  ctx.quadraticCurveTo(-u * 0.1, u * 0.13, -u * 0.055, u * 0.26);
  ctx.lineTo(u * 0.055, u * 0.26);
  ctx.quadraticCurveTo(u * 0.1, u * 0.13, u * 0.115, -u * 0.04);
  ctx.quadraticCurveTo(u * 0.125, -u * 0.24, u * 0.06, noseY + u * 0.03);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(60,8,6,0.6)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = 'rgba(255,190,160,0.28)';
  ctx.beginPath();
  ctx.moveTo(-u * 0.035, noseY + u * 0.06);
  ctx.quadraticCurveTo(-u * 0.05, -u * 0.1, -u * 0.03, u * 0.12);
  ctx.lineTo(u * 0.03, u * 0.12);
  ctx.quadraticCurveTo(u * 0.05, -u * 0.1, u * 0.035, noseY + u * 0.06);
  ctx.closePath(); ctx.fill();
  // Gold cheatline.
  ctx.strokeStyle = '#f4c542'; ctx.lineWidth = u * 0.018;
  ctx.beginPath(); ctx.moveTo(-u * 0.082, -u * 0.02); ctx.quadraticCurveTo(-u * 0.075, u * 0.12, -u * 0.04, u * 0.24); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(u * 0.082, -u * 0.02); ctx.quadraticCurveTo(u * 0.075, u * 0.12, u * 0.04, u * 0.24); ctx.stroke();
  // Cowling intakes.
  ctx.fillStyle = '#2a2c34';
  ctx.beginPath(); ctx.ellipse(-u * 0.055, noseY + u * 0.09, u * 0.03, u * 0.045, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(u * 0.055, noseY + u * 0.09, u * 0.03, u * 0.045, 0, 0, TAU); ctx.fill();

  // Canopy: glossy teardrop with a sky reflection streak.
  const canG = ctx.createLinearGradient(-u * 0.07, -u * 0.28, u * 0.07, -u * 0.04);
  canG.addColorStop(0, '#bfe6ff'); canG.addColorStop(0.4, '#4d8fc4'); canG.addColorStop(1, '#1d3f63');
  ctx.fillStyle = canG;
  ctx.beginPath();
  ctx.moveTo(0, -u * 0.29);
  ctx.quadraticCurveTo(u * 0.068, -u * 0.24, u * 0.064, -u * 0.1);
  ctx.quadraticCurveTo(u * 0.055, -u * 0.015, 0, -u * 0.005);
  ctx.quadraticCurveTo(-u * 0.055, -u * 0.015, -u * 0.064, -u * 0.1);
  ctx.quadraticCurveTo(-u * 0.068, -u * 0.24, 0, -u * 0.29);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(240,250,255,0.7)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-u * 0.032, -u * 0.24); ctx.quadraticCurveTo(-u * 0.04, -u * 0.13, -u * 0.024, -u * 0.05); ctx.stroke();
  ctx.strokeStyle = '#5d0d09'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, -u * 0.29); ctx.lineTo(0, -u * 0.005); ctx.stroke();

  // Tailplane + fin (nearest the camera, bottom of frame).
  ctx.fillStyle = '#a51f18';
  ctx.beginPath();
  ctx.moveTo(-u * 0.36, u * 0.24); ctx.lineTo(u * 0.36, u * 0.24);
  ctx.lineTo(u * 0.32, u * 0.32); ctx.lineTo(-u * 0.32, u * 0.32);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(60,8,6,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
  const elev = (inputVis ? inputVis.pitch : 0) * u * 0.02;
  ctx.fillStyle = '#c1271f';
  ctx.beginPath();
  ctx.moveTo(-u * 0.32, u * 0.32); ctx.lineTo(u * 0.32, u * 0.32);
  ctx.lineTo(u * 0.3, u * 0.355 + elev); ctx.lineTo(-u * 0.3, u * 0.355 + elev);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8443a';
  ctx.beginPath();
  ctx.moveTo(-u * 0.032, u * 0.1); ctx.lineTo(u * 0.032, u * 0.1);
  ctx.lineTo(u * 0.042, u * 0.3); ctx.lineTo(-u * 0.042, u * 0.3);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f4c542';
  ctx.fillRect(-u * 0.037, u * 0.18, u * 0.074, u * 0.032);
  // Tail strobe.
  if ((t % 1.1) < 0.07) {
    const sg = ctx.createRadialGradient(0, u * 0.38, 0, 0, u * 0.38, u * 0.09);
    sg.addColorStop(0, 'rgba(255,255,255,0.95)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(0, u * 0.38, u * 0.09, 0, TAU); ctx.fill();
  }
  ctx.restore();
  return { x: px, y: py, span };
}

// ---------------------------------------------------------------------------
// HUD: lit round gauges, compass tape, minimap, ILS needles, warnings.
// ---------------------------------------------------------------------------
function gauge(ctx, x, y, r, label, frac, needleColor = '#ffd34d') {
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = 'rgba(8,12,22,0.88)'; ctx.fill();
  ctx.strokeStyle = 'rgba(180,200,230,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    const inner = i % 5 === 0 ? r * 0.78 : r * 0.86;
    ctx.strokeStyle = 'rgba(220,232,250,0.8)'; ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
    ctx.lineTo(x + Math.cos(a) * r * 0.94, y + Math.sin(a) * r * 0.94);
    ctx.stroke();
  }
  const na = Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = needleColor; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(na) * r * 0.8, y + Math.sin(na) * r * 0.8); ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, 3.5, 0, TAU); ctx.fillStyle = '#e8eef8'; ctx.fill();
  text(ctx, label, x, y + r * 0.52, r * 0.3, '#9fb6d8');
}

function drawHorizon(ctx, x, y, r, pitch, roll) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
  ctx.translate(x, y); ctx.rotate(-roll);
  const off = clamp(pitch * r * 1.6, -r, r);
  ctx.fillStyle = '#3d7dc4'; ctx.fillRect(-r * 1.4, -r * 1.4 + off, r * 2.8, r * 1.4);
  ctx.fillStyle = '#7a5a34'; ctx.fillRect(-r * 1.4, off, r * 2.8, r * 1.4);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-r * 1.4, off); ctx.lineTo(r * 1.4, off); ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = 'rgba(180,200,230,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, y); ctx.lineTo(x - r * 0.18, y); ctx.lineTo(x, y + r * 0.12);
  ctx.lineTo(x + r * 0.18, y); ctx.lineTo(x + r * 0.55, y);
  ctx.stroke();
  text(ctx, 'ATT', x, y + r * 0.52, r * 0.3, '#9fb6d8');
}

function bar(ctx, x, y, w, h, frac, color, label) {
  ctx.fillStyle = 'rgba(8,12,22,0.85)';
  roundRect(ctx, x, y, w, h, 4); ctx.fill();
  ctx.fillStyle = color;
  roundRect(ctx, x + 2, y + 2, Math.max(0, (w - 4) * clamp(frac, 0, 1)), h - 4, 3); ctx.fill();
  text(ctx, label, x + w / 2, y + h / 2 + 1, h * 0.62, '#ffffff');
}

function drawMinimap(ctx, engine, x, y, w, h) {
  ctx.fillStyle = 'rgba(8,14,26,0.82)';
  roundRect(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(150,180,220,0.45)'; ctx.lineWidth = 1.5; ctx.stroke();
  const mapX = (wx) => x + ((wx + 4200) / 10200) * w;
  const mapY = (wz) => y + h - ((wz + 4200) / 11800) * h;
  // Coast + city hint.
  ctx.strokeStyle = 'rgba(120,190,240,0.5)'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let wz = -4000; wz <= 7400; wz += 400) {
    const sx = mapX(coastX(wz)), sy = mapY(wz);
    if (wz === -4000) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,214,130,0.5)';
  ctx.beginPath(); ctx.arc(mapX(CITY.x), mapY(CITY.z), 7, 0, TAU); ctx.fill();
  // Course + rings.
  const rings = engine.state.course.rings;
  ctx.strokeStyle = 'rgba(255,200,80,0.55)'; ctx.lineWidth = 1.6;
  ctx.beginPath();
  rings.forEach((r, i) => { const sx = mapX(r.x), sy = mapY(r.z); if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy); });
  ctx.stroke();
  const next = engine.nextRing();
  for (const r of rings) {
    ctx.fillStyle = r.state === 'passed' || r.state === 'perfect' ? '#5ee88a' : r.state === 'missed' ? '#8a6a6a' : r === next ? '#ffd34d' : '#c8a24a';
    ctx.beginPath(); ctx.arc(mapX(r.x), mapY(r.z), r === next ? 4.5 : 3, 0, TAU); ctx.fill();
  }
  for (const rw of [engine.state.course.runwayA, engine.state.course.runwayB]) {
    ctx.strokeStyle = '#e8f2ff'; ctx.lineWidth = 2.4;
    const fx = Math.sin(rw.heading) * 260, fz = Math.cos(rw.heading) * 260;
    ctx.beginPath(); ctx.moveTo(mapX(rw.x - fx), mapY(rw.z - fz)); ctx.lineTo(mapX(rw.x + fx), mapY(rw.z + fz)); ctx.stroke();
  }
  const p = engine.state.plane;
  ctx.save();
  ctx.translate(mapX(p.x), mapY(p.z)); ctx.rotate(p.heading);
  ctx.fillStyle = '#ff5347';
  ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 5); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
  ctx.restore();
  text(ctx, 'COURSE', x + w / 2, y + 11, 11, '#9fb6d8');
}

function drawHUD(ctx, cam, engine, view) {
  const s = engine.state, p = s.plane;
  const { w, h } = cam;
  const t = view.t;
  const altFt = Math.round(Math.max(0, p.y - engine.groundAt(p.x, p.z)) * FT);
  const altMsl = Math.round(p.y * FT);
  const kt = Math.round(p.speed * KT);
  const hdg = Math.round(((p.heading * 180 / Math.PI) % 360 + 360) % 360);

  // Top-left: mission, score, combo, rings, clock.
  ctx.fillStyle = 'rgba(8,12,22,0.72)';
  roundRect(ctx, 14, 12, 300, 96, 10); ctx.fill();
  text(ctx, MISSIONS[s.mission].name, 28, 32, 17, '#ffd34d', 'left');
  text(ctx, `SCORE ${s.score}`, 28, 58, 24, '#ffffff', 'left');
  const comboCol = s.combo >= 5 ? '#ff9d3c' : '#ffd34d';
  text(ctx, s.combo > 0 ? `COMBO x${s.combo}` : `RINGS ${s.ringsPassed}/${s.course.rings.length}`, 28, 84, 16, comboCol, 'left');
  text(ctx, `⏱ ${Math.max(0, Math.ceil(s.timeLeft))}s`, 300, 32, 15, s.timeLeft < 30 ? '#ff6b5e' : '#cfe0f4', 'right');
  text(ctx, `RINGS ${s.ringsPassed}/${s.course.rings.length}`, 300, 58, 15, '#cfe0f4', 'right');

  // Compass tape top-centre.
  const tapeW = 380, tapeX = w / 2 - tapeW / 2;
  ctx.fillStyle = 'rgba(8,12,22,0.78)';
  roundRect(ctx, tapeX, 10, tapeW, 52, 10); ctx.fill();
  ctx.save();
  roundRect(ctx, tapeX, 10, tapeW, 52, 10); ctx.clip();
  const pxPerDeg = 3.4;
  const startDeg = Math.floor((hdg - 72) / 5) * 5;
  for (let abs = startDeg; abs <= hdg + 72; abs += 5) {
    const deg = ((abs % 360) + 360) % 360;
    const sx = w / 2 + (abs - hdg) * pxPerDeg;
    const major = deg % 30 === 0;
    ctx.strokeStyle = major ? '#ffffff' : 'rgba(200,220,245,0.55)';
    ctx.lineWidth = major ? 2.2 : 1.2;
    ctx.beginPath(); ctx.moveTo(sx, 10); ctx.lineTo(sx, major ? 26 : 20); ctx.stroke();
    if (major) {
      const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10);
      text(ctx, label, sx, 40, 15, deg === 0 ? '#ffd34d' : '#dfeaf8');
    }
  }
  ctx.restore();
  ctx.fillStyle = '#ffd34d';
  ctx.beginPath(); ctx.moveTo(w / 2 - 7, 62); ctx.lineTo(w / 2 + 7, 62); ctx.lineTo(w / 2, 72); ctx.closePath(); ctx.fill();
  text(ctx, `HDG ${String(hdg).padStart(3, '0')}°`, w / 2, 86, 19, '#ffffff');

  drawMinimap(ctx, engine, w - 196, 12, 182, 150);

  // Next-ring pointer: edge arrow + big distance.
  const next = engine.nextRing();
  if (next && s.phase === 'air') {
    const pr = project(cam, next.x, next.y, next.z);
    const dist = Math.round(Math.hypot(next.x - p.x, next.y - p.y, next.z - p.z));
    const onScreen = pr && pr.x > 40 && pr.x < w - 40 && pr.y > 90 && pr.y < h - 170;
    if (onScreen) {
      text(ctx, `${dist} m`, pr.x, pr.y - next.radius * pr.scale - 22, 22, '#ffe9a8');
    } else {
      const rel = wrapAngle(Math.atan2(next.x - p.x, next.z - p.z) - p.heading);
      const ax = w / 2 + Math.sin(rel) * (w * 0.36);
      const ay = h * 0.42 - Math.cos(rel) * h * 0.2 + (next.y > p.y ? -30 : 30);
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(rel);
      ctx.fillStyle = '#ffd34d';
      ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(11, 10); ctx.lineTo(-11, 10); ctx.closePath(); ctx.fill();
      ctx.restore();
      text(ctx, `RING ${dist} m`, ax, ay + 26, 18, '#ffe9a8');
    }
  }

  // Banner (PERFECT RING / TOUCHDOWN / warnings from the engine).
  if (s.banner) {
    const bt = s.banner.t;
    const scaleIn = clamp(bt * 9, 0.55, 1);
    const alpha = bt > 1.7 ? clamp(2.2 - bt, 0, 1) : 1;
    ctx.save(); ctx.globalAlpha = alpha;
    text(ctx, s.banner.text, w / 2, h * 0.24, 44 * scaleIn, '#ffe9a8');
    if (s.banner.sub) text(ctx, s.banner.sub, w / 2, h * 0.24 + 34, 19, '#ffffff');
    ctx.restore();
  }

  // Stall / spin warnings.
  if (p.spin) {
    if ((t * 3) % 1 < 0.7) text(ctx, '⚠ SPIN — PUSH NOSE DOWN + OPPOSITE ROLL', w / 2, h * 0.34, 26, '#ff5347');
  } else if (p.stalled && p.airborne) {
    if ((t * 2.4) % 1 < 0.65) text(ctx, '⚠ STALL', w / 2, h * 0.34, 34, '#ff5347');
  }
  if (p.fuel < 0.18 && p.fuel > 0) text(ctx, 'LOW FUEL', w / 2, h * 0.39, 18, '#ffb03c');

  // Bottom instrument panel.
  const panelY = h - 148;
  ctx.fillStyle = 'rgba(6,10,20,0.86)';
  roundRect(ctx, 10, panelY, w - 20, 138, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(150,180,220,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  const gy = panelY + 62, gr = 44;
  gauge(ctx, 84, gy, gr, 'KT', kt / 180);
  text(ctx, `${kt}`, 84, gy - 6, 21, '#ffffff');
  drawHorizon(ctx, 196, gy, gr, p.pitch, p.roll);
  gauge(ctx, 308, gy, gr, 'ALT FT', (altMsl % 1000) / 1000, '#7dd7ff');
  text(ctx, `${altMsl}`, 308, gy - 6, 17, '#ffffff');
  gauge(ctx, 420, gy, gr, 'VSI', 0.5 + clamp(p.vs / 14, -0.5, 0.5), '#8aff9d');
  text(ctx, `${p.vs >= 0 ? '+' : ''}${p.vs.toFixed(1)}`, 420, gy - 6, 16, '#ffffff');

  // Big digital ALT / KT / AGL readouts.
  text(ctx, `ALT ${altMsl} ft`, 520, panelY + 30, 23, '#7dd7ff', 'left');
  text(ctx, `AGL ${altFt} ft · ${kt} kt`, 520, panelY + 58, 18, '#ffffff', 'left');
  const windKt = Math.round(s.wind.speed * KT);
  const windDeg = Math.round(((s.wind.dir * 180 / Math.PI) % 360 + 360) % 360);
  text(ctx, `WIND ${String(windDeg).padStart(3, '0')}° ${windKt}kt`, 520, panelY + 84, 15, '#cfe0f4', 'left');

  bar(ctx, 700, panelY + 18, 190, 20, p.throttle, '#ffb03c', `THR ${Math.round(p.throttle * 100)}%`);
  bar(ctx, 700, panelY + 44, 190, 20, p.boost, p.boosting ? '#ffe14d' : '#3c9dff', 'BOOST');
  bar(ctx, 700, panelY + 70, 190, 20, p.fuel, p.fuel < 0.18 ? '#ff5347' : '#5ee88a', `FUEL ${Math.round(p.fuel * 100)}%`);
  bar(ctx, 700, panelY + 96, 190, 20, p.hull / 100, p.hull < 35 ? '#ff5347' : '#c8d6ea', `HULL ${Math.round(p.hull)}%`);

  // Flap + gear indicators.
  text(ctx, 'FLAP', 940, panelY + 26, 13, '#9fb6d8', 'left');
  for (let i = 0; i < 3; i++) {
    const on = p.flap > i * 0.45;
    ctx.fillStyle = on ? '#ffd34d' : 'rgba(120,140,170,0.35)';
    roundRect(ctx, 940 + i * 26, panelY + 36, 20, 12, 3); ctx.fill();
  }
  text(ctx, 'GEAR', 940, panelY + 66, 13, '#9fb6d8', 'left');
  const gearLocked = p.gear > 0.97, gearTransit = p.gear > 0.03 && p.gear < 0.97;
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = gearLocked ? '#5ee88a' : gearTransit ? '#ff5347' : 'rgba(120,140,170,0.35)';
    ctx.beginPath(); ctx.arc(950 + i * 26, panelY + 84, 8, 0, TAU); ctx.fill();
  }
  text(ctx, p.gear > 0.5 ? 'DOWN' : 'UP', 940, panelY + 108, 13, gearLocked ? '#5ee88a' : '#9fb6d8', 'left');

  // ILS needles on final approach.
  const ilsInfo = engine.ils();
  if (ilsInfo && s.phase === 'air') {
    const ix = w - 130, iy = panelY + 70, ir = 52;
    ctx.fillStyle = 'rgba(8,12,22,0.9)';
    ctx.beginPath(); ctx.arc(ix, iy, ir, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(150,180,220,0.5)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = 'rgba(220,232,250,0.35)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(ix - ir, iy); ctx.lineTo(ix + ir, iy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ix, iy - ir); ctx.lineTo(ix, iy + ir); ctx.stroke();
    for (const f of [-0.5, 0.5]) {
      ctx.beginPath(); ctx.arc(ix + f * ir, iy, 2.4, 0, TAU); ctx.fillStyle = '#cfe0f4'; ctx.fill();
      ctx.beginPath(); ctx.arc(ix, iy + f * ir, 2.4, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = '#ffd34d';
    ctx.save(); ctx.translate(ix + ilsInfo.loc * ir * 0.85, iy); ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12); ctx.restore();
    ctx.fillStyle = '#7dd7ff';
    ctx.save(); ctx.translate(ix, iy - ilsInfo.gs * ir * 0.85); ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12); ctx.restore();
    text(ctx, `ILS ${engine.state.course.runwayB.name}`, ix, iy + ir + 14, 14, '#ffd34d');
    text(ctx, `XW ${Math.round(ilsInfo.crosswindKt)}kt`, ix, iy - ir - 12, 13, ilsInfo.crosswindKt > 8 ? '#ffb03c' : '#cfe0f4');
  }

  text(ctx, '↑↓ pitch · ←→ roll · W/S throttle · SPACE boost · F flap · G gear · mouse steer · P pause', w / 2, h - 16, 12.5, 'rgba(200,220,245,0.75)');
  return ilsInfo;
}

// ---------------------------------------------------------------------------
// Weather overlay: storm rain streaks and lightning flashes.
// ---------------------------------------------------------------------------
function drawWeather(ctx, cam, theme, t, missionTheme) {
  if (missionTheme !== 'storm') return;
  ctx.strokeStyle = 'rgba(190,215,240,0.4)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let i = 0; i < 110; i++) {
    const seedX = hash2(i, 3, 9), seedY = hash2(i, 4, 9);
    const x = ((seedX * cam.w + t * 260 * (0.4 + seedY)) % (cam.w + 60)) - 30;
    const y = ((seedY * cam.h + t * 900) % (cam.h + 40)) - 20;
    ctx.moveTo(x, y);
    ctx.lineTo(x - 7, y + 22);
  }
  ctx.stroke();
  // Deterministic lightning: flashes in bursts keyed to whole seconds.
  const sec = Math.floor(t);
  const burst = hash2(sec, 11, 3);
  if (burst > 0.82) {
    const frac = t - sec;
    if (frac < 0.09 || (frac > 0.16 && frac < 0.22)) {
      ctx.fillStyle = 'rgba(235,242,255,0.32)';
      ctx.fillRect(0, 0, cam.w, cam.h);
    }
  }
}

// ---------------------------------------------------------------------------
// Screens drawn over the live scene: title, briefing, hangar, results.
// ---------------------------------------------------------------------------
function panel(ctx, x, y, w, h, alpha = 0.82) {
  ctx.fillStyle = `rgba(6,10,22,${alpha})`;
  roundRect(ctx, x, y, w, h, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,211,77,0.45)'; ctx.lineWidth = 2; ctx.stroke();
}

export function drawTitle(ctx, cam, ui, t) {
  const { w, h } = cam;
  ctx.fillStyle = 'rgba(4,6,16,0.28)';
  ctx.fillRect(0, 0, w, h);
  text(ctx, 'SKYWARD AERION', w / 2, 92, 64, '#ffd34d');
  text(ctx, 'GOLDEN-HOUR CHASE FLIGHT · 8 MISSIONS · REAL STALL, SPIN & S-GRADE LANDINGS', w / 2, 134, 16, '#ffe9a8');
  panel(ctx, w / 2 - 330, 168, 660, 386, 0.8);
  text(ctx, 'CHOOSE YOUR SORTIE', w / 2, 196, 19, '#9fb6d8');
  MISSIONS.forEach((m, i) => {
    const y = 228 + i * 38;
    const sel = i === ui.selMission;
    if (sel) {
      ctx.fillStyle = 'rgba(255,211,77,0.18)';
      roundRect(ctx, w / 2 - 310, y - 16, 620, 33, 8); ctx.fill();
    }
    const stars = (ui.save.stars[m.id] || 0);
    text(ctx, `${sel ? '▶' : ' '} ${m.name}`, w / 2 - 290, y, 19, sel ? '#ffd34d' : '#e8eef8', 'left');
    text(ctx, `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`, w / 2 + 120, y, 18, '#ffd34d', 'left');
    text(ctx, ui.save.best[m.id] ? `best ${ui.save.best[m.id]}` : m.theme.toUpperCase(), w / 2 + 290, y, 14, '#9fb6d8', 'right');
  });
  text(ctx, `DIFFICULTY: ${ui.save.difficulty.toUpperCase()}  (←→)     ★ BANK: ${ui.save.bank}     H — HANGAR`, w / 2, 548, 16, '#cfe0f4');
  text(ctx, 'ENTER — BRIEFING & FLY', w / 2, 592, 24, '#5ee88a');
  panel(ctx, w / 2 - 330, 622, 660, 118, 0.75);
  text(ctx, 'CONTROLS', w / 2, 644, 15, '#9fb6d8');
  text(ctx, 'Arrows / WASD — pitch & roll · W/S or +/− — throttle · SPACE — boost', w / 2, 670, 14.5, '#e8eef8');
  text(ctx, 'F — flaps · G — gear · mouse — steer · P — pause · R — restart · M — mute', w / 2, 694, 14.5, '#e8eef8');
  text(ctx, 'Thread every gold ring, then land on runway 03. Mind the stall!', w / 2, 718, 14.5, '#ffd34d');
}

export function drawBriefing(ctx, cam, ui) {
  const { w, h } = cam;
  const m = MISSIONS[ui.selMission];
  ctx.fillStyle = 'rgba(4,6,16,0.42)';
  ctx.fillRect(0, 0, w, h);
  panel(ctx, w / 2 - 340, 150, 680, 430, 0.9);
  text(ctx, `MISSION ${m.id + 1} — ${m.name}`, w / 2, 196, 32, '#ffd34d');
  // Wrap the blurb by hand into two lines.
  const words = m.blurb.split(' ');
  const lines = [''];
  for (const word of words) {
    if ((lines[lines.length - 1] + ' ' + word).length > 62) lines.push(word);
    else lines[lines.length - 1] += (lines[lines.length - 1] ? ' ' : '') + word;
  }
  lines.forEach((ln, i) => text(ctx, ln, w / 2, 238 + i * 24, 16.5, '#e8eef8'));
  const rows = [
    [`RINGS`, `${m.rings} gold gates, in order`],
    [`TIME`, `${m.time} seconds`],
    [`WIND`, `${Math.round(m.wind * KT)} kt from ${Math.round(m.windDir * 180 / Math.PI)}°`],
    [`STARS`, `★ ${m.par[0]}   ★★ ${m.par[1]}   ★★★ ${m.par[2]}`],
    [`LANDING`, `Runway 03 — centre the ILS needles, flare, grease it`],
  ];
  rows.forEach(([k, v], i) => {
    const y = 330 + i * 34;
    text(ctx, k, w / 2 - 280, y, 16, '#9fb6d8', 'left');
    text(ctx, v, w / 2 - 150, y, 16, '#ffffff', 'left');
  });
  text(ctx, 'ENTER — TAKE OFF', w / 2, 530, 24, '#5ee88a');
  text(ctx, 'ESC — back', w / 2, 560, 14, '#9fb6d8');
}

export function drawHangar(ctx, cam, ui) {
  const { w } = cam;
  ctx.fillStyle = 'rgba(4,6,16,0.5)';
  ctx.fillRect(0, 0, cam.w, cam.h);
  panel(ctx, w / 2 - 360, 90, 720, 620, 0.92);
  text(ctx, 'HANGAR — UPGRADES', w / 2, 128, 30, '#ffd34d');
  text(ctx, `★ BANK: ${ui.save.bank} stars to spend`, w / 2, 162, 17, '#ffe9a8');
  const keys = Object.keys(UPGRADE_INFO);
  keys.forEach((key, i) => {
    const y = 206 + i * 62;
    const lvl = ui.save.upgrades[key] || 0;
    const sel = ui.hangarSel === i;
    if (sel) { ctx.fillStyle = 'rgba(255,211,77,0.16)'; roundRect(ctx, w / 2 - 330, y - 24, 660, 52, 9); ctx.fill(); }
    text(ctx, UPGRADE_INFO[key].name, w / 2 - 310, y - 8, 19, sel ? '#ffd34d' : '#ffffff', 'left');
    text(ctx, UPGRADE_INFO[key].desc, w / 2 - 310, y + 14, 13, '#9fb6d8', 'left');
    text(ctx, `${'▰'.repeat(lvl)}${'▱'.repeat(3 - lvl)}`, w / 2 + 180, y, 20, '#5ee88a', 'left');
    text(ctx, lvl >= 3 ? 'MAX' : `ENTER — ${UPGRADE_COSTS[key][lvl]}★`, w / 2 + 310, y, 15, '#ffe9a8', 'right');
  });
  text(ctx, 'ACHIEVEMENTS', w / 2, 478, 17, '#9fb6d8');
  ACHIEVEMENTS.forEach((a, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = w / 2 - 310 + col * 330, y = 508 + row * 24;
    const got = ui.save.achievements.includes(a.id);
    text(ctx, `${got ? '🏆' : '·'} ${a.name}`, x, y, 13.5, got ? '#ffd34d' : 'rgba(160,175,200,0.55)', 'left');
  });
  text(ctx, '↑↓ choose · ENTER buy · ESC back', w / 2, 688, 15, '#cfe0f4');
}

export function drawResult(ctx, cam, engine, ui, t) {
  const { w, h } = cam;
  const s = engine.state;
  const r = s.result;
  // Panel hugs the right side so the aircraft and runway stay in frame.
  panel(ctx, w - 470, 120, 440, 470, 0.78);
  const grade = s.landing ? s.landing.grade : '—';
  const gradeColor = grade === 'S' ? '#ffd34d' : grade === 'A' ? '#5ee88a' : grade === 'B' ? '#7dd7ff' : '#ffb03c';
  text(ctx, 'MISSION COMPLETE', w - 250, 158, 24, '#ffffff');
  text(ctx, grade, w - 250, 236, 110, gradeColor);
  text(ctx, s.landing ? `LANDING ${s.landing.points} pts · sink ${Math.abs(s.landing.vs).toFixed(1)} m/s · ${Math.round(s.landing.speedKt)} kt` : 'no landing recorded', w - 250, 306, 14.5, '#cfe0f4');
  const stars = r ? r.stars : 0;
  for (let i = 0; i < 3; i++) {
    const pop = clamp((t - ui.resultAt - i * 0.25) * 4, 0, 1);
    text(ctx, i < stars ? '★' : '☆', w - 320 + i * 70, 352, 44 * pop + 6, i < stars ? '#ffd34d' : 'rgba(160,175,200,0.5)');
  }
  const lines = [
    [`Rings ${s.ringsPassed}/${s.course.rings.length} · perfect ${s.perfects}`, s.score],
    [`Landing bonus (${grade})`, r ? r.landingBonus : 0],
    [`Time bonus`, r ? r.timeBonus : 0],
    [`Hull bonus (${Math.round(s.plane.hull)}%)`, r ? r.hullBonus : 0],
  ];
  lines.forEach(([k, v], i) => {
    const y = 404 + i * 30;
    text(ctx, k, w - 440, y, 15, '#cfe0f4', 'left');
    text(ctx, `${v}`, w - 60, y, 15, '#ffffff', 'right');
  });
  text(ctx, `TOTAL ${r ? r.total : 0}`, w - 250, 540, 30, '#ffd34d');
  text(ctx, 'ENTER — next mission · R — retry · ESC — title', w - 250, 576, 14, '#9fb6d8');
}

export function drawGameOver(ctx, cam, engine, ui) {
  const { w } = cam;
  const s = engine.state;
  ctx.fillStyle = 'rgba(20,4,4,0.4)';
  ctx.fillRect(0, 0, cam.w, cam.h);
  panel(ctx, w / 2 - 300, 210, 600, 330, 0.88);
  text(ctx, 'SORTIE LOST', w / 2, 262, 40, '#ff5347');
  text(ctx, s.failReason || 'The Aerion did not come home', w / 2, 306, 18, '#ffffff');
  text(ctx, `Rings ${s.ringsPassed}/${s.course.rings.length} · Score ${s.score}`, w / 2, 350, 18, '#cfe0f4');
  text(ctx, 'Every ace has bent a prop. Walk it off, fly again.', w / 2, 390, 15, '#9fb6d8');
  text(ctx, 'R — fly again · ESC — title', w / 2, 452, 20, '#5ee88a');
}

export function drawPause(ctx, cam) {
  ctx.fillStyle = 'rgba(4,6,16,0.55)';
  ctx.fillRect(0, 0, cam.w, cam.h);
  panel(ctx, cam.w / 2 - 280, 240, 560, 300, 0.9);
  text(ctx, 'PAUSED', cam.w / 2, 290, 36, '#ffd34d');
  text(ctx, 'Arrows/WASD pitch & roll · W/S throttle · SPACE boost', cam.w / 2, 340, 15, '#e8eef8');
  text(ctx, 'F flaps · G gear · mouse steer · M mute', cam.w / 2, 366, 15, '#e8eef8');
  text(ctx, 'P — resume · R — restart · ESC — title', cam.w / 2, 420, 17, '#5ee88a');
}

// ---------------------------------------------------------------------------
// Master scene: sky, world, aircraft, HUD, then the active screen overlay.
// ---------------------------------------------------------------------------
export function drawScene(ctx, engine, assets, view) {
  const { w, h } = view;
  const theme = THEMES[engine.state.course.mission.theme] || THEMES.dawn;
  const cam = makeCamera(engine.state.plane, w, h, view);
  drawSky(ctx, cam, theme, view.t, assets.clouds);
  drawFarPeaks(ctx, cam, theme);
  drawTerrain(ctx, cam, theme, view.t);
  drawPlaneShadow(ctx, cam, engine);
  const ilsInfo = engine.ils();
  drawRunway(ctx, cam, theme, engine.state.course.runwayA, view.t, false, null);
  drawRunway(ctx, cam, theme, engine.state.course.runwayB, view.t, true, ilsInfo);
  drawTrees(ctx, cam, theme, assets.trees);
  drawCity(ctx, cam, theme, engine.state.city);
  drawTower(ctx, cam, theme, view.t);
  drawLighthouse(ctx, cam, theme, view.t);
  if (engine.state.course.mission.theme === 'festival') drawFireworks(ctx, cam, theme, view.t);
  drawRings(ctx, cam, theme, engine.state.course, engine.nextRing(), view.t);
  drawBirds(ctx, cam, theme, assets.birds, view.t);
  drawClouds(ctx, cam, theme, assets.clouds, view.t, false);
  drawParticles(ctx, cam, view.particles || []);
  const planeScreen = drawPlane(ctx, cam, engine, view.inputVis, view.t);
  drawWeather(ctx, cam, theme, view.t, engine.state.course.mission.theme);
  if (view.showHud !== false) drawHUD(ctx, cam, engine, view);
  return { cam, planeScreen, theme };
}

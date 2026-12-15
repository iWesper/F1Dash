// Track geometry and the camera for the replay map: a flat north-up view or
// an orthographic 3D view with exaggerated elevation. Pure maths, shared by
// the canvas renderer and the elevation profile.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Default 3D tilt from straight down (~55°) and the range a drag may reach. */
export const PITCH_3D = 0.96;
export const PITCH_RANGE = [0.35, 1.25];

/**
 * Height exaggeration that makes relief read at ~6% of the track's size,
 * kept within ×2–8 so flat venues still look flat. 0 without elevation.
 */
export const exaggerationFor = (relief, radius) => (relief > 0 ? Math.round(clamp((0.06 * 2 * radius) / relief, 2, 8)) : 0);

/** Static geometry of the session's track, in stored position units. */
export function trackGeometry(manifest) {
  const { outline, pitLane, elevation, quant } = manifest.track;
  const zq = (arr) => (arr ? arr.map((z) => z / quant) : null);
  const oz = zq(elevation?.outline) ?? outline.map(() => 0);
  const pz = zq(elevation?.pitLane) ?? (pitLane ?? []).map(() => 0);
  const all = [...outline, ...(pitLane ?? [])];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of all) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const radius = Math.max(...all.map(([x, y]) => Math.hypot(x - cx, y - cy)));
  const relief = Math.max(0, ...oz, ...pz);

  const cum = [0];
  for (let i = 1; i <= outline.length; i++) {
    const [ax, ay] = outline[i - 1];
    const [bx, by] = outline[i % outline.length];
    cum.push(cum[i - 1] + Math.hypot(bx - ax, by - ay));
  }
  return {
    outline,
    pitLane: pitLane ?? [],
    oz,
    pz,
    cx,
    cy,
    radius,
    relief,
    exaggeration: exaggerationFor(relief, radius),
    hasElevation: Boolean(elevation) && relief > 0,
    cum,
    length: cum[outline.length],
    quant,
    /**
     * Metres from the lowest to the highest point. OpenF1's altitude has an
     * arbitrary zero per circuit (Yas Marina comes out below it), so only
     * differences are meaningful; absolute heights are never shown.
     */
    reliefM: (relief * quant) / 10,
    /** DRS zones as runs of outline indices, wrapping past the line when needed. */
    drsZones: (manifest.track.drsZones ?? []).map(([a, b]) => {
      const idx = [];
      for (let i = a; ; i = (i + 1) % outline.length) {
        idx.push(i);
        if (i === b || idx.length > outline.length) break;
      }
      return idx;
    }),
  };
}

/**
 * A view of the track: camera angles plus how world units map to pixels.
 * `cz` is the altitude placed at the screen centre.
 */
export function makeView({ width, height, yaw = 0, pitch = 0, exaggeration = 0, scale = 1, cx = 0, cy = 0, cz = 0, ox = 0, oy = 0 }) {
  return {
    width,
    height,
    yaw,
    pitch,
    E: exaggeration,
    scale,
    cx,
    cy,
    cz,
    ox,
    oy,
    cosY: Math.cos(yaw),
    sinY: Math.sin(yaw),
    cosP: Math.cos(pitch),
    sinP: Math.sin(pitch),
  };
}

/**
 * World point (stored units; z above the elevation base) to
 * [screenX, screenY, depth]. Larger depth is further from the viewer, so
 * painting in descending depth draws far to near. With yaw and pitch at 0 it
 * is the flat north-up map.
 */
export function project(v, x, y, z = 0) {
  const dx = x - v.cx;
  const dy = y - v.cy;
  const u = dx * v.cosY - dy * v.sinY;
  const w = dx * v.sinY + dy * v.cosY;
  const h = (z - v.cz) * v.E;
  return [v.width / 2 + v.ox + u * v.scale, v.height / 2 + v.oy - (w * v.cosP + h * v.sinP) * v.scale, w * v.sinP - h * v.cosP];
}

/**
 * Scale and offset that fit the whole track (in 3D, with its walls down to
 * the ground) into width × height, leaving `pad` on every side and `top` /
 * `bottom` extra pixels clear for overlaid controls.
 */
export function fitView(geo, { width, height, yaw = 0, pitch = 0, exaggeration = 0, pad = 16, top = 0, bottom = 0, walls = false }) {
  const probe = makeView({ width: 0, height: 0, yaw, pitch, exaggeration, cx: geo.cx, cy: geo.cy, cz: geo.relief / 2 });
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const add = (x, y, z) => {
    const [sx, sy] = project(probe, x, y, z);
    minX = Math.min(minX, sx);
    maxX = Math.max(maxX, sx);
    minY = Math.min(minY, sy);
    maxY = Math.max(maxY, sy);
  };
  geo.outline.forEach(([x, y], i) => {
    add(x, y, geo.oz[i]);
    if (walls) add(x, y, 0);
  });
  geo.pitLane.forEach(([x, y], i) => add(x, y, geo.pz[i]));
  const scale = Math.max(1e-6, Math.min((width - pad * 2) / (maxX - minX || 1), (height - top - bottom - pad * 2) / (maxY - minY || 1)));
  return makeView({
    width,
    height,
    yaw,
    pitch,
    exaggeration,
    scale,
    cx: geo.cx,
    cy: geo.cy,
    cz: geo.relief / 2,
    ox: -((minX + maxX) / 2) * scale,
    oy: (top - bottom) / 2 - ((minY + maxY) / 2) * scale,
  });
}

/**
 * Outline indices where sectors 1 and 2 end: the median of where cars were
 * when their sector times stopped, ignoring samples more than 30 m off the
 * line (pit lane, off-track). Null for a boundary with too few samples.
 */
export function sectorBoundaries(geo, laps, carAt, maxSamples = 400) {
  const ends = [[], []];
  for (const [n, rows] of Object.entries(laps)) {
    for (const r of rows) {
      const [, start, , , s1, s2] = r;
      if (start == null || s1 == null) continue;
      ends[0].push([Number(n), start + s1]);
      if (s2 != null) ends[1].push([Number(n), start + s1 + s2]);
    }
  }
  return ends.map((list) => {
    const step = Math.max(1, Math.ceil(list.length / maxSamples));
    const idx = [];
    for (let k = 0; k < list.length; k += step) {
      const p = carAt(list[k][0], list[k][1]);
      if (!p) continue;
      const near = nearestVertex(geo, p.x, p.y);
      if (near.dist * geo.quant <= 300) idx.push(near.i);
    }
    if (idx.length < 5) return null;
    idx.sort((a, b) => a - b);
    return idx[idx.length >> 1];
  });
}

/** Nearest outline vertex to (x, y), searching a window after `hint` first. */
export function nearestVertex(geo, x, y, hint = -1) {
  const n = geo.outline.length;
  let best = -1;
  let bestD = Infinity;
  const test = (raw) => {
    const i = ((raw % n) + n) % n;
    const [px, py] = geo.outline[i];
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  };
  if (hint >= 0) for (let i = hint - 4; i <= hint + 16; i++) test(i);
  // Fall back to a full scan when the window clearly missed (> 30 m away).
  if (best < 0 || Math.sqrt(bestD) * geo.quant > 300) for (let i = 0; i < n; i++) test(i);
  return { i: best, dist: Math.sqrt(bestD) };
}

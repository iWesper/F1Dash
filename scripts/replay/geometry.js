// Geometry helpers for the replay bake: resampling irregular samples onto a
// fixed clock, projecting positions onto the track centreline, and fitting
// OpenF1's local track coordinates onto a north-up map outline.

/**
 * Resample irregular (time, x, y) samples onto ticks at `k * tickS` seconds.
 * Ticks between two samples at most `maxGap` apart are linearly interpolated;
 * otherwise the nearest sample within `maxHold` is held. Anything else is
 * marked absent.
 */
export const resample = (times, xs, ys, ticks, tickS, { maxGap = 3, maxHold = 1 } = {}) => {
  const x = new Float64Array(ticks);
  const y = new Float64Array(ticks);
  const present = new Uint8Array(ticks);
  const n = times.length;
  if (n === 0) return { x, y, present };

  let j = 0;
  for (let k = 0; k < ticks; k++) {
    const t = k * tickS;
    while (j < n - 1 && times[j + 1] <= t) j++;

    const a = times[j];
    if (a <= t && j + 1 < n) {
      const b = times[j + 1];
      if (b - a <= maxGap) {
        const f = b === a ? 0 : (t - a) / (b - a);
        x[k] = xs[j] + (xs[j + 1] - xs[j]) * f;
        y[k] = ys[j] + (ys[j + 1] - ys[j]) * f;
        present[k] = 1;
        continue;
      }
    }

    // Hold the nearest sample if it is close enough in time.
    let best = -1;
    let bestDt = maxHold;
    for (const i of [j, j + 1]) {
      if (i < n && Math.abs(times[i] - t) <= bestDt) {
        best = i;
        bestDt = Math.abs(times[i] - t);
      }
    }
    if (best >= 0) {
      x[k] = xs[best];
      y[k] = ys[best];
      present[k] = 1;
    }
  }
  return { x, y, present };
};

/** Precompute a closed polyline for repeated projection. */
export const makeLoop = (points) => {
  const n = points.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i][0];
    ys[i] = points[i][1];
  }
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(xs[k] - xs[i], ys[k] - ys[i]);
  }
  return { n, xs, ys, cum, length: cum[n] };
};

const projectSegment = (loop, i, px, py) => {
  const k = (i + 1) % loop.n;
  const ax = loop.xs[i];
  const ay = loop.ys[i];
  const dx = loop.xs[k] - ax;
  const dy = loop.ys[k] - ay;
  const len2 = dx * dx + dy * dy;
  let f = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  if (f < 0) f = 0;
  else if (f > 1) f = 1;
  const qx = ax + dx * f;
  const qy = ay + dy * f;
  return { dist: Math.hypot(px - qx, py - qy), s: loop.cum[i] + (loop.cum[i + 1] - loop.cum[i]) * f };
};

/**
 * Distance along the loop of the closest point to (px, py). With a `hint`
 * segment, only a window around it is searched first (cars move a few
 * segments per tick), falling back to a full search when the window's best
 * match is further than `maxDist` away.
 */
export const project = (loop, px, py, hint = -1, { back = 4, ahead = 12, maxDist = Infinity } = {}) => {
  let best = { dist: Infinity, s: 0, seg: -1 };
  const scan = (from, count) => {
    for (let c = 0; c < count; c++) {
      const i = (((from + c) % loop.n) + loop.n) % loop.n;
      const r = projectSegment(loop, i, px, py);
      if (r.dist < best.dist) best = { ...r, seg: i };
    }
  };
  if (hint >= 0) {
    scan(hint - back, back + ahead + 1);
    if (best.dist <= maxDist) return best;
  }
  scan(0, loop.n);
  return best;
};

/** Evenly resample a closed polyline into `count` points by arc length. */
export const resampleClosed = (points, count) => {
  const loop = makeLoop(points);
  const out = [];
  let seg = 0;
  for (let c = 0; c < count; c++) {
    const s = (loop.length * c) / count;
    while (loop.cum[seg + 1] < s) seg++;
    const k = (seg + 1) % loop.n;
    const span = loop.cum[seg + 1] - loop.cum[seg];
    const f = span === 0 ? 0 : (s - loop.cum[seg]) / span;
    out.push([
      loop.xs[seg] + (loop.xs[k] - loop.xs[seg]) * f,
      loop.ys[seg] + (loop.ys[k] - loop.ys[seg]) * f,
    ]);
  }
  return out;
};

const centred = (points) => {
  let mx = 0;
  let my = 0;
  for (const [x, y] of points) {
    mx += x;
    my += y;
  }
  mx /= points.length;
  my /= points.length;
  let r2 = 0;
  const out = points.map(([x, y]) => {
    r2 += (x - mx) ** 2 + (y - my) ** 2;
    return [x - mx, y - my];
  });
  const radius = Math.sqrt(r2 / points.length);
  return { points: out.map(([x, y]) => [x / radius, y / radius]), centre: [mx, my], radius };
};

/**
 * Find the similarity transform (optional mirror, rotation, scale) that best
 * maps closed curve `src` onto closed curve `dst`, without knowing which
 * points correspond: every start offset and direction of `dst` is tried and
 * the optimal rotation for each comes from 2D Procrustes in closed form.
 *
 * Returns { theta, mirror, scale, rms, centre } where a src point p maps to
 *   rotate(theta, mirror ? (p - centre) * (1, -1) : p - centre) * scale
 * and rms is the residual on curves normalised to unit RMS radius
 * (0 = identical shape; ~0.05 is a good real-world match).
 */
export const fitShape = (src, dst, count = 256) => {
  const a = centred(resampleClosed(src, count));
  const b = centred(resampleClosed(dst, count));
  let best = { rms: Infinity };

  for (const mirror of [false, true]) {
    const ap = a.points.map(([x, y]) => [x, mirror ? -y : y]);
    for (const dir of [1, -1]) {
      for (let shift = 0; shift < count; shift++) {
        let dot = 0;
        let cross = 0;
        for (let i = 0; i < count; i++) {
          const [bx, by] = b.points[(((shift + dir * i) % count) + count) % count];
          const [ax, ay] = ap[i];
          dot += ax * bx + ay * by;
          cross += ax * by - ay * bx;
        }
        // Both curves have unit RMS radius, so sum|a|^2 = sum|b|^2 = count.
        const residual = Math.max(0, 2 * count - 2 * Math.hypot(dot, cross));
        const rms = Math.sqrt(residual / count);
        if (rms < best.rms) best = { rms, theta: Math.atan2(cross, dot), mirror };
      }
    }
  }
  return { ...best, scale: b.radius / a.radius, centre: a.centre };
};

/** Apply a fitShape transform (without scale) to one point. */
export const transformPoint = ({ theta, mirror, centre }, x, y) => {
  const dx = x - centre[0];
  const dy = mirror ? -(y - centre[1]) : y - centre[1];
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [dx * c - dy * s, dx * s + dy * c];
};

/** Project lon/lat pairs to local metres (x east, y north). */
export const lonLatToMetres = (coords) => {
  const lat0 = coords.reduce((sum, c) => sum + c[1], 0) / coords.length;
  const lon0 = coords.reduce((sum, c) => sum + c[0], 0) / coords.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110540;
  return coords.map(([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky]);
};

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

const medianOf = (values) => {
  const v = Float64Array.from(values).sort();
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/**
 * Drop altitude spikes from one car's time-ordered samples, returning NaN in
 * their place. OpenF1's `z` drops to 0 for odd samples and jitters by a few
 * decimetres, while a real slope changes far less between two samples. A
 * value is a spike when it is further than `maxDev` from the median of its
 * neighbours, or far outside the series' own range (runs of zeros).
 */
export const despike = (values, { window = 4, maxDev = 30, margin = 100 } = {}) => {
  const n = values.length;
  const out = new Float64Array(n).fill(NaN);
  if (!n) return out;
  const sorted = Float64Array.from(values).sort();
  const lo = sorted[Math.floor(0.02 * (n - 1))] - margin;
  const hi = sorted[Math.ceil(0.98 * (n - 1))] + margin;
  const neighbours = [];
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v) || v < lo || v > hi) continue;
    neighbours.length = 0;
    for (let j = Math.max(0, i - window); j <= Math.min(n - 1, i + window); j++) {
      if (j !== i && values[j] >= lo && values[j] <= hi) neighbours.push(values[j]);
    }
    if (!neighbours.length || Math.abs(v - medianOf(neighbours)) <= maxDev) out[i] = v;
  }
  return out;
};

/**
 * Elevation along a closed loop from many noisy samples. Every sample within
 * `maxDist` of the loop lands in the bin of its arc position; each bin takes
 * the median of what landed there, empty bins are interpolated around the
 * loop, and the result is smoothed with a circular moving average.
 *
 * `series` is a list of { xs, ys, zs } (time-ordered, so projection can
 * follow each car). Returns { bins, binLen, at(s) } with `at` interpolating
 * between bin centres, wrapping around the loop.
 */
export const elevationAlong = (loop, series, { binLen = 100, maxDist = 60, smooth = 2 } = {}) => {
  const count = Math.max(8, Math.round(loop.length / binLen));
  const len = loop.length / count;
  const buckets = Array.from({ length: count }, () => []);
  for (const { xs, ys, zs } of series) {
    let hint = -1;
    for (let i = 0; i < xs.length; i++) {
      const r = project(loop, xs[i], ys[i], hint, { maxDist });
      if (r.dist > maxDist) {
        hint = -1;
        continue;
      }
      hint = r.seg;
      if (Number.isFinite(zs[i])) buckets[Math.min(count - 1, Math.floor(r.s / len))].push(zs[i]);
    }
  }

  const raw = buckets.map((b) => (b.length ? medianOf(b) : NaN));
  const known = raw.map((v, i) => (Number.isFinite(v) ? i : -1)).filter((i) => i >= 0);
  if (!known.length) return null;
  // Fill gaps linearly between the nearest known bins on either side.
  const filled = raw.map((v, i) => {
    if (Number.isFinite(v)) return v;
    const next = known.find((k) => k > i) ?? known[0] + count;
    const prev = [...known].reverse().find((k) => k < i) ?? known.at(-1) - count;
    const f = (i - prev) / (next - prev);
    return raw[(prev + count) % count] * (1 - f) + raw[next % count] * f;
  });
  const bins = filled.map((_, i) => {
    let sum = 0;
    for (let d = -smooth; d <= smooth; d++) sum += filled[(i + d + count) % count];
    return sum / (2 * smooth + 1);
  });

  const at = (s) => {
    const f = ((((s / len - 0.5) % count) + count) % count);
    const i = Math.floor(f);
    const a = f - i;
    return bins[i] * (1 - a) + bins[(i + 1) % count] * a;
  };
  return { bins, binLen: len, at };
};

/**
 * Smooth an open series with a centred moving average that skips NaN, then
 * fill any remaining NaN from the nearest finite neighbour.
 */
export const smoothSeries = (values, radius = 3) => {
  const n = values.length;
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let c = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(n - 1, i + radius); j++) {
      if (Number.isFinite(values[j])) {
        sum += values[j];
        c++;
      }
    }
    if (c) out[i] = sum / c;
  }
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(out[i])) continue;
    for (let d = 1; d < n; d++) {
      if (Number.isFinite(out[i - d])) {
        out[i] = out[i - d];
        break;
      }
      if (Number.isFinite(out[i + d])) {
        out[i] = out[i + d];
        break;
      }
    }
  }
  return out;
};

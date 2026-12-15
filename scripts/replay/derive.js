// Race-timing derivations for the replay bake. All times are seconds
// relative to the replay's t0 unless stated otherwise.

import { project } from "./geometry.js";

/** Parse an OpenF1 ISO date into epoch milliseconds (null-safe). */
export const toMs = (iso) => (iso ? Date.parse(iso) : null);

const median = (values) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Lights out: the first "SESSION STARTED" race-control message, falling back
 * to the earliest lap-1 start. Returns epoch ms.
 */
export const findLightsOut = (raceControl, laps) => {
  const started = raceControl.find(
    (m) => m.category === "SessionStatus" && /SESSION STARTED/i.test(m.message),
  );
  if (started) return toMs(started.date);
  const lap1 = laps.filter((l) => l.lap_number === 1 && l.date_start).map((l) => toMs(l.date_start));
  return lap1.length ? Math.min(...lap1) : null;
};

/**
 * Per-driver lap table with every start filled in: lap 1 starts at lights
 * out, and a missing start is the previous start plus its duration.
 * Returns Map<driverNumber, [{ lap, start, duration, pitOut, sectors, trap }]> in
 * seconds relative to t0.
 */
export const buildLapTable = (laps, lightsOutS, t0Ms) => {
  const byDriver = new Map();
  for (const l of laps) {
    if (!byDriver.has(l.driver_number)) byDriver.set(l.driver_number, []);
    byDriver.get(l.driver_number).push(l);
  }
  const table = new Map();
  for (const [driver, rows] of byDriver) {
    rows.sort((a, b) => a.lap_number - b.lap_number);
    const out = [];
    for (const r of rows) {
      let start = r.date_start ? (toMs(r.date_start) - t0Ms) / 1000 : null;
      if (r.lap_number === 1) start = lightsOutS;
      const prev = out[out.length - 1];
      if (start == null && prev && prev.lap === r.lap_number - 1 && prev.duration != null) {
        start = prev.start + prev.duration;
      }
      if (start == null) continue;
      out.push({
        lap: r.lap_number,
        start,
        duration: r.lap_duration ?? null,
        pitOut: Boolean(r.is_pit_out_lap),
        sectors: [r.duration_sector_1, r.duration_sector_2, r.duration_sector_3].map((v) => v ?? null),
        trap: r.st_speed ?? null, // speed trap, km/h
      });
    }
    table.set(driver, out);
  }
  return table;
};

/** Typical green-flag lap time across the field, in seconds. */
export const typicalLap = (lapTable) => {
  const all = [];
  for (const rows of lapTable.values()) for (const r of rows) if (r.lap > 1 && !r.pitOut) all.push(r.duration);
  return median(all);
};

/**
 * When each driver stopped racing: `finish` for classified finishers (end of
 * their final lap), `retired` for DNFs (end of their last recorded lap) and
 * for non-starters (lights out).
 */
export const endTimes = (lapTable, results, lapS, lightsOutS) => {
  const finish = {};
  const retired = {};
  const resultBy = new Map(results.map((r) => [r.driver_number, r]));
  for (const [driver, rows] of lapTable) {
    const last = rows[rows.length - 1];
    if (!last) continue;
    const end = last.start + (last.duration ?? lapS);
    // Disqualified cars still took the flag, so only DNF/DNS count as retired.
    const result = resultBy.get(driver);
    if (result?.dns) retired[driver] = lightsOutS;
    else if (result?.dnf) retired[driver] = end;
    else finish[driver] = end;
  }
  return { finish, retired };
};

/**
 * Safety car, virtual safety car and red flag periods from race control.
 * OpenF1 has no track-status feed, so periods come from message text:
 *   SC   "SAFETY CAR DEPLOYED" → leader's next lap start after "SAFETY CAR IN THIS LAP"
 *   VSC  "VIRTUAL SAFETY CAR DEPLOYED" → "VIRTUAL SAFETY CAR ENDING"
 *   RED  RED flag → next "SESSION STARTED"/"SESSION RESUMED"
 * Inputs are epoch ms; output is [{ type, start, end }] in seconds from t0.
 */
export const findPeriods = (raceControl, leaderLapStartsMs, endMs, t0Ms) => {
  const msgs = [...raceControl].sort((a, b) => toMs(a.date) - toMs(b.date));
  const periods = [];
  let sc = null;
  let vsc = null;
  let red = null;

  const close = (period, at) => {
    if (period) periods.push({ ...period, end: Math.max(period.start, at) });
  };
  const nextLeaderLap = (at) => leaderLapStartsMs.find((t) => t > at) ?? endMs;

  for (const m of msgs) {
    const at = toMs(m.date);
    const text = m.message.toUpperCase();
    if (m.category === "SafetyCar") {
      if (text.includes("VIRTUAL SAFETY CAR DEPLOYED")) vsc ??= { type: "VSC", start: at };
      else if (text.includes("VIRTUAL SAFETY CAR ENDING")) {
        close(vsc, at);
        vsc = null;
      } else if (text.includes("SAFETY CAR DEPLOYED")) sc ??= { type: "SC", start: at };
      else if (text.includes("SAFETY CAR IN THIS LAP") && sc) {
        close(sc, nextLeaderLap(at));
        sc = null;
      }
    } else if (m.category === "Flag" && m.flag === "RED") {
      red ??= { type: "RED", start: at };
    } else if (m.category === "SessionStatus" && /SESSION (STARTED|RESUMED)/.test(text) && red) {
      close(red, at);
      red = null;
    } else if (m.category === "SessionStatus" && /SESSION FINISHED/.test(text)) {
      for (const p of [sc, vsc, red]) close(p, at);
      sc = vsc = red = null;
    }
  }
  for (const p of [sc, vsc, red]) close(p, endMs);

  return periods
    .map((p) => ({ type: p.type, start: (p.start - t0Ms) / 1000, end: (p.end - t0Ms) / 1000 }))
    .sort((a, b) => a.start - b.start);
};

/**
 * Race progress in laps for one driver at every tick (NaN when unknown):
 * the lap count comes from timing (lap starts), the fraction of the lap from
 * projecting the car onto the reference lap. Near the timing line the
 * projection can land either side of it, so the fraction is taken modulo 1
 * to whichever value is closest to the time-based expectation.
 */
export const driverProgress = ({ x, y, present }, laps, loop, { tickS, lightsOutS, endS, lapS, finalLaps = null }) => {
  const ticks = x.length;
  const progress = new Float64Array(ticks).fill(NaN);
  if (!laps.length) return progress;

  // Fastest plausible movement, in laps per second (120 m/s; units are dm).
  const maxRate = 1200 / loop.length;
  let hint = -1;
  let li = 0;
  let last = -Infinity;
  let lastK = -1;
  for (let k = 0; k < ticks; k++) {
    const t = k * tickS;
    // A finisher sits at exactly their lap count from the flag onwards, so
    // the winner's series reaches the line value later finishers compare to.
    if (finalLaps != null && t > endS) {
      progress[k] = finalLaps;
      continue;
    }
    if (!present[k]) {
      hint = -1;
      continue;
    }
    const p = project(loop, x[k], y[k], hint, { maxDist: 400 });
    hint = p.seg;
    if (t < lightsOutS || t > endS) continue;

    while (li + 1 < laps.length && laps[li + 1].start <= t) li++;
    const lap = laps[li];
    if (lap.start > t) continue;
    // Within a lap the fraction runs 0 → 1; slow laps (safety car, red flag)
    // must not push the estimate past the line.
    const expected = Math.min(1, (t - lap.start) / (lap.duration ?? lapS));
    // Within a lap the fraction stays near 0..1: a little below 0 on the grid
    // (behind the line), a little above 1 just before timing ticks over.
    let frac = p.s / loop.length;
    const options = [frac - 1, frac, frac + 1].filter((f) => f >= -0.1 && f <= 1.1);
    frac = options.reduce((best, f) => (Math.abs(f - expected) < Math.abs(best - expected) ? f : best));
    // Progress never runs backwards: a spin or a noisy fix holds the last value.
    let value = lap.lap - 1 + frac;
    // A fix further ahead than the car could have driven is a glitch (a
    // projection onto the wrong part of the track); hold the last value.
    if (lastK >= 0 && value - last > (k - lastK) * tickS * maxRate + 0.01) value = last;
    value = Math.max(value, last);
    if (finalLaps != null) value = Math.min(value, finalLaps);
    progress[k] = value;
    if (value > last) lastK = k;
    last = value;
  }
  return progress;
};

/**
 * When the gap clock should stand still. A red flag ends officially when the
 * session restarts, but the cars then do a formation lap (or follow the safety
 * car out of the pit lane) without racing. The stoppage really ends once the
 * front of the field moves past where it was parked, so each red period is
 * extended to the first tick where the furthest car's progress exceeds the
 * furthest parked car's by `margin` laps.
 */
export const clockStops = (periods, progressBy, tickS, margin = 0.005) => {
  const series = [...progressBy.values()];
  const ticks = series[0]?.length ?? 0;
  const front = (k) => {
    let best = -Infinity;
    for (const p of series) if (Number.isFinite(p[k]) && p[k] > best) best = p[k];
    return best;
  };
  return periods
    .filter((p) => p.type === "RED")
    .map((p) => {
      const from = Math.min(ticks - 1, Math.ceil(p.end / tickS));
      const parked = front(from);
      if (!Number.isFinite(parked)) return { type: "RED", start: p.start, end: p.end };
      let k = from;
      while (k < ticks && !(front(k) > parked + margin)) k++;
      return { type: "RED", start: p.start, end: Math.max(p.end, k * tickS) };
    });
};

/**
 * Official P1 over time from OpenF1 position events ([t, driver, position],
 * sorted by t). Returns t => driver number (or null before any data).
 */
export const officialLeader = (events) => {
  const changes = events.filter(([, , pos]) => pos === 1).sort((a, b) => a[0] - b[0]);
  return (t) => {
    let lo = 0;
    let hi = changes.length - 1;
    let found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (changes[mid][0] <= t) {
        found = changes[mid][1];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  };
};

/** Race clock that stops during red flags: rt[k] in seconds. */
export const raceClock = (ticks, tickS, periods) => {
  const reds = periods.filter((p) => p.type === "RED");
  const rt = new Float64Array(ticks);
  for (let k = 0; k < ticks; k++) {
    const t = k * tickS;
    let stopped = 0;
    for (const r of reds) stopped += Math.max(0, Math.min(t, r.end) - r.start);
    rt[k] = t - stopped;
  }
  return rt;
};

/**
 * Earliest race-clock time at which a progress series reached `value`,
 * linearly interpolated between ticks. `series` must be non-decreasing over
 * its finite values; returns NaN when never reached.
 */
export const timeAtProgress = (series, rt, value, from = 0, to = series.length - 1) => {
  // Skip leading NaNs once so the binary search sees finite values only.
  while (from <= to && !Number.isFinite(series[from])) from++;
  while (to >= from && !Number.isFinite(series[to])) to--;
  if (from > to || series[to] < value) return NaN;
  if (series[from] >= value) return rt[from];

  let lo = from;
  let hi = to;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const v = series[mid];
    // NaN gaps inside the range (lost signal): treat as "not reached yet".
    if (Number.isFinite(v) && v >= value) hi = mid;
    else lo = mid;
  }
  const a = series[lo];
  const b = series[hi];
  if (!Number.isFinite(a) || b === a) return rt[hi];
  return rt[lo] + ((value - a) / (b - a)) * (rt[hi] - rt[lo]);
};

/**
 * Gap to the leader at every tick for every driver, in seconds (NaN when
 * unknown). The leader is the official P1 from `leaderAt(t)` when available
 * (one glitching car can't hijack it), else the running car with the most
 * progress. The gap is how long ago (on the race clock) the leader passed
 * the point where this car is now: the same definition as timing screens,
 * but continuous. A car level with or just ahead of the official leader
 * (timing lags the track by a moment) gets 0.
 * After the flag a finisher's gap freezes at their official gap when one is
 * known (timing beats position data at the line), the official winner leads,
 * and a retired car's gap is unknown.
 */
export const computeGaps = (
  progressBy,
  rt,
  { tickS, finish, retired, winner = null, finalGaps = {}, leaderAt = null },
) => {
  const drivers = [...progressBy.keys()];
  const ticks = rt.length;

  // Monotonic copies so binary search is valid (NaN gaps filled forward).
  const mono = new Map();
  const firstFinite = new Map();
  for (const d of drivers) {
    const src = progressBy.get(d);
    const out = new Float64Array(ticks).fill(NaN);
    let last = NaN;
    for (let k = 0; k < ticks; k++) {
      if (Number.isFinite(src[k])) last = Number.isFinite(last) ? Math.max(last, src[k]) : src[k];
      out[k] = last;
    }
    mono.set(d, out);
    firstFinite.set(d, out.findIndex(Number.isFinite));
  }

  const gaps = new Map(drivers.map((d) => [d, new Float64Array(ticks).fill(NaN)]));
  let leader = null;
  for (let k = 0; k < ticks; k++) {
    const t = k * tickS;
    // While the race clock is stopped (red flag), hold the gaps as they stood.
    if (k > 0 && rt[k] === rt[k - 1] && t > rt[k]) {
      for (const d of drivers) {
        const out = gaps.get(d);
        out[k] = retired[d] != null && t > retired[d] ? NaN : out[k - 1];
      }
      continue;
    }
    // Once the leader takes the flag the order at the front is final.
    if (winner != null && finish[winner] != null && t > finish[winner]) leader = winner;
    if (leader != null && finish[leader] != null && t > finish[leader]) {
      computeTick(k, t, leader);
      continue;
    }
    leader = null;
    const official = leaderAt?.(t);
    if (
      official != null &&
      mono.has(official) &&
      Number.isFinite(mono.get(official)[k]) &&
      !(retired[official] != null && t > retired[official])
    ) {
      leader = official;
    } else {
      let best = -Infinity;
      for (const d of drivers) {
        if (retired[d] != null && t > retired[d]) continue;
        const v = mono.get(d)[k];
        if (Number.isFinite(v) && v > best) {
          best = v;
          leader = d;
        }
      }
    }
    if (leader == null) continue;
    computeTick(k, t, leader);
  }
  return gaps;

  function computeTick(k, t, leader) {
    const leaderSeries = mono.get(leader);
    for (const d of drivers) {
      if (retired[d] != null && t > retired[d]) continue;
      const out = gaps.get(d);
      if (finish[d] != null && t > finish[d]) {
        out[k] = Number.isFinite(finalGaps[d]) ? finalGaps[d] : out[k - 1];
        continue;
      }
      const v = progressBy.get(d)[k];
      if (!Number.isFinite(v)) continue;
      if (d === leader) {
        out[k] = 0;
        continue;
      }
      const reached = timeAtProgress(leaderSeries, rt, v, firstFinite.get(leader), k);
      out[k] = Number.isFinite(reached) ? Math.max(0, rt[k] - reached) : v >= leaderSeries[k] ? 0 : NaN;
    }
  }
};

/**
 * DRS zones from where cars actually had the flap open. `bins` splits the
 * lap into equal stretches, each with how many telemetry samples fell in
 * it (`total`) and how many of those had DRS open (`open`). A stretch
 * belongs to a zone when its open share is at least `minShare` of the
 * busiest stretch's share; runs closer than `maxGap` bins merge, and runs
 * shorter than `minLen` bins are dropped. The lap is a loop, so a zone
 * may wrap past the line. Returns [[firstBin, lastBin], ...]; empty when
 * nobody opened DRS (wet races, 2026 rules).
 */
export const drsZones = (bins, { minShare = 0.25, maxGap = 3, minLen = 8, minSamples = 20 } = {}) => {
  const n = bins.length;
  const share = bins.map((b) => (b.total >= minSamples ? b.open / b.total : 0));
  const peak = Math.max(0, ...share);
  if (peak < 0.05) return [];
  const on = share.map((s) => s >= peak * minShare);

  // Start scanning just after an "off" bin so a zone across the line stays whole.
  const firstOff = on.indexOf(false);
  if (firstOff < 0) return [];
  const runs = [];
  for (let c = 1; c <= n; c++) {
    const i = (firstOff + c) % n;
    if (!on[i]) continue;
    const last = runs.at(-1);
    const prev = (i - 1 + n) % n;
    if (last && on[prev]) last.len++;
    else runs.push({ start: i, len: 1 });
  }
  // Merge runs separated by short gaps (a sample-less stretch, a lift).
  const merged = [];
  for (const r of runs) {
    const last = merged.at(-1);
    const gap = last ? (r.start - (last.start + last.len) + n) % n : Infinity;
    if (last && gap <= maxGap) last.len = (r.start - last.start + n) % n + r.len;
    else merged.push({ ...r });
  }
  return merged.filter((r) => r.len >= minLen).map((r) => [r.start, (r.start + r.len - 1) % n]);
};

// Replay model: everything the page derives from a baked session (manifest
// plus decoded positions). Pure functions only, so it runs anywhere and is
// unit-tested; the components read from it at frame rate.

import { GAP_MAX, GAP_NONE } from "./format.js";

/** Catmull-Rom between p1 and p2 (t in 0..1), with p0 and p3 as neighbours. */
export const catmullRom = (p0, p1, p2, p3, t) =>
  0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);

/** Index of the last element whose `key` is <= t (binary search), or -1. */
export const lastIndexAtOrBefore = (rows, t, key = (r) => r.t) => {
  let lo = 0;
  let hi = rows.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(rows[mid]) <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
};

/**
 * Colour each timed result the way timing screens do, as of the moment it
 * was set: "purple" beats everyone's best so far, "green" beats the driver's
 * own best, null is neither. `entries` are { t, n, key, time }; results are
 * compared only with the same `key` (a sector number, or 0 for laps).
 * Returns the entries sorted by t with `status` filled in.
 */
/**
 * On-track passes from OpenF1's overtake log, which also lists every
 * position swap from pit stops, retirements and neutralisations. A pass is
 * kept when it happens under green, neither car pits around it, the passed
 * car isn't about to retire, and the passed car was moving at least 70% of
 * the passing car's speed (pit-lane swaps and stricken cars fail that).
 */
export function classifyOvertakes(manifest, carAt) {
  const list = manifest.overtakes ?? [];
  const speed = (n, t) => {
    const a = carAt(n, t - 2);
    const b = carAt(n, t + 2);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  };
  const pitsNear = (n, t) => manifest.pits.some((p) => p.driver === n && t > p.t - 20 && t < p.t + 90);
  return list.filter(({ t, driver, passed }) => {
    if (manifest.periods.some((p) => t >= p.start && t <= p.end)) return false;
    if (manifest.retired[passed] != null && manifest.retired[passed] < t + 120) return false;
    if (pitsNear(driver, t) || pitsNear(passed, t)) return false;
    return speed(passed, t) >= 0.7 * speed(driver, t);
  });
}

/**
 * A driver's stints as far as lap `lap`, for the strategy chart: stints
 * that haven't started are left out and the current one is cut at `lap`,
 * so the chart never shows a stop before it happens. `from` and `to` are
 * lap boundaries (stint on laps 1–18 → from 0, to 18).
 */
export function stintsUpTo(stints, lap) {
  return stints
    .filter((s) => s.lapStart <= lap)
    .sort((a, b) => a.lapStart - b.lapStart)
    .map((s) => ({
      compound: s.compound,
      from: s.lapStart - 1,
      to: Math.min(s.lapEnd ?? lap, lap),
      used: (s.ageAtStart ?? 0) > 0,
      current: s.lapEnd == null || s.lapEnd >= lap,
    }));
}

/**
 * Spells of rain from the weather samples (about one a minute, `rain` 0/1).
 * Each wet sample covers half the gap to its neighbours; touching spans
 * merge. Returns [{ start, end }] in clock seconds, clamped to [0, end].
 */
export function rainPeriods(weather, end) {
  const out = [];
  for (let i = 0; i < weather.length; i++) {
    if (!weather[i].rain) continue;
    const t = weather[i].t;
    const before = i > 0 ? (t - weather[i - 1].t) / 2 : 30;
    const after = i < weather.length - 1 ? (weather[i + 1].t - t) / 2 : 30;
    const start = Math.max(0, t - before);
    const stop = Math.min(end, t + after);
    const last = out.at(-1);
    if (last && start <= last.end + 1e-6) last.end = Math.max(last.end, stop);
    else if (stop > start) out.push({ start, end: stop });
  }
  return out;
}

/**
 * Speed-trap readings (lap row index 7, km/h), known once the lap ends.
 * `time` is the negated speed so bestTimeline's "lower is better" holds.
 */
export function trapEntries(lapsByDriver) {
  return Object.entries(lapsByDriver).flatMap(([n, rows]) =>
    rows.filter((r) => r[1] != null && r[2] && r[7]).map((r) => ({ t: r[1] + r[2], n: Number(n), lap: r[0], key: 0, speed: r[7], time: -r[7] })),
  );
}

export function bestTimeline(entries) {
  const sorted = [...entries].sort((a, b) => a.t - b.t);
  const overall = new Map();
  const personal = new Map();
  for (const e of sorted) {
    const own = `${e.n}:${e.key}`;
    const best = overall.get(e.key) ?? Infinity;
    const pb = personal.get(own) ?? Infinity;
    e.status = e.time < best ? "purple" : e.time < pb ? "green" : null;
    overall.set(e.key, Math.min(best, e.time));
    personal.set(own, Math.min(pb, e.time));
  }
  return sorted;
}

/** Sector results from the manifest's lap rows ([lap, start, duration, pitOut, s1, s2, s3]). */
export function sectorEntries(lapsByDriver) {
  const out = [];
  for (const [n, rows] of Object.entries(lapsByDriver)) {
    for (const r of rows) {
      if (r[1] == null) continue;
      let end = r[1];
      for (let k = 0; k < 3; k++) {
        const time = r[4 + k];
        if (!time) break; // a later sector can't be placed without this one
        end += time;
        out.push({ t: end, n: Number(n), lap: r[0], key: k, time });
      }
    }
  }
  return out;
}

const groupBy = (rows, key) => {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r[key])) map.set(r[key], []);
    map.get(r[key]).push(r);
  }
  return map;
};

/**
 * Build the replay model.
 * @param manifest   session manifest (see scripts/replay/bake-session.js)
 * @param positions  decoded positions container: { meta, arrays }
 */
export function createModel(manifest, positions) {
  const { meta, arrays } = positions;
  const driverIndex = new Map(meta.drivers.map((n, i) => [n, i]));
  const info = new Map(manifest.drivers.map((d) => [d.number, d]));
  const tickS = meta.tickMs / 1000;
  const gapStepS = tickS * meta.gapEvery;

  const events = [...manifest.positions].sort((a, b) => a[0] - b[0]);
  const eventIndex = (t) => lastIndexAtOrBefore(events, t, (e) => e[0]);

  // When the first car started each lap: the timeline's lap ticks.
  const lapStart = [];
  for (const rows of Object.values(manifest.laps)) {
    for (const [lap, start] of rows) {
      if (start != null) lapStart[lap] = Math.min(lapStart[lap] ?? Infinity, start);
    }
  }
  const lapTicks = lapStart.map((t, lap) => ({ lap, t })).filter((l) => Number.isFinite(l.t));

  // Completed, representative laps (no pit-out, not lap 1) in finishing order.
  const completedLaps = Object.entries(manifest.laps)
    .flatMap(([n, rows]) =>
      rows.filter((r) => r[2] && !r[3] && r[0] > 1).map((r) => ({ n: Number(n), lap: r[0], end: r[1] + r[2], dur: r[2], sectors: r.slice(4, 7) })),
    )
    .sort((a, b) => a.end - b.end);

  const stintsBy = new Map();
  for (const s of manifest.stints) {
    if (!stintsBy.has(s.driver)) stintsBy.set(s.driver, []);
    stintsBy.get(s.driver).push(s);
  }
  const pitsBy = new Map();
  for (const p of manifest.pits) {
    if (!pitsBy.has(p.driver)) pitsBy.set(p.driver, []);
    pitsBy.get(p.driver).push(p);
  }

  // Running order at lights out: the reference for places gained, and the
  // default focus (the pole sitter, so the page gives nothing away).
  const startPos = new Map();
  for (let i = 0, last = eventIndex(manifest.clock.lightsOut); i <= last; i++) startPos.set(events[i][1], events[i][2]);

  const sectorsBy = groupBy(bestTimeline(sectorEntries(manifest.laps)), "n");
  const lapEntries = Object.entries(manifest.laps).flatMap(([n, rows]) =>
    rows.filter((r) => r[1] != null && r[2]).map((r) => ({ t: r[1] + r[2], n: Number(n), lap: r[0], key: 0, time: r[2] })),
  );
  const lapsBy = groupBy(bestTimeline(lapEntries), "n");
  const trapsBy = groupBy(bestTimeline(trapEntries(manifest.laps)), "n");
  /** The driver's latest speed-trap reading at t: { lap, speed, status } or null. */
  const trapAt = (n, t) => {
    const list = trapsBy.get(n) ?? [];
    return list[lastIndexAtOrBefore(list, t)] ?? null;
  };

  /** The latest result in each of the three sectors at t: [s1, s2, s3], each { lap, time, status } or null. */
  const sectorsAt = (n, t) => {
    const list = sectorsBy.get(n) ?? [];
    const out = [null, null, null];
    for (let i = lastIndexAtOrBefore(list, t), seen = 0; i >= 0 && seen < 3; i--) {
      if (!out[list[i].key]) {
        out[list[i].key] = list[i];
        seen++;
      }
    }
    return out;
  };

  /** Status of the driver's last completed lap at t ("purple", "green" or null). */
  const lastLapStatus = (n, t) => {
    const list = lapsBy.get(n) ?? [];
    return list[lastIndexAtOrBefore(list, t)]?.status ?? null;
  };

  const sample = (array, di, k) => array[di * meta.ticks + Math.max(0, Math.min(meta.ticks - 1, k))];

  /** Car position at time t, Catmull-Rom across the 4 Hz samples. Null if absent. */
  const carAt = (n, t) => {
    const di = driverIndex.get(n);
    if (di == null) return null;
    const f = t / tickS;
    const k = Math.floor(f);
    const a = f - k;
    const here = sample(arrays.present, di, k);
    if (!here) return null;
    if (!sample(arrays.present, di, k + 1)) return { x: sample(arrays.x, di, k), y: sample(arrays.y, di, k) };
    const xs = [k - 1, k, k + 1, k + 2].map((j) => sample(arrays.x, di, j));
    const ys = [k - 1, k, k + 1, k + 2].map((j) => sample(arrays.y, di, j));
    return { x: catmullRom(...xs, a), y: catmullRom(...ys, a) };
  };
  // On-track passes, overall and per driver (made and suffered).
  const overtakes = classifyOvertakes(manifest, carAt);
  const passesMade = groupBy(overtakes, "driver");
  const passesLost = groupBy(overtakes, "passed");
  /** On-track passes made and suffered by driver n up to time t. */
  const passesAt = (n, t) => ({
    made: lastIndexAtOrBefore(passesMade.get(n) ?? [], t) + 1,
    lost: lastIndexAtOrBefore(passesLost.get(n) ?? [], t) + 1,
  });

  /** Linear interpolation on a 1 Hz per-driver stream; returns [v0, v1, a] or null. */
  const slowPair = (array, di, t) => {
    const f = Math.max(0, t / gapStepS);
    const k = Math.min(meta.gapTicks - 1, Math.floor(f));
    const k1 = Math.min(meta.gapTicks - 1, k + 1);
    const a = Math.min(1, f - k);
    return [array[di * meta.gapTicks + k], array[di * meta.gapTicks + k1], a];
  };

  /** Gap to the leader in seconds; null when unknown, Infinity when lapped. */
  const gapAt = (n, t) => {
    const di = driverIndex.get(n);
    if (di == null) return null;
    const [g0, g1, a] = slowPair(arrays.gap, di, t);
    if (g0 === GAP_NONE) return null;
    if (g0 === GAP_MAX) return Infinity;
    const v = g1 === GAP_NONE || g1 === GAP_MAX ? g0 : g0 + (g1 - g0) * a;
    return (v * meta.gapUnitMs) / 1000;
  };

  /** Altitude above the elevation base, in stored position units (0 without elevation). */
  const carZ = (n, t) => {
    const di = driverIndex.get(n);
    if (di == null || !arrays.z) return 0;
    const [z0, z1, a] = slowPair(arrays.z, di, t);
    return ((z0 + (z1 - z0) * a) * meta.zUnitDm) / meta.quant;
  };

  /** The leader's current lap (from lap start times). */
  const lapAt = (t) => {
    const i = lastIndexAtOrBefore(lapTicks, t);
    return i < 0 ? 0 : lapTicks[i].lap;
  };

  /** Start time of the lap before / after the leader's lap at t (for ±1 lap seeking). */
  const lapStep = (t, dir) => {
    const i = lastIndexAtOrBefore(lapTicks, t + 0.5);
    if (dir > 0) return lapTicks[i + 1]?.t ?? manifest.clock.end;
    // Back: to the start of this lap, or the previous one when already at its start.
    const target = lapTicks[i]?.t != null && t - lapTicks[i].t > 1 ? lapTicks[i] : lapTicks[i - 1];
    return target?.t ?? 0;
  };

  return {
    manifest,
    meta,
    info,
    events,
    eventIndex,
    lapTicks,
    completedLaps,
    stintsBy,
    pitsBy,
    startPos,
    sectorsAt,
    lastLapStatus,
    trapAt,
    rain: rainPeriods(manifest.weather ?? [], manifest.clock.end),
    overtakes,
    passesMade,
    passesLost,
    passesAt,
    hasOvertakes: Array.isArray(manifest.overtakes),
    carAt,
    gapAt,
    carZ,
    lapAt,
    lapStep,
    start: manifest.clock.lightsOut,
    end: manifest.clock.end,
  };
}

const lastAtOrBefore = (rows, t) => rows[lastIndexAtOrBefore(rows, t)] ?? null;

/** Timing state at time t: the tower, flag, fastest lap and weather. */
export function frameAt(model, t) {
  const { manifest, events, eventIndex, gapAt, stintsBy, pitsBy, completedLaps } = model;

  const pos = new Map();
  for (let i = 0, last = eventIndex(t); i <= last; i++) pos.set(events[i][1], events[i][2]);

  const rows = manifest.drivers.map((d) => {
    const n = d.number;
    const laps = manifest.laps[n] ?? [];
    const cur = laps[lastIndexAtOrBefore(laps, t, (r) => r[1] ?? Infinity)];
    const lap = cur?.[0] ?? 0;
    let lastLap = null;
    for (let i = laps.length - 1; i >= 0; i--) {
      if (laps[i][2] && laps[i][1] + laps[i][2] <= t) {
        lastLap = laps[i][2];
        break;
      }
    }
    const atLap = Math.max(1, lap);
    const stint = (stintsBy.get(n) ?? []).find((s) => s.lapStart <= atLap && (s.lapEnd ?? Infinity) >= atLap) ?? null;
    const retired = manifest.retired[n] != null && t >= manifest.retired[n];
    // A car that never started is stamped as retiring at lights out; real lap-1 retirements come well after it.
    const dns = retired && manifest.retired[n] <= manifest.clock.lightsOut + 1;
    const finished = manifest.finished[n] != null && t >= manifest.finished[n];
    const pitList = pitsBy.get(n) ?? [];
    const pitting = pitList.find((p) => t >= p.t && t < p.t + (p.laneS ?? 25));
    return {
      n,
      code: d.code,
      name: d.lastName ?? d.name ?? d.code,
      fullName: d.name,
      team: d.team,
      colour: d.colour,
      position: pos.get(n) ?? Infinity,
      lap,
      gap: retired || t < manifest.clock.lightsOut ? null : gapAt(n, t),
      lastLap,
      lastLapStatus: lastLap ? model.lastLapStatus(n, t) : null,
      sectors: model.sectorsAt(n, t),
      trap: model.trapAt(n, t),
      passes: model.hasOvertakes ? model.passesAt(n, t) : null,
      compound: stint?.compound ?? null,
      tyreAge: stint ? (stint.ageAtStart ?? 0) + Math.max(0, atLap - stint.lapStart) : null,
      pits: pitList.filter((p) => p.t <= t).length,
      inPit: Boolean(pitting),
      retired,
      dns,
      finished,
    };
  });

  rows.sort((a, b) => a.retired - b.retired || a.position - b.position || a.n - b.n);
  const leader = rows[0];
  const leaderLapS = leader?.lastLap ?? 90;
  rows.forEach((r, i) => {
    r.rank = r.retired ? null : i + 1;
    const from = model.startPos.get(r.n);
    r.gained = r.rank != null && from != null && t >= manifest.clock.lightsOut ? from - r.rank : null;
    const ahead = rows[i - 1];
    r.lapsDown =
      r.gap === Infinity
        ? Math.max(1, r.lap > 0 && leader ? leader.lap - r.lap : 1)
        : r.gap != null && r.gap >= leaderLapS
          ? Math.floor(r.gap / leaderLapS)
          : 0;
    r.interval = i === 0 || r.gap == null || ahead?.gap == null || r.lapsDown || ahead.lapsDown ? null : Math.max(0, r.gap - ahead.gap);
  });

  const period = manifest.periods.find((p) => t >= p.start && t < p.end) ?? null;
  const flag = leader?.finished ? "CHEQUERED" : t < manifest.clock.lightsOut ? "FORMATION" : (period?.type ?? "GREEN");

  let fastest = null;
  for (const l of completedLaps) {
    if (l.end > t) break;
    if (!fastest || l.dur < fastest.dur) fastest = l;
  }

  return {
    t,
    rows,
    lap: Math.min(leader?.lap ?? 0, manifest.session.totalLaps),
    totalLaps: manifest.session.totalLaps,
    flag,
    period,
    fastest,
    weather: lastAtOrBefore(manifest.weather, t),
  };
}

/** The focused car's telemetry sample at or before t; null until loaded. */
export const telemetryAt = (arrays, t) => {
  if (!arrays?.t?.length) return null;
  const i = lastIndexAtOrBefore(arrays.t, t * 1000, (ms) => ms);
  if (i < 0) return null;
  return {
    speed: arrays.speed[i],
    rpm: arrays.rpm[i],
    gear: arrays.gear[i],
    throttle: arrays.throttle[i],
    brake: arrays.brake[i],
    // OpenF1's DRS status: 10, 12 and 14 mean the flap is open; 8 is eligible.
    drs: arrays.drs[i] >= 10,
    drsEligible: arrays.drs[i] === 8,
  };
};

/** Race control messages up to t, newest first, without the blue-flag noise. */
export const raceControlAt = (manifest, t, limit = 8) => {
  const out = [];
  const list = manifest.raceControl;
  for (let i = lastIndexAtOrBefore(list, t); i >= 0 && out.length < limit; i--) {
    if (list[i].flag !== "BLUE") out.push(list[i]);
  }
  return out;
};

export const fmtGap = (row) => {
  if (row.retired) return row.dns ? "DNS" : "OUT";
  if (row.rank === 1) return "Leader";
  if (row.gap == null) return "—";
  if (row.lapsDown) return `+${row.lapsDown} L`;
  return `+${row.gap.toFixed(1)}`;
};
export const fmtInterval = (row) => (row.interval == null ? "" : `+${row.interval.toFixed(1)}`);
export const fmtLap = (s) => {
  if (!s) return "—";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
};
/** Race clock relative to lights out: "−3:20" before the start, "1:02:15" after an hour. */
export const fmtClock = (s) => {
  const sign = s < 0 ? "−" : "";
  const a = Math.abs(Math.round(s));
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const sec = a % 60;
  return `${sign}${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};

/**
 * What the timeline shows at time `t`, for the hover readout: the leader's
 * lap, the neutralisation (if any), rain, and the focused driver's pit stops
 * and passes within `near` seconds. Marks after `now` are left out, as they
 * are on the timeline itself, so hovering ahead gives nothing away.
 */
export function timelineNote(model, t, { focus, now, near = 0 } = {}) {
  const lap = model.lapAt(t);
  const period = model.manifest.periods.find((p) => t >= p.start && t < p.end)?.type ?? null;
  const rain = model.rain.some((r) => t >= r.start && t < r.end);
  const close = (x) => x <= now && Math.abs(x - t) <= near;
  const marks = [];
  if ((model.pitsBy.get(focus) ?? []).some((p) => close(p.t))) marks.push("pit");
  if ((model.passesMade.get(focus) ?? []).some((o) => close(o.t))) marks.push("made");
  if ((model.passesLost.get(focus) ?? []).some((o) => close(o.t))) marks.push("lost");
  return { lap, before: t < model.start, period, rain, marks };
}

// Bake one OpenF1 race or sprint session into replay files.

import { encodeContainer, FORMAT_VERSION, GAP_MAX, GAP_NONE, GAP_UNIT_MS } from "../../src/replay/format.js";
import { findCircuit } from "../../src/utils/circuit-match.js";
import {
  buildLapTable,
  clockStops,
  computeGaps,
  driverProgress,
  drsZones,
  endTimes,
  findLightsOut,
  findPeriods,
  officialLeader,
  raceClock,
  toMs,
  typicalLap,
} from "./derive.js";
import {
  despike,
  elevationAlong,
  fitShape,
  lonLatToMetres,
  makeLoop,
  project,
  resample,
  smoothSeries,
  transformPoint,
} from "./geometry.js";

export const TICK_MS = 250;
const TICK_S = TICK_MS / 1000;
// Positions are stored in 0.5 m steps: finer than OpenF1's own accuracy, and
// about half the size of full decimetre precision once compressed.
const BASE_QUANT_DM = 5;
// Gaps change smoothly, so one value per second (every 4th tick) is plenty.
const GAP_EVERY = 4;

// A fit is trusted when the shapes match closely and the implied scale is
// close to OpenF1's decimetre units (0.1 m per unit).
const FIT_MAX_RMS = 0.15;
const FIT_SCALE_RANGE = [0.07, 0.13];

const round3 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1000) / 1000);
const relS = (iso, t0Ms) => (toMs(iso) - t0Ms) / 1000;

/**
 * OpenF1 has too little data for this session to replay (no laps, no start,
 * or no usable positions). Not a bake bug: the session is retried on the
 * next run in case OpenF1 fills the gap, but it doesn't fail the run.
 */
export class IncompleteDataError extends Error {
  name = "IncompleteDataError";
}

/** Raw samples for one driver as parallel arrays, sorted by time. */
const toSeries = (rows, t0Ms, pick) => {
  const sorted = rows
    .map((r) => ({ t: (toMs(r.date) - t0Ms) / 1000, r }))
    .filter((s) => Number.isFinite(s.t))
    .sort((a, b) => a.t - b.t);
  return { times: sorted.map((s) => s.t), rows: sorted.map((s) => s.r), pick };
};

/** The cleanest fast lap with enough location samples to draw the track. */
const pickReferenceLap = (lapTable, locationBy) => {
  const candidates = [];
  for (const [driver, laps] of lapTable) {
    laps.forEach((lap, i) => {
      const next = laps[i + 1];
      if (lap.lap > 1 && !lap.pitOut && lap.duration && !next?.pitOut) {
        candidates.push({ driver, lap });
      }
    });
  }
  candidates.sort((a, b) => a.lap.duration - b.lap.duration);
  for (const { driver, lap } of candidates.slice(0, 10)) {
    const series = locationBy.get(driver);
    if (!series) continue;
    const pts = [];
    series.times.forEach((t, i) => {
      if (t >= lap.start && t < lap.start + lap.duration) pts.push([series.rows[i].x, series.rows[i].y]);
    });
    if (pts.length >= 100) return { driver, lap: lap.lap, points: pts };
  }
  return null;
};

/**
 * Pit lane path from a typical stop. OpenF1's pit timestamp is not the lane
 * entry, so instead take the longest run of samples around the stop that is
 * clearly off the racing line (the lane runs parallel to the track) and that
 * contains the car standing still in its box. Without that last check a wide
 * line on a straight (overtaking, a wet race) can pass for the pit lane.
 */
const PIT_OFFSET_DM = 60;
/** Stretch length when counting DRS use along the lap. */
const DRS_BIN_DM = 100;

/** Outline point at distance `s` along the loop (the last point at or before it). */
const outlineIndexAt = (loop, s) => {
  const target = Math.min(s, loop.length - 1e-6);
  let lo = 0;
  let hi = loop.n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (loop.cum[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};
// Car altitude is stored with the gaps' cadence (1 Hz) in 0.2 m steps: it
// changes slowly, and finer steps cost ~4x the bytes for no visible gain.
const Z_UNIT_DM = 2;
const STOP_RADIUS_DM = 10;
const STOP_MIN_S = 1.5;

const hasStop = (samples) => {
  let from = 0;
  for (let i = 0; i < samples.length; i++) {
    while (Math.hypot(samples[i].x - samples[from].x, samples[i].y - samples[from].y) > STOP_RADIUS_DM) from++;
    if (samples[i].t - samples[from].t >= STOP_MIN_S) return true;
  }
  return false;
};
const pickPitLane = (pits, locationBy, loop, t0Ms) => {
  const stops = pits
    .filter((p) => p.lane_duration && p.lane_duration > 12 && p.lane_duration < 60)
    .sort((a, b) => a.lane_duration - b.lane_duration);
  // Try typical stops first (median outwards).
  const mid = stops.length >> 1;
  const ordered = stops
    .map((stop, i) => ({ stop, rank: Math.abs(i - mid) }))
    .sort((a, b) => a.rank - b.rank)
    .map((s) => s.stop);

  for (const stop of ordered.slice(0, 6)) {
    const series = locationBy.get(stop.driver_number);
    if (!series) continue;
    const at = relS(stop.date, t0Ms);
    const from = at - 90;
    const to = at + stop.lane_duration + 90;
    const window = [];
    series.times.forEach((t, i) => {
      if (t >= from && t <= to) window.push({ t, x: series.rows[i].x, y: series.rows[i].y, z: series.rows[i].z });
    });

    let best = null;
    let run = null;
    for (const [i, s] of window.entries()) {
      const off = project(loop, s.x, s.y).dist > PIT_OFFSET_DM;
      if (off) run ??= { from: i, to: i };
      if (off) run.to = i;
      if ((!off || i === window.length - 1) && run) {
        const span = window[run.to].t - window[run.from].t;
        const longer = !best || run.to - run.from > best.to - best.from;
        if (span >= 10 && span <= 90 && longer && hasStop(window.slice(run.from, run.to + 1))) best = run;
        run = null;
      }
    }
    if (best) {
      const a = Math.max(0, best.from - 2);
      const b = Math.min(window.length - 1, best.to + 2);
      const run = window.slice(a, b + 1);
      return { points: run.map((s) => [s.x, s.y]), zs: run.map((s) => s.z) };
    }
  }
  return null;
};

/**
 * @param {object} client     from createClient()
 * @param {object} session    OpenF1 session row
 * @param {object} race       Jolpica race (schedule entry)
 * @param {"race"|"sprint"} kind
 * @param {object} geojson    circuit layouts FeatureCollection
 * @param {{ telemetry?: boolean, log?: Function, inspect?: Function }} options
 *   `inspect` receives intermediate series (progress, gaps, periods) for debugging.
 */
export const bakeSession = async (
  client,
  session,
  race,
  kind,
  geojson,
  { telemetry = true, log = () => {}, inspect = null } = {},
) => {
  const key = session.session_key;
  const get = (endpoint, extra = {}) => client.openf1(endpoint, { session_key: key, ...extra });

  const [drivers, laps, position, pits, stints, raceControl, weather, results, overtakes] = await Promise.all([
    get("drivers"),
    get("laps"),
    get("position"),
    get("pit"),
    get("stints"),
    get("race_control"),
    get("weather"),
    get("session_result"),
    get("overtakes"), // missing for some sessions: then empty
  ]);
  if (!laps.length) throw new IncompleteDataError("No lap data");

  // Clock: start a few minutes before lights out to include the formation
  // lap, and stop shortly after the last car takes the flag.
  const lightsOutMs = findLightsOut(raceControl, laps);
  if (!lightsOutMs) throw new IncompleteDataError("No race start found");
  const scheduledMs = toMs(session.date_start);
  let t0Ms = Math.max(Math.min(scheduledMs, lightsOutMs - 240e3) - 60e3, lightsOutMs - 1800e3);
  t0Ms = Math.floor(t0Ms / 1000) * 1000;
  const lightsOutS = (lightsOutMs - t0Ms) / 1000;

  const lapTable = buildLapTable(laps, lightsOutS, t0Ms);
  const lapS = typicalLap(lapTable);
  const { finish, retired } = endTimes(lapTable, results, lapS, lightsOutS);
  const lastFinish = Math.max(...Object.values(finish), ...Object.values(retired));
  const endS = lastFinish + 30;
  const ticks = Math.ceil(endS / TICK_S) + 1;

  // Driver list: the drivers endpoint, plus anyone who only shows in laps.
  const numbers = [...new Set([...drivers.map((d) => d.driver_number), ...lapTable.keys()])].sort((a, b) => a - b);

  log(`  locations for ${numbers.length} drivers`);
  const locationBy = new Map();
  for (const n of numbers) {
    const rows = await get("location", { driver_number: n });
    const inWindow = rows.filter((r) => {
      const t = (toMs(r.date) - t0Ms) / 1000;
      return t >= -5 && t <= endS + 5 && !(r.x === 0 && r.y === 0);
    });
    if (inWindow.length) locationBy.set(n, toSeries(inWindow, t0Ms));
  }
  if (!locationBy.size) throw new IncompleteDataError("No location data");

  // Track outline from a clean lap, then fit it north-up onto the map layout.
  const reference = pickReferenceLap(lapTable, locationBy);
  if (!reference) throw new IncompleteDataError("No clean reference lap");
  const circuit = findCircuit(geojson, race.Circuit);
  let fit = null;
  if (circuit) {
    const candidate = fitShape(reference.points, lonLatToMetres(circuit.geometry.coordinates));
    const scaleOk = candidate.scale >= FIT_SCALE_RANGE[0] && candidate.scale <= FIT_SCALE_RANGE[1];
    if (candidate.rms <= FIT_MAX_RMS && scaleOk) fit = candidate;
    log(`  fit rms ${candidate.rms.toFixed(3)} scale ${candidate.scale.toFixed(4)} ${fit ? "ok" : "rejected"}`);
  }
  const centre = reference.points
    .reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0])
    .map((v) => v / reference.points.length);
  const transform = fit ?? { theta: 0, mirror: false, centre };
  const tf = ([x, y]) => transformPoint(transform, x, y);

  const outline = reference.points.map(tf);
  const pitRaw = pickPitLane(pits, locationBy, makeLoop(reference.points), t0Ms);
  const pitLane = pitRaw ? pitRaw.points.map(tf) : null;

  // Resample everyone onto the fixed clock in map orientation.
  const tracks = new Map();
  for (const n of numbers) {
    const series = locationBy.get(n);
    if (!series) continue;
    const pts = series.rows.map((r) => tf([r.x, r.y]));
    tracks.set(
      n,
      resample(
        series.times,
        pts.map((p) => p[0]),
        pts.map((p) => p[1]),
        ticks,
        TICK_S,
      ),
    );
  }

  const loop = makeLoop(outline);

  // Elevation: OpenF1's z is altitude in decimetres, noisy per sample. The
  // outline takes the median of every car that passed each point; cars then
  // ride on that surface (or on the pit lane's), so they don't jitter.
  const elevation = elevationAlong(
    loop,
    [...locationBy.values()].map((series) => {
      const pts = series.rows.map((r) => tf([r.x, r.y]));
      return { xs: pts.map((p) => p[0]), ys: pts.map((p) => p[1]), zs: despike(series.rows.map((r) => r.z ?? NaN)) };
    }),
  );
  const pitZ = elevation && pitRaw ? smoothSeries(despike(pitRaw.zs.map((z) => z ?? NaN))) : null;
  const pitAt = (x, y) => {
    let best = -1;
    let bestD = PIT_OFFSET_DM;
    pitLane.forEach(([px, py], i) => {
      const d = Math.hypot(px - x, py - y);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  };
  const outlineZ = elevation ? outline.map((_, i) => elevation.at(loop.cum[i])) : null;
  const zBase = outlineZ ? Math.floor(Math.min(...outlineZ, ...(pitZ ?? []))) : 0;
  if (elevation) {
    log(`  elevation relief ${((Math.max(...outlineZ) - Math.min(...outlineZ)) / 10).toFixed(1)} m`);
  }

  // Progress and gaps.
  const progressBy = new Map();
  for (const [n, track] of tracks) {
    const driverLaps = lapTable.get(n) ?? [];
    const driverEnd = finish[n] ?? retired[n] ?? endS;
    const finalLaps = finish[n] != null ? (driverLaps.at(-1)?.lap ?? null) : null;
    progressBy.set(
      n,
      driverProgress(track, driverLaps, loop, { tickS: TICK_S, lightsOutS, endS: driverEnd, lapS, finalLaps }),
    );
  }
  const leaderLapStarts = [];
  for (const rows of lapTable.values()) {
    for (const r of rows) {
      const ms = t0Ms + r.start * 1000;
      leaderLapStarts[r.lap] = Math.min(leaderLapStarts[r.lap] ?? Infinity, ms);
    }
  }
  const endMs = t0Ms + endS * 1000;
  const periods = findPeriods(raceControl, leaderLapStarts.filter(Number.isFinite).sort((a, b) => a - b), endMs, t0Ms);
  const rt = raceClock(ticks, TICK_S, clockStops(periods, progressBy, TICK_S));
  const winner = results.find((r) => r.position === 1)?.driver_number ?? null;
  const finalGaps = Object.fromEntries(
    results.filter((r) => typeof r.gap_to_leader === "number").map((r) => [r.driver_number, r.gap_to_leader]),
  );
  const positionEvents = position
    .map((p) => [relS(p.date, t0Ms), p.driver_number, p.position])
    .sort((a, b) => a[0] - b[0]);
  const leaderAt = officialLeader(positionEvents);
  const gaps = computeGaps(progressBy, rt, { tickS: TICK_S, finish, retired, winner, finalGaps, leaderAt });
  inspect?.({ progressBy, gaps, periods, lapTable, lightsOutS });

  // Quantise positions into Int16, coarser only for unusually big venues.
  let maxAbs = 0;
  for (const p of [...outline, ...(pitLane ?? [])]) maxAbs = Math.max(maxAbs, Math.abs(p[0]), Math.abs(p[1]));
  for (const track of tracks.values()) {
    for (let k = 0; k < ticks; k++) {
      if (track.present[k]) maxAbs = Math.max(maxAbs, Math.abs(track.x[k]), Math.abs(track.y[k]));
    }
  }
  const quant = Math.max(BASE_QUANT_DM, Math.ceil(maxAbs / 32000));
  const q = (v) => Math.round(v / quant);

  const order = [...tracks.keys()];
  const size = order.length * ticks;
  const xs = new Int16Array(size);
  const ys = new Int16Array(size);
  const present = new Uint8Array(size);
  const gapTicks = Math.ceil(ticks / GAP_EVERY);
  const zs = elevation ? new Int16Array(order.length * gapTicks) : null;
  const gapArr = new Uint16Array(order.length * gapTicks).fill(GAP_NONE);
  order.forEach((n, di) => {
    const track = tracks.get(n);
    const gap = gaps.get(n);
    let lx = 0;
    let ly = 0;
    let lz = 0;
    let hint = -1;
    for (let k = 0; k < ticks; k++) {
      const i = di * ticks + k;
      if (track.present[k]) {
        lx = q(track.x[k]);
        ly = q(track.y[k]);
        present[i] = 1;
        if (elevation && k % GAP_EVERY === 0) {
          // On the track (or off it briefly): the surface at that point.
          // In the pit lane: the lane's own height.
          const r = project(loop, track.x[k], track.y[k], hint, { maxDist: PIT_OFFSET_DM });
          hint = r.dist <= PIT_OFFSET_DM ? r.seg : -1;
          const p = r.dist > PIT_OFFSET_DM && pitZ ? pitAt(track.x[k], track.y[k]) : -1;
          lz = Math.round(((p >= 0 ? pitZ[p] : elevation.at(r.s)) - zBase) / Z_UNIT_DM);
        }
      }
      // Absent ticks repeat the last fix so the delta stream stays flat.
      xs[i] = lx;
      ys[i] = ly;
      if (zs && k % GAP_EVERY === 0) zs[di * gapTicks + k / GAP_EVERY] = lz;
      const g = gap[k];
      if (k % GAP_EVERY === 0 && Number.isFinite(g)) {
        gapArr[di * gapTicks + k / GAP_EVERY] = Math.min(GAP_MAX, Math.round((g * 1000) / GAP_UNIT_MS));
      }
    }
  });

  const positionsBytes = encodeContainer(
    { ticks, tickMs: TICK_MS, drivers: order, quant, gapUnitMs: GAP_UNIT_MS, gapEvery: GAP_EVERY, gapTicks, zBase: elevation ? zBase : null, zUnitDm: Z_UNIT_DM },
    {
      x: { data: xs, delta: true, shuffle: true },
      y: { data: ys, delta: true, shuffle: true },
      present: { data: present },
      gap: { data: gapArr, delta: true, shuffle: true },
      ...(zs ? { z: { data: zs, delta: true, shuffle: true } } : {}),
    },
  );

  // Telemetry, one file per driver, at OpenF1's native rate. Along the way,
  // count where on the lap cars had DRS open, to find the zones.
  const telemetryFiles = new Map();
  const drsBins = Array.from({ length: Math.max(1, Math.ceil(loop.length / DRS_BIN_DM)) }, () => ({ open: 0, total: 0 }));
  if (telemetry) {
    log(`  telemetry for ${order.length} drivers`);
    for (const n of order) {
      const rows = (await get("car_data", { driver_number: n }))
        .map((r) => ({ ...r, ms: toMs(r.date) - t0Ms }))
        .filter((r) => r.ms >= 0 && r.ms <= endS * 1000)
        .sort((a, b) => a.ms - b.ms);
      if (!rows.length) continue;
      const track = tracks.get(n);
      let hint = -1;
      for (const r of rows) {
        const k = Math.round(r.ms / TICK_MS);
        if (k >= ticks || !track.present[k]) continue;
        const p = project(loop, track.x[k], track.y[k], hint, { maxDist: PIT_OFFSET_DM });
        if (p.dist > PIT_OFFSET_DM) {
          hint = -1;
          continue;
        }
        hint = p.seg;
        const bin = drsBins[Math.min(drsBins.length - 1, Math.floor(p.s / DRS_BIN_DM))];
        bin.total++;
        if ((r.drs ?? 0) >= 10) bin.open++; // 10, 12 and 14 mean open
      }
      const col = (Ctor, f) => Ctor.from(rows, f);
      telemetryFiles.set(
        n,
        encodeContainer(
          { driver: n, samples: rows.length },
          {
            t: { data: col(Uint32Array, (r) => r.ms), delta: true, shuffle: true },
            speed: { data: col(Uint16Array, (r) => r.speed ?? 0), delta: true, shuffle: true },
            rpm: { data: col(Uint16Array, (r) => r.rpm ?? 0), delta: true, shuffle: true },
            gear: { data: col(Uint8Array, (r) => r.n_gear ?? 0) },
            throttle: { data: col(Uint8Array, (r) => Math.min(255, r.throttle ?? 0)) },
            brake: { data: col(Uint8Array, (r) => Math.min(255, r.brake ?? 0)) },
            drs: { data: col(Uint8Array, (r) => r.drs ?? 0) },
          },
        ),
      );
    }
  }

  // Everything else goes in the JSON manifest, times in seconds from t0.
  const quantPts = (pts) => pts.map(([x, y]) => [q(x), q(y)]);
  const driverInfo = new Map(drivers.map((d) => [d.driver_number, d]));
  const inWindow = (t) => t >= 0 && t <= endS;

  const orderEvents = [];
  const before = new Map();
  for (const p of [...position].sort((a, b) => toMs(a.date) - toMs(b.date))) {
    const t = relS(p.date, t0Ms);
    if (t < 0) before.set(p.driver_number, p.position);
    else if (t <= endS) orderEvents.push([round3(t), p.driver_number, p.position]);
  }
  for (const [n, pos] of before) orderEvents.unshift([0, n, pos]);

  const lastBefore = (rows) => {
    const sorted = [...rows].sort((a, b) => toMs(a.date) - toMs(b.date));
    const firstIn = sorted.findIndex((r) => relS(r.date, t0Ms) >= 0);
    return sorted.slice(Math.max(0, (firstIn < 0 ? sorted.length : firstIn) - 1));
  };

  const totalLaps = Math.max(...results.filter((r) => r.position === 1).map((r) => r.number_of_laps), 0) ||
    Math.max(...[...lapTable.values()].map((rows) => rows.at(-1)?.lap ?? 0));

  const manifest = {
    format: FORMAT_VERSION,
    source: { name: "OpenF1", url: "https://openf1.org", licence: "CC BY-NC-SA 4.0" },
    session: {
      key,
      season: Number(race.season),
      round: Number(race.round),
      kind,
      raceName: race.raceName,
      circuit: race.Circuit.circuitName,
      locality: race.Circuit.Location.locality,
      country: race.Circuit.Location.country,
      lightsOut: new Date(lightsOutMs).toISOString(),
      totalLaps,
    },
    clock: { t0: new Date(t0Ms).toISOString(), tickMs: TICK_MS, ticks, lightsOut: round3(lightsOutS), end: round3(endS) },
    track: {
      units: "dm",
      quant,
      outline: quantPts(outline),
      pitLane: pitLane ? quantPts(pitLane) : null,
      // Altitude in dm above `base` (itself in dm above sea level), one value
      // per outline / pit lane point. Null when the session has no altitude.
      elevation: outlineZ
        ? {
            base: zBase,
            outline: outlineZ.map((z) => Math.round(z - zBase)),
            pitLane: pitZ ? Array.from(pitZ, (z) => Math.round(z - zBase)) : null,
          }
        : null,
      // DRS zones as [first, last] outline indices (last < first when a
      // zone crosses the line). Null without telemetry; empty without DRS.
      drsZones: telemetryFiles.size ? drsZones(drsBins).map(([a, b]) => [outlineIndexAt(loop, a * DRS_BIN_DM), outlineIndexAt(loop, (b + 1) * DRS_BIN_DM)]) : null,
      lengthM: Math.round(loop.length / 10),
      northUp: Boolean(fit),
      rotationDeg: round3((transform.theta * 180) / Math.PI),
      mirrored: transform.mirror,
      reference: { driver: reference.driver, lap: reference.lap },
    },
    drivers: order.map((n) => {
      const d = driverInfo.get(n) ?? {};
      return {
        number: n,
        code: d.name_acronym ?? String(n),
        name: d.full_name ?? null,
        firstName: d.first_name ?? null,
        lastName: d.last_name ?? null,
        team: d.team_name ?? null,
        colour: d.team_colour ? `#${d.team_colour}` : null,
      };
    }),
    laps: Object.fromEntries(
      [...lapTable].map(([n, rows]) => [
        n,
        rows.map((r) => [r.lap, round3(r.start), round3(r.duration), r.pitOut ? 1 : 0, ...r.sectors.map(round3), r.trap]),
      ]),
    ),
    lapFields: ["lap", "start", "duration", "pitOut", "s1", "s2", "s3", "trap"],
    positions: orderEvents,
    periods: periods.map((p) => ({ ...p, start: round3(p.start), end: round3(p.end) })),
    stints: stints.map((s) => ({
      driver: s.driver_number,
      stint: s.stint_number,
      compound: s.compound ?? null,
      lapStart: s.lap_start,
      lapEnd: s.lap_end,
      ageAtStart: s.tyre_age_at_start ?? null,
    })),
    pits: pits
      .map((p) => ({
        driver: p.driver_number,
        lap: p.lap_number,
        t: round3(relS(p.date, t0Ms)),
        laneS: p.lane_duration ?? p.pit_duration ?? null,
        stopS: p.stop_duration ?? null,
      }))
      .filter((p) => inWindow(p.t)),
    // Every position swap OpenF1 logs, pit-stop swaps included; the viewer
    // keeps only on-track passes (see classifyOvertakes in model.js).
    overtakes: overtakes
      .map((o) => ({
        t: round3(relS(o.date, t0Ms)),
        driver: o.overtaking_driver_number,
        passed: o.overtaken_driver_number,
        position: o.position ?? null,
      }))
      .filter((o) => inWindow(o.t))
      .sort((a, b) => a.t - b.t),
    raceControl: raceControl
      .map((m) => ({
        t: round3(relS(m.date, t0Ms)),
        lap: m.lap_number ?? null,
        category: m.category,
        flag: m.flag ?? null,
        scope: m.scope ?? null,
        sector: m.sector ?? null,
        driver: m.driver_number ?? null,
        message: m.message,
      }))
      .filter((m) => inWindow(m.t))
      .sort((a, b) => a.t - b.t),
    weather: lastBefore(weather)
      .map((w) => ({
        t: round3(Math.max(0, relS(w.date, t0Ms))),
        air: w.air_temperature,
        track: w.track_temperature,
        humidity: w.humidity,
        rain: w.rainfall,
        wind: w.wind_speed,
        windDir: w.wind_direction,
        pressure: w.pressure,
      }))
      .filter((w) => w.t <= endS),
    result: results
      .map((r) => ({
        driver: r.driver_number,
        position: r.position ?? null,
        laps: r.number_of_laps ?? null,
        points: r.points ?? null,
        dnf: Boolean(r.dnf),
        dns: Boolean(r.dns),
        dsq: Boolean(r.dsq),
        duration: Array.isArray(r.duration) ? null : (r.duration ?? null),
        gap: Array.isArray(r.gap_to_leader) ? null : (r.gap_to_leader ?? null),
      }))
      .sort((a, b) => (a.position ?? 99) - (b.position ?? 99)),
    finished: Object.fromEntries(Object.entries(finish).map(([n, t]) => [n, round3(t)])),
    retired: Object.fromEntries(Object.entries(retired).map(([n, t]) => [n, round3(t)])),
    files: {
      positions: "positions.bin.gz",
      telemetry: Object.fromEntries([...telemetryFiles.keys()].map((n) => [n, `telemetry/${n}.bin.gz`])),
    },
  };

  return { manifest, positionsBytes, telemetryFiles };
};

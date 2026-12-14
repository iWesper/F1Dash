// PROTOTYPE — throwaway. Loads a baked replay and derives what each layout
// variant shows at a given moment. Written fast to compare layouts; the real
// replay engine (worker decoding, tests, error states) replaces it.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { decodeContainer, GAP_MAX, GAP_NONE } from "../../replay/format";
import { trackGeometry } from "./TrackView";

const DATA_ROOT = import.meta.env.REACT_APP_REPLAY_DATA_URL ?? "/replay-data";

const gunzipIfNeeded = async (buffer) => {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer; // already decoded by the server
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
};

const fetchBinary = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return decodeContainer(await gunzipIfNeeded(await res.arrayBuffer()));
};

const catmull = (p0, p1, p2, p3, t) =>
  0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);

const lastAtOrBefore = (rows, t, time = (r) => r.t) => {
  let found = null;
  for (const r of rows) {
    if (time(r) <= t) found = r;
    else break;
  }
  return found;
};

export const SPEEDS = [1, 2, 4, 8, 16, 32];

export function useReplayData(season, round, kind) {
  const [state, setState] = useState({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    const base = `${DATA_ROOT}/v1/${season}/${round}/${kind}`;
    (async () => {
      try {
        const manifest = await (await fetch(`${base}/manifest.json`)).json();
        const positions = await fetchBinary(`${base}/${manifest.files.positions}`);
        if (!cancelled) setState({ status: "ready", base, manifest, positions });
      } catch (error) {
        if (!cancelled) setState({ status: "error", error });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [season, round, kind]);
  return state;
}

/** Playback clock: time lives in a ref (for canvas rAF); React state ticks at ~10 Hz. */
export function useClock(manifest) {
  const timeRef = useRef(manifest.clock.lightsOut);
  const [time, setTime] = useState(timeRef.current);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(8);

  useEffect(() => {
    if (!playing) return undefined;
    let raf;
    let last = performance.now();
    let lastPush = 0;
    const loop = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      timeRef.current = Math.min(manifest.clock.end, timeRef.current + dt * speed);
      if (now - lastPush > 100) {
        setTime(timeRef.current);
        lastPush = now;
      }
      if (timeRef.current >= manifest.clock.end) setPlaying(false);
      else raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, manifest.clock.end]);

  const seek = useCallback((t) => {
    timeRef.current = Math.max(0, Math.min(manifest.clock.end, t));
    setTime(timeRef.current);
  }, [manifest.clock.end]);

  return { timeRef, time, playing, setPlaying, speed, setSpeed, seek };
}

/** Everything static derived from the manifest once. */
export function useReplayModel(manifest, positions) {
  return useMemo(() => {
    const { meta, arrays } = positions;
    const driverIndex = new Map(meta.drivers.map((n, i) => [n, i]));
    const info = new Map(manifest.drivers.map((d) => [d.number, d]));
    const events = [...manifest.positions].sort((a, b) => a[0] - b[0]);
    const leaderLapStarts = [];
    for (const rows of Object.values(manifest.laps)) {
      for (const [lap, start] of rows) leaderLapStarts[lap] = Math.min(leaderLapStarts[lap] ?? Infinity, start);
    }
    const lapTicks = leaderLapStarts
      .map((t, lap) => ({ lap, t }))
      .filter((l) => Number.isFinite(l.t));
    const bestLap = Object.entries(manifest.laps)
      .flatMap(([n, rows]) => rows.filter((r) => r[2] && !r[3] && r[0] > 1).map((r) => ({ n: Number(n), lap: r[0], end: r[1] + r[2], dur: r[2] })))
      .sort((a, b) => a.end - b.end);

    /** Car position at time t (Catmull-Rom across 4 Hz samples). */
    const carAt = (n, t) => {
      const di = driverIndex.get(n);
      if (di == null) return null;
      const f = (t * 1000) / meta.tickMs;
      const k = Math.floor(f);
      const a = f - k;
      const base = di * meta.ticks;
      const idx = (j) => base + Math.max(0, Math.min(meta.ticks - 1, j));
      if (!arrays.present[idx(k)] || !arrays.present[idx(k + 1)]) {
        return arrays.present[idx(k)] ? { x: arrays.x[idx(k)], y: arrays.y[idx(k)] } : null;
      }
      const xs = [k - 1, k, k + 1, k + 2].map((j) => arrays.x[idx(j)]);
      const ys = [k - 1, k, k + 1, k + 2].map((j) => arrays.y[idx(j)]);
      return { x: catmull(...xs, a), y: catmull(...ys, a) };
    };

    const gapAt = (n, t) => {
      const di = driverIndex.get(n);
      if (di == null) return null;
      const f = (t * 1000) / meta.tickMs / meta.gapEvery;
      const k = Math.max(0, Math.min(meta.gapTicks - 2, Math.floor(f)));
      const g0 = arrays.gap[di * meta.gapTicks + k];
      const g1 = arrays.gap[di * meta.gapTicks + k + 1];
      if (g0 === GAP_NONE) return null;
      if (g0 === GAP_MAX) return Infinity;
      const a = Math.min(1, f - k);
      const v = g1 === GAP_NONE || g1 === GAP_MAX ? g0 : g0 + (g1 - g0) * a;
      return v / 100;
    };

    /** Car altitude above the elevation base at time t, in stored units (1 Hz, linear). */
    const carZ = (n, t) => {
      const di = driverIndex.get(n);
      if (di == null || !arrays.z) return 0;
      const f = (t * 1000) / meta.tickMs / meta.gapEvery;
      const k = Math.max(0, Math.min(meta.gapTicks - 2, Math.floor(f)));
      const a = Math.min(1, Math.max(0, f - k));
      const z0 = arrays.z[di * meta.gapTicks + k];
      const z1 = arrays.z[di * meta.gapTicks + k + 1];
      return ((z0 + (z1 - z0) * a) * meta.zUnitDm) / meta.quant;
    };
    const geo = trackGeometry(manifest);

    return { manifest, meta, info, events, lapTicks, bestLap, carAt, gapAt, carZ, geo };
  }, [manifest, positions]);
}

/** Timing-tower state at time t. */
export function frameAt(model, t) {
  const { manifest, info, events, gapAt } = model;
  const pos = new Map();
  for (const [et, n, p] of events) {
    if (et > t) break;
    pos.set(n, p);
  }

  const lapOf = (n) => {
    const rows = manifest.laps[n] ?? [];
    let cur = null;
    for (const r of rows) {
      if (r[1] <= t) cur = r;
      else break;
    }
    return cur;
  };

  const rows = manifest.drivers.map((d) => {
    const n = d.number;
    const lapRow = lapOf(n);
    const lap = lapRow?.[0] ?? 0;
    const lastDone = (manifest.laps[n] ?? []).filter((r) => r[2] && r[1] + r[2] <= t).at(-1);
    const stint = manifest.stints.find((s) => s.driver === n && s.lapStart <= Math.max(1, lap) && (s.lapEnd ?? 999) >= Math.max(1, lap));
    const retired = manifest.retired[n] != null && t >= manifest.retired[n];
    const finished = manifest.finished[n] != null && t >= manifest.finished[n];
    return {
      n,
      code: d.code,
      name: d.lastName ?? d.name,
      team: d.team,
      colour: d.colour,
      position: pos.get(n) ?? 99,
      lap,
      gap: retired || t < manifest.clock.lightsOut ? null : gapAt(n, t),
      lastLap: lastDone?.[2] ?? null,
      compound: stint?.compound ?? null,
      tyreAge: stint ? (stint.ageAtStart ?? 0) + Math.max(0, lap - stint.lapStart) : null,
      pits: manifest.pits.filter((p) => p.driver === n && p.t + 25 <= t).length,
      retired,
      finished,
    };
  });
  rows.sort((a, b) => (a.retired - b.retired) || a.position - b.position);
  const leader = rows[0];
  const leaderLapS = leader?.lastLap ?? 90;
  rows.forEach((r, i) => {
    const ahead = rows[i - 1];
    r.lapsDown = r.gap != null && Number.isFinite(r.gap) && r.gap >= leaderLapS ? Math.floor(r.gap / leaderLapS) : r.gap === Infinity ? 1 : 0;
    r.interval = i === 0 || r.gap == null || ahead?.gap == null || r.lapsDown ? null : Math.max(0, r.gap - ahead.gap);
  });

  const period = manifest.periods.find((p) => t >= p.start && t <= p.end) ?? null;
  const chequered = leader?.finished;
  const flag = chequered ? "CHEQUERED" : t < manifest.clock.lightsOut ? "FORMATION" : period?.type ?? "GREEN";
  const raceControl = manifest.raceControl.filter((m) => m.t <= t && m.flag !== "BLUE").slice(-8).reverse();
  const weather = lastAtOrBefore(manifest.weather, t);
  const fastest = model.bestLap.filter((l) => l.end <= t).reduce((best, l) => (!best || l.dur < best.dur ? l : best), null);
  return {
    t,
    rows,
    lap: Math.min(leader?.lap ?? 0, manifest.session.totalLaps),
    totalLaps: manifest.session.totalLaps,
    flag,
    raceControl,
    weather,
    fastest,
  };
}

/** Focused-driver telemetry, loaded on demand. */
export function useTelemetry(base, manifest, driver) {
  const [data, setData] = useState(null);
  useEffect(() => {
    setData(null);
    const file = manifest.files.telemetry?.[driver];
    if (!file) return undefined;
    let cancelled = false;
    fetchBinary(`${base}/${file}`).then((d) => !cancelled && setData(d.arrays), () => {});
    return () => {
      cancelled = true;
    };
  }, [base, manifest, driver]);
  return data;
}

export const telemetryAt = (arrays, t) => {
  if (!arrays) return null;
  const ms = t * 1000;
  const ts = arrays.t;
  let lo = 0;
  let hi = ts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ts[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return {
    speed: arrays.speed[lo],
    rpm: arrays.rpm[lo],
    gear: arrays.gear[lo],
    throttle: arrays.throttle[lo],
    brake: arrays.brake[lo],
    drs: arrays.drs[lo] >= 10,
  };
};

export const fmtGap = (r, isLeader) => {
  if (r.retired) return "OUT";
  if (isLeader) return "Leader";
  if (r.gap == null) return "—";
  if (r.lapsDown) return `+${r.lapsDown} L`;
  return `+${r.gap.toFixed(1)}`;
};
export const fmtInterval = (r) => (r.interval == null ? "" : `+${r.interval.toFixed(1)}`);
export const fmtLap = (s) => {
  if (!s) return "—";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
};
export const fmtClock = (s) => {
  const sign = s < 0 ? "−" : "";
  const a = Math.abs(Math.round(s));
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const sec = a % 60;
  return `${sign}${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};
export const COMPOUND = { SOFT: "S", MEDIUM: "M", HARD: "H", INTERMEDIATE: "I", WET: "W" };

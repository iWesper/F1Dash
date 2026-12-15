import { describe, expect, it } from "vitest";
import {
  drsZones,
  buildLapTable,
  clockStops,
  computeGaps,
  driverProgress,
  endTimes,
  findLightsOut,
  findPeriods,
  officialLeader,
  raceClock,
  timeAtProgress,
} from "./derive.js";
import { makeLoop } from "./geometry.js";

const T0 = Date.parse("2024-01-01T12:00:00Z");
const iso = (s) => new Date(T0 + s * 1000).toISOString();
const msg = (s, category, message, flag = null) => ({ date: iso(s), category, message, flag });

describe("findLightsOut", () => {
  it("uses the SESSION STARTED message", () => {
    const rc = [msg(10, "Flag", "GREEN LIGHT - PIT EXIT OPEN", "GREEN"), msg(300, "SessionStatus", "SESSION STARTED")];
    expect(findLightsOut(rc, [])).toBe(T0 + 300e3);
  });

  it("falls back to the earliest lap-1 start", () => {
    const laps = [
      { lap_number: 1, date_start: iso(305) },
      { lap_number: 1, date_start: iso(301) },
      { lap_number: 2, date_start: iso(390) },
    ];
    expect(findLightsOut([], laps)).toBe(T0 + 301e3);
  });
});

describe("buildLapTable", () => {
  it("starts lap 1 at lights out and fills missing starts", () => {
    const laps = [
      { driver_number: 1, lap_number: 1, date_start: null, lap_duration: 100 },
      { driver_number: 1, lap_number: 2, date_start: null, lap_duration: 90 },
      { driver_number: 1, lap_number: 3, date_start: iso(500), lap_duration: 91, is_pit_out_lap: true },
    ];
    const rows = buildLapTable(laps, 300, T0).get(1);
    expect(rows.map((r) => [r.lap, r.start])).toEqual([
      [1, 300],
      [2, 400],
      [3, 500],
    ]);
    expect(rows[2].pitOut).toBe(true);
  });
});

describe("endTimes", () => {
  it("separates finishers, retirements and non-starters", () => {
    const table = new Map([
      [1, [{ lap: 1, start: 300, duration: 90 }, { lap: 2, start: 390, duration: 88 }]],
      [2, [{ lap: 1, start: 300, duration: 95 }]],
      [3, [{ lap: 1, start: 300, duration: null }]],
    ]);
    const results = [
      { driver_number: 1, dnf: false },
      { driver_number: 2, dnf: true },
      { driver_number: 3, dns: true },
    ];
    expect(endTimes(table, results, 90, 300)).toEqual({ finish: { 1: 478 }, retired: { 2: 395, 3: 300 } });
  });
});

describe("findPeriods", () => {
  const leaderLaps = [400, 500, 600, 700].map((s) => T0 + s * 1000);
  const end = T0 + 1000e3;

  it("ends a safety car at the leader's next lap after 'in this lap'", () => {
    const rc = [msg(420, "SafetyCar", "SAFETY CAR DEPLOYED"), msg(530, "SafetyCar", "SAFETY CAR IN THIS LAP")];
    expect(findPeriods(rc, leaderLaps, end, T0)).toEqual([{ type: "SC", start: 420, end: 600 }]);
  });

  it("tells VSC from SC and closes red flags at the restart", () => {
    const rc = [
      msg(410, "SafetyCar", "VIRTUAL SAFETY CAR DEPLOYED"),
      msg(450, "SafetyCar", "VIRTUAL SAFETY CAR ENDING"),
      msg(610, "Flag", "RED FLAG", "RED"),
      msg(900, "SessionStatus", "SESSION STARTED"),
    ];
    expect(findPeriods(rc, leaderLaps, end, T0)).toEqual([
      { type: "VSC", start: 410, end: 450 },
      { type: "RED", start: 610, end: 900 },
    ]);
  });

  it("closes open periods at the end of the session", () => {
    const rc = [msg(950, "SafetyCar", "SAFETY CAR DEPLOYED")];
    expect(findPeriods(rc, leaderLaps, end, T0)).toEqual([{ type: "SC", start: 950, end: 1000 }]);
  });
});

describe("raceClock", () => {
  it("stops during red flags", () => {
    const rt = raceClock(6, 10, [{ type: "RED", start: 15, end: 35 }, { type: "SC", start: 0, end: 50 }]);
    expect([...rt]).toEqual([0, 10, 15, 15, 20, 30]);
  });
});

describe("clockStops", () => {
  it("keeps the clock stopped until the field passes where it parked", () => {
    // Parked at 1.99 laps from t = 3; session restarts at t = 5 (formation lap,
    // progress held); racing resumes past the parked point at t = 9.
    const progress = new Map([
      [1, Float64Array.from([1.5, 1.8, 1.99, 1.99, 1.99, 1.99, 1.99, 1.99, 1.99, 2.01, 2.1])],
      [2, Float64Array.from([1.4, 1.7, 1.98, 1.98, 1.98, 1.98, 1.98, 1.98, 1.98, 1.995, 2.08])],
    ]);
    const periods = [
      { type: "RED", start: 2, end: 5 },
      { type: "SC", start: 0, end: 10 },
    ];
    expect(clockStops(periods, progress, 1)).toEqual([{ type: "RED", start: 2, end: 9 }]);
  });
});

describe("officialLeader", () => {
  it("returns the latest P1 at or before t", () => {
    const at = officialLeader([
      [0, 16, 1],
      [0, 81, 2],
      [50, 81, 1],
      [50, 16, 2],
      [90, 16, 1],
    ]);
    expect(at(-1)).toBeNull();
    expect(at(10)).toBe(16);
    expect(at(50)).toBe(81);
    expect(at(89)).toBe(81);
    expect(at(200)).toBe(16);
  });
});

describe("timeAtProgress", () => {
  const rt = Float64Array.from([0, 1, 2, 3, 4]);
  it("interpolates between ticks and skips leading gaps", () => {
    const series = Float64Array.from([NaN, 0, 0.5, 1, 1.5]);
    expect(timeAtProgress(series, rt, 0.75)).toBeCloseTo(2.5);
    expect(timeAtProgress(series, rt, 0)).toBe(1);
  });
  it("returns NaN when never reached", () => {
    expect(timeAtProgress(Float64Array.from([0, 1]), rt, 2)).toBeNaN();
  });
});

describe("driverProgress", () => {
  // A 1000-unit square loop starting at the timing line (0, 0).
  const loop = makeLoop([
    [0, 0],
    [250, 0],
    [250, 250],
    [0, 250],
  ]);
  const at = (s) => {
    const d = ((s % 1000) + 1000) % 1000;
    if (d < 250) return [d, 0];
    if (d < 500) return [250, d - 250];
    if (d < 750) return [750 - d, 250];
    return [0, 1000 - d];
  };
  const track = (distances) => ({
    x: Float64Array.from(distances.map((s) => at(s)[0])),
    y: Float64Array.from(distances.map((s) => at(s)[1])),
    present: new Uint8Array(distances.length).fill(1),
  });

  it("keeps a car on the grid behind the line at lap 0 and wraps cleanly", () => {
    // Ticks of 10 s; lights out at t = 10; the car starts 20 units behind the
    // line and then covers 100 units per tick (a 100 s lap).
    const laps = [
      { lap: 1, start: 10, duration: 100 },
      { lap: 2, start: 110, duration: 100 },
    ];
    const distances = Array.from({ length: 13 }, (_, k) => (k <= 1 ? -20 : -20 + (k - 1) * 100));
    const p = driverProgress(track(distances), laps, loop, { tickS: 10, lightsOutS: 10, endS: 1000, lapS: 100 });
    expect(p[0]).toBeNaN(); // before lights out
    expect(p[1]).toBeCloseTo(-0.02);
    expect(p[2]).toBeCloseTo(0.08);
    expect(p[11]).toBeCloseTo(0.98); // just before the line, though the lap clock says 1.0
    expect(p[12]).toBeCloseTo(1.08); // just after it, on lap 2
  });

  it("ignores a fix that jumps backwards", () => {
    const laps = [{ lap: 1, start: 0, duration: 100 }];
    const p = driverProgress(track([0, 100, 200, 150, 300]), laps, loop, { tickS: 10, lightsOutS: 0, endS: 1000, lapS: 100 });
    expect(p[3]).toBeCloseTo(0.2);
    expect(p[4]).toBeCloseTo(0.3);
  });

  it("rejects a fix further ahead than the car could drive", () => {
    // The loop is 1000 dm (100 m): at most 0.3 laps per 0.25 s tick.
    const laps = [{ lap: 1, start: 0, duration: 2 }];
    const p = driverProgress(track([0, 100, 200, 800, 300, 400]), laps, loop, {
      tickS: 0.25,
      lightsOutS: 0,
      endS: 100,
      lapS: 2,
    });
    expect(p[3]).toBeCloseTo(0.2); // the 0.6-lap jump is held
    expect(p[4]).toBeCloseTo(0.3);
    expect(p[5]).toBeCloseTo(0.4);
  });

  it("does not jump a lap when a slow lap overruns its estimate", () => {
    // Lap 1 has no duration (red flag); the car is 70% round after 3 laps' time.
    const laps = [{ lap: 1, start: 0, duration: null }];
    const p = driverProgress(track([0, 300, 700]), laps, loop, { tickS: 100, lightsOutS: 0, endS: 1000, lapS: 100 });
    expect(p[2]).toBeCloseTo(0.7);
  });

  it("holds at the lap count after the flag", () => {
    const laps = [{ lap: 1, start: 0, duration: 30 }];
    const p = driverProgress(track([0, 500, 990, 1100, 1200]), laps, loop, {
      tickS: 10,
      lightsOutS: 0,
      endS: 30,
      lapS: 30,
      finalLaps: 1,
    });
    expect(p[2]).toBeCloseTo(0.99);
    expect(p[3]).toBe(1);
    expect(p[4]).toBe(1);
  });
});

describe("computeGaps", () => {
  const tickS = 1;
  const ticks = 21;
  const series = (f) => Float64Array.from({ length: ticks }, (_, k) => f(k));

  it("measures how long ago the leader passed the same point", () => {
    // Leader at 0.1 laps/s, second car 2 s behind, third car a lap down.
    const progress = new Map([
      [1, series((k) => k * 0.1)],
      [2, series((k) => (k >= 2 ? (k - 2) * 0.1 : NaN))],
      [3, series((k) => k * 0.1 - 1)],
    ]);
    const gaps = computeGaps(progress, raceClock(ticks, tickS, []), { tickS, finish: {}, retired: {} });
    expect(gaps.get(1)[10]).toBe(0);
    expect(gaps.get(3)[15]).toBeCloseTo(10);
  });

  it("anchors on the official leader, not a glitching car", () => {
    const progress = new Map([
      [1, series((k) => k * 0.1)],
      [2, series((k) => (k >= 2 ? (k - 2) * 0.1 : NaN))],
      [9, series((k) => (k < 8 ? k * 0.05 : 5))], // bogus jump ahead
    ]);
    const gaps = computeGaps(progress, raceClock(ticks, tickS, []), {
      tickS,
      finish: {},
      retired: {},
      leaderAt: () => 1,
    });
    expect(gaps.get(1)[10]).toBe(0);
    expect(gaps.get(2)[10]).toBeCloseTo(2); // not measured against car 9
    expect(gaps.get(9)[10]).toBe(0); // "ahead" of the leader: level
  });

  it("freezes finishers, drops retirements and locks the leader after the flag", () => {
    const progress = new Map([
      [1, series((k) => Math.min(k * 0.1, 1))], // finishes at t = 10
      [2, series((k) => Math.min(Math.max(0, (k - 3) * 0.1), 1))], // finishes at t = 13
      [3, series((k) => k * 0.05)], // retires at t = 6
    ]);
    const gaps = computeGaps(progress, raceClock(ticks, tickS, []), {
      tickS,
      finish: { 1: 10, 2: 13 },
      retired: { 3: 6 },
    });
    expect(gaps.get(2)[13]).toBeCloseTo(3);
    expect(gaps.get(2)[20]).toBeCloseTo(3);
    expect(gaps.get(1)[20]).toBe(0);
    expect(gaps.get(3)[5]).toBeGreaterThan(0);
    expect(gaps.get(3)[7]).toBeNaN();
  });

  it("uses official gaps and the official winner at the flag", () => {
    // Car 2 is a hair ahead on position data but car 1 won on timing.
    const progress = new Map([
      [1, series((k) => Math.min(k * 0.1, 1))],
      [2, series((k) => Math.min(k * 0.1 + 0.001, 1))],
      [3, series((k) => Math.max(0, k - 2) * 0.1)],
    ]);
    const gaps = computeGaps(progress, raceClock(ticks, tickS, []), {
      tickS,
      finish: { 1: 10, 2: 10.2 },
      retired: {},
      winner: 1,
      finalGaps: { 1: 0, 2: 0.2 },
    });
    expect(gaps.get(1)[15]).toBe(0);
    expect(gaps.get(2)[15]).toBe(0.2);
    expect(gaps.get(3)[11]).toBeCloseTo(2); // measured against the winner
  });

  it("does not count red-flag time in the gap", () => {
    // Red flag from t = 5 to t = 15: nobody moves, then racing resumes.
    const move = (k) => (k < 5 ? k : k < 15 ? 5 : k - 10);
    const progress = new Map([
      [1, series((k) => move(k) * 0.1)],
      [2, series((k) => Math.max(0, move(k) - 1) * 0.1)],
    ]);
    const periods = [{ type: "RED", start: 5, end: 15 }];
    const gaps = computeGaps(progress, raceClock(ticks, tickS, periods), { tickS, finish: {}, retired: {} });
    expect(gaps.get(2)[4]).toBeCloseTo(1);
    expect(gaps.get(2)[10]).toBeCloseTo(1); // held while stopped
    expect(gaps.get(2)[14]).toBeCloseTo(1);
    expect(gaps.get(2)[18]).toBeCloseTo(1);
  });
});

describe("drsZones", () => {
  const lap = (openAt) => Array.from({ length: 100 }, (_, i) => ({ total: 50, open: openAt(i) ? 25 : 0 }));

  it("finds stretches where the flap is open and merges short lifts", () => {
    const bins = lap((i) => (i >= 10 && i < 30 && i !== 20) || (i >= 60 && i < 75));
    expect(drsZones(bins)).toEqual([
      [10, 29],
      [60, 74],
    ]);
  });

  it("keeps a zone that crosses the line in one piece", () => {
    expect(drsZones(lap((i) => i >= 92 || i < 6))).toEqual([[92, 5]]);
  });

  it("ignores stray openings and sessions without DRS", () => {
    expect(drsZones(lap((i) => i === 40 || i === 41))).toEqual([]);
    expect(drsZones(lap(() => false))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { createClock } from "./clock.js";
import { GAP_MAX, GAP_NONE } from "./format.js";
import {
  bestTimeline,
  catmullRom,
  classifyOvertakes,
  trapEntries,
  rainPeriods,
  timelineNote,
  stintsUpTo,
  createModel,
  fmtClock,
  fmtGap,
  frameAt,
  lastIndexAtOrBefore,
  raceControlAt,
  sectorEntries,
  telemetryAt,
} from "./model.js";
import { exaggerationFor, fitView, makeView, nearestVertex, project, sectorBoundaries, trackGeometry } from "./track.js";

// Two cars on a 4 Hz clock for 20 s; gaps and altitude at 1 Hz.
const TICKS = 80;
const GAP_EVERY = 4;
const GAP_TICKS = TICKS / GAP_EVERY;

const makeSession = () => {
  const x = new Int16Array(2 * TICKS);
  const y = new Int16Array(2 * TICKS);
  const present = new Uint8Array(2 * TICKS).fill(1);
  const gap = new Uint16Array(2 * GAP_TICKS).fill(GAP_NONE);
  const z = new Int16Array(2 * GAP_TICKS);
  for (let k = 0; k < TICKS; k++) {
    x[k] = k * 10; // car 1 moves 10 units per tick along x
    x[TICKS + k] = k * 10 - 30;
  }
  for (let k = 0; k < GAP_TICKS; k++) {
    gap[k] = 0;
    gap[GAP_TICKS + k] = k < 4 ? GAP_NONE : 150 + k * 10; // centiseconds
    z[k] = k * 5;
  }
  gap[GAP_TICKS + GAP_TICKS - 1] = GAP_MAX;
  present[TICKS + 40] = 0; // car 2 drops out for one tick

  const manifest = {
    session: { totalLaps: 3 },
    clock: { lightsOut: 1, end: 19.75, tickMs: 250 },
    track: { quant: 5, outline: [], pitLane: null, elevation: null },
    drivers: [
      { number: 1, code: "AAA", lastName: "Alpha", team: "One", colour: "#111111" },
      { number: 2, code: "BBB", lastName: "Bravo", team: "Two", colour: "#222222" },
    ],
    laps: {
      1: [
        [1, 1, 6, 0],
        [2, 7, 6, 0],
        [3, 13, 6, 0],
      ],
      2: [
        [1, 1.5, 6.5, 0],
        [2, 8, 7, 1],
      ],
    },
    positions: [
      [0, 2, 1],
      [0, 1, 2],
      [3, 1, 1],
      [3, 2, 2],
    ],
    periods: [{ type: "SC", start: 10, end: 12 }],
    stints: [
      { driver: 1, compound: "MEDIUM", lapStart: 1, lapEnd: 3, ageAtStart: 2 },
      { driver: 2, compound: "SOFT", lapStart: 1, lapEnd: 1, ageAtStart: 0 },
      { driver: 2, compound: "HARD", lapStart: 2, lapEnd: 3, ageAtStart: 0 },
    ],
    pits: [{ driver: 2, lap: 1, t: 6, laneS: 4 }],
    raceControl: [
      { t: 2, message: "GREEN", flag: "GREEN" },
      { t: 3, message: "BLUE FLAG FOR CAR 2", flag: "BLUE" },
      { t: 10, message: "SAFETY CAR DEPLOYED", flag: null },
    ],
    weather: [
      { t: 0, air: 20 },
      { t: 10, air: 21 },
    ],
    retired: { 2: 18 },
    finished: { 1: 19 },
  };
  const positions = {
    meta: { ticks: TICKS, tickMs: 250, drivers: [1, 2], quant: 5, gapUnitMs: 10, gapEvery: GAP_EVERY, gapTicks: GAP_TICKS, zUnitDm: 2 },
    arrays: { x, y, present, gap, z },
  };
  return { manifest, positions };
};

describe("helpers", () => {
  it("catmullRom passes through its control points", () => {
    expect(catmullRom(0, 10, 20, 30, 0)).toBe(10);
    expect(catmullRom(0, 10, 20, 30, 1)).toBe(20);
    expect(catmullRom(0, 10, 20, 30, 0.5)).toBe(15);
  });

  it("lastIndexAtOrBefore finds the last row not after t", () => {
    const rows = [{ t: 1 }, { t: 2 }, { t: 2 }, { t: 5 }];
    expect(lastIndexAtOrBefore(rows, 0)).toBe(-1);
    expect(lastIndexAtOrBefore(rows, 2)).toBe(2);
    expect(lastIndexAtOrBefore(rows, 9)).toBe(3);
  });

  it("formats the race clock around lights out", () => {
    expect(fmtClock(-200)).toBe("−3:20");
    expect(fmtClock(75)).toBe("1:15");
    expect(fmtClock(3735)).toBe("1:02:15");
  });
});

describe("createModel", () => {
  const { manifest, positions } = makeSession();
  const model = createModel(manifest, positions);

  it("hits the stored samples exactly on ticks and interpolates between", () => {
    expect(model.carAt(1, 2)).toEqual({ x: 80, y: 0 });
    expect(model.carAt(1, 2.125).x).toBeCloseTo(85, 6);
  });

  it("holds the last fix before a dropout and returns null inside it", () => {
    // Tick 39 is present but 40 is not: hold tick 39 rather than interpolate.
    expect(model.carAt(2, 39.5 * 0.25)).toEqual({ x: 360, y: 0 });
    expect(model.carAt(2, 10)).toBeNull();
    expect(model.carAt(99, 1)).toBeNull();
  });

  it("decodes gaps: unknown, interpolated, lapped", () => {
    expect(model.gapAt(2, 1)).toBeNull();
    expect(model.gapAt(2, 5)).toBeCloseTo(2.0, 6); // k=5 → 150 + 50 cs
    expect(model.gapAt(2, 5.5)).toBeCloseTo(2.05, 6);
    expect(model.gapAt(2, 19.5)).toBe(Infinity);
  });

  it("converts altitude to stored units", () => {
    // z = 5 steps of 0.2 m per second = 1 m/s = 10 dm/s; quant 5 → 2 units/s.
    expect(model.carZ(1, 3)).toBeCloseTo(6, 6);
    expect(model.carZ(1, 3.5)).toBeCloseTo(7, 6);
  });

  it("knows the leader's lap and steps between laps", () => {
    expect(model.lapAt(0.5)).toBe(0);
    expect(model.lapAt(7.2)).toBe(2);
    expect(model.lapStep(7.2, 1)).toBe(13);
    expect(model.lapStep(7.2, -1)).toBe(1); // within a second of lap 2's start
    expect(model.lapStep(9, -1)).toBe(7);
  });
});

describe("frameAt", () => {
  const { manifest, positions } = makeSession();
  const model = createModel(manifest, positions);

  it("orders by the official position at t", () => {
    expect(frameAt(model, 1).rows.map((r) => r.code)).toEqual(["BBB", "AAA"]);
    expect(frameAt(model, 5).rows.map((r) => r.code)).toEqual(["AAA", "BBB"]);
  });

  it("derives flags from lights out, periods and the leader's finish", () => {
    expect(frameAt(model, 0.5).flag).toBe("FORMATION");
    expect(frameAt(model, 5).flag).toBe("GREEN");
    expect(frameAt(model, 11).flag).toBe("SC");
    expect(frameAt(model, 19.5).flag).toBe("CHEQUERED");
  });

  it("fills tyres, pits, gaps and intervals", () => {
    const f = frameAt(model, 9);
    const [a, b] = f.rows;
    expect(a.tyreAge).toBe(3); // MEDIUM from age 2, now on lap 2
    expect(b.compound).toBe("HARD");
    expect(b.pits).toBe(1);
    expect(b.inPit).toBe(true); // in the lane from 6 s for 4 s
    expect(frameAt(model, 11).rows[1].inPit).toBe(false);
    expect(fmtGap(a)).toBe("Leader");
    expect(b.interval).toBeCloseTo(b.gap, 6);
    expect(f.lap).toBe(2);
  });

  it("counts places gained since lights out", () => {
    expect(model.startPos.get(2)).toBe(1);
    expect(frameAt(model, 0.5).rows[0].gained).toBe(null); // before the start
    const f = frameAt(model, 5);
    expect(f.rows.find((r) => r.code === "AAA").gained).toBe(1);
    expect(f.rows.find((r) => r.code === "BBB").gained).toBe(-1);
  });

  it("moves retired cars to the bottom without a rank", () => {
    const f = frameAt(model, 18.5);
    expect(f.rows.at(-1).code).toBe("BBB");
    expect(f.rows.at(-1).rank).toBeNull();
    expect(fmtGap(f.rows.at(-1))).toBe("OUT");
  });

  it("flags cars that never started (retired at lights out) as DNS, not OUT", () => {
    // Car 1 is stamped as retiring exactly at lights out; car 2 retires later, on lap 1 proper.
    const dnsManifest = { ...manifest, retired: { 1: 1, 2: 18 } };
    const dnsModel = createModel(dnsManifest, positions);
    const f = frameAt(dnsModel, 18.5);
    const dnsRow = f.rows.find((r) => r.code === "AAA");
    const outRow = f.rows.find((r) => r.code === "BBB");
    expect(dnsRow.retired).toBe(true);
    expect(dnsRow.dns).toBe(true);
    expect(outRow.retired).toBe(true);
    expect(outRow.dns).toBe(false);
    expect(fmtGap(dnsRow)).toBe("DNS");
    expect(fmtGap(outRow)).toBe("OUT");
  });

  it("tracks the fastest completed lap so far", () => {
    expect(frameAt(model, 6.5).fastest).toBeNull();
    expect(frameAt(model, 14).fastest).toMatchObject({ n: 1, lap: 2, dur: 6 });
  });

  it("lists race control newest first without blue flags", () => {
    expect(raceControlAt(manifest, 11).map((m) => m.t)).toEqual([10, 2]);
  });
});

describe("track geometry and camera", () => {
  const manifest = {
    track: {
      quant: 5,
      outline: [
        [0, 0],
        [100, 0],
        [100, 50],
        [0, 50],
      ],
      pitLane: [
        [10, -10],
        [90, -10],
      ],
      elevation: { base: 1000, outline: [0, 0, 100, 100], pitLane: [0, 0] },
    },
  };
  const geo = trackGeometry(manifest);

  it("measures the loop, its relief and altitude range", () => {
    expect(geo.length).toBe(300);
    expect(geo.relief).toBe(20); // 100 dm / quant 5
    expect(geo.reliefM).toBe(10);
    expect(geo.hasElevation).toBe(true);
  });

  it("keeps exaggeration within ×2–8 and 0 when flat", () => {
    expect(exaggerationFor(0, 1000)).toBe(0);
    expect(exaggerationFor(1, 1000)).toBe(8);
    expect(exaggerationFor(1000, 1000)).toBe(2);
  });

  it("projects north up in 2D and rotates with yaw", () => {
    const v = makeView({ width: 200, height: 200, scale: 1 });
    expect(project(v, 10, 20)).toEqual([110, 80, 0]);
    const turned = makeView({ width: 200, height: 200, scale: 1, yaw: Math.PI / 2 });
    const [sx, sy] = project(turned, 10, 0);
    expect(sx).toBeCloseTo(100, 6);
    expect(sy).toBeCloseTo(90, 6); // east now points up
  });

  it("orders depth far to near and lifts higher points on screen in 3D", () => {
    const v = makeView({ width: 0, height: 0, scale: 1, pitch: 0.9, exaggeration: 4 });
    expect(project(v, 0, 100)[2]).toBeGreaterThan(project(v, 0, -100)[2]);
    expect(project(v, 0, 0, 10)[1]).toBeLessThan(project(v, 0, 0, 0)[1]);
  });

  it("fits the track inside the viewport", () => {
    for (const opts of [{}, { pitch: 0.96, yaw: 0.7, exaggeration: 4, walls: true }]) {
      const v = fitView(geo, { width: 400, height: 300, pad: 20, top: 40, ...opts });
      for (const [i, [x, y]] of geo.outline.entries()) {
        const [sx, sy] = project(v, x, y, geo.oz[i]);
        expect(sx).toBeGreaterThanOrEqual(19.99);
        expect(sx).toBeLessThanOrEqual(380.01);
        expect(sy).toBeGreaterThanOrEqual(59.99);
        expect(sy).toBeLessThanOrEqual(280.01);
      }
    }
  });

  it("keeps a strip clear at the bottom instead", () => {
    const v = fitView(geo, { width: 400, height: 300, pad: 20, bottom: 50 });
    for (const [i, [x, y]] of geo.outline.entries()) {
      const sy = project(v, x, y, geo.oz[i])[1];
      expect(sy).toBeGreaterThanOrEqual(19.99);
      expect(sy).toBeLessThanOrEqual(230.01);
    }
  });

  it("finds the nearest outline vertex with and without a hint", () => {
    expect(nearestVertex(geo, 98, 48).i).toBe(2);
    expect(nearestVertex(geo, 2, 49, 2).i).toBe(3);
  });
});

describe("sector and lap colours", () => {
  it("marks overall bests purple and personal bests green, as of when they were set", () => {
    const out = bestTimeline([
      { t: 1, n: 1, key: 0, time: 30 },
      { t: 2, n: 2, key: 0, time: 31 },
      { t: 3, n: 2, key: 0, time: 30.5 }, // own best, not the session's
      { t: 4, n: 1, key: 0, time: 30.2 }, // slower than own best
      { t: 5, n: 2, key: 0, time: 29.9 },
      { t: 6, n: 1, key: 1, time: 40 }, // another sector is compared separately
    ]);
    expect(out.map((e) => e.status)).toEqual(["purple", "green", "green", null, "purple", "purple"]);
  });

  it("places sector results at the end of each sector and stops at a missing one", () => {
    const entries = sectorEntries({
      7: [
        [3, 100, 90, 0, 30, null, 25],
        [4, 190, 88, 0, 29, 34, 25],
      ],
    });
    expect(entries.map((e) => [e.t, e.lap, e.key])).toEqual([
      [130, 3, 0],
      [219, 4, 0],
      [253, 4, 1],
      [278, 4, 2],
    ]);
  });

  it("gives each row its latest sectors and last-lap status", () => {
    const manifest = {
      ...makeSession().manifest,
      laps: {
        1: [
          [1, 1, 6, 0, 2, 2, 2],
          [2, 7, 5, 0, 1.5, 2, 1.5],
        ],
        2: [[1, 1.5, 6.5, 0, 2.5, 2, 2]],
      },
    };
    const model = createModel(manifest, makeSession().positions);
    const a = frameAt(model, 9).rows.find((r) => r.n === 1);
    expect(a.sectors.map((x) => [x.lap, x.status])).toEqual([
      [2, "purple"],
      [1, "purple"], // still the previous lap's S2: the new one isn't done
      [1, "purple"],
    ]);
    expect(frameAt(model, 12.5).rows.find((r) => r.n === 1).lastLapStatus).toBe("purple");
    expect(frameAt(model, 8.5).rows.find((r) => r.n === 2).lastLapStatus).toBe("green"); // own best, slower than car 1's
  });
});

describe("telemetryAt", () => {
  const arrays = {
    t: new Uint32Array([0, 250, 500]),
    speed: new Uint16Array([100, 200, 300]),
    rpm: new Uint16Array([10000, 11000, 12000]),
    gear: new Uint8Array([3, 4, 5]),
    throttle: new Uint8Array([0, 50, 100]),
    brake: new Uint8Array([100, 0, 0]),
    drs: new Uint8Array([0, 8, 12]),
  };

  it("returns the sample at or before t", () => {
    expect(telemetryAt(null, 1)).toBe(null);
    expect(telemetryAt(arrays, 0.3)).toMatchObject({ speed: 200, gear: 4, drs: false, drsEligible: true });
    expect(telemetryAt(arrays, 9)).toMatchObject({ speed: 300, drs: true });
  });
});

describe("createClock", () => {
  it("advances by speed, stops at the end and restarts from rewindTo", () => {
    const c = createClock({ start: 5, end: 10, speed: 2, rewindTo: 3 });
    expect(c.advance(1)).toBe(false); // paused
    c.play();
    expect(c.advance(1)).toBe(true);
    expect(c.time).toBe(7);
    expect(c.advance(5)).toBe(false);
    expect(c.time).toBe(10);
    expect(c.playing).toBe(false);
    c.play();
    expect(c.time).toBe(3);
  });

  it("clamps seeks and notifies subscribers", () => {
    const c = createClock({ end: 10 });
    let calls = 0;
    const off = c.subscribe(() => calls++);
    c.seek(-5);
    expect(c.time).toBe(0);
    c.seek(50);
    expect(c.time).toBe(10);
    c.setSpeed(32);
    off();
    c.toggle();
    expect(calls).toBe(3);
    expect(c.speed).toBe(32);
  });
});

describe("sectorBoundaries", () => {
  it("takes the median outline point where sector times stopped, skipping cars off the line", () => {
    const geo = trackGeometry({ track: { outline: Array.from({ length: 20 }, (_, i) => [i * 100, 0]), quant: 1 } });
    const laps = {};
    for (let n = 1; n <= 7; n++) laps[n] = [[1, 0, 90, 0, 5 + (n % 3), 10, 30]]; // S1 ends at t 5–7, S2 at 15–17
    laps[8] = [[1, 0, 90, 0, 6, null, null]]; // S2 missing
    const carAt = (n, t) => (n === 8 ? { x: 600, y: 5000 } : { x: t * 100, y: 0 }); // car 8 is far off the line
    expect(sectorBoundaries(geo, laps, carAt)).toEqual([6, 16]);
  });
});

describe("classifyOvertakes", () => {
  // Cars run along x at 50 units/s, except car 9 which crawls (pit lane, damage).
  const carAt = (n, t) => ({ x: t * (n === 9 ? 10 : 50), y: 0 });
  const base = { periods: [{ type: "SC", start: 100, end: 200 }], pits: [{ driver: 7, t: 290 }], retired: { 8: 410 } };
  const pass = (t, driver, passed) => ({ t, driver, passed, position: 3 });

  it("keeps green-flag passes between cars at racing speed", () => {
    expect(classifyOvertakes({ ...base, overtakes: [pass(50, 1, 2)] }, carAt)).toHaveLength(1);
  });

  it("drops swaps under neutralisation, around pit stops, before a retirement or past a slow car", () => {
    const overtakes = [pass(150, 1, 2), pass(300, 1, 7), pass(350, 7, 1), pass(400, 1, 8), pass(500, 1, 9)];
    expect(classifyOvertakes({ ...base, overtakes }, carAt)).toEqual([]);
  });

  it("copes with sessions baked before overtakes existed", () => {
    expect(classifyOvertakes(base, carAt)).toEqual([]);
  });
});

describe("stintsUpTo", () => {
  const stints = [
    { compound: "HARD", lapStart: 19, lapEnd: 44, ageAtStart: 3 },
    { compound: "MEDIUM", lapStart: 1, lapEnd: 18, ageAtStart: 0 },
  ];

  it("cuts the current stint at the lap reached and hides stints still to come", () => {
    expect(stintsUpTo(stints, 10)).toEqual([{ compound: "MEDIUM", from: 0, to: 10, used: false, current: true }]);
  });

  it("orders stints and marks used sets", () => {
    expect(stintsUpTo(stints, 25)).toEqual([
      { compound: "MEDIUM", from: 0, to: 18, used: false, current: false },
      { compound: "HARD", from: 18, to: 25, used: true, current: true },
    ]);
  });
});

describe("rainPeriods", () => {
  const w = (t, rain) => ({ t, rain });

  it("covers each wet sample out to half the gap on either side and merges neighbours", () => {
    const weather = [w(0, 0), w(60, 1), w(120, 1), w(180, 0), w(240, 1), w(300, 0)];
    expect(rainPeriods(weather, 1000)).toEqual([
      { start: 30, end: 150 },
      { start: 210, end: 270 },
    ]);
  });

  it("clamps to the session clock", () => {
    expect(rainPeriods([w(0, 1), w(60, 1)], 70)).toEqual([{ start: 0, end: 70 }]);
  });
});

describe("speed traps", () => {
  it("rates the highest trap speed purple and a driver's own best green, as of each lap's end", () => {
    const laps = {
      1: [
        [1, 0, 90, 0, 30, 30, 30, 310],
        [2, 90, 88, 0, 29, 30, 29, 305],
      ],
      2: [[1, 1, 91, 0, 30, 31, 30, 312]],
    };
    const out = bestTimeline(trapEntries(laps));
    expect(out.map((e) => [e.n, e.speed, e.status])).toEqual([
      [1, 310, "purple"],
      [2, 312, "purple"],
      [1, 305, null],
    ]);
  });

  it("skips laps without a reading (sessions baked before traps were stored)", () => {
    expect(trapEntries({ 1: [[1, 0, 90, 0, 30, 30, 30]] })).toEqual([]);
  });
});

describe("timelineNote", () => {
  const model = {
    start: 100,
    lapAt: (t) => (t < 100 ? 0 : 1 + Math.floor((t - 100) / 90)),
    manifest: { periods: [{ type: "SC", start: 400, end: 600 }] },
    rain: [{ start: 500, end: 900 }],
    pitsBy: new Map([[1, [{ t: 450 }, { t: 1500 }]]]),
    passesMade: new Map([[1, [{ t: 300 }]]]),
    passesLost: new Map(),
  };

  it("names the lap, neutralisation and rain at a moment", () => {
    expect(timelineNote(model, 550, { focus: 1, now: 2000 })).toEqual({ lap: 6, before: false, period: "SC", rain: true, marks: [] });
    expect(timelineNote(model, 50, { focus: 1, now: 2000 })).toMatchObject({ lap: 0, before: true, period: null, rain: false });
  });

  it("lists the focused driver's marks near the pointer", () => {
    expect(timelineNote(model, 455, { focus: 1, now: 2000, near: 10 }).marks).toEqual(["pit"]);
    expect(timelineNote(model, 305, { focus: 1, now: 2000, near: 10 }).marks).toEqual(["made"]);
    expect(timelineNote(model, 305, { focus: 2, now: 2000, near: 10 }).marks).toEqual([]);
  });

  it("leaves out marks playback hasn't reached", () => {
    expect(timelineNote(model, 1500, { focus: 1, now: 1000, near: 10 }).marks).toEqual([]);
  });
});

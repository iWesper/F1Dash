import { describe, expect, it } from "vitest";
import {
  despike,
  elevationAlong,
  fitShape,
  makeLoop,
  project,
  resample,
  resampleClosed,
  smoothSeries,
  transformPoint,
} from "./geometry.js";

// An asymmetric closed curve, so rotation and mirroring are unambiguous.
const shape = (n = 300) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const r = 1000 + 300 * Math.cos(2 * a) + 150 * Math.sin(3 * a) + 80 * Math.cos(5 * a + 1);
    return [r * Math.cos(a) + 40, r * Math.sin(a) * 0.6 - 25];
  });

const square = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
];

describe("resample", () => {
  it("interpolates between samples onto the tick grid", () => {
    const r = resample([0, 1, 2], [0, 10, 30], [0, 0, 0], 9, 0.25);
    expect([...r.x]).toEqual([0, 2.5, 5, 7.5, 10, 15, 20, 25, 30]);
    expect([...r.present]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("holds nearby samples across a gap and drops far ones", () => {
    // 10 s gap: ticks within 1 s of a sample hold it, the middle is absent.
    const r = resample([0, 10], [5, 50], [0, 0], 41, 0.25);
    expect(r.present[0]).toBe(1);
    expect(r.present[4]).toBe(1);
    expect(r.x[4]).toBe(5);
    expect(r.present[5]).toBe(0);
    expect(r.present[20]).toBe(0);
    expect(r.present[36]).toBe(1);
    expect(r.x[40]).toBe(50);
  });

  it("marks ticks before the first sample absent", () => {
    const r = resample([5], [1], [1], 4, 1);
    expect([...r.present]).toEqual([0, 0, 0, 0]);
  });
});

describe("projection", () => {
  const loop = makeLoop(square);

  it("measures distance along a closed loop", () => {
    expect(loop.length).toBe(400);
    expect(project(loop, 50, -3).s).toBeCloseTo(50);
    expect(project(loop, 103, 50).s).toBeCloseTo(150);
    expect(project(loop, -2, 30).s).toBeCloseTo(370);
    expect(project(loop, -2, 30).dist).toBeCloseTo(2);
  });

  it("falls back to a full search when the hinted window is far off", () => {
    const p = project(loop, 50, 104, 0, { back: 0, ahead: 0, maxDist: 10 });
    expect(p.s).toBeCloseTo(250);
  });
});

describe("resampleClosed", () => {
  it("spaces points evenly by arc length", () => {
    const pts = resampleClosed(square, 8);
    expect(pts).toEqual([
      [0, 0],
      [50, 0],
      [100, 0],
      [100, 50],
      [100, 100],
      [50, 100],
      [0, 100],
      [0, 50],
    ]);
  });
});

describe("fitShape", () => {
  const src = shape();
  const apply = (pts, { theta, mirror, scale, dx, dy }) =>
    pts.map(([x, y]) => {
      const my = mirror ? -y : y;
      return [
        (x * Math.cos(theta) - my * Math.sin(theta)) * scale + dx,
        (x * Math.sin(theta) + my * Math.cos(theta)) * scale + dy,
      ];
    });

  for (const mirror of [false, true]) {
    it(`recovers rotation, scale${mirror ? " and mirroring" : ""}`, () => {
      const truth = { theta: 0.65, mirror, scale: 0.1, dx: 500, dy: -300 };
      // Different start point, opposite direction, different sampling.
      const dst = apply(src, truth).reverse();
      const shifted = [...dst.slice(77), ...dst.slice(0, 77)].filter((_, i) => i % 2 === 0);

      const fit = fitShape(src, shifted);
      expect(fit.mirror).toBe(mirror);
      expect(fit.scale).toBeCloseTo(0.1, 2);
      expect(fit.rms).toBeLessThan(0.02);

      // Mapped source points land on the destination shape.
      const dstCentre = resampleClosed(shifted, 256).reduce((acc, [x, y]) => [acc[0] + x / 256, acc[1] + y / 256], [0, 0]);
      const target = apply(src, truth);
      for (const i of [0, 50, 120, 250]) {
        const [x, y] = transformPoint(fit, ...src[i]);
        expect(x * fit.scale + dstCentre[0]).toBeCloseTo(target[i][0], -1);
        expect(y * fit.scale + dstCentre[1]).toBeCloseTo(target[i][1], -1);
      }
    });
  }
});

describe("despike", () => {
  it("drops zero dropouts and single-sample spikes but keeps a steady climb", () => {
    const climb = Array.from({ length: 40 }, (_, i) => 6000 + i * 3);
    climb[10] = 0; // dropout
    climb[20] = 6200; // spike
    climb[30] = 0;
    climb[31] = 0; // short run of zeros
    const out = despike(climb);
    expect(Number.isNaN(out[10])).toBe(true);
    expect(Number.isNaN(out[20])).toBe(true);
    expect(Number.isNaN(out[30])).toBe(true);
    expect(Number.isNaN(out[31])).toBe(true);
    const kept = [...out].filter(Number.isFinite);
    expect(kept.length).toBe(36);
    expect(out[25]).toBe(6075);
  });

  it("keeps a track that sits near zero altitude", () => {
    const flat = Array.from({ length: 30 }, (_, i) => -5 + (i % 3));
    expect([...despike(flat)].every(Number.isFinite)).toBe(true);
  });
});

describe("elevationAlong", () => {
  // A circle of radius 1000 whose height rises and falls once per lap.
  const N = 400;
  const circle = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2;
    return [1000 * Math.cos(a), 1000 * Math.sin(a)];
  });
  const loop = makeLoop(circle);
  const height = (a) => 500 + 200 * Math.sin(a);

  const lapSamples = (laps, noise, offset = 0) => {
    const xs = [];
    const ys = [];
    const zs = [];
    for (let k = 0; k < laps * 300; k++) {
      const a = ((k / 300) * Math.PI * 2 + offset) % (Math.PI * 2);
      xs.push(1003 * Math.cos(a));
      ys.push(1003 * Math.sin(a));
      zs.push(height(a) + (k % 2 ? noise : -noise));
    }
    return { xs, ys, zs };
  };

  it("recovers the height profile from noisy laps", () => {
    const elev = elevationAlong(loop, [lapSamples(3, 15), lapSamples(2, 15, 1)]);
    for (const a of [0, 1, 2, 3, 4, 5, 6]) {
      const s = (a / (Math.PI * 2)) * loop.length;
      expect(Math.abs(elev.at(s) - height(a))).toBeLessThan(12);
    }
  });

  it("wraps across the start line without a step", () => {
    const elev = elevationAlong(loop, [lapSamples(2, 0)]);
    expect(Math.abs(elev.at(loop.length - 1) - elev.at(1))).toBeLessThan(2);
  });

  it("ignores samples far from the line and fills bins nobody reached", () => {
    const half = lapSamples(1, 0);
    // Keep only the first half lap, plus junk from a car parked far away.
    const n = half.xs.length / 2;
    const partial = { xs: half.xs.slice(0, n), ys: half.ys.slice(0, n), zs: half.zs.slice(0, n) };
    const parked = { xs: [5000, 5000], ys: [5000, 5000], zs: [0, 0] };
    const elev = elevationAlong(loop, [partial, parked]);
    expect(elev.bins.every(Number.isFinite)).toBe(true);
    expect(Math.min(...elev.bins)).toBeGreaterThan(250);
  });

  it("returns null without any usable sample", () => {
    expect(elevationAlong(loop, [{ xs: [0], ys: [0], zs: [NaN] }])).toBeNull();
  });
});

describe("smoothSeries", () => {
  it("averages neighbours, skips NaN and fills gaps", () => {
    const out = smoothSeries([10, NaN, 30, NaN, NaN, NaN, NaN, NaN, NaN, NaN, 50], 1);
    expect(out[0]).toBe(10);
    expect(out[1]).toBe(20);
    expect([...out].every(Number.isFinite)).toBe(true);
  });
});

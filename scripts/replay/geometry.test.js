import { describe, expect, it } from "vitest";
import { fitShape, makeLoop, project, resample, resampleClosed, transformPoint } from "./geometry.js";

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

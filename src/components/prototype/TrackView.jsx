// PROTOTYPE — throwaway. Track rendering for the replay prototype: a flat
// north-up map or an orbitable 3D view with exaggerated elevation, plus an
// elevation profile strip. Canvas 2D only; the real engine replaces it.

import { useEffect, useRef } from "react";

const cssVar = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const PITCH_3D = 0.96; // ~55° from straight down
const PITCH_RANGE = [0.35, 1.25];
const CHUNK = 6;
const TOOLS_H = 40; // px reserved above the track for overlaid controls // outline segments drawn as one depth-sorted piece

/** Static track geometry in stored units (quant), shared by every frame. */
export function trackGeometry(manifest) {
  const { outline, pitLane, elevation, quant } = manifest.track;
  const zq = (arr) => (arr ? arr.map((z) => z / quant) : null);
  const oz = zq(elevation?.outline) ?? outline.map(() => 0);
  const pz = zq(elevation?.pitLane) ?? (pitLane ?? []).map(() => 0);
  const all = [...outline, ...(pitLane ?? [])];
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const radius = Math.max(...all.map(([x, y]) => Math.hypot(x - cx, y - cy)));
  const relief = Math.max(...oz, ...pz);
  // Exaggerate so relief reads at ~6% of the track's size, within ×2–8.
  // Flat venues stay visibly flat; the factor is always shown on screen.
  const exaggeration = relief > 0 ? Math.round(clamp((0.06 * 2 * radius) / relief, 2, 8)) : 0;

  const cum = [0];
  for (let i = 1; i <= outline.length; i++) {
    const [ax, ay] = outline[i - 1];
    const [bx, by] = outline[i % outline.length];
    cum.push(cum[i - 1] + Math.hypot(bx - ax, by - ay));
  }
  return {
    outline,
    pitLane: pitLane ?? [],
    oz,
    pz,
    box,
    cx,
    cy,
    radius,
    relief,
    exaggeration,
    hasElevation: Boolean(elevation) && relief > 0,
    cum,
    length: cum[outline.length],
    baseM: elevation ? elevation.base / 10 : null,
    quant,
  };
}

/** Nearest outline vertex to (x, y), searching near `hint` first. */
export function nearestVertex(geo, x, y, hint = -1) {
  const n = geo.outline.length;
  let best = -1;
  let bestD = Infinity;
  const test = (i) => {
    const [px, py] = geo.outline[((i % n) + n) % n];
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = ((i % n) + n) % n;
    }
  };
  if (hint >= 0) for (let i = hint - 4; i <= hint + 16; i++) test(i);
  if (best < 0 || Math.sqrt(bestD) * geo.quant > 300) for (let i = 0; i < n; i++) test(i);
  return { i: best, dist: Math.sqrt(bestD) };
}

/**
 * Canvas track map. Flat mode is the north-up map; 3D mode tilts it, raises
 * every point by its (exaggerated) altitude and hangs walls down to the
 * ground so climbs and crossovers read. Drag to orbit (horizontal: rotate,
 * vertical with a mouse: tilt). The static layer is cached until the camera
 * or size changes; cars are redrawn every frame from the clock ref.
 */
export function TrackCanvas({ model, timeRef, focus, onFocus, labels = "all", follow = false, mode = "2d", onModeChange, className = "" }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const camRef = useRef({ yaw: 0, pitch: PITCH_3D, dirty: true });
  const geo = model.geo;
  const is3d = mode === "3d" && geo.hasElevation;

  useEffect(() => {
    camRef.current.dirty = true;
  }, [is3d]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const { manifest, carAt, carZ } = model;
    const colours = {
      track: cssVar(wrap, "--surface-3"),
      edge: cssVar(wrap, "--line-strong"),
      pit: cssVar(wrap, "--line"),
      wall: cssVar(wrap, "--surface-2"),
      ground: cssVar(wrap, "--line"),
      text: cssVar(wrap, "--text"),
      dim: cssVar(wrap, "--text-dim"),
      bg: cssVar(wrap, "--surface-1"),
      font: cssVar(wrap, "--font-mono"),
    };

    let size = null;
    let fitCache = null;
    let staticLayer = null;
    let raf;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = wrap.getBoundingClientRect();
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      size = { dpr, width, height };
      staticLayer = null;
    };

    /** View for this frame: centre, scale and camera angles. */
    const makeView = (focusPos) => {
      const { width, height } = size;
      const pad = Math.min(width, height) * 0.07 + 12;
      const pitch = is3d ? camRef.current.pitch : 0;
      const yaw = is3d ? camRef.current.yaw : 0;
      const E = is3d ? geo.exaggeration : 0;
      const v = { width, height, pitch, yaw, E, scale: 1, ox: 0, oy: 0, cx: geo.cx, cy: geo.cy, cz: geo.relief / 2 };
      v.cosY = Math.cos(yaw);
      v.sinY = Math.sin(yaw);
      v.cosP = Math.cos(pitch);
      v.sinP = Math.sin(pitch);
      // Fit the track (and, in 3D, its walls down to the ground) as seen from
      // this camera. Cached per camera and size; orbiting refits continuously.
      const key = `${width}x${height}:${yaw}:${pitch}:${E}`;
      if (fitCache?.key !== key) {
        const probe = { ...v, width: 0, height: 0 };
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        const add = (x, y, z) => {
          const [sx, sy] = P(probe, x, y, z);
          minX = Math.min(minX, sx);
          maxX = Math.max(maxX, sx);
          minY = Math.min(minY, sy);
          maxY = Math.max(maxY, sy);
        };
        geo.outline.forEach(([x, y], i) => {
          add(x, y, geo.oz[i]);
          if (is3d) add(x, y, 0);
        });
        geo.pitLane.forEach(([x, y], i) => add(x, y, geo.pz[i]));
        // Keep the top strip clear for the overlaid controls.
        const top = TOOLS_H;
        const scale = Math.min((width - pad * 2) / (maxX - minX), (height - top - pad * 2) / (maxY - minY));
        fitCache = { key, scale, ox: -((minX + maxX) / 2) * scale, oy: top / 2 - ((minY + maxY) / 2) * scale };
      }
      v.scale = fitCache.scale;
      v.ox = fitCache.ox;
      v.oy = fitCache.oy;
      if (focusPos) {
        v.cx = focusPos.x;
        v.cy = focusPos.y;
        v.cz = focusPos.z;
        v.scale *= 3.2;
        v.ox = 0;
        v.oy = 0;
      }
      return v;
    };

    /** World (stored units, altitude above base) to [screenX, screenY, depth]. */
    const P = (v, x, y, z) => {
      const dx = x - v.cx;
      const dy = y - v.cy;
      const u = dx * v.cosY - dy * v.sinY;
      const w = dx * v.sinY + dy * v.cosY;
      const h = (z - v.cz) * v.E;
      return [v.width / 2 + v.ox + u * v.scale, v.height / 2 + v.oy - (w * v.cosP + h * v.sinP) * v.scale, w * v.sinP - h * v.cosP];
    };

    const drawTrack = (g, v, zoomed) => {
      const k = zoomed ? 2 : 1;
      g.lineJoin = "round";
      g.lineCap = "round";
      const path = (pts) => {
        g.beginPath();
        pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      };

      if (!is3d) {
        if (geo.pitLane.length) {
          path(geo.pitLane.map(([x, y]) => P(v, x, y, 0)));
          g.strokeStyle = colours.pit;
          g.lineWidth = 4 * k;
          g.stroke();
        }
        const pts = geo.outline.map(([x, y]) => P(v, x, y, 0));
        path(pts);
        g.closePath();
        g.strokeStyle = colours.edge;
        g.lineWidth = 9 * k;
        g.stroke();
        g.strokeStyle = colours.track;
        g.lineWidth = 6 * k;
        g.stroke();
      } else {
        // Ground trace first: the footprint at the lowest point.
        const ground = geo.outline.map(([x, y]) => P(v, x, y, 0));
        path(ground);
        g.closePath();
        g.strokeStyle = colours.ground;
        g.lineWidth = 1;
        g.stroke();

        // Chunks of track and pit lane, far to near, each with its wall.
        const chunks = [];
        const addChunks = (pts, zs, closed, kind) => {
          const n = pts.length;
          const segs = closed ? n : n - 1;
          for (let s = 0; s < segs; s += CHUNK) {
            const idx = [];
            for (let i = s; i <= Math.min(s + CHUNK, closed ? s + CHUNK : n - 1); i++) idx.push(i % n);
            const top = idx.map((i) => P(v, pts[i][0], pts[i][1], zs[i]));
            const foot = idx.map((i) => P(v, pts[i][0], pts[i][1], 0));
            // Fill reaches one point into each neighbour to hide the joints.
            const ext = [closed || s > 0 ? (idx[0] - 1 + n) % n : null, ...idx, closed || idx.at(-1) < n - 1 ? (idx.at(-1) + 1) % n : null]
              .filter((i) => i != null)
              .map((i) => P(v, pts[i][0], pts[i][1], zs[i]));
            const depth = top.reduce((a, p) => a + p[2], 0) / top.length;
            chunks.push({ kind, top, foot, ext, depth });
          }
        };
        addChunks(geo.outline, geo.oz, true, "track");
        if (geo.pitLane.length) addChunks(geo.pitLane, geo.pz, false, "pit");
        chunks.sort((a, b) => b.depth - a.depth);

        for (const c of chunks) {
          // Walls only under the track: the pit lane runs beside the main
          // straight at nearly the same height, and its wall would cover it.
          if (c.kind === "track") {
            g.beginPath();
            c.foot.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
            for (let i = c.top.length - 1; i >= 0; i--) g.lineTo(c.top[i][0], c.top[i][1]);
            g.closePath();
            g.fillStyle = colours.wall;
            g.fill();
          }
          if (c.kind === "track") {
            path(c.top);
            g.strokeStyle = colours.edge;
            g.lineWidth = 9 * k;
            g.stroke();
            path(c.ext);
            g.strokeStyle = colours.track;
            g.lineWidth = 6 * k;
            g.stroke();
          } else {
            path(c.ext);
            g.strokeStyle = colours.pit;
            g.lineWidth = 4 * k;
            g.stroke();
          }
        }
      }

      // Start/finish: a short bar across the track at the first outline point.
      const [a, b] = [geo.outline[0], geo.outline[1]];
      const [ax, ay] = P(v, a[0], a[1], geo.oz[0]);
      const [bx, by] = P(v, b[0], b[1], geo.oz[1]);
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = (-(by - ay) / len) * 8 * k;
      const ny = ((bx - ax) / len) * 8 * k;
      g.beginPath();
      g.moveTo(ax - nx, ay - ny);
      g.lineTo(ax + nx, ay + ny);
      g.strokeStyle = colours.text;
      g.lineWidth = 2;
      g.stroke();
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { dpr, width, height } = size;
      if (!width || !height) return; // hidden, e.g. collapsed on mobile
      const t = timeRef.current;

      const fp = focusRef.current != null ? carAt(focusRef.current, t) : null;
      const focusPos = follow && fp ? { ...fp, z: is3d ? carZ(focusRef.current, t) : 0 } : null;
      const v = makeView(focusPos);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (focusPos) {
        drawTrack(ctx, v, true);
      } else {
        if (!staticLayer || camRef.current.dirty) {
          camRef.current.dirty = false;
          staticLayer ??= document.createElement("canvas");
          staticLayer.width = canvas.width;
          staticLayer.height = canvas.height;
          const g = staticLayer.getContext("2d");
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.clearRect(0, 0, width, height);
          drawTrack(g, v, false);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(staticLayer, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const cars = [];
      for (const d of manifest.drivers) {
        if (manifest.retired[d.number] != null && t > manifest.retired[d.number] + 20) continue;
        const p = carAt(d.number, t);
        if (!p) continue;
        const [px, py, depth] = P(v, p.x, p.y, is3d ? carZ(d.number, t) : 0);
        cars.push({ d, px, py, depth });
      }
      // Far cars first; the focused car always on top.
      cars.sort((a, b) => b.depth - a.depth);
      cars.sort((a, b) => (a.d.number === focusRef.current) - (b.d.number === focusRef.current));

      const placed = [];
      const fits = (x, y) => placed.every(([lx, ly]) => Math.abs(lx - x) > 30 || Math.abs(ly - y) > 11);
      const labelled = new Set();
      for (const { d, px, py } of [...cars].reverse()) {
        if ((labels === "all" || d.number === focusRef.current) && fits(px, py)) {
          placed.push([px, py]);
          labelled.add(d.number);
        }
      }
      ctx.font = `600 10px ${colours.font}`;
      ctx.textBaseline = "middle";
      for (const { d, px, py } of cars) {
        const focused = d.number === focusRef.current;
        ctx.beginPath();
        ctx.arc(px, py, focused ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = d.colour ?? colours.dim;
        ctx.fill();
        ctx.lineWidth = focused ? 2 : 1;
        ctx.strokeStyle = focused ? colours.text : colours.bg;
        ctx.stroke();
        if (labelled.has(d.number)) {
          ctx.fillStyle = focused ? colours.text : colours.dim;
          ctx.fillText(d.code, px + 9, py);
        }
      }
      canvas._cars = cars;
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    raf = requestAnimationFrame(draw);

    // Orbit by dragging (3D only); a click without a drag focuses a car.
    let drag = null;
    const onDown = (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: false, mouse: e.pointerType === "mouse" };
    };
    const onMove = (e) => {
      if (!drag || !is3d || (e.buttons === 0 && drag.mouse)) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) canvas.setPointerCapture?.(e.pointerId);
      drag.moved = true;
      const cam = camRef.current;
      cam.yaw += dx * 0.008;
      if (drag.mouse) cam.pitch = clamp(cam.pitch - dy * 0.005, ...PITCH_RANGE);
      cam.dirty = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const onUp = (e) => {
      const wasDrag = drag?.moved;
      drag = null;
      if (wasDrag) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      let best = null;
      let bestD = 14;
      for (const c of canvas._cars ?? []) {
        const dd = Math.hypot(c.px - x, c.py - y);
        if (dd < bestD) {
          best = c.d.number;
          bestD = dd;
        }
      }
      if (best != null) onFocus?.(best);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", () => (drag = null));
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
    };
  }, [model, geo, timeRef, labels, follow, onFocus, is3d]);

  const rotate = (by) => {
    camRef.current.yaw += by;
    camRef.current.dirty = true;
  };
  const reset = () => {
    Object.assign(camRef.current, { yaw: 0, pitch: PITCH_3D, dirty: true });
  };

  return (
    <div ref={wrapRef} className={`rp-track ${is3d ? "rp-track--3d" : ""} ${className}`}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Track map${is3d ? `, 3D with height exaggerated ${geo.exaggeration} times` : ""}, with every car's position. The timing tower lists the same order.`}
      />
      {geo.hasElevation && onModeChange && (
        <div className="rp-track__tools">
          <div className="seg seg--sm" role="group" aria-label="Track view">
            {[
              ["2d", "2D"],
              ["3d", "3D"],
            ].map(([id, label]) => (
              <button key={id} type="button" className={`seg__btn ${mode === id ? "is-active" : ""}`} aria-pressed={mode === id} onClick={() => onModeChange(id)}>
                <span className="seg__text">{label}</span>
              </button>
            ))}
          </div>
          {is3d && (
            <>
              <button type="button" className="btn btn--sm btn--icon rp-track__rot" onClick={() => rotate(-Math.PI / 4)} aria-label="Rotate view left">
                ⟲
              </button>
              <button type="button" className="btn btn--sm btn--icon rp-track__rot" onClick={() => rotate(Math.PI / 4)} aria-label="Rotate view right">
                ⟳
              </button>
              <button type="button" className="btn btn--sm" onClick={reset}>
                Reset
              </button>
            </>
          )}
        </div>
      )}
      {is3d && <span className="rp-track__scale mono">Height ×{geo.exaggeration}</span>}
    </div>
  );
}

/**
 * Altitude against lap distance, with every car placed on it. Gives the
 * numbers the 3D view only suggests: where the climbs are and how big.
 */
export function ElevationProfile({ model, timeRef, focus, className = "" }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const geo = model.geo;

  useEffect(() => {
    if (!geo.hasElevation) return undefined;
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const { manifest, carAt } = model;
    const colours = {
      area: cssVar(wrap, "--surface-2"),
      line: cssVar(wrap, "--text-faint"),
      text: cssVar(wrap, "--text"),
      dim: cssVar(wrap, "--text-dim"),
      bg: cssVar(wrap, "--surface-1"),
      font: cssVar(wrap, "--font-mono"),
    };
    const hints = new Map();
    let size = null;
    let raf;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = wrap.getBoundingClientRect();
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      size = { dpr, width, height };
    };
    const padTop = 14;
    const padBottom = 4;
    const X = (s) => (s / geo.length) * size.width;
    // At least 20 m of vertical range, so a flat track reads flat here too.
    const range = Math.max(geo.relief, 200 / geo.quant);
    const Y = (z) => size.height - padBottom - (z / range) * (size.height - padTop - padBottom);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { dpr, width, height } = size;
      if (!width || !height) return;
      const t = timeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      ctx.beginPath();
      ctx.moveTo(0, height);
      geo.oz.forEach((z, i) => ctx.lineTo(X(geo.cum[i]), Y(z)));
      ctx.lineTo(width, Y(geo.oz[0]));
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = colours.area;
      ctx.fill();
      ctx.beginPath();
      geo.oz.forEach((z, i) => (i ? ctx.lineTo(X(geo.cum[i]), Y(z)) : ctx.moveTo(X(geo.cum[i]), Y(z))));
      ctx.lineTo(width, Y(geo.oz[0]));
      ctx.strokeStyle = colours.line;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = `600 10px ${colours.font}`;
      ctx.textBaseline = "middle";
      const dots = [];
      for (const d of manifest.drivers) {
        if (manifest.retired[d.number] != null && t > manifest.retired[d.number]) continue;
        const p = carAt(d.number, t);
        if (!p) continue;
        const near = nearestVertex(geo, p.x, p.y, hints.get(d.number) ?? -1);
        hints.set(d.number, near.i);
        if (near.dist * geo.quant > 150) continue; // in the pits or garage
        dots.push({ d, x: X(geo.cum[near.i]), y: Y(geo.oz[near.i]) });
      }
      dots.sort((a, b) => (a.d.number === focusRef.current) - (b.d.number === focusRef.current));
      for (const { d, x, y } of dots) {
        const focused = d.number === focusRef.current;
        ctx.beginPath();
        ctx.arc(x, y, focused ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = d.colour ?? colours.dim;
        ctx.fill();
        ctx.lineWidth = focused ? 2 : 1;
        ctx.strokeStyle = focused ? colours.text : colours.bg;
        ctx.stroke();
        if (focused) {
          ctx.fillStyle = colours.text;
          ctx.textAlign = x > width - 40 ? "right" : "left";
          ctx.fillText(d.code, x + (x > width - 40 ? -8 : 8), y - 8);
          ctx.textAlign = "left";
        }
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [model, geo, timeRef]);

  if (!geo.hasElevation) return null;
  const top = geo.baseM + geo.relief * geo.quant / 10;
  return (
    <figure className={`rp-profile ${className}`}>
      <figcaption className="rp-profile__cap">
        <span>Elevation</span>
        <span className="mono">
          {Math.round(geo.baseM)}–{Math.round(top)} m · {Math.round((geo.relief * geo.quant) / 10)} m relief
        </span>
      </figcaption>
      <div ref={wrapRef} className="rp-profile__plot">
        <canvas ref={canvasRef} role="img" aria-label={`Elevation profile of the lap, ${Math.round((geo.relief * geo.quant) / 10)} metres from lowest to highest point, with each car's position.`} />
      </div>
    </figure>
  );
}

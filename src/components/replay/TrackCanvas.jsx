import { useEffect, useMemo, useRef, useState } from "react";
import { FaArrowRotateLeft, FaArrowRotateRight, FaMinus, FaPlus } from "react-icons/fa6";
import { fitView, makeView, PITCH_3D, PITCH_RANGE, project } from "../../replay/track";
import { lastIndexAtOrBefore } from "../../replay/model";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const easeOut = (t) => 1 - (1 - t) ** 3;

const CHUNK = 6; // outline segments drawn as one depth-sorted piece in 3D
const PREVIEW_INSET = 52; // px kept clear above and below the track in preview mode
const TOOLS_GAP = 8; // px between the overlaid controls and the track
const FOLLOW_ZOOM = 3.2; // the follow camera's default magnification over the overview
const FOLLOW_ZOOM_RANGE = [1.5, 12];
const ZOOM_MAX = 8; // the free camera, over the overview
const ZOOM_STEP = 1.5; // the zoom buttons
const FOLLOW_MS = 400;
const freshCam = () => ({ yaw: 0, pitch: PITCH_3D, zoom: 1, tx: 0, ty: 0, followZoom: FOLLOW_ZOOM });
// A retired car leaves the map 20 s after it stops; the camera can't follow it after that.
const offMap = (manifest, n, t) => manifest.retired[n] != null && t > manifest.retired[n] + 20;

/**
 * The overview, magnified by `zoom` about the canvas centre and then shifted
 * by (tx, ty) screen pixels. The projection is orthographic, so zooming and
 * panning on screen is exact in 3D too.
 */
const zoomView = (v, zoom, tx, ty) =>
  zoom === 1 && !tx && !ty
    ? v
    : makeView({
        width: v.width,
        height: v.height,
        yaw: v.yaw,
        pitch: v.pitch,
        exaggeration: v.E,
        scale: v.scale * zoom,
        cx: v.cx,
        cy: v.cy,
        cz: v.cz,
        ox: v.ox * zoom + tx,
        oy: v.oy * zoom + ty,
      });

/** Split a polyline into overlapping index runs for depth sorting. */
const chunkIndices = (n, closed) => {
  const out = [];
  const segs = closed ? n : n - 1;
  for (let s = 0; s < segs; s += CHUNK) {
    const idx = [];
    const last = closed ? s + CHUNK : Math.min(s + CHUNK, n - 1);
    for (let i = s; i <= last; i++) idx.push(i % n);
    // The fill reaches one point into each neighbour to hide the joints.
    const before = closed || s > 0 ? (idx[0] - 1 + n) % n : null;
    const after = closed || idx.at(-1) < n - 1 ? (idx.at(-1) + 1) % n : null;
    out.push({ idx, ext: [before, ...idx, after].filter((i) => i != null) });
  }
  return out;
};

/**
 * The replay's track map on a canvas. "2d" is the north-up map; "3d" tilts
 * it, raises every point by its exaggerated altitude and hangs walls to the
 * ground, drawn far to near so slopes and crossovers read. Drag to orbit in
 * 3D; scroll, pinch or the +/− buttons zoom (about the pointer; on the car
 * while following), and a zoomed map pans by dragging in 2D or with two
 * fingers. Click a car to focus it. Cars are drawn from the shared clock every
 * frame something changed; React never re-renders at frame rate.
 *
 * `preview` is the passive variant for the dashboard teaser: no controls, no
 * input handlers (the page scrolls over it) and no labels. `label` replaces
 * the canvas description.
 */
export function TrackCanvas({
  model,
  geo,
  replay,
  focus,
  onFocus,
  labels = "all",
  follow = false,
  onFollowChange,
  focusCode,
  mode = "2d",
  onModeChange,
  className = "",
  preview = false,
  label,
}) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const live = useRef({ focus, follow });
  live.current.focus = focus;
  const cam = useRef({ ...freshCam(), version: 0 });
  const zoomRef = useRef(null); // zoomBy, set up with the canvas
  const resetRef = useRef(null); // reset, so the canvas effect can call it from a key handler
  const [zoomed, setZoomed] = useState(false);
  const is3d = mode === "3d" && geo.hasElevation;
  const chunks = useMemo(
    () => [
      ...chunkIndices(geo.outline.length, true).map((c) => ({ ...c, kind: "track" })),
      ...(geo.pitLane.length > 1 ? chunkIndices(geo.pitLane.length, false).map((c) => ({ ...c, kind: "pit" })) : []),
    ],
    [geo],
  );

  // Follow transitions are timed in the draw loop; record when they start.
  useEffect(() => {
    live.current.follow = follow;
    live.current.followSince = performance.now();
  }, [follow]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const { manifest, carAt, carZ } = model;
    const style = getComputedStyle(wrap); // one style read for every colour
    const colours = Object.fromEntries(
      Object.entries({
        track: "--surface-3",
        edge: "--line-strong",
        pit: "--line",
        wall: "--surface-2",
        ground: "--line",
        text: "--text",
        pass: "--green",
        drs: "--green",
        dim: "--text-dim",
        bg: "--surface-1",
        font: "--font-mono",
      }).map(([k, v]) => [k, style.getPropertyValue(v).trim()]),
    );
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let size = { dpr: 1, width: 0, height: 0 };
    let overview = null;
    let overviewKey = "";
    let staticLayer = null;
    let staticKey = "";
    let drawnKey = "";

    const resize = () => {
      // Past 2× the extra pixels cost phones frame time without visible gain.
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const { width, height } = wrap.getBoundingClientRect();
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      size = { dpr, width, height, ...reserve() };
      drawnKey = "";
    };

    // Keep the track clear of the overlaid controls, wherever the layout puts them.
    const reserve = () => {
      if (preview) return { top: PREVIEW_INSET, bottom: PREVIEW_INSET }; // the teaser's overlay: lap counter above, watch link below
      const tools = wrap.querySelector(".rp-track__tools");
      if (!tools?.offsetHeight) return { top: 0, bottom: 0 };
      const w = wrap.getBoundingClientRect();
      const r = tools.getBoundingClientRect();
      return r.top - w.top < w.height / 2 ? { top: r.bottom - w.top + TOOLS_GAP, bottom: 0 } : { top: 0, bottom: w.bottom - r.top + TOOLS_GAP };
    };

    const overviewView = () => {
      const { width, height, top, bottom } = size;
      const { yaw, pitch } = cam.current;
      const key = `${width}x${height}:${top}:${bottom}:${is3d ? `${yaw}:${pitch}` : "2d"}`;
      if (key !== overviewKey) {
        overviewKey = key;
        overview = fitView(geo, {
          width,
          height,
          yaw: is3d ? yaw : 0,
          pitch: is3d ? pitch : 0,
          exaggeration: is3d ? geo.exaggeration : 0,
          pad: Math.min(width, height) * 0.06 + 10,
          top,
          bottom,
          walls: is3d,
        });
      }
      return overview;
    };

    /** Blend the overview towards a view centred on the focused car. */
    const currentView = (t, now) => {
      const base = overviewView();
      const { zoom, tx, ty, followZoom } = cam.current;
      const free = zoomView(base, zoom, tx, ty);
      const { follow: on, followSince = 0, focus: n } = live.current;
      const p = reduceMotion.matches ? 1 : clamp((now - followSince) / FOLLOW_MS, 0, 1);
      const b = on ? easeOut(p) : 1 - easeOut(p);
      const car = n != null && !offMap(manifest, n, t) ? carAt(n, t) : null;
      if (b <= 0 || !car) return { view: free, blend: 0, settling: p < 1 };
      const z = is3d ? carZ(n, t) : 0;
      const mix = (a, c) => a + (c - a) * b;
      const view = makeView({
        width: base.width,
        height: base.height,
        yaw: base.yaw,
        pitch: base.pitch,
        exaggeration: base.E,
        scale: mix(free.scale, base.scale * followZoom),
        cx: mix(base.cx, car.x),
        cy: mix(base.cy, car.y),
        cz: mix(base.cz, z),
        ox: mix(free.ox, 0),
        oy: mix(free.oy, (size.top - size.bottom) / 2),
      });
      return { view, blend: b, settling: p < 1 };
    };

    const drawTrack = (g, v, cull) => {
      const { width, height } = size;
      const k = 1 + (v.scale / overviewView().scale - 1) * 0.35; // thicker lines when zoomed in
      g.lineJoin = "round";
      g.lineCap = "round";
      const line = (pts) => {
        g.beginPath();
        pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      };
      const P = (pts, zs, i, ground = false) => project(v, pts[i][0], pts[i][1], ground ? 0 : zs[i]);

      if (!is3d) {
        if (geo.pitLane.length > 1) {
          line(geo.pitLane.map((_, i) => P(geo.pitLane, geo.pz, i)));
          g.strokeStyle = colours.pit;
          g.lineWidth = 4 * k;
          g.stroke();
        }
        line(geo.outline.map((_, i) => P(geo.outline, geo.oz, i)));
        g.closePath();
        g.strokeStyle = colours.edge;
        g.lineWidth = 9 * k;
        g.stroke();
        g.strokeStyle = colours.track;
        g.lineWidth = 6 * k;
        g.stroke();
      } else {
        // Ground footprint first: where the track would be at its lowest point.
        line(geo.outline.map((_, i) => P(geo.outline, geo.oz, i, true)));
        g.closePath();
        g.strokeStyle = colours.ground;
        g.lineWidth = 1;
        g.stroke();

        const drawn = [];
        for (const c of chunks) {
          const pts = c.kind === "track" ? geo.outline : geo.pitLane;
          const zs = c.kind === "track" ? geo.oz : geo.pz;
          const top = c.idx.map((i) => P(pts, zs, i));
          const foot = c.kind === "track" ? c.idx.map((i) => P(pts, zs, i, true)) : null;
          if (cull) {
            const xs = [...top, ...(foot ?? [])].map((p) => p[0]);
            const ys = [...top, ...(foot ?? [])].map((p) => p[1]);
            const m = 40;
            if (Math.max(...xs) < -m || Math.min(...xs) > width + m || Math.max(...ys) < -m || Math.min(...ys) > height + m) continue;
          }
          const depth = top.reduce((a, p) => a + p[2], 0) / top.length;
          drawn.push({ c, top, foot, ext: c.ext.map((i) => P(pts, zs, i)), depth });
        }
        drawn.sort((a, b) => b.depth - a.depth);
        for (const { c, top, foot, ext } of drawn) {
          if (c.kind === "track") {
            // Walls only under the track: the pit lane runs beside the main
            // straight at almost the same height and its wall would cover it.
            g.beginPath();
            foot.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
            for (let i = top.length - 1; i >= 0; i--) g.lineTo(top[i][0], top[i][1]);
            g.closePath();
            g.fillStyle = colours.wall;
            g.fill();
            line(top);
            g.strokeStyle = colours.edge;
            g.lineWidth = 9 * k;
            g.stroke();
            line(ext);
            g.strokeStyle = colours.track;
            g.lineWidth = 6 * k;
            g.stroke();
          } else {
            line(ext);
            g.strokeStyle = colours.pit;
            g.lineWidth = 4 * k;
            g.stroke();
          }
        }
      }

      // A short bar across the track at outline point i.
      const bar = (i, colour, width) => {
        const m = geo.outline.length;
        const [ax, ay] = P(geo.outline, geo.oz, i);
        const [bx, by] = P(geo.outline, geo.oz, (i + 1) % m);
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const nx = (-(by - ay) / len) * 8 * k;
        const ny = ((bx - ax) / len) * 8 * k;
        g.beginPath();
        g.moveTo(ax - nx, ay - ny);
        g.lineTo(ax + nx, ay + ny);
        g.strokeStyle = colours[colour];
        g.lineWidth = width;
        g.stroke();
      };
      // DRS zones: a thin line down the middle of the track where the flap may open.
      for (const idx of geo.drsZones) {
        line(idx.map((i) => P(geo.outline, geo.oz, i)));
        g.strokeStyle = colours.drs;
        g.lineWidth = 1.5 * k;
        g.stroke();
      }
      // Sector boundaries, quieter than the start/finish line.
      for (const i of geo.sectorEnds ?? []) if (i != null) bar(i, "dim", 1);
      bar(0, "text", 2);
    };

    const draw = (t, now) => {
      const { dpr, width, height } = size;
      if (!width || !height) return; // hidden, e.g. collapsed on a phone
      const { view, blend, settling } = currentView(t, now);
      const key = `${replay.clock.version}:${cam.current.version}:${width}x${height}:${live.current.focus}:${blend}:${is3d}`;
      if (key === drawnKey && !settling) return;
      drawnKey = key;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (blend > 0 || cam.current.zoom !== 1) {
        drawTrack(ctx, view, true);
      } else {
        const sk = `${overviewKey}:${dpr}`;
        if (!staticLayer || sk !== staticKey) {
          staticKey = sk;
          staticLayer ??= document.createElement("canvas");
          staticLayer.width = canvas.width;
          staticLayer.height = canvas.height;
          const g = staticLayer.getContext("2d");
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawTrack(g, view, false);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(staticLayer, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const focusN = live.current.focus;
      // Cars that just made an on-track pass get a ring. The window scales
      // with playback speed so the ring stays on screen about 1.5 s at 4×+.
      // The preview leaves them out: on the opening laps they'd ring half the pack.
      const passWindow = Math.max(6, replay.clock.speed * 1.5);
      const passing = new Set();
      for (let i = preview ? -1 : lastIndexAtOrBefore(model.overtakes, t); i >= 0 && model.overtakes[i].t > t - passWindow; i--) passing.add(model.overtakes[i].driver);
      const cars = [];
      for (const d of manifest.drivers) {
        if (offMap(manifest, d.number, t)) continue;
        const p = carAt(d.number, t);
        if (!p) continue;
        const [px, py, depth] = project(view, p.x, p.y, is3d ? carZ(d.number, t) : 0);
        cars.push({ d, px, py, depth, focused: d.number === focusN, passed: passing.has(d.number) });
      }
      // Far cars first; the focused car always on top.
      cars.sort((a, b) => a.focused - b.focused || b.depth - a.depth);

      // Labels: focused first, then any that don't collide with one placed.
      const placed = [];
      const labelled = new Set();
      for (const c of [...cars].reverse()) {
        if (preview || (labels !== "all" && !c.focused)) continue;
        if (placed.every(([lx, ly]) => Math.abs(lx - c.px) > 30 || Math.abs(ly - c.py) > 11)) {
          placed.push([c.px, c.py]);
          labelled.add(c.d.number);
        }
      }
      ctx.font = `600 10px ${colours.font}`;
      ctx.textBaseline = "middle";
      for (const { d, px, py, focused, passed } of cars) {
        if (passed) {
          ctx.beginPath();
          ctx.arc(px, py, focused ? 10.5 : 9, 0, Math.PI * 2);
          ctx.strokeStyle = colours.pass;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(px, py, focused ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = d.colour ?? colours.dim;
        ctx.fill();
        ctx.lineWidth = focused ? 2 : 1;
        ctx.strokeStyle = focused ? colours.text : colours.bg;
        ctx.stroke();
      }
      // Labels go on top of every dot, with a halo so they stay readable over the track.
      for (const { d, px, py, focused } of cars) {
        if (!labelled.has(d.number)) continue;
        ctx.lineWidth = 3;
        ctx.lineJoin = "round";
        ctx.strokeStyle = colours.bg;
        ctx.strokeText(d.code, px + 9, py);
        ctx.fillStyle = focused ? colours.text : colours.dim;
        ctx.fillText(d.code, px + 9, py);
      }
      canvas.cars = cars;
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    const off = replay.onFrame(draw);

    // Zoom by factor f about screen point (sx, sy); while following, the camera stays on the car.
    const zoomBy = (f, sx = size.width / 2, sy = size.height / 2) => {
      const c = cam.current;
      if (live.current.follow) {
        c.followZoom = clamp(c.followZoom * f, ...FOLLOW_ZOOM_RANGE);
      } else {
        const zoom = clamp(c.zoom * f, 1, ZOOM_MAX);
        const g = zoom / c.zoom;
        c.tx = sx - size.width / 2 - g * (sx - size.width / 2 - c.tx);
        c.ty = sy - size.height / 2 - g * (sy - size.height / 2 - c.ty);
        c.zoom = zoom;
        panBy(0, 0);
      }
      c.version++;
      syncZoomed();
    };
    // Keep the fitted track covering the canvas: at zoom 1 there's nothing to pan.
    const panBy = (dx, dy) => {
      const c = cam.current;
      const limX = ((c.zoom - 1) * size.width) / 2;
      const limY = ((c.zoom - 1) * size.height) / 2;
      c.tx = clamp(c.tx + dx, -limX, limX);
      c.ty = clamp(c.ty + dy, -limY, limY);
      c.version++;
    };
    const syncZoomed = () => {
      const c = cam.current;
      const on = c.zoom > 1.001 || Math.abs(c.followZoom - FOLLOW_ZOOM) > 0.001;
      // Zoomed in, one finger pans the map; otherwise vertical swipes still scroll the page.
      canvas.style.touchAction = c.zoom > 1.001 ? "none" : "";
      setZoomed(on);
    };
    zoomRef.current = zoomBy;
    syncZoomed();

    // Scroll to zoom, unless the page itself scrolls: then only a pinch
    // (which browsers send as ctrl + wheel) zooms, so scrolling past the map still works.
    const onWheel = (e) => {
      const pageScrolls = document.documentElement.scrollHeight > window.innerHeight + 1;
      if (pageScrolls && !e.ctrlKey) return;
      e.preventDefault();
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size.height : 1);
      const rect = canvas.getBoundingClientRect();
      zoomBy(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - rect.left, e.clientY - rect.top);
    };

    // Drag: orbit in 3D, pan a zoomed 2D map. Two fingers pinch and pan.
    // A press without a drag focuses the car under it.
    const pointers = new Map();
    let drag = null;
    let pinch = null;
    const pinchState = () => {
      const [a, b] = [...pointers.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const onDown = (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        pinch = pinchState();
        if (drag) drag.moved = true; // a pinch is never a click
      } else {
        drag = { x: e.clientX, y: e.clientY, moved: false, mouse: e.pointerType === "mouse" };
      }
    };
    // The car under the pointer, if any (canvas.cars holds where each was drawn).
    const carUnder = (e) => {
      const rect = canvas.getBoundingClientRect();
      let best = null;
      let bestD = 16;
      for (const c of canvas.cars ?? []) {
        const d = Math.hypot(c.px - (e.clientX - rect.left), c.py - (e.clientY - rect.top));
        if (d < bestD) {
          best = c.d.number;
          bestD = d;
        }
      }
      return best;
    };
    const onMove = (e) => {
      // Cars are clickable: say so with the cursor.
      if (!drag && e.pointerType === "mouse") canvas.style.cursor = carUnder(e) != null ? "pointer" : "";
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const now = pinchState();
        const rect = canvas.getBoundingClientRect();
        if (!live.current.follow) panBy(now.x - pinch.x, now.y - pinch.y);
        zoomBy(now.d / pinch.d, now.x - rect.left, now.y - rect.top);
        pinch = now;
        return;
      }
      const pans = !is3d && cam.current.zoom > 1.001 && !live.current.follow;
      if (!drag || (!is3d && !pans)) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) canvas.setPointerCapture?.(e.pointerId);
      drag.moved = true;
      if (pans) {
        panBy(dx, dy);
      } else {
        cam.current.yaw += dx * 0.008;
        if (drag.mouse) cam.current.pitch = clamp(cam.current.pitch - dy * 0.005, ...PITCH_RANGE);
        cam.current.version++;
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
    };
    const onUp = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size > 0) return;
      const moved = drag?.moved;
      drag = null;
      if (moved) return;
      const best = carUnder(e);
      if (best != null) onFocus?.(best);
    };
    const onCancel = (e) => {
      pointers.delete(e.pointerId);
      pinch = null;
      drag = null;
    };
    if (!preview) {
      canvas.addEventListener("pointerdown", onDown);
      canvas.addEventListener("pointermove", onMove);
      canvas.addEventListener("pointerup", onUp);
      canvas.addEventListener("pointercancel", onCancel);
      canvas.addEventListener("wheel", onWheel, { passive: false });
    }

    // + / − zoom and 0 resets the map, like the buttons. Ignored while typing,
    // with a modifier, while a dialog is open, and while the map is hidden.
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("dialog[open]")) return;
      if (size.width === 0) return;
      const el = document.activeElement;
      if (el?.isContentEditable || el?.tagName === "TEXTAREA" || el?.tagName === "SELECT" || (el?.tagName === "INPUT" && el.type !== "range")) return;
      if (e.key === "+" || e.key === "=") zoomBy(ZOOM_STEP);
      else if (e.key === "-" || e.key === "_") zoomBy(1 / ZOOM_STEP);
      else if (e.key === "0") resetRef.current?.();
      else return;
      e.preventDefault();
    };
    if (!preview) window.addEventListener("keydown", onKey);

    return () => {
      off();
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      zoomRef.current = null;
    };
  }, [model, geo, replay, chunks, labels, onFocus, is3d, preview]);

  const turn = (by) => {
    cam.current.yaw += by;
    cam.current.version++;
  };
  const reset = () => {
    Object.assign(cam.current, { ...freshCam(), version: cam.current.version + 1 });
    if (canvasRef.current) canvasRef.current.style.touchAction = "";
    setZoomed(false);
  };
  resetRef.current = reset;
  // A retired car is off the map, so Follow is disabled for it.
  const gone = focus != null && offMap(model.manifest, focus, replay.clock.time);

  return (
    <div
      ref={wrapRef}
      className={`rp-track ${is3d && !preview ? "rp-track--3d" : ""} ${zoomed && !is3d ? "rp-track--zoomed" : ""} ${preview ? "rp-track--preview" : ""} ${className}`}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={
          label ??
          `Track map${is3d ? ` in 3D, height exaggerated ${geo.exaggeration} times` : ""}, showing every car${geo.drsZones.length ? ` and ${geo.drsZones.length} DRS zones` : ""}. The timing table lists the same order.`
        }
      />
      {!preview && (
        <div className="rp-track__tools">
          {onFollowChange && (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => onFollowChange(!follow)}
              disabled={gone}
              aria-pressed={gone ? false : follow}
              title={gone ? `${focusCode ?? "This car"} is out of the race` : "Follow the focused car (F)"}
            >
              {follow && !gone ? `Following ${focusCode ?? ""}` : "Follow"}
            </button>
          )}
          {geo.hasElevation && onModeChange && (
            <div className="seg seg--sm" role="group" aria-label="Track view">
              {[
                ["2d", "2D"],
                ["3d", "3D"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`seg__btn ${mode === id ? "is-active" : ""}`}
                  aria-pressed={mode === id}
                  onClick={() => onModeChange(id)}
                >
                  <span className="seg__text">{label}</span>
                </button>
              ))}
            </div>
          )}
          <div className="seg seg--sm rp-track__zoom" role="group" aria-label="Zoom">
            <button
              type="button"
              className="seg__btn"
              onClick={() => zoomRef.current?.(1 / ZOOM_STEP)}
              aria-label="Zoom out"
              title="Zoom out (scroll or pinch)"
            >
              <FaMinus aria-hidden="true" />
            </button>
            <button type="button" className="seg__btn" onClick={() => zoomRef.current?.(ZOOM_STEP)} aria-label="Zoom in" title="Zoom in (scroll or pinch)">
              <FaPlus aria-hidden="true" />
            </button>
          </div>
          {is3d && onModeChange && (
            <>
              <button type="button" className="btn btn--sm btn--icon rp-track__turn" onClick={() => turn(-Math.PI / 4)} aria-label="Rotate the view left">
                <FaArrowRotateLeft aria-hidden="true" />
              </button>
              <button type="button" className="btn btn--sm btn--icon rp-track__turn" onClick={() => turn(Math.PI / 4)} aria-label="Rotate the view right">
                <FaArrowRotateRight aria-hidden="true" />
              </button>
            </>
          )}
          {(is3d || zoomed) && (
            <button type="button" className="btn btn--sm" onClick={reset}>
              Reset view
            </button>
          )}
        </div>
      )}
      {!preview && (
        <span className="rp-track__scale">
          {geo.drsZones.length > 0 && <span className="rp-track__drs">DRS zones</span>}
          {is3d && <span className="mono">Height ×{geo.exaggeration}</span>}
        </span>
      )}
    </div>
  );
}

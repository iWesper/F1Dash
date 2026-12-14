// PROTOTYPE — throwaway. Widgets shared by the replay layout variants:
// the track canvas and the timeline. Layout lives in each variant.

import { useEffect, useRef } from "react";
import { FaPause, FaPlay } from "react-icons/fa6";
import { COMPOUND, fmtClock, SPEEDS } from "./useReplayPrototype";

const cssVar = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();

/**
 * Canvas track map. Static layer (track, pit lane, start line) is drawn once
 * per resize into an offscreen canvas; cars are redrawn every frame from the
 * clock ref, so React never re-renders at 60 fps.
 */
export function TrackCanvas({ model, timeRef, focus, onFocus, labels = "all", follow = false, className = "" }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const { manifest, carAt } = model;
    const outline = manifest.track.outline;
    const pit = manifest.track.pitLane ?? [];
    const colours = {
      track: cssVar(wrap, "--surface-3"),
      edge: cssVar(wrap, "--line-strong"),
      pit: cssVar(wrap, "--line"),
      text: cssVar(wrap, "--text"),
      dim: cssVar(wrap, "--text-dim"),
      bg: cssVar(wrap, "--surface-1"),
      start: cssVar(wrap, "--text"),
      font: cssVar(wrap, "--font-mono"),
    };

    const xs = [...outline, ...pit].map((p) => p[0]);
    const ys = [...outline, ...pit].map((p) => p[1]);
    const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };

    let view = null;
    let staticLayer = null;
    let raf;
    let camera = null;

    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = wrap.getBoundingClientRect();
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const pad = Math.min(width, height) * 0.08 + 12;
      const w = bounds.maxX - bounds.minX;
      const h = bounds.maxY - bounds.minY;
      const scale = Math.min((width - pad * 2) / w, (height - pad * 2) / h);
      view = { dpr, width, height, scale, cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2 };
      staticLayer = null;
    };

    const project = (x, y, v = view, cam = null) => {
      const s = v.scale * (cam?.zoom ?? 1);
      const cx = cam?.x ?? v.cx;
      const cy = cam?.y ?? v.cy;
      return [v.width / 2 + (x - cx) * s, v.height / 2 - (y - cy) * s];
    };

    const drawTrack = (target, cam) => {
      const g = target;
      const line = (pts, closed) => {
        g.beginPath();
        pts.forEach(([x, y], i) => {
          const [px, py] = project(x, y, view, cam);
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        });
        if (closed) g.closePath();
      };
      const z = cam?.zoom ?? 1;
      g.lineJoin = "round";
      g.lineCap = "round";
      if (pit.length) {
        line(pit, false);
        g.strokeStyle = colours.pit;
        g.lineWidth = 4 * Math.min(z, 3);
        g.stroke();
      }
      line(outline, true);
      g.strokeStyle = colours.edge;
      g.lineWidth = 9 * Math.min(z, 3);
      g.stroke();
      g.strokeStyle = colours.track;
      g.lineWidth = 6 * Math.min(z, 3);
      g.stroke();
      // Start/finish: a short bar across the track at the reference lap's first point.
      const [a, b] = [outline[0], outline[1]];
      const [ax, ay] = project(a[0], a[1], view, cam);
      const [bx, by] = project(b[0], b[1], view, cam);
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = (-(by - ay) / len) * 8 * Math.min(z, 3);
      const ny = ((bx - ax) / len) * 8 * Math.min(z, 3);
      g.beginPath();
      g.moveTo(ax - nx, ay - ny);
      g.lineTo(ax + nx, ay + ny);
      g.strokeStyle = colours.start;
      g.lineWidth = 2;
      g.stroke();
    };

    const draw = () => {
      const t = timeRef.current;
      const { dpr, width, height } = view;
      if (!width || !height) {
        raf = requestAnimationFrame(draw); // hidden (e.g. collapsed on mobile)
        return;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const focusPos = focusRef.current != null ? carAt(focusRef.current, t) : null;
      const wantCam = follow && focusPos ? { x: focusPos.x, y: focusPos.y, zoom: 3.2 } : null;
      camera = wantCam;

      if (camera) {
        drawTrack(ctx, camera);
      } else {
        if (!staticLayer) {
          staticLayer = document.createElement("canvas");
          staticLayer.width = canvas.width;
          staticLayer.height = canvas.height;
          const g = staticLayer.getContext("2d");
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawTrack(g, null);
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(staticLayer, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      ctx.font = `600 10px ${colours.font}`;
      ctx.textBaseline = "middle";
      const cars = [];
      for (const d of manifest.drivers) {
        if (manifest.retired[d.number] != null && t > manifest.retired[d.number] + 20) continue;
        const p = carAt(d.number, t);
        if (!p) continue;
        const [px, py] = project(p.x, p.y, view, camera);
        cars.push({ d, px, py });
      }
      // Focused car last so it sits on top.
      cars.sort((a, b) => (a.d.number === focusRef.current) - (b.d.number === focusRef.current));
      // Labels: focused first, then skip any that would collide with one already placed.
      const placed = [];
      const fits = (x, y) => placed.every(([lx, ly]) => Math.abs(lx - x) > 30 || Math.abs(ly - y) > 11);
      const labelled = new Set();
      for (const { d, px, py } of [...cars].reverse()) {
        if ((labels === "all" || d.number === focusRef.current) && fits(px, py)) {
          placed.push([px, py]);
          labelled.add(d.number);
        }
      }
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
      raf = requestAnimationFrame(draw);
    };

    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    raf = requestAnimationFrame(draw);

    const onClick = (e) => {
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
    canvas.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("click", onClick);
    };
  }, [model, timeRef, labels, follow, onFocus]);

  return (
    <div ref={wrapRef} className={`rp-track ${className}`}>
      <canvas ref={canvasRef} role="img" aria-label="Track map with every car's position. The timing tower lists the same order." />
    </div>
  );
}

/** Scrubber with lap ticks and flag bands; controls on the left. */
export function Timeline({ model, clock, compact = false }) {
  const { manifest, lapTicks } = model;
  const { time, playing, setPlaying, speed, setSpeed, seek } = clock;
  const end = manifest.clock.end;
  const pct = (t) => `${(t / end) * 100}%`;
  const leaderLap = lapTicks.filter((l) => l.t <= time).at(-1)?.lap ?? 0;
  const red = manifest.periods.find((p) => p.type === "RED" && time >= p.start && time < p.end);

  return (
    <div className={`rp-timeline ${compact ? "rp-timeline--compact" : ""}`}>
      <button type="button" className="btn btn--icon" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pause" : "Play"}>
        {playing ? <FaPause aria-hidden="true" /> : <FaPlay aria-hidden="true" />}
      </button>
      <div className="seg seg--sm" role="group" aria-label="Playback speed">
        {SPEEDS.filter((s) => !compact || [1, 4, 16, 32].includes(s)).map((s) => (
          <button key={s} type="button" className={`seg__btn ${speed === s ? "is-active" : ""}`} onClick={() => setSpeed(s)}>
            <span className="seg__text mono">{s}×</span>
          </button>
        ))}
      </div>
      <div className="rp-scrub">
        <div className="rp-scrub__bands" aria-hidden="true">
          {manifest.periods.map((p) => (
            <span key={`${p.type}${p.start}`} className={`rp-band rp-band--${p.type}`} style={{ left: pct(p.start), width: pct(p.end - p.start) }} />
          ))}
          {lapTicks.map((l) => (
            <span key={l.lap} className={`rp-tick ${l.lap % 10 === 0 ? "rp-tick--major" : ""}`} style={{ left: pct(l.t) }} />
          ))}
          <span className="rp-tick rp-tick--start" style={{ left: pct(manifest.clock.lightsOut) }} />
        </div>
        <input
          type="range"
          min={0}
          max={end}
          step={0.25}
          value={time}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Race time"
          aria-valuetext={`Lap ${leaderLap} of ${manifest.session.totalLaps}`}
        />
      </div>
      <span className="rp-timeline__readout mono">
        L{leaderLap}/{manifest.session.totalLaps} · {fmtClock(time - manifest.clock.lightsOut)}
      </span>
      {red && (
        <button type="button" className="btn btn--sm" onClick={() => seek(red.end)}>
          Skip to restart
        </button>
      )}
    </div>
  );
}

export function Tyre({ compound, age }) {
  if (!compound) return <span className="rp-tyre rp-tyre--none">—</span>;
  return (
    <span className={`rp-tyre rp-tyre--${compound.toLowerCase()}`} title={`${compound}, ${age} laps`}>
      <span className="rp-tyre__c">{COMPOUND[compound] ?? "?"}</span>
      {age != null && <span className="rp-tyre__age mono">{age}</span>}
    </span>
  );
}

export function FlagChip({ flag }) {
  const label = { GREEN: "Green", SC: "Safety car", VSC: "Virtual SC", RED: "Red flag", CHEQUERED: "Chequered", FORMATION: "Formation" }[flag];
  return <span className={`rp-flag rp-flag--${flag.toLowerCase()}`}>{label}</span>;
}

import { useEffect, useRef } from "react";
import { nearestVertex } from "../../replay/track";

/**
 * Height along one lap from the start line, with every car on it. Drawn on
 * the shared frame loop; redraws only when the clock or focus changed.
 */
export function ElevationProfile({ model, geo, replay, focus, className = "" }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;

  useEffect(() => {
    if (!geo.hasElevation) return undefined;
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const { manifest, carAt } = model;
    const style = getComputedStyle(wrap);
    const v = (name) => style.getPropertyValue(name).trim();
    const colours = { area: v("--surface-2"), line: v("--text-faint"), text: v("--text"), dim: v("--text-dim"), bg: v("--surface-1"), font: v("--font-mono") };
    const hints = new Map();
    let size = { dpr: 1, width: 0, height: 0 };
    let ground = null;
    let drawnKey = "";

    const padTop = 14;
    const padBottom = 4;
    // At least 20 m of vertical range, so a flat track reads flat here too.
    const range = Math.max(geo.relief, 200 / geo.quant);
    const X = (s) => (s / geo.length) * size.width;
    const Y = (z) => size.height - padBottom - (z / range) * (size.height - padTop - padBottom);

    const resize = () => {
      // Past 2× the extra pixels cost phones frame time without visible gain.
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const { width, height } = wrap.getBoundingClientRect();
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      size = { dpr, width, height };
      ground = null;
      drawnKey = "";
    };

    // The profile itself never changes: draw it once per size.
    const drawGround = () => {
      ground = document.createElement("canvas");
      ground.width = canvas.width;
      ground.height = canvas.height;
      const g = ground.getContext("2d");
      g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      g.beginPath();
      g.moveTo(0, size.height);
      geo.oz.forEach((z, i) => g.lineTo(X(geo.cum[i]), Y(z)));
      g.lineTo(size.width, Y(geo.oz[0]));
      g.lineTo(size.width, size.height);
      g.closePath();
      g.fillStyle = colours.area;
      g.fill();
      g.beginPath();
      geo.oz.forEach((z, i) => (i ? g.lineTo(X(geo.cum[i]), Y(z)) : g.moveTo(X(geo.cum[i]), Y(z))));
      g.lineTo(size.width, Y(geo.oz[0]));
      g.strokeStyle = colours.line;
      g.lineWidth = 1.5;
      g.stroke();
    };

    const draw = (t) => {
      const { dpr, width, height } = size;
      if (!width || !height) return;
      const key = `${replay.clock.version}:${focusRef.current}:${width}x${height}`;
      if (key === drawnKey) return;
      drawnKey = key;
      if (!ground) drawGround();

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(ground, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const focusN = focusRef.current;
      const dots = [];
      for (const d of manifest.drivers) {
        if (manifest.retired[d.number] != null && t > manifest.retired[d.number]) continue;
        const p = carAt(d.number, t);
        if (!p) continue;
        const near = nearestVertex(geo, p.x, p.y, hints.get(d.number) ?? -1);
        hints.set(d.number, near.i);
        if (near.dist * geo.quant > 150) continue; // in the pit lane or garage
        dots.push({ d, x: X(geo.cum[near.i]), y: Y(geo.oz[near.i]), focused: d.number === focusN });
      }
      dots.sort((a, b) => a.focused - b.focused);
      ctx.font = `600 10px ${colours.font}`;
      ctx.textBaseline = "middle";
      for (const { d, x, y, focused } of dots) {
        ctx.beginPath();
        ctx.arc(x, y, focused ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = d.colour ?? colours.dim;
        ctx.fill();
        ctx.lineWidth = focused ? 2 : 1;
        ctx.strokeStyle = focused ? colours.text : colours.bg;
        ctx.stroke();
        if (focused) {
          const right = x > width - 40;
          ctx.fillStyle = colours.text;
          ctx.textAlign = right ? "right" : "left";
          ctx.fillText(d.code, x + (right ? -8 : 8), y - 8);
          ctx.textAlign = "left";
        }
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    const off = replay.onFrame(draw);
    return () => {
      off();
      ro.disconnect();
    };
  }, [model, geo, replay]);

  if (!geo.hasElevation) return null;
  const [low, high] = geo.altitudeM;
  const relief = Math.round(high - low);
  return (
    <figure className={`rp-profile ${className}`}>
      <figcaption className="rp-profile__cap">
        <span>Elevation</span>
        <span className="mono">
          {Math.round(low)}–{Math.round(high)} m · {relief} m relief
        </span>
      </figcaption>
      <div ref={wrapRef} className="rp-profile__plot">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Elevation along the lap, ${relief} metres from the lowest to the highest point, with each car's position.`}
        />
      </div>
    </figure>
  );
}

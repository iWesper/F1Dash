// PROTOTYPE — throwaway, dev-only route. Compares three layouts for the race
// replay page on real baked data: /prototype/replay/:season/:round?variant=A

import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import "../../css/replay-prototype.css";
import { frameAt, telemetryAt, useClock, useReplayData, useReplayModel, useTelemetry } from "./useReplayPrototype";
import { VARIANTS } from "./ReplayPrototypeVariants";

const KEYS = Object.keys(VARIANTS);

const isTyping = (el) => el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

function Switcher({ current, onChange }) {
  useEffect(() => {
    const onKey = (e) => {
      if (isTyping(document.activeElement) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const i = KEYS.indexOf(current);
      onChange(KEYS[(i + (e.key === "ArrowRight" ? 1 : KEYS.length - 1)) % KEYS.length]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, onChange]);

  return (
    <nav className="rp-switcher" aria-label="Prototype variants">
      <span className="rp-switcher__hint">Prototype · ← →</span>
      <div className="seg seg--sm">
        {KEYS.map((k) => (
          <button key={k} type="button" className={`seg__btn ${k === current ? "is-active" : ""}`} onClick={() => onChange(k)} aria-pressed={k === current}>
            <span className="seg__text">
              {k} · {VARIANTS[k].name}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}

function Loaded({ data, variant }) {
  const { manifest, positions, base } = data;
  const model = useReplayModel(manifest, positions);
  const clock = useClock(manifest);
  const frame = useMemo(() => frameAt(model, clock.time), [model, clock.time]);
  const [trackMode, setTrackMode] = useState("3d");
  const [focus, setFocus] = useState(() => manifest.result?.[0]?.driver ?? manifest.drivers[0].number);
  const focusRow = frame.rows.find((r) => r.n === focus);
  const teleArrays = useTelemetry(base, manifest, focus);
  const tele = telemetryAt(teleArrays, clock.time);

  // Space toggles playback anywhere except on controls that use it themselves.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== " " || isTyping(document.activeElement) || document.activeElement?.tagName === "BUTTON") return;
      e.preventDefault();
      clock.setPlaying((p) => !p);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clock]);

  const { Component } = VARIANTS[variant];
  return <Component
      model={model}
      clock={clock}
      frame={frame}
      focus={focus}
      setFocus={setFocus}
      focusRow={focusRow}
      tele={tele}
      trackMode={trackMode}
      setTrackMode={setTrackMode}
    />;
}

export default function ReplayPrototype() {
  const { season, round, kind = "race" } = useParams();
  const [params, setParams] = useSearchParams();
  const variant = KEYS.includes(params.get("variant")) ? params.get("variant") : "A";
  const data = useReplayData(season, round, kind);

  const setVariant = (v) => {
    const next = new URLSearchParams(params);
    next.set("variant", v);
    setParams(next, { replace: true });
  };

  return (
    <div className={`rp rp--${variant}`}>
      {data.status === "loading" && <p className="rp-msg">Loading replay…</p>}
      {data.status === "error" && (
        <p className="rp-msg">
          Couldn't load {season}/{round}/{kind}. Run <code>npm run prototype:replay</code> first. ({String(data.error.message)})
        </p>
      )}
      {data.status === "ready" && <Loaded data={data} variant={variant} />}
      <Switcher current={variant} onChange={setVariant} />
    </div>
  );
}

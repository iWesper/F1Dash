// PROTOTYPE — throwaway. Widgets shared by the replay layout variants:
// the timeline, tyre and flag chips. The track lives in TrackView.jsx.

import { FaPause, FaPlay } from "react-icons/fa6";
import { COMPOUND, fmtClock, SPEEDS } from "./useReplayPrototype";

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

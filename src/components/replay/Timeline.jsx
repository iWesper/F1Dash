import { FaKeyboard, FaPause, FaPlay } from "react-icons/fa6";
import { SPEEDS } from "../../replay/clock";
import { fmtClock } from "../../replay/model";

/**
 * Play/pause, speed and a scrubber marked with lap ticks, neutralisation
 * bands, rain (a blue strip along the top) and the focused driver's pit
 * stops (above) and on-track passes (below: made in green, suffered in grey).
 * Flags and rain are known up front, like on a broadcast; the driver's own
 * stops and passes appear only once playback reaches them. Time on the slider
 * is linear: red-flag stoppages keep their real length and get a skip button.
 * Phones get one speed button that steps through the speeds.
 */
export function Timeline({ model, clock, state, frame, focus, onKeys, compact = false }) {
  const { manifest, lapTicks } = model;
  const { time, playing, speed } = state;
  const end = manifest.clock.end;
  const pct = (t) => `${(t / end) * 100}%`;
  const red = manifest.periods.find((p) => p.type === "RED" && time >= p.start && time < p.end);
  const beforeStart = time < model.start - 1;
  const raining = model.rain.some((r) => time >= r.start && time < r.end);
  const pits = (model.pitsBy.get(focus) ?? []).filter((p) => p.t <= time);
  const made = (model.passesMade.get(focus) ?? []).filter((o) => o.t <= time);
  const lost = (model.passesLost.get(focus) ?? []).filter((o) => o.t <= time);
  const nextSpeed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
  const clockText = fmtClock(time - model.start);

  return (
    <div className={`rp-timeline ${compact ? "rp-timeline--compact" : ""}`}>
      <button type="button" className="btn btn--icon rp-timeline__play" onClick={() => clock.toggle()} aria-label={playing ? "Pause (Space)" : "Play (Space)"}>
        {playing ? <FaPause aria-hidden="true" /> : <FaPlay aria-hidden="true" />}
      </button>
      <div className="seg seg--sm rp-timeline__speed" role="group" aria-label="Playback speed">
        {SPEEDS.map((s) => (
          <button key={s} type="button" className={`seg__btn ${speed === s ? "is-active" : ""}`} aria-pressed={speed === s} onClick={() => clock.setSpeed(s)}>
            <span className="seg__text mono">{s}×</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className="btn btn--sm rp-timeline__speedstep mono"
        onClick={() => clock.setSpeed(nextSpeed)}
        aria-label={`Playback speed ${speed}×. Change to ${nextSpeed}×`}
      >
        {speed}×
      </button>
      {onKeys && (
        <button
          type="button"
          className="btn btn--icon btn--sm rp-timeline__keys"
          onClick={onKeys}
          aria-label="Keyboard shortcuts (?)"
          title="Keyboard shortcuts (?)"
        >
          <FaKeyboard aria-hidden="true" />
        </button>
      )}
      <div className="rp-scrub">
        <div className="rp-scrub__bands" aria-hidden="true">
          <span className="rp-scrub__played" style={{ width: pct(time) }} />
          {manifest.periods.map((p) => (
            <span key={`${p.type}${p.start}`} className={`rp-band rp-band--${p.type}`} style={{ left: pct(p.start), width: pct(p.end - p.start) }} />
          ))}
          {model.rain.map((r) => (
            <span key={`rain${r.start}`} className="rp-band rp-band--rain" style={{ left: pct(r.start), width: pct(r.end - r.start) }} />
          ))}
          {lapTicks.map((l) => (
            <span key={l.lap} className={`rp-tick ${l.lap % 10 === 0 ? "rp-tick--major" : ""}`} style={{ left: pct(l.t) }} />
          ))}
          <span className="rp-tick rp-tick--start" style={{ left: pct(model.start) }} />
          {pits.map((p) => (
            <span key={p.t} className="rp-pitmark" style={{ left: pct(p.t) }} />
          ))}
          {made.map((o) => (
            <span key={`m${o.t}${o.passed}`} className="rp-passmark rp-passmark--made" style={{ left: pct(o.t) }} />
          ))}
          {lost.map((o) => (
            <span key={`l${o.t}${o.driver}`} className="rp-passmark" style={{ left: pct(o.t) }} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={end}
          step={1}
          value={time}
          onChange={(e) => clock.seek(Number(e.target.value))}
          aria-label="Race time"
          aria-valuetext={`${frame.lap ? `Lap ${frame.lap} of ${frame.totalLaps}` : "Before the start"}, ${clockText}${raining ? ", raining" : ""}`}
        />
      </div>
      <span className="rp-timeline__readout mono">{clockText}</span>
      {red && (
        <button type="button" className="btn btn--sm rp-timeline__skip" onClick={() => clock.seek(red.end)}>
          Skip to restart
        </button>
      )}
      {beforeStart && (
        <button type="button" className="btn btn--sm rp-timeline__skip" onClick={() => clock.seek(model.start)}>
          Skip to start
        </button>
      )}
    </div>
  );
}

import { stintsUpTo } from "../../replay/model";
import { rovingKeys } from "./ReplayParts";

const NAME = { SOFT: "Soft", MEDIUM: "Medium", HARD: "Hard", INTERMEDIATE: "Intermediate", WET: "Wet" };
const nameOf = (c) => NAME[c] ?? "Unknown";

/**
 * Tyre strategy so far: one row per driver in running order, each stint a
 * bar along the race distance in its compound's colour (outlined when the
 * set was used before). Only laps already driven are drawn.
 */
export function StrategyChart({ model, frame, focus, onFocus }) {
  const total = frame.totalLaps || 1;
  const pct = (lap) => `${(Math.min(lap, total) / total) * 100}%`;
  const rows = frame.rows.map((r) => ({ r, stints: stintsUpTo(model.stintsBy.get(r.n) ?? [], Math.max(1, r.lap)) }));

  return (
    <div className="rp-strat">
      <ol className="rp-strat__rows" onKeyDown={rovingKeys}>
        {rows.map(({ r, stints }) => (
          <li key={r.n} className={`rp-strat__row ${r.n === focus ? "is-focus" : ""} ${r.retired ? "is-out" : ""}`} style={{ "--team": r.colour }}>
            <button
              type="button"
              className="rp-strat__code"
              onClick={() => onFocus(r.n)}
              aria-pressed={r.n === focus}
              tabIndex={r.n === focus ? 0 : -1}
              data-roving
            >
              {r.code}
            </button>
            <span className="rp-strat__lane" aria-hidden="true">
              {stints.map((s) => (
                <span
                  key={s.from}
                  className={`rp-strat__stint rp-strat__stint--${(s.compound ?? "none").toLowerCase()} ${s.used ? "is-used" : ""}`}
                  style={{ left: pct(s.from), width: `calc(${pct(s.to - s.from)} - 2px)` }}
                />
              ))}
            </span>
            <span className="visually-hidden">
              {stints.length
                ? stints.map((s) => `${nameOf(s.compound)}${s.used ? " (used)" : ""}, laps ${s.from + 1} to ${s.current ? "now" : s.to}`).join("; ")
                : "No tyre data"}
            </span>
          </li>
        ))}
      </ol>
      <div className="rp-strat__axis mono" aria-hidden="true">
        <span>1</span>
        <span>{Math.round(total / 2)}</span>
        <span>{total}</span>
      </div>
      <span
        className="rp-strat__now"
        style={{ left: `calc(var(--rp-strat-code) + (100% - var(--rp-strat-code)) * ${Math.min(frame.lap, total) / total})` }}
        aria-hidden="true"
      />
    </div>
  );
}

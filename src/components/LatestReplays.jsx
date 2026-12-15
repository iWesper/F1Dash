import { Link } from "react-router";
import { FaPlay } from "react-icons/fa6";
import { replayPath, useReplayIndex } from "../replay/catalog";
import { Skeleton } from "./State";

const SHOWN = 4;

/** Race weekends with a replay, newest first; a sprint joins its race. */
function weekends(sessions) {
  const byKey = new Map();
  for (const s of sessions) {
    const key = `${s.season}/${s.round}`;
    const weekend = byKey.get(key) ?? { key, info: s, lightsOut: 0 };
    weekend[s.kind] = s;
    weekend.lightsOut = Math.max(weekend.lightsOut, Date.parse(s.lightsOut));
    byKey.set(key, weekend);
  }
  return [...byKey.values()].sort((a, b) => b.lightsOut - a.lightsOut);
}

/**
 * The four newest replays. Spoiler-free like every replay surface: names and
 * rounds only, no results. Hidden when the index can't load or is empty.
 */
export default function LatestReplays() {
  const index = useReplayIndex();

  if (index.isPending) {
    return (
      <section className="panel" aria-label="Replays">
        <Skeleton height={140} />
      </section>
    );
  }
  if (index.isError || index.sessions.length === 0) return null;

  const all = weekends(index.sessions);
  const races = index.sessions.filter((s) => s.kind === "race").length;
  const since = Math.min(...index.sessions.map((s) => s.season));

  return (
    <section className="panel" aria-labelledby="replays-title">
      <header className="panel__head">
        <div>
          <h2 className="panel__title" id="replays-title">
            Replays
          </h2>
          <p className="panel__meta">
            <span>{races}</span> {races === 1 ? "race" : "races"} since <span>{since}</span>
          </p>
        </div>
      </header>
      <ul className="latest">
        {all.slice(0, SHOWN).map(({ key, info, race, sprint }) => {
          const both = race && sprint;
          const name = `the ${info.season} ${info.raceName}`;
          return (
            <li key={key} className="latest__item">
              <div className="latest__name">
                <strong>{info.raceName}</strong>
                <span className="mono">
                  {info.season} · R{info.round}
                </span>
              </div>
              <div className="latest__actions">
                {[race, sprint].filter(Boolean).map((s) => (
                  <Link
                    key={s.kind}
                    className="btn btn--sm"
                    to={replayPath(s)}
                    viewTransition
                    aria-label={`Replay ${name}${both ? ` ${s.kind}` : ""}`}
                  >
                    <FaPlay aria-hidden="true" />
                    {both ? (s.kind === "race" ? "Race" : "Sprint") : "Replay"}
                  </Link>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <Link className="link-btn link-btn--sm latest__all" to="/replay" viewTransition>
        All replays
      </Link>
    </section>
  );
}

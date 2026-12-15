// /replay — every race and sprint with a baked replay, newest first.
// Spoiler-free by default: winners appear only when the reader asks.

import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { FaPlay, FaTrophy } from "react-icons/fa6";
import { fetchWinners } from "../../api/f1";
import { useDocumentTitle } from "../../hooks/useNow";
import { replayPath, useReplayIndex } from "../../replay/catalog";
import { countryToCode, Flag } from "../../utils/flags";
import { fmtDay, shortName } from "../../utils/race";
import { QueryError, Skeleton, State } from "../State";

// Kept for the tab only: a reveal shouldn't spoil races added next month.
const RESULTS_KEY = "replay.showResults";

const readFlag = () => {
  try {
    return sessionStorage.getItem(RESULTS_KEY) === "1";
  } catch {
    return false;
  }
};

function Winner({ season, round, enabled }) {
  const winners = useQuery({
    queryKey: ["winners", season],
    queryFn: ({ signal }) => fetchWinners(season, { signal }),
    enabled,
    staleTime: 60 * 60 * 1000,
  });
  if (!enabled) return null;
  if (winners.isPending) return <Skeleton width={110} height={36} />;
  const driver = winners.data?.[round];
  if (!driver) return null;
  return (
    <div className="race-card__winner">
      <span className="race-card__winner-label">
        <FaTrophy aria-hidden="true" /> Winner
      </span>
      <strong>{shortName(driver)}</strong>
    </div>
  );
}

export default function ReplayIndex() {
  useDocumentTitle("Race replays");
  const index = useReplayIndex();
  const [params] = useSearchParams();
  const [showResults, setShowResults] = useState(readFlag);

  const toggleResults = () => {
    const next = !showResults;
    setShowResults(next);
    try {
      sessionStorage.setItem(RESULTS_KEY, next ? "1" : "0");
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  };

  const seasons = [...new Set(index.sessions.map((s) => s.season))].sort((a, b) => b - a);
  const wanted = Number(params.get("season"));
  const season = seasons.includes(wanted) ? wanted : seasons[0];

  // One card per round, with the race and the sprint (if any) as actions.
  const rounds = [];
  for (const s of index.sessions.filter((x) => x.season === season)) {
    const card = rounds.find((r) => r.round === s.round);
    if (card) card[s.kind] = s;
    else rounds.push({ round: s.round, [s.kind]: s, info: s });
  }
  rounds.sort((a, b) => b.round - a.round);

  return (
    <main className="page replays" id="main">
      <div className="page__head">
        <div>
          <h1 className="page__title">Race replays</h1>
          <p className="page__sub">Every car, every lap, from the 2023 season on. Results stay hidden until you play them.</p>
        </div>
        <button type="button" className="btn" onClick={toggleResults}>
          {showResults ? "Hide results" : "Show results"}
        </button>
      </div>

      {index.isPending ? (
        <ul className="cal-list" role="status" aria-label="Loading replays">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} aria-hidden="true">
              <Skeleton height={104} radius={6} />
            </li>
          ))}
        </ul>
      ) : index.isError ? (
        <section className="panel state-panel">
          <QueryError what="Replays" error={index.error} onRetry={index.refetch} />
        </section>
      ) : seasons.length === 0 ? (
        <section className="panel state-panel">
          <State kind="empty" title="No replays yet">
            Races are processed once a day, usually within 24 hours of the chequered flag.
          </State>
        </section>
      ) : (
        <>
          {seasons.length > 1 && (
            <nav className="seg replays__seasons" aria-label="Season">
              {seasons.map((y) => (
                <Link
                  key={y}
                  to={`?season=${y}`}
                  replace
                  preventScrollReset
                  className={`seg__btn ${y === season ? "is-active" : ""}`}
                  aria-current={y === season ? "page" : undefined}
                >
                  <span className="seg__text mono">{y}</span>
                </Link>
              ))}
            </nav>
          )}

          <ul className="cal-list">
            {rounds.map(({ round, race, sprint, info }) => (
              <li key={round} className="race-card race-card--past replay-card">
                <div className="race-card__round">
                  <span className="race-card__round-num">{round}</span>
                  <span className="race-card__round-word">Round</span>
                </div>
                <div className="race-card__body">
                  <div className="race-card__heading">
                    <Flag code={countryToCode[info.country]} name={info.country} />
                    <h2 className="race-card__name">{info.raceName}</h2>
                  </div>
                  <p className="race-card__circuit">{info.circuit}</p>
                  <p className="race-card__date">
                    {fmtDay(new Date((race ?? sprint).lightsOut))} {season}
                  </p>
                </div>
                <div className="race-card__aside replay-card__aside">
                  <Winner season={season} round={round} enabled={showResults && Boolean(race)} />
                  <div className="replay-card__actions">
                    {sprint && (
                      <Link className="btn" to={replayPath(sprint)} viewTransition aria-label={`Replay the ${info.raceName} sprint`}>
                        <FaPlay aria-hidden="true" /> Sprint
                      </Link>
                    )}
                    {race && (
                      <Link className="btn" to={replayPath(race)} viewTransition aria-label={`Replay the ${info.raceName}`}>
                        <FaPlay aria-hidden="true" /> Race
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { FaPlay } from "react-icons/fa6";
import { useQuery } from "@tanstack/react-query";
import {
  fetchConstructorStandings,
  fetchDriverStandings,
  fetchLastRace,
  fetchNextRace,
  fetchSeasonWinners,
} from "../api/f1";
import { useReplayIndex } from "../replay/catalog";
import { racePhase, raceStart } from "../utils/race";
import { useDocumentTitle, useNow } from "../hooks/useNow";
import ErrorBoundary from "./ErrorBoundary";
import LastRace from "./LastRace";
import LatestReplays from "./LatestReplays";
import { CircuitStage, RaceHero, RaceName, WeatherStrip } from "./NextRace";
import Paddock from "./Paddock";
import SeasonStrip from "./SeasonStrip";
import StandingsBox from "./StandingsBox";
import { QueryError, Skeleton } from "./State";

const PHASES = ["buildup", "weekend", "result", "offseason"];

/** Off-season lead: who won, in place of a countdown to nothing. */
function SeasonReview({ race }) {
  const standings = useQuery({ queryKey: ["standings", "drivers"], queryFn: fetchDriverStandings });
  // Same key as the Teams tab, so the standings panel reuses this request.
  const teams = useQuery({ queryKey: ["standings", "teams"], queryFn: fetchConstructorStandings });
  const winners = useQuery({ queryKey: ["seasonWinners"], queryFn: fetchSeasonWinners });
  const replays = useReplayIndex();
  const champion = standings.data?.rows[0];
  const constructor = teams.data?.rows[0];
  // The season in three numbers, from data the strip and standings already load.
  const won = Object.values(winners.data ?? {});
  const replayed = replays.sessions.filter((s) => s.season === Number(race.season) && s.kind === "race").length;
  const stats = [
    ["Races", won.length],
    ["Different winners", new Set(won.map((d) => d.driverId)).size],
    ...(replayed ? [["Replays", replayed]] : []),
  ];
  return (
    <section className="panel panel--lead hero" aria-labelledby="hero-title">
      <p className="hero__kicker mono">{race.season} season complete</p>
      {champion ? (
        <>
          <h1 className="racename" id="hero-title">
            {champion.Driver.familyName}
            <span className="racename__gp"> is champion</span>
          </h1>
          <p className="hero__live hero__live--done">
            {champion.Driver.givenName} {champion.Driver.familyName} took the title with{" "}
            <strong className="mono">{champion.points}</strong> points and{" "}
            <strong className="mono">{champion.wins}</strong> wins for{" "}
            {champion.Constructors?.[champion.Constructors.length - 1]?.name}.
          </p>
        </>
      ) : (
        <RaceName race={race} id="hero-title" />
      )}
      {constructor && (
        <p className="hero__live hero__live--done">
          <strong>{constructor.Constructor.name}</strong> won the constructors' title with{" "}
          <strong className="mono">{constructor.points}</strong> points.
        </p>
      )}
      {won.length > 0 && (
        <dl className="hero__stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt className="label">{label}</dt>
              <dd className="mono">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {replays.sessions.length > 0 && (
        <div>
          <Link className="btn" to="/replay" viewTransition>
            <FaPlay aria-hidden="true" /> Browse every replay
          </Link>
        </div>
      )}
      <p className="hint">The new calendar appears here as soon as it's published.</p>
    </section>
  );
}

const Slot = ({ label, children, className = "" }) => (
  <div className={className}>
    <ErrorBoundary label={label}>{children}</ErrorBoundary>
  </div>
);

/**
 * Rows on a 12-column grid, top to bottom:
 *
 *   [ season bar                              ]
 *   [ lead 5 ][ stage 7                       ]
 *   [ standings 8            ][ rail 4        ]
 *   [ paddock                                 ]
 *
 * The stage plays a replay of the circuit the lead is about (or shows its
 * map). The rail stacks its panels at their natural height; the standings
 * panel stretches to the rail's bottom edge by showing as many driver rows
 * as fit. From 761 to 1100 px the standings take the full
 * width and the rail becomes two columns; below 761 px everything is one
 * column in this order.
 *
 *  phase      lead                           stage about   rail
 *  buildup    next race, schedule, weather   next race     last race, replays
 *  weekend    session countdown, weather     next race     last race, replays
 *  result     race result, replay button     last race     next race, replays
 *  offseason  champions, replay link         last race     last race, replays
 *
 * Append ?phase=buildup|weekend|result|offseason to preview a phase.
 */
const Dashboard = ({ setAlert }) => {
  useDocumentTitle(null);
  // Minute precision is enough to pick the phase; the countdown ticks on its own.
  const now = useNow(60000);
  const [params] = useSearchParams();
  const next = useQuery({ queryKey: ["nextRace"], queryFn: fetchNextRace });
  const last = useQuery({ queryKey: ["lastRace"], queryFn: fetchLastRace });
  // The rail's height sets how many standings rows fit beside it.
  const [railEl, setRailEl] = useState(null);

  let top;
  let rail = null;
  if (next.isPending) {
    top = (
      <>
        <span className="visually-hidden" role="status">
          Loading the next race
        </span>
        <Skeleton height={480} radius={6} />
        <Skeleton height={480} radius={6} />
      </>
    );
  } else if (next.isError) {
    top = (
      <section className="panel dash__full">
        <QueryError what="The next race" error={next.error} onRetry={next.refetch} />
      </section>
    );
  } else {
    const { race, isNext } = next.data;
    const forced = params.get("phase");
    const phase = PHASES.includes(forced)
      ? forced
      : racePhase({
          next: isNext ? race : null,
          lastStart: last.data ? raceStart(last.data.race) : null,
          now,
        });

    // Result and offseason look back, so the stage follows the last race.
    const looksBack = phase === "result" || phase === "offseason";
    const stageRace = looksBack ? last.data?.race ?? (last.isPending ? null : race) : race;

    let lead;
    if (phase === "offseason") {
      lead = <Slot label="the season review"><SeasonReview race={race} /></Slot>;
      rail = (
        <>
          <Slot label="the last race"><LastRace /></Slot>
          <Slot label="the replays"><LatestReplays /></Slot>
        </>
      );
    } else if (phase === "result") {
      lead = <Slot label="the race result"><LastRace lead /></Slot>;
      rail = (
        <>
          <Slot label="the next race"><RaceHero race={race} phase={phase} compact /></Slot>
          <Slot label="the replays"><LatestReplays /></Slot>
        </>
      );
    } else {
      lead = (
        <Slot label="the next race">
          <RaceHero race={race} phase={phase}>
            <WeatherStrip race={race} now={now} />
          </RaceHero>
        </Slot>
      );
      rail = (
        <>
          <Slot label="the last race"><LastRace /></Slot>
          <Slot label="the replays"><LatestReplays /></Slot>
        </>
      );
    }
    top = (
      <>
        {lead}
        <Slot label="the circuit">
          {stageRace ? <CircuitStage race={stageRace} /> : <Skeleton height={480} radius={6} />}
        </Slot>
      </>
    );
  }

  return (
    <main className="page dash" id="main">
      <ErrorBoundary label="the season strip">
        <SeasonStrip />
      </ErrorBoundary>
      <div className="dash__top">{top}</div>
      <div className={`dash__mid ${rail ? "" : "dash__mid--solo"}`}>
        <Slot label="the standings" className="dash__standings">
          <StandingsBox setAlert={setAlert} fitTo={railEl} />
        </Slot>
        {rail && (
          <div className="dash__rail" ref={setRailEl}>
            {rail}
          </div>
        )}
      </div>
      <Slot label="the paddock feed"><Paddock /></Slot>
    </main>
  );
};

export default Dashboard;

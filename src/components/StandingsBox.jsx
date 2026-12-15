import { useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useViewTransitionState } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { FaStar, FaRegStar } from "react-icons/fa";
import {
  fetchConstructorStandings,
  fetchDriverStandings,
  fetchStandingsAfter,
} from "../api/f1";
import { teamColour } from "../data/teams";
import { DUR, EASE_OUT, SPRING, fadeIn } from "../motion";
import { useAuth } from "./AuthProvider";
import { useFavorites } from "../hooks/useFavorites";
import { QueryError, SkeletonRows, State } from "./State";
import TitleFight from "./TitleFight";

// Fewest rows shown before "Show all". Ten is the points-paying positions.
// Beside the rail the table grows to the rail's height (see `useFitRows`).
const TOP_ROWS = 10;

// Where the rail sits beside the standings instead of under them.
const TWO_COLUMNS = "(min-width: 1101px)";

const TABS = [
  ["drivers", "Drivers"],
  ["teams", "Teams"],
  ["fight", "Title fight"],
];

/** Places gained (▲) or lost (▼) since the previous round. */
function Delta({ now, before }) {
  if (!before) return <span className="tower__delta" />;
  const d = before - now;
  if (d === 0)
    return (
      <span className="tower__delta eq">
        <span aria-hidden="true">–</span>
        <span className="visually-hidden">no change</span>
      </span>
    );
  return (
    <span className={`tower__delta mono ${d > 0 ? "up" : "dn"}`}>
      <span aria-hidden="true">{d > 0 ? "▲" : "▼"}</span>
      {Math.abs(d)}
      <span className="visually-hidden">{d > 0 ? " places gained" : " places lost"}</span>
    </span>
  );
}

function DriverRow({ row, leaderPts, before, favorites, onStar, showStar }) {
  const d = row.Driver;
  const to = `/driver/${d.driverId}`;
  // True while navigating to this driver's page: the name then carries a
  // view-transition-name, so the browser morphs it into the page title.
  const travelling = useViewTransitionState(to);
  const name = `${d.givenName} ${d.familyName}`;
  const pos = Number(row.position) || 0;
  const gap = leaderPts - Number(row.points);
  const isFav = favorites.isFavorite(d.driverId);
  const team = row.Constructors?.[row.Constructors.length - 1];

  return (
    <m.li layout transition={SPRING} className="tower__row" style={{ "--team": teamColour(team?.constructorId) }}>
      <span className="tower__pos mono">{pos || row.positionText}</span>
      <span className="tower__bar" aria-hidden="true" />
      <span className="tower__name">
        <Link
          to={to}
          viewTransition
          className="driver-link"
          style={travelling ? { viewTransitionName: "driver-name" } : undefined}
        >
          <span className="hide-sm">{d.givenName} </span>
          {d.familyName}
        </Link>
        <span className="tower__team hide-sm">{team?.name}</span>
      </span>
      <span className="tower__pts mono">{row.points}</span>
      <span className="tower__gap mono hide-sm">{gap > 0 ? `−${gap}` : "Leader"}</span>
      <Delta now={pos} before={before} />
      {showStar && (
        <m.button
          type="button"
          whileTap={{ scale: 0.85 }}
          className={`star-btn ${isFav ? "star-btn--on" : ""}`}
          aria-pressed={isFav}
          aria-label={`Favorite ${name}`}
          onClick={() => onStar(d, name)}
        >
          {isFav ? <FaStar aria-hidden="true" /> : <FaRegStar aria-hidden="true" />}
        </m.button>
      )}
    </m.li>
  );
}

/**
 * How many driver rows fit in `fitTo`'s height. The budget comes from the rail
 * element, which doesn't depend on this panel, so the stretched panel can't
 * feed back into its own row count. Returns TOP_ROWS without a rail or when
 * the rail is under the panel.
 */
function useFitRows({ fitTo, total, listRef, toggleRef }) {
  const [rows, setRows] = useState(TOP_ROWS);
  const toggleBlock = useRef(0);

  useLayoutEffect(() => {
    const media = window.matchMedia(TWO_COLUMNS);
    const measure = () => {
      const list = listRef.current;
      const panel = list?.closest(".panel");
      if (!fitTo || !media.matches || !panel || list.children.length < 2) {
        setRows(TOP_ROWS);
        return;
      }
      const [first, second] = list.children;
      const pitch = second.offsetTop - first.offsetTop;
      const gap = pitch - first.offsetHeight;
      const toggle = toggleRef.current;
      if (toggle) {
        toggleBlock.current = toggle.offsetHeight + parseFloat(getComputedStyle(toggle).marginTop);
      }
      const style = getComputedStyle(panel);
      const above = list.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      const below = parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth);
      const room = fitTo.offsetHeight - above - below;
      const fits = (space) => Math.floor((space + gap) / pitch);
      // When every driver fits there is no toggle to leave room for.
      const n = fits(room) >= total ? total : fits(room - toggleBlock.current);
      setRows(Math.min(total, Math.max(TOP_ROWS, n)));
    };
    measure();
    if (!fitTo) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(fitTo);
    media.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", measure);
    };
  }, [fitTo, total, listRef, toggleRef]);

  return rows;
}

function DriversTower({ data, setAlert, fitTo }) {
  const { user, enabled } = useAuth();
  const favorites = useFavorites({ setAlert });
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const listRef = useRef(null);
  const toggleRef = useRef(null);
  const shown = useFitRows({ fitTo, total: data.rows.length, listRef, toggleRef });
  const round = Number(data.round);

  // One extra request: positions after the previous round, for the ▲▼ column.
  const previous = useQuery({
    queryKey: ["standingsAfter", round - 1],
    queryFn: ({ signal }) => fetchStandingsAfter(round - 1, { signal }),
    enabled: round > 1,
    staleTime: Infinity,
  });

  const onStar = (driver, name) => {
    if (!user) {
      setAlert({ visible: true, message: "Sign in to save favorite drivers", color: "info" });
      navigate("/login", { state: { from: "/" }, viewTransition: true });
      return;
    }
    favorites.toggle(driver.driverId, name);
  };

  const towerClass = `tower ${enabled ? "tower--stars" : ""}`;
  const rest = data.rows.slice(shown);
  const renderRow = (row) => (
    <DriverRow
      key={row.Driver.driverId}
      row={row}
      leaderPts={Number(data.rows[0].points)}
      before={previous.data?.[row.Driver.driverId]}
      favorites={favorites}
      onStar={onStar}
      showStar={enabled}
    />
  );

  return (
    <>
      <div className="tower__head" aria-hidden="true">
        <span>Pos</span>
        <span />
        <span>Driver</span>
        <span>Pts</span>
        <span className="hide-sm">Gap</span>
        <span>+/−</span>
        {enabled && <span />}
      </div>
      <ol ref={listRef} className={towerClass} aria-label="Driver standings">
        {data.rows.slice(0, shown).map(renderRow)}
      </ol>
      {rest.length > 0 && (
        <>
          {/* The rest opens by height so the page below is pushed, not jumped. */}
          <AnimatePresence initial={false}>
            {expanded && (
              <m.div
                className="tower__more"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0, transition: { duration: DUR.base, ease: EASE_OUT } }}
                transition={{ duration: DUR.slow, ease: EASE_OUT }}
              >
                <ol
                  id="standings-rest"
                  className={towerClass}
                  start={shown + 1}
                  aria-label="Driver standings, continued"
                >
                  {rest.map(renderRow)}
                </ol>
              </m.div>
            )}
          </AnimatePresence>
          <button
            ref={toggleRef}
            type="button"
            className="tower__toggle"
            aria-expanded={expanded}
            aria-controls="standings-rest"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? `Show top ${shown} only` : `Show all ${data.rows.length} drivers`}
          </button>
        </>
      )}
    </>
  );
}

function TeamsTower({ data }) {
  const leaderPts = Number(data.rows[0].points);
  return (
    <>
      <div className="tower__head tower__head--teams" aria-hidden="true">
        <span>Pos</span>
        <span />
        <span>Team</span>
        <span>Pts</span>
        <span className="hide-sm">Gap</span>
        <span>Wins</span>
      </div>
      <ol className="tower tower--teams" aria-label="Constructor standings">
        {data.rows.map((team) => {
          const gap = leaderPts - Number(team.points);
          return (
            <li
              key={team.Constructor.constructorId}
              className="tower__row"
              style={{ "--team": teamColour(team.Constructor.constructorId) }}
            >
              <span className="tower__pos mono">{team.position ?? team.positionText}</span>
              <span className="tower__bar" aria-hidden="true" />
              <span className="tower__name">{team.Constructor.name}</span>
              <span className="tower__pts mono">{team.points}</span>
              <span className="tower__gap mono hide-sm">{gap > 0 ? `−${gap}` : "Leader"}</span>
              <span className="tower__delta mono">
                {team.wins}
                <span className="visually-hidden"> wins</span>
              </span>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** `fitTo`: the element whose height the Drivers table fills (the dashboard's rail). */
const StandingsBox = ({ setAlert, fitTo = null }) => {
  const [tab, setTab] = useState("drivers");
  const drivers = useQuery({ queryKey: ["standings", "drivers"], queryFn: fetchDriverStandings });
  // Teams load only once that tab is opened — saves a request on every visit.
  const teams = useQuery({
    queryKey: ["standings", "teams"],
    queryFn: fetchConstructorStandings,
    enabled: tab === "teams",
  });
  const meta = drivers.data ?? teams.data;
  const active = tab === "teams" ? teams : drivers;

  const onKeyDown = (e) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    const i = TABS.findIndex(([id]) => id === tab);
    const next = TABS[(i + dir + TABS.length) % TABS.length][0];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  return (
    <section className="panel standings" aria-labelledby="standings-title">
      <header className="panel__head">
        <div>
          <h2 className="panel__title" id="standings-title">
            Championship
          </h2>
          {meta && (
            <p className="panel__meta">
              {meta.season} · after round {meta.round}
            </p>
          )}
        </div>
        <div className="seg" role="tablist" aria-label="Standings view">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls="standings-panel"
              tabIndex={tab === id ? 0 : -1}
              className={`seg__btn ${tab === id ? "is-active" : ""}`}
              onClick={() => setTab(id)}
              onKeyDown={onKeyDown}
            >
              {/* The pill slides between tabs; the content below swaps instantly. */}
              {tab === id && <m.span layoutId="standings-pill" className="seg__pill" transition={SPRING} />}
              <span className="seg__text">{label}</span>
            </button>
          ))}
        </div>
      </header>

      <div id="standings-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === "fight" ? (
          <TitleFight />
        ) : active.isPending ? (
          <SkeletonRows rows={TOP_ROWS} label="Loading standings" />
        ) : active.isError ? (
          <QueryError what="Standings" error={active.error} onRetry={active.refetch} />
        ) : active.data.rows.length === 0 ? (
          <State kind="empty" title="No standings yet">
            The championship table appears after the first race of the season.
          </State>
        ) : (
          <m.div {...fadeIn}>
            {tab === "drivers" ? (
              <DriversTower data={active.data} setAlert={setAlert} fitTo={fitTo} />
            ) : (
              <TeamsTower data={active.data} />
            )}
          </m.div>
        )}
      </div>
    </section>
  );
};

export default StandingsBox;

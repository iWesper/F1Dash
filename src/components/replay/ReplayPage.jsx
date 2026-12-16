// /replay/:season/:round/:kind? — replays one baked race or sprint.
// Loads the manifest (JSON) and positions (binary, decoded in a worker),
// then hands a model and a shared playback clock to the chosen view.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { FaVolumeHigh } from "react-icons/fa6";
import { useQuery } from "@tanstack/react-query";
import { NotFoundError } from "../../api/http";
import { fetchSeasonSchedule } from "../../api/f1";
import { raceStart } from "../../utils/race";
import { SPEEDS } from "../../replay/clock";
import { createModel, fmtGap, frameAt, raceControlAt, telemetryAt } from "../../replay/model";
import { FIRST_REPLAY_SEASON, replayPath, useReplayIndex } from "../../replay/catalog";
import { fetchManifest, fetchPositions, fetchTelemetry } from "../../replay/source";
import { sectorBoundaries, trackGeometry } from "../../replay/track";
import { QueryError, State } from "../State";
import { FLAG_LABEL, FocusLine, KeysDialog, RaceStatus, TrackOutline } from "./ReplayParts";
import { Timeline } from "./Timeline";
import { useClockState, useReplayClock } from "./useReplayClock";
import { VIEWS } from "./ReplayViews";
import "../../css/replay.css";

// In em (16px each at default text size) so larger text moves to the narrower layouts, as zoom does.
const PHONE = "(max-width: 47.5em)";
// A phone on its side: matches the short-landscape block in replay.css.
const SHORT_LANDSCAPE = "(orientation: landscape) and (max-height: 30em)";

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: preferences just don't persist */
    }
  },
};

function useMedia(query) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

const isTyping = (el) =>
  el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && el.type !== "range"));

/** One sentence per moment, read out on request: the tower is too busy to be a live region. */
function describe(frame, focusRow, flagLabel) {
  const top = frame.rows
    .filter((r) => r.rank)
    .slice(0, 3)
    .map((r) => `${r.rank} ${r.name}${r.rank > 1 ? ` ${fmtGap(r)}` : ""}`);
  const focus = focusRow ? ` Focused: ${focusRow.name}, ${focusRow.rank ? `P${focusRow.rank}, ${fmtGap(focusRow)}` : "out"}.` : "";
  return `Lap ${frame.lap} of ${frame.totalLaps}, ${flagLabel}. ${top.join(", ")}.${focus}`;
}

/** Race name and where it ran; shared by the page and its loading state. */
function ReplayTitle({ session: s, kind }) {
  return (
    <div className="rp-head__title">
      <h1 className="rp-head__name">
        {s.raceName}
        {kind === "sprint" && <span className="rp-head__kind"> Sprint</span>}
      </h1>
      <p className="rp-head__meta mono">
        {s.season} · R{s.round} · {s.circuit}
      </p>
    </div>
  );
}

/**
 * The manifest (small) arrives well before the car positions (most of the
 * download), and it already holds the race and the track outline: show those
 * while the cars load instead of a bare spinner.
 */
function ReplayLoading({ manifest, kind }) {
  return (
    <main className="rp rp--loading" id="main">
      <header className="rp-head">
        <ReplayTitle session={manifest.session} kind={kind} />
      </header>
      <div className="rp-loading">
        <TrackOutline outline={manifest.track.outline} className="rp-loading__track" />
        <div className="rp-loading__note" role="status">
          <span className="spinner" aria-hidden="true" />
          Loading cars…
        </div>
      </div>
    </main>
  );
}

function Replay({ manifest, positions, season, round, kind }) {
  const model = useMemo(() => createModel(manifest, positions), [manifest, positions]);
  const geo = useMemo(() => {
    const g = trackGeometry(manifest);
    return { ...g, sectorEnds: sectorBoundaries(g, manifest.laps, model.carAt) };
  }, [manifest, model]);
  const [params, setParams] = useSearchParams();
  const isPhone = useMedia(PHONE);

  const patchParams = useCallback(
    (patch) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v == null) next.delete(k);
            else next.set(k, String(v));
          }
          return next;
        },
        { replace: true, preventScrollReset: true },
      ),
    [setParams],
  );

  // ?t= is seconds from lights out, so a shared link survives re-bakes.
  const initialT = useMemo(() => {
    const t = Number(params.get("t"));
    return params.has("t") && Number.isFinite(t) ? model.start + t : undefined;
    // Only read on mount; later changes come from the clock itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);
  // The last chosen speed, read once per session (Number(null) is 0, which useReplayClock maps to the default 8).
  const savedSpeed = useMemo(() => Number(store.get("replay.speed")), [model]);
  const replay = useReplayClock(model, initialT, savedSpeed);
  const { clock } = replay;
  const state = useClockState(replay);

  // Remember the playback speed, like the chosen view.
  useEffect(() => {
    store.set("replay.speed", String(state.speed));
  }, [state.speed]);
  const frame = useMemo(() => frameAt(model, state.time), [model, state.time]);
  const raceControl = useMemo(() => raceControlAt(manifest, state.time, 8), [manifest, state.time]);

  // Focus: ?driver=, else the pole sitter (giving nothing about the result away).
  const pole = useMemo(() => [...model.startPos].sort((a, b) => a[1] - b[1])[0]?.[0] ?? manifest.drivers[0].number, [model, manifest]);
  const paramDriver = Number(params.get("driver"));
  const focus = model.info.has(paramDriver) ? paramDriver : pole;
  const setFocus = useCallback((n) => patchParams({ driver: n === pole ? null : n }), [patchParams, pole]);
  const focusRow = frame.rows.find((r) => r.n === focus);

  const savedView = params.get("view") ?? store.get("replay.view");
  const wanted = VIEWS[savedView] ? savedView : "track";
  const view = isPhone && VIEWS[wanted].desktopOnly ? "track" : wanted;
  const setView = (v) => {
    store.set("replay.view", v);
    patchParams({ view: v });
  };

  const [trackMode, setTrackModeState] = useState(() => store.get("replay.track") ?? (geo.hasElevation ? "3d" : "2d"));
  const setTrackMode = (m) => {
    store.set("replay.track", m);
    setTrackModeState(m);
  };
  const [follow, setFollow] = useState(false);

  // Written every few seconds while playing and once playback rests, so the address bar is always close to the current moment.
  // lastWrite is wall-clock time (performance.now()) of the last ?t= write, so playing throttles to one write per 5 s.
  const lastWrite = useRef(0);
  useEffect(() => {
    const t = Math.round(state.time - model.start);
    const value = t === 0 ? null : String(t);
    if (value === params.get("t")) return undefined;
    if (state.playing) {
      // Not due yet: the next state update (10 a second) checks again.
      if (performance.now() - lastWrite.current < 5000) return undefined;
      lastWrite.current = performance.now();
      patchParams({ t: value });
      return undefined;
    }
    const id = setTimeout(() => {
      lastWrite.current = performance.now();
      patchParams({ t: value });
    }, 400);
    return () => clearTimeout(id);
  }, [state.playing, state.time, model, params, patchParams]);

  // Telemetry for the focused car, one file per driver, on demand.
  const teleFile = manifest.files.telemetry?.[focus];
  const teleQuery = useQuery({
    queryKey: ["replay", season, round, kind, teleFile],
    queryFn: fetchTelemetry,
    enabled: Boolean(teleFile),
    staleTime: Infinity,
    gcTime: 5 * 60 * 1000,
  });
  const tele = telemetryAt(teleQuery.data?.arrays, state.time);
  const teleStatus = !teleFile ? "none" : teleQuery.isError ? "error" : teleQuery.isPending ? "loading" : "ready";

  const [keysOpen, setKeysOpen] = useState(false);

  // Keyboard: Space, ←/→ (±5 s), Shift+←/→ (±1 lap), [ and ] (speed), F (follow), ? (this list).
  // +/−/0 (map zoom and reset) are handled by TrackCanvas itself.
  // Listed in KeysDialog: keep the two in step.
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(document.activeElement)) return;
      if (document.querySelector("dialog[open]")) return; // the shortcut list or search is on top
      const tag = document.activeElement?.tagName;
      const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (e.key === "Tab") clicked = null;
      if (e.key === " ") {
        // Space activates a control the keyboard reached; after a mouse click on it, it still plays and pauses.
        // (:focus-visible can't tell: the key press itself turns it on.)
        if (tag === "BUTTON" && document.activeElement !== clicked) return;
        e.preventDefault();
        clock.toggle();
      } else if (dir) {
        e.preventDefault();
        clock.seek(e.shiftKey ? model.lapStep(clock.time, dir) : clock.time + 5 * dir);
      } else if (e.key === "[" || e.key === "]") {
        const i = SPEEDS.indexOf(clock.speed) + (e.key === "]" ? 1 : -1);
        clock.setSpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i))]);
      } else if (e.key === "f" || e.key === "F") {
        setFollow((f) => !f);
      } else if (e.key === "?") {
        setKeysOpen(true);
      }
    };
    let clicked = null;
    const onPointer = (e) => (clicked = e.target.closest?.("button") ?? null);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [clock, model]);

  // Race control is announced while it can be followed (1–2×); faster, it'd be noise.
  const [rcAnnounce, setRcAnnounce] = useState("");
  const latest = raceControl[0];
  useEffect(() => {
    if (latest && state.playing && state.speed <= 2) setRcAnnounce(`Race control: ${latest.message}`);
    // Announce on a new message only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest?.t, latest?.message]);
  const [announce, setAnnounce] = useState("");

  const s = manifest.session;
  // Both sessions of a sprint weekend, when both are baked: switch without the index.
  const weekend = useReplayIndex().find(season, round);
  const otherKind = kind === "sprint" ? "race" : "sprint";
  // The other session of the weekend keeps the view and the focused driver (car numbers are the same).
  const keep = new URLSearchParams();
  for (const k of ["view", "driver"]) if (params.get(k)) keep.set(k, params.get(k));
  const keepQuery = keep.toString();
  const keepView = keepQuery ? `?${keepQuery}` : "";

  useEffect(() => {
    const prev = document.title;
    document.title = `${s.season} ${s.raceName}${kind === "sprint" ? " Sprint" : ""} replay · F1 Dash`;
    return () => {
      document.title = prev;
    };
  }, [s, kind]);

  // On a phone held sideways the site bar would take a fifth of the height:
  // scroll it away when the replay opens or the phone turns, so the replay fills the screen.
  useEffect(() => {
    const mq = window.matchMedia(SHORT_LANDSCAPE);
    const fit = () => {
      if (mq.matches && window.scrollY < 4) document.querySelector(".rp-head")?.scrollIntoView({ block: "start" });
    };
    fit();
    mq.addEventListener("change", fit);
    return () => mq.removeEventListener("change", fit);
  }, []);

  const { Component } = VIEWS[view];
  const props = {
    model,
    geo,
    replay,
    frame,
    raceControl,
    focus,
    setFocus,
    focusRow,
    tele,
    teleStatus,
    teleRetry: teleQuery.refetch,
    trackMode,
    setTrackMode,
    follow,
    setFollow,
    isPhone,
  };

  return (
    <main className={`rp rp--${view}`} id="main">
      <header className="rp-head">
        <ReplayTitle session={s} kind={kind} />
        <RaceStatus frame={frame} model={model} clock={clock} />
        <div className="rp-head__tools">
          {weekend[otherKind] && (
            <nav className="seg seg--sm rp-head__kinds" aria-label="Session">
              {["sprint", "race"].map((k) => (
                <Link
                  key={k}
                  to={`${replayPath({ season, round, kind: k })}${keepView}`}
                  replace
                  viewTransition
                  className={`seg__btn ${kind === k ? "is-active" : ""}`}
                  aria-current={kind === k ? "page" : undefined}
                >
                  <span className="seg__text">{k === "race" ? "Race" : "Sprint"}</span>
                </Link>
              ))}
            </nav>
          )}
          <div className="seg seg--sm" role="group" aria-label="View">
            {Object.entries(VIEWS)
              .filter(([, v]) => !(isPhone && v.desktopOnly))
              .map(([id, v]) => (
                <button key={id} type="button" className={`seg__btn ${view === id ? "is-active" : ""}`} aria-pressed={view === id} onClick={() => setView(id)}>
                  <span className="seg__text">{v.label}</span>
                </button>
              ))}
          </div>
          <button
            type="button"
            className="btn btn--sm rp-head__announce"
            aria-label="Read race state"
            onClick={() => {
              const text = describe(frame, focusRow, frame.flag === "GREEN" ? "green flag" : FLAG_LABEL[frame.flag].toLowerCase());
              // Clear then set, so pressing again re-announces the same text.
              setAnnounce("");
              requestAnimationFrame(() => setAnnounce(text));
            }}
          >
            <FaVolumeHigh aria-hidden="true" />
            <span className="rp-head__announce-text">Read race state</span>
          </button>
        </div>
      </header>

      <Component {...props} />

      <div className="rp-dock">
        <FocusLine row={focusRow} tele={tele} />
        <Timeline model={model} clock={clock} state={state} frame={frame} focus={focus} onKeys={() => setKeysOpen(true)} />
        {/* OpenF1's licence asks for credit wherever its data is shown; the dock is on screen in every view. */}
        <p className="rp-credit">
          Data:{" "}
          <a href="https://openf1.org" rel="noreferrer">
            OpenF1
          </a>{" "}
          (
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" rel="noreferrer">
            CC BY-NC-SA 4.0
          </a>
          ) ·{" "}
          <Link to="/credits" viewTransition>
            Credits
          </Link>
        </p>
      </div>
      <KeysDialog open={keysOpen} onClose={() => setKeysOpen(false)} />

      <div className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </div>
      <div className="visually-hidden" aria-live="polite">
        {rcAnnounce}
      </div>
    </main>
  );
}

/** Names the replay in the page heading; falls back when the URL has no valid season or round. */
function replayHeading(season, round, kind) {
  if (!Number.isInteger(season) || !Number.isInteger(round)) return "Race replay";
  return `${season} round ${round} ${kind === "sprint" ? "sprint replay" : "replay"}`;
}

/** Shell for the states without a replay. The visually hidden h1 gives the page a heading and a focus target. */
function Message({ season, round, kind, children }) {
  return (
    <main className="page" id="main">
      <h1 className="visually-hidden">{replayHeading(season, round, kind)}</h1>
      <section className="panel state-panel">{children}</section>
    </main>
  );
}

/**
 * No file for this session. The season's calendar says why: the round doesn't
 * exist, the weekend had no sprint, the race hasn't run yet, or it simply
 * hasn't been processed. Until the calendar answers, assume the last.
 */
function NoReplay({ season, round, kind }) {
  const schedule = useQuery({
    queryKey: ["schedule", season],
    queryFn: ({ signal }) => fetchSeasonSchedule(season, { signal }),
    staleTime: 60 * 60 * 1000,
  });
  const races = schedule.data;
  const race = races?.find((r) => Number(r.round) === round);
  const calendar = { label: "Season calendar", to: "/calendar" };
  let title = "Replay not ready yet";
  let body = "Replays are processed on the Monday after each race weekend.";
  let action = { label: "All replays", to: `/replay?season=${season}` };
  if (races && !race) {
    title = `No round ${round} in ${season}`;
    body = races.length ? `The ${season} season has ${races.length} rounds.` : `There's no ${season} calendar yet.`;
  } else if (race && kind === "sprint" && !race.Sprint) {
    title = "No sprint this weekend";
    body = `The ${season} ${race.raceName} had no sprint race.`;
    action = { label: "Replay the race", to: replayPath({ season, round, kind: "race" }) };
  } else if (race && raceStart(race) > new Date()) {
    title = "This race hasn't happened yet";
    body = `The replay appears on the Monday after the ${race.raceName}.`;
    action = calendar;
  } else if (race && Date.now() - raceStart(race) > 3 * 86400e3) {
    // Past Monday's run and Tuesday's catch-up: OpenF1's data was missing or incomplete.
    title = "Replay not available";
    body = `The ${season} ${race.raceName} hasn't been processed, usually because OpenF1's data for it is incomplete. Missing races are retried for two weeks.`;
  }
  return (
    <Message season={season} round={round} kind={kind}>
      <State kind="empty" level={2} title={title} action={action}>
        {body}
      </State>
    </Message>
  );
}

export default function ReplayPage() {
  const { season: seasonParam, round: roundParam, kind = "race" } = useParams();
  const season = Number(seasonParam);
  const round = Number(roundParam);
  const valid = Number.isInteger(season) && Number.isInteger(round) && round > 0 && (kind === "race" || kind === "sprint");
  const supported = valid && season >= FIRST_REPLAY_SEASON;

  const manifestQuery = useQuery({
    queryKey: ["replay", season, round, kind],
    queryFn: fetchManifest,
    enabled: supported,
    staleTime: Infinity,
  });
  const positionsFile = manifestQuery.data?.files.positions;
  const positionsQuery = useQuery({
    queryKey: ["replay", season, round, kind, positionsFile],
    queryFn: fetchPositions,
    enabled: Boolean(positionsFile),
    staleTime: Infinity,
    gcTime: 5 * 60 * 1000,
  });

  if (!valid) {
    return (
      <Message season={season} round={round} kind={kind}>
        <State kind="empty" level={2} title="No such replay" action={{ label: "Season calendar", to: "/calendar" }}>
          Replay links look like /replay/2024/12, or /replay/2024/6/sprint for a sprint.
        </State>
      </Message>
    );
  }
  if (!supported) {
    return (
      <Message season={season} round={round} kind={kind}>
        <State kind="empty" level={2} title="No replay for this season" action={{ label: "Season calendar", to: "/calendar" }}>
          Car positions are only published from the 2023 season onwards.
        </State>
      </Message>
    );
  }
  const error = manifestQuery.error ?? positionsQuery.error;
  if (error instanceof NotFoundError) return <NoReplay season={season} round={round} kind={kind} />;
  if (error) {
    return (
      <Message season={season} round={round} kind={kind}>
        <QueryError what="Replay" level={2} error={error} onRetry={() => (manifestQuery.error ? manifestQuery.refetch() : positionsQuery.refetch())} />
      </Message>
    );
  }
  if (manifestQuery.data && !positionsQuery.data) return <ReplayLoading manifest={manifestQuery.data} kind={kind} />;
  if (!manifestQuery.data) {
    return (
      <Message season={season} round={round} kind={kind}>
        <State kind="loading" level={2}>
          Loading replay…
        </State>
      </Message>
    );
  }
  return <Replay key={`${season}/${round}/${kind}`} manifest={manifestQuery.data} positions={positionsQuery.data} season={season} round={round} kind={kind} />;
}

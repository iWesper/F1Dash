// A small autoplaying preview of a replay: the first laps of a race on a loop,
// for the dashboard's stage. It shares the replay page's query keys, so
// opening the full replay reuses what was downloaded here.
//
// Loading is staged: the manifest first (it holds the track outline, drawn at
// once), then the car positions once the browser is idle and the teaser is
// near the viewport, and never with Save-Data on.

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { FaPause, FaPlay } from "react-icons/fa6";
import { useQuery } from "@tanstack/react-query";
import { createClock } from "../../replay/clock";
import { replayPath } from "../../replay/catalog";
import { createModel, frameAt } from "../../replay/model";
import { fetchManifest, fetchPositions } from "../../replay/source";
import { trackGeometry } from "../../replay/track";
import { TrackOutline } from "./ReplayParts";
import { TrackCanvas } from "./TrackCanvas";
import { useClockState } from "./useReplayClock";
import "../../css/replay.css";
import "../../css/replay-teaser.css";

const PREVIEW_LAPS = 3;
const FALLBACK_S = 300; // seconds after lights out, when the lap rows don't reach the end of lap 3
const SPEED = 8;
const MAX_FPS = 30;
const REDUCED_START_S = 20; // reduced motion: the still frame shown until the user presses play
const WIDE_PX = 600; // below this the stage is 4:3 and drawn flat
const NEAR = "200px";

/** True while the element is within `margin` of the viewport. */
function useInView(ref, { margin = "0px" } = {}) {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return undefined;
    }
    const io = new IntersectionObserver((entries) => setInView(entries[entries.length - 1].isIntersecting), { rootMargin: margin, threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin]);
  return inView;
}

/** True once the page has loaded and the browser has a spare moment. */
function useIdle() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let cancel = () => {};
    const whenIdle = () => {
      if (typeof requestIdleCallback === "function") {
        const id = requestIdleCallback(() => setIdle(true), { timeout: 4000 });
        cancel = () => cancelIdleCallback(id);
      } else {
        const id = setTimeout(() => setIdle(true), 1);
        cancel = () => clearTimeout(id);
      }
    };
    if (document.readyState === "complete") {
      whenIdle();
    } else {
      window.addEventListener("load", whenIdle, { once: true });
      cancel = () => window.removeEventListener("load", whenIdle);
    }
    return () => cancel();
  }, []);
  return idle;
}

function useTabVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

/** Width of an element in px, updated on resize. */
function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** End of the leader's lap `PREVIEW_LAPS` on the session clock: the first car to finish it. */
function previewEnd(model) {
  const { laps, lapFields } = model.manifest;
  const [iLap, iStart, iDur] = ["lap", "start", "duration"].map((f) => lapFields.indexOf(f));
  let end = Infinity;
  for (const rows of Object.values(laps)) {
    const row = rows.find((r) => r[iLap] === PREVIEW_LAPS);
    if (row && row[iStart] != null && row[iDur]) end = Math.min(end, row[iStart] + row[iDur]);
  }
  const t = Number.isFinite(end) ? end : model.start + FALLBACK_S;
  return Math.min(model.end, t);
}

/**
 * The playback loop. Runs only while `active` (on screen, tab visible) and
 * steps at most MAX_FPS times a second; the canvas redraws only when the
 * clock changed. Returns the `{ clock, onFrame }` pair the canvas expects.
 */
function useLoop(model, { active, userPaused, reduced }) {
  const clock = useMemo(
    () =>
      createClock({
        start: reduced ? model.start + REDUCED_START_S : model.start,
        end: previewEnd(model),
        rewindTo: model.start,
        speed: SPEED,
      }),
    // Only the first render decides the starting point; later reduced-motion changes don't move the clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model],
  );
  const frames = useRef(new Set());
  const replay = useMemo(() => ({ clock, onFrame: (fn) => (frames.current.add(fn), () => frames.current.delete(fn)) }), [clock]);
  const running = active && !userPaused;

  useEffect(() => {
    if (running) clock.play();
    else clock.pause();
  }, [clock, running]);

  useEffect(() => {
    if (!active) return undefined;
    let raf;
    let last = performance.now();
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const dt = (now - last) / 1000;
      if (dt < 1 / MAX_FPS - 0.002) return;
      last = now;
      if (clock.playing && !clock.advance(Math.min(0.25, dt)) && !userPaused) clock.play(); // end of the loop: back to lights out
      frames.current.forEach((fn) => fn(clock.time, now));
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [clock, active, userPaused]);

  return replay;
}

function Playback({ manifest, positions, session, wide, active, onToggle, userPaused, reduced, linkTo, label, onOpen }) {
  const model = useMemo(() => createModel(manifest, positions), [manifest, positions]);
  const geo = useMemo(() => trackGeometry(manifest), [manifest]);
  const replay = useLoop(model, { active, userPaused, reduced });
  const { time } = useClockState(replay, 100);
  const lap = Math.max(1, frameAt(model, time).lap);
  return (
    <>
      <div className="rt__stage-hit" onClick={onOpen}>
        <TrackCanvas
          preview
          model={model}
          geo={geo}
          replay={replay}
          mode={geo.hasElevation && wide ? "3d" : "2d"}
          label={`Cars on track in the first laps of the ${label}`}
        />
      </div>
      <Overlay session={session} lap={`Lap ${lap}/${manifest.session.totalLaps}`} linkTo={linkTo} paused={userPaused} onToggle={onToggle} />
    </>
  );
}

function Overlay({ session, lap, linkTo, paused, onToggle, note }) {
  return (
    <div className="rt__overlay">
      <div className="rt__info">
        {lap && <span className="rt__lap mono">{lap}</span>}
        <span className="rt__name">
          {session.season} · {session.raceName}
          {session.kind === "sprint" && " · Sprint"}
        </span>
      </div>
      {onToggle && (
        <button type="button" className="btn btn--icon btn--sm rt__toggle" onClick={onToggle} aria-label={paused ? "Play preview" : "Pause preview"}>
          {paused ? <FaPlay aria-hidden="true" /> : <FaPause aria-hidden="true" />}
        </button>
      )}
      <Link to={linkTo} viewTransition className="btn btn--primary rt__watch">
        ▶ Watch the replay
      </Link>
      {note && <p className="hint rt__note">{note}</p>}
    </div>
  );
}

export default function ReplayTeaser({ session }) {
  const { season, round, kind } = session;
  const navigate = useNavigate();
  const rootRef = useRef(null);
  const near = useInView(rootRef, { margin: NEAR });
  const visible = useInView(rootRef);
  const tabVisible = useTabVisible();
  const idle = useIdle();
  const width = useWidth(rootRef);
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const [userPaused, setUserPaused] = useState(reduced);
  const saveData = Boolean(navigator.connection?.saveData);

  const manifestQuery = useQuery({
    queryKey: ["replay", season, round, kind],
    queryFn: fetchManifest,
    staleTime: Infinity,
  });
  const manifest = manifestQuery.data;
  const positionsFile = manifest?.files.positions;
  const positionsQuery = useQuery({
    queryKey: ["replay", season, round, kind, positionsFile],
    queryFn: fetchPositions,
    enabled: Boolean(positionsFile) && idle && near && !saveData,
    staleTime: Infinity,
    gcTime: 5 * 60 * 1000,
  });

  const linkTo = replayPath(session);
  const label = `${season} ${session.raceName}${kind === "sprint" ? " Sprint" : ""}`;
  const failed = manifestQuery.isError || positionsQuery.isError;
  const open = () => navigate(linkTo, { viewTransition: true });
  const toggle = () => setUserPaused((p) => !p);

  let body;
  if (manifest && positionsQuery.data) {
    body = (
      <Playback
        manifest={manifest}
        positions={positionsQuery.data}
        session={session}
        wide={width >= WIDE_PX}
        active={visible && tabVisible}
        userPaused={userPaused}
        reduced={reduced}
        onToggle={toggle}
        onOpen={open}
        linkTo={linkTo}
        label={label}
      />
    );
  } else {
    body = (
      <>
        {manifest && (
          <div className="rt__stage-hit" onClick={open}>
            <TrackOutline outline={manifest.track.outline} className="rt__outline" />
          </div>
        )}
        <Overlay session={session} linkTo={linkTo} note={failed ? "Preview unavailable" : null} />
      </>
    );
  }

  return (
    <div className="rt" ref={rootRef}>
      <div className="rt__stage">{body}</div>
    </div>
  );
}

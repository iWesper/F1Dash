// The replay's three views over the same state. Track puts the map first,
// Timing puts the table first, Broadcast sits between. Each gets the same
// props from ReplayPage; the timeline dock is shared and stays put.

import { useState } from "react";
import { fmtLap } from "../../replay/model";
import { ElevationProfile } from "./ElevationProfile";
import { RaceControlList, TelemetryReadout, Tyre, Weather } from "./ReplayParts";
import { TimingTable } from "./TimingTable";
import { StrategyChart } from "./StrategyChart";
import { TrackCanvas } from "./TrackCanvas";

function DriverHead({ row, as: H = "h2" }) {
  if (!row) return null;
  return (
    <header className="rp-driver" style={{ "--team": row.colour }}>
      <H className="rp-driver__name">{row.fullName ?? row.name}</H>
      <p className="panel__meta">
        {row.team} · {row.dns ? "Did not start" : row.rank ? `P${row.rank}` : "Out"}
        {!row.dns && (
          <>
            {" · "}
            <Tyre compound={row.compound} age={row.tyreAge} />
          </>
        )}
      </p>
    </header>
  );
}

export function FastestLap({ model, fastest }) {
  if (!fastest) return null;
  return (
    <p className="rp-fastest">
      <span className="label">Fastest lap</span>{" "}
      <span className="mono">
        {model.info.get(fastest.n)?.code} {fmtLap(fastest.dur)}
      </span>
    </p>
  );
}

// Sessions without DRS (2026 on, or a wet race where it never opened) bake an empty zone list; older bakes have none at all.
const hasDrs = (model) => !(Array.isArray(model.manifest.track.drsZones) && model.manifest.track.drsZones.length === 0);

const trackProps = (p) => ({
  model: p.model,
  geo: p.geo,
  replay: p.replay,
  focus: p.focus,
  onFocus: p.setFocus,
  mode: p.trackMode,
  onModeChange: p.setTrackMode,
});

/* Track: the map fills the stage, a slim tower on the left, the focused car on the right. */
export function TrackView(p) {
  const latest = p.raceControl[0];
  return (
    <div className="rp-tv">
      <section className="rp-tv__tower" aria-label="Running order">
        <TimingTable frame={p.frame} focus={p.focus} onFocus={p.setFocus} density="compact" />
      </section>
      <section className="rp-tv__stage" aria-label="Track">
        <TrackCanvas {...trackProps(p)} follow={p.follow} onFollowChange={p.setFollow} focusCode={p.focusRow?.code} className="rp-tv__canvas" />
        <div className="rp-tv__foot">
          <ElevationProfile model={p.model} geo={p.geo} replay={p.replay} focus={p.focus} className="rp-tv__profile" />
          {latest && (
            <p className="rp-tv__ticker">
              <span className="mono">L{latest.lap ?? "–"}</span> {latest.message}
            </p>
          )}
        </div>
      </section>
      <section className="rp-tv__hud" aria-label="Focused driver">
        <DriverHead row={p.focusRow} />
        <TelemetryReadout row={p.focusRow} tele={p.tele} status={p.teleStatus} onRetry={p.teleRetry} big hasDrs={hasDrs(p.model)} />
        <FastestLap model={p.model} fastest={p.frame.fastest} />
        <Weather w={p.frame.weather} />
      </section>
    </div>
  );
}

/* Broadcast: map 8 | tower 4, then the focused car and race control. */
export function BroadcastView(p) {
  return (
    <div className="rp-bv">
      <div className="rp-bv__top">
        <section className="panel panel--flush rp-bv__map" aria-label="Track">
          <TrackCanvas {...trackProps(p)} follow={p.follow} onFollowChange={p.setFollow} focusCode={p.focusRow?.code} className="rp-bv__canvas" />
          <ElevationProfile model={p.model} geo={p.geo} replay={p.replay} focus={p.focus} className="rp-bv__profile" />
        </section>
        <section className="panel rp-bv__tower" aria-labelledby="rp-bv-tower">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-bv-tower">
                Timing
              </h2>
              <FastestLap model={p.model} fastest={p.frame.fastest} />
            </div>
          </header>
          <TimingTable frame={p.frame} focus={p.focus} onFocus={p.setFocus} density="tower" />
        </section>
      </div>
      <div className="rp-bv__detail">
        <section className="panel" aria-label="Focused driver">
          <DriverHead row={p.focusRow} />
          <TelemetryReadout row={p.focusRow} tele={p.tele} status={p.teleStatus} onRetry={p.teleRetry} hasDrs={hasDrs(p.model)} />
        </section>
        <section className="panel" aria-labelledby="rp-bv-rc">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-bv-rc">
                Race control
              </h2>
              <Weather w={p.frame.weather} />
            </div>
          </header>
          <RaceControlList messages={p.raceControl} limit={6} />
        </section>
        <StrategyPanel {...p} id="rp-bv-strat" />
      </div>
    </div>
  );
}

function StrategyPanel({ id, ...p }) {
  if (!p.model.manifest.stints.length) return null;
  return (
    <section className="panel rp-strat-panel" aria-labelledby={id}>
      <header className="panel__head">
        <div>
          <h2 className="panel__title" id={id}>
            Tyre strategy
          </h2>
          <p className="rp-strat__key">Laps driven so far. Outlined bars are used sets.</p>
        </div>
      </header>
      <StrategyChart model={p.model} frame={p.frame} focus={p.focus} onFocus={p.setFocus} />
    </section>
  );
}

/* Timing: the full table first; a small map, the focused car and race control beside it. */
export function TimingView(p) {
  const [showMap, setShowMap] = useState(false);
  return (
    <div className="rp-tm">
      <div className="rp-tm__main">
        <section className="panel rp-tm__table" aria-labelledby="rp-tm-title">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-tm-title">
                Timing
              </h2>
              <FastestLap model={p.model} fastest={p.frame.fastest} />
            </div>
          </header>
          <TimingTable frame={p.frame} focus={p.focus} onFocus={p.setFocus} density="full" />
        </section>
        <StrategyPanel {...p} id="rp-tm-strat" />
      </div>
      <div className="rp-tm__rail">
        {/* On a phone the Track view is one tap away, so the map here starts hidden. */}
        {p.isPhone && (
          <button type="button" className="btn btn--sm rp-tm__maptoggle" onClick={() => setShowMap(!showMap)} aria-expanded={showMap}>
            {showMap ? "Hide track" : "Show track"}
          </button>
        )}
        {(!p.isPhone || showMap) && (
          <section className="panel panel--flush rp-tm__map" aria-label="Track">
            <TrackCanvas {...trackProps(p)} labels="focus" />
          </section>
        )}
        <section className="panel" aria-label="Focused driver">
          <DriverHead row={p.focusRow} />
          <TelemetryReadout row={p.focusRow} tele={p.tele} status={p.teleStatus} onRetry={p.teleRetry} hasDrs={hasDrs(p.model)} />
        </section>
        <section className="panel" aria-labelledby="rp-tm-rc">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-tm-rc">
                Race control
              </h2>
              <Weather w={p.frame.weather} />
            </div>
          </header>
          <RaceControlList messages={p.raceControl} limit={5} />
        </section>
      </div>
    </div>
  );
}

export const VIEWS = {
  track: { label: "Track", Component: TrackView },
  broadcast: { label: "Broadcast", Component: BroadcastView, desktopOnly: true },
  timing: { label: "Timing", Component: TimingView },
};

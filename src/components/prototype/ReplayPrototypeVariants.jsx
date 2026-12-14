// PROTOTYPE — throwaway. Three structurally different layouts for the race
// replay page, compared on real baked data. Switch with ?variant=A|B|C.

import { useState } from "react";
import { FlagChip, Timeline, Tyre } from "./ReplayPrototypeParts";
import { ElevationProfile, TrackCanvas } from "./TrackView";
import { fmtGap, fmtInterval, fmtLap } from "./useReplayPrototype";

function TelemetryReadout({ row, tele, big = false }) {
  if (!row) return null;
  return (
    <div className={`rp-tele ${big ? "rp-tele--big" : ""}`}>
      <div className="rp-tele__speed">
        <span className="mono">{tele?.speed ?? "—"}</span>
        <span className="label">km/h</span>
      </div>
      <div className="rp-tele__gear">
        <span className="mono">{tele ? (tele.gear || "N") : "—"}</span>
        <span className="label">Gear</span>
      </div>
      <div className="rp-tele__bars">
        <div className="rp-bar">
          <span className="label">Throttle</span>
          <span className="rp-bar__track">
            <span className="rp-bar__fill rp-bar__fill--throttle" style={{ transform: `scaleX(${(tele?.throttle ?? 0) / 100})` }} />
          </span>
        </div>
        <div className="rp-bar">
          <span className="label">Brake</span>
          <span className="rp-bar__track">
            <span className="rp-bar__fill rp-bar__fill--brake" style={{ transform: `scaleX(${(tele?.brake ?? 0) / 100})` }} />
          </span>
        </div>
      </div>
      <dl className="rp-tele__facts">
        <div>
          <dt className="label">RPM</dt>
          <dd className="mono">{tele?.rpm?.toLocaleString("en-GB") ?? "—"}</dd>
        </div>
        <div>
          <dt className="label">DRS</dt>
          <dd className={tele?.drs ? "up" : ""}>{tele?.drs ? "Open" : "Closed"}</dd>
        </div>
        <div>
          <dt className="label">Last lap</dt>
          <dd className="mono">{fmtLap(row.lastLap)}</dd>
        </div>
      </dl>
    </div>
  );
}

function RaceControlList({ frame, limit = 8 }) {
  if (!frame.raceControl.length) return <p className="panel__note">No messages yet.</p>;
  return (
    <ol className="rp-rc">
      {frame.raceControl.slice(0, limit).map((m) => (
        <li key={`${m.t}${m.message}`}>
          <span className="rp-rc__lap mono">L{m.lap ?? "–"}</span>
          <span className={`rp-rc__msg ${m.flag ? `rp-rc__msg--${m.flag.toLowerCase().replace(/\s/g, "-")}` : ""}`}>{m.message}</span>
        </li>
      ))}
    </ol>
  );
}

function Weather({ w }) {
  if (!w) return null;
  return (
    <p className="rp-weather mono">
      Air {w.air.toFixed(0)}° · Track {w.track.toFixed(0)}° · {w.rain ? "Rain" : "Dry"} · Wind {w.wind.toFixed(1)} m/s
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* A — Broadcast: track 8 | tower 4, detail row, timeline docked below */
/* ------------------------------------------------------------------ */
export function VariantA({ model, clock, frame, focus, setFocus, focusRow, tele, trackMode, setTrackMode }) {
  const [tab, setTab] = useState("telemetry");
  const s = model.manifest.session;
  return (
    <main className="page rp-a" id="main">
      <header className="page__head rp-a__head">
        <div>
          <h1 className="page__title">{s.raceName}</h1>
          <p className="page__sub mono">
            {s.season} · R{s.round} · {s.circuit}
          </p>
        </div>
        <div className="rp-a__status">
          <span className="rp-lap mono">
            Lap {frame.lap}/{frame.totalLaps}
          </span>
          <FlagChip flag={frame.flag} />
        </div>
      </header>

      <div className="rp-a__top">
        <section className="panel panel--flush rp-a__map" aria-label="Track">
          <TrackCanvas model={model} timeRef={clock.timeRef} focus={focus} onFocus={setFocus} mode={trackMode} onModeChange={setTrackMode} className="rp-a__canvas" />
          <ElevationProfile model={model} timeRef={clock.timeRef} focus={focus} className="rp-a__profile" />
        </section>
        <section className="panel rp-a__tower" aria-labelledby="rp-a-tower">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-a-tower">
                Timing
              </h2>
              <p className="panel__meta">Gap · interval · tyre</p>
            </div>
          </header>
          <ol className="rp-tower">
            {frame.rows.map((r, i) => (
              <li key={r.n}>
                <button
                  type="button"
                  className={`rp-tower__row ${r.n === focus ? "is-focus" : ""} ${r.retired ? "is-out" : ""}`}
                  style={{ "--team": r.colour }}
                  onClick={() => setFocus(r.n)}
                  aria-pressed={r.n === focus}
                >
                  <span className="rp-tower__pos mono">{r.retired ? "–" : i + 1}</span>
                  <span className="rp-tower__bar" aria-hidden="true" />
                  <span className="rp-tower__code">{r.code}</span>
                  <span className="rp-tower__gap mono">{fmtGap(r, i === 0)}</span>
                  <span className="rp-tower__int mono hide-sm">{fmtInterval(r)}</span>
                  <Tyre compound={r.compound} age={r.tyreAge} />
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="seg rp-a__tabs" role="tablist" aria-label="Details">
        {[
          ["telemetry", "Telemetry"],
          ["control", "Race control"],
        ].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`seg__btn ${tab === id ? "is-active" : ""}`} onClick={() => setTab(id)}>
            <span className="seg__text">{label}</span>
          </button>
        ))}
      </div>
      <div className="rp-a__detail">
        <section className={`panel rp-a__tele ${tab === "telemetry" ? "is-tab" : ""}`} aria-labelledby="rp-a-tele">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-a-tele">
                {focusRow?.name}
              </h2>
              <p className="panel__meta">{focusRow?.team}</p>
            </div>
          </header>
          <TelemetryReadout row={focusRow} tele={tele} />
        </section>
        <section className={`panel rp-a__rc ${tab === "control" ? "is-tab" : ""}`} aria-labelledby="rp-a-rc">
          <header className="panel__head">
            <div>
              <h2 className="panel__title" id="rp-a-rc">
                Race control
              </h2>
              <Weather w={frame.weather} />
            </div>
          </header>
          <RaceControlList frame={frame} limit={6} />
        </section>
      </div>

      <div className="rp-dock">
        <Timeline model={model} clock={clock} />
      </div>
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* B — Pit wall: dense timing table first, track in the rail, scoreboard */
/* ------------------------------------------------------------------ */
export function VariantB({ model, clock, frame, focus, setFocus, focusRow, tele, trackMode, setTrackMode }) {
  const s = model.manifest.session;
  const [showMap, setShowMap] = useState(false);
  return (
    <main className="page rp-b" id="main">
      <div className="rp-b__score">
        <div className="rp-b__title">
          <h1 className="rp-b__name">{s.raceName}</h1>
          <span className="rp-b__lap mono">
            {frame.lap}
            <span>/{frame.totalLaps}</span>
          </span>
          <FlagChip flag={frame.flag} />
          {frame.fastest && (
            <span className="rp-b__fastest">
              <span className="label">Fastest</span>{" "}
              <span className="mono">
                {model.info.get(frame.fastest.n)?.code} {fmtLap(frame.fastest.dur)}
              </span>
            </span>
          )}
        </div>
        <Timeline model={model} clock={clock} compact />
      </div>

      <div className="rp-b__grid">
        <section className="panel rp-b__table" aria-label="Timing">
          <table className="rp-table">
            <thead>
              <tr>
                <th className="label">Pos</th>
                <th className="label" colSpan={2}>
                  Driver
                </th>
                <th className="label num">Gap</th>
                <th className="label num hide-sm">Int</th>
                <th className="label num hide-sm">Last lap</th>
                <th className="label">Tyre</th>
                <th className="label num hide-sm">Pits</th>
              </tr>
            </thead>
            <tbody>
              {frame.rows.map((r, i) => (
                <tr
                  key={r.n}
                  className={`${r.n === focus ? "is-focus" : ""} ${r.retired ? "is-out" : ""}`}
                  style={{ "--team": r.colour }}
                  onClick={() => setFocus(r.n)}
                >
                  <td className="mono rp-table__pos">{r.retired ? "–" : i + 1}</td>
                  <td className="rp-table__bar" aria-hidden="true">
                    <span />
                  </td>
                  <td className="rp-table__driver">
                    <button type="button" className="rp-table__btn" onClick={() => setFocus(r.n)} aria-pressed={r.n === focus}>
                      <strong>{r.code}</strong> <span className="hide-sm">{r.name}</span>
                    </button>
                    <span className="rp-table__team hide-sm">{r.team}</span>
                  </td>
                  <td className="mono num">{fmtGap(r, i === 0)}</td>
                  <td className="mono num hide-sm">{fmtInterval(r)}</td>
                  <td className={`mono num hide-sm ${frame.fastest?.n === r.n && frame.fastest.dur === r.lastLap ? "rp-purple" : ""}`}>
                    {fmtLap(r.lastLap)}
                  </td>
                  <td>
                    <Tyre compound={r.compound} age={r.tyreAge} />
                  </td>
                  <td className="mono num hide-sm">{r.pits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <aside className="rp-b__rail">
          <button type="button" className="btn btn--sm rp-b__maptoggle" onClick={() => setShowMap(!showMap)} aria-expanded={showMap}>
            {showMap ? "Hide track" : "Show track"}
          </button>
          <section className={`panel panel--flush rp-b__map ${showMap ? "is-open" : ""}`} aria-label="Track">
            <TrackCanvas model={model} timeRef={clock.timeRef} focus={focus} onFocus={setFocus} labels="focus" mode={trackMode} onModeChange={setTrackMode} />
          </section>
          <section className="panel" aria-labelledby="rp-b-tele">
            <header className="panel__head">
              <div>
                <h2 className="panel__title" id="rp-b-tele">
                  {focusRow?.name}
                </h2>
                <p className="panel__meta">{focusRow?.team}</p>
              </div>
            </header>
            <TelemetryReadout row={focusRow} tele={tele} />
          </section>
          <section className="panel" aria-labelledby="rp-b-rc">
            <header className="panel__head">
              <h2 className="panel__title" id="rp-b-rc">
                Race control
              </h2>
            </header>
            <RaceControlList frame={frame} limit={5} />
            <Weather w={frame.weather} />
          </section>
        </aside>
      </div>
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* C — Theatre: the track fills the viewport; data docks at the edges  */
/* ------------------------------------------------------------------ */
export function VariantC({ model, clock, frame, focus, setFocus, focusRow, tele, trackMode, setTrackMode }) {
  const [follow, setFollow] = useState(false);
  const latest = frame.raceControl[0];
  return (
    <main className="rp-c" id="main">
      <ol className="rp-c__tower" aria-label="Running order">
        {frame.rows.map((r, i) => (
          <li key={r.n}>
            <button
              type="button"
              className={`rp-c__row ${r.n === focus ? "is-focus" : ""} ${r.retired ? "is-out" : ""}`}
              style={{ "--team": r.colour }}
              onClick={() => setFocus(r.n)}
              aria-pressed={r.n === focus}
            >
              <span className="mono rp-c__pos">{r.retired ? "–" : i + 1}</span>
              <span className="rp-c__bar" aria-hidden="true" />
              <span className="rp-c__code">{r.code}</span>
              <span className="mono rp-c__gap">{fmtGap(r, i === 0)}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="rp-c__stage">
        <TrackCanvas model={model} timeRef={clock.timeRef} focus={focus} onFocus={setFocus} follow={follow} mode={trackMode} onModeChange={setTrackMode} className="rp-c__canvas" />
        <ElevationProfile model={model} timeRef={clock.timeRef} focus={focus} className="rp-c__profile" />
        <div className="rp-c__corner">
          <span className="rp-lap mono">
            Lap {frame.lap}/{frame.totalLaps}
          </span>
          <FlagChip flag={frame.flag} />
        </div>
        {latest && (
          <p className="rp-c__ticker">
            <span className="mono">L{latest.lap}</span> {latest.message}
          </p>
        )}
        <button type="button" className="btn btn--sm rp-c__follow" onClick={() => setFollow(!follow)} aria-pressed={follow}>
          {follow ? `Following ${focusRow?.code}` : "Follow driver"}
        </button>
      </div>

      <aside className="rp-c__hud" aria-label="Focused driver">
        <h2 className="rp-c__driver" style={{ "--team": focusRow?.colour }}>
          {focusRow?.name}
        </h2>
        <p className="panel__meta">
          {focusRow?.team} · P{frame.rows.findIndex((r) => r.n === focus) + 1} · <Tyre compound={focusRow?.compound} age={focusRow?.tyreAge} />
        </p>
        <TelemetryReadout row={focusRow} tele={tele} big />
        <Weather w={frame.weather} />
      </aside>

      <div className="rp-c__dock">
        <Timeline model={model} clock={clock} />
      </div>
    </main>
  );
}

export const VARIANTS = {
  A: { name: "Broadcast", Component: VariantA },
  B: { name: "Timing", Component: VariantB },
  C: { name: "Track", Component: VariantC },
};

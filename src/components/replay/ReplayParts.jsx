// Small pieces shared by the replay views: tyre and flag chips, the focused
// driver's telemetry, race control and weather.

import { useEffect, useRef } from "react";
import { fmtGap, fmtLap } from "../../replay/model";

const COMPOUND = { SOFT: "S", MEDIUM: "M", HARD: "H", INTERMEDIATE: "I", WET: "W" };

export function Tyre({ compound, age }) {
  if (!compound) return <span className="rp-tyre rp-tyre--none">—</span>;
  const name = compound.charAt(0) + compound.slice(1).toLowerCase();
  return (
    <span className={`rp-tyre rp-tyre--${compound.toLowerCase()}`}>
      <span className="rp-tyre__c" aria-hidden="true">
        {COMPOUND[compound] ?? "?"}
      </span>
      <span className="visually-hidden">{name} tyres, </span>
      {age != null && (
        <span className="rp-tyre__age mono">
          {age}
          <span className="visually-hidden">{age === 1 ? " lap old" : " laps old"}</span>
        </span>
      )}
    </span>
  );
}

/**
 * The track outline as a quiet SVG, north-up. It fills the width of its
 * parent's box (set the size through `className`); used while the cars load.
 */
export function TrackOutline({ outline, className }) {
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => -p[1]); // north-up: the data's y grows northwards
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const w = Math.max(...xs) - minX;
  const h = Math.max(...ys) - minY;
  const pad = Math.max(w, h) * 0.05;
  const points = outline.map((p, i) => `${xs[i]},${ys[i]}`).join(" ");
  return (
    <svg className={className} viewBox={`${minX - pad} ${minY - pad} ${w + 2 * pad} ${h + 2 * pad}`} aria-hidden="true">
      <polygon points={points} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export const FLAG_LABEL = {
  FORMATION: "Formation",
  GREEN: "Green",
  SC: "Safety car",
  VSC: "Virtual SC",
  RED: "Red flag",
  CHEQUERED: "Chequered",
};

export function FlagChip({ flag }) {
  return <span className={`rp-flag rp-flag--${flag.toLowerCase()}`}>{FLAG_LABEL[flag]}</span>;
}

/**
 * Lap counter and track status, shown in every view's header. Given the
 * model and clock, the counter doubles as a lap picker: a native select sits
 * over the visible text, so phones get the system picker and assistive tech
 * a real control (the visible text is hidden from the accessibility tree).
 */
export function RaceStatus({ frame, model, clock }) {
  const picker = Boolean(model && clock);
  const counter = (
    <span className="rp-lap mono" aria-hidden={picker || undefined}>
      <span className="visually-hidden">Lap </span>
      {frame.lap}
      <span className="rp-lap__of">/{frame.totalLaps}</span>
    </span>
  );
  return (
    <div className="rp-status">
      {picker ? (
        <span className="rp-lap-pick">
          {counter}
          <select
            className="rp-lap-pick__select"
            aria-label="Jump to lap"
            value={frame.lap}
            onChange={(e) => {
              const tick = model.lapTicks.find((l) => l.lap === Number(e.target.value));
              if (tick) clock.seek(tick.t);
            }}
          >
            <option value="0" disabled>
              Before the start
            </option>
            {model.lapTicks
              .filter((l) => l.lap >= 1)
              .map((l) => (
                <option key={l.lap} value={l.lap}>
                  {`Lap ${l.lap}`}
                </option>
              ))}
          </select>
        </span>
      ) : (
        counter
      )}
      <FlagChip flag={frame.flag} />
    </div>
  );
}

function Bar({ label, value, kind }) {
  return (
    <div className="rp-bar">
      <span className="label">{label}</span>
      <span className="rp-bar__track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? 0}>
        <span className={`rp-bar__fill rp-bar__fill--${kind}`} style={{ transform: `scaleX(${Math.min(100, value ?? 0) / 100})` }} />
      </span>
    </div>
  );
}

/** Text colour for a timing result: purple for the session's best, green for the driver's own. */
export const bestClass = (status) => (status === "purple" ? "rp-purple" : status === "green" ? "rp-green" : "");

const STATUS_TEXT = { purple: "fastest overall", green: "personal best" };

/** A sector result is stale once the driver has started a newer lap's sectors. */
export const isStale = (sectors, s) => Boolean(s) && sectors.some((x) => x && x.lap > s.lap);

const fmtSector = (s) => (s ? s.time.toFixed(3) : "–");

/** Three bars, one per sector, coloured by how the latest run through each went. */
export function SectorStrip({ sectors }) {
  return (
    <span className="rp-sectors">
      {sectors.map((s, i) => (
        <span key={i} className={`rp-sectors__bar ${s?.status ? `is-${s.status}` : s ? "is-set" : ""} ${isStale(sectors, s) ? "is-stale" : ""}`} />
      ))}
      <span className="visually-hidden">
        {sectors.map((s, i) => `Sector ${i + 1} ${s ? `${fmtSector(s)}${s.status ? `, ${STATUS_TEXT[s.status]}` : ""}` : "not set"}`).join(". ")}
      </span>
    </span>
  );
}

/** One sector time, coloured, dimmed when it belongs to the previous lap. */
export function SectorTime({ sectors, i }) {
  const s = sectors[i];
  return (
    <span className={`${bestClass(s?.status)} ${isStale(sectors, s) ? "rp-stale" : ""}`}>
      {fmtSector(s)}
      {s?.status && <span className="visually-hidden">, {STATUS_TEXT[s.status]}</span>}
    </span>
  );
}

/** Latest speed-trap reading, coloured like lap times. */
function TrapFact({ row }) {
  if (!row.trap) return null;
  return (
    <div>
      <dt className="label">Speed trap</dt>
      <dd className={`mono ${bestClass(row.trap.status)}`}>{row.trap.speed} km/h</dd>
    </div>
  );
}

/** On-track passes made and suffered so far; absent for sessions without overtake data. */
function PassFacts({ row }) {
  if (!row.passes) return null;
  return (
    <div>
      <dt className="label">Overtakes</dt>
      <dd className="mono">
        <span className={row.passes.made ? "up" : ""}>{row.passes.made} made</span>
        <span className="rp-tele__sep"> · </span>
        {row.passes.lost} lost
      </dd>
    </div>
  );
}

function SectorFacts({ row }) {
  return (
    <div>
      <dt className="label">Sectors</dt>
      <dd className="mono rp-tele__sectors">
        {[0, 1, 2].map((i) => (
          <SectorTime key={i} sectors={row.sectors} i={i} />
        ))}
      </dd>
    </div>
  );
}

/**
 * Speed, gear, pedals and DRS for the focused car. `tele` is null while the
 * driver's file loads, or when the session was baked without telemetry.
 */
export function TelemetryReadout({ row, tele, status, onRetry, big = false, hasDrs = true }) {
  if (!row) return null;
  // A retired car's last sample freezes (often full throttle and brake at once), so drop the gauges.
  if (status === "none" || row.retired) {
    return (
      <div className="rp-tele">
        <dl className="rp-tele__facts">
          <div>
            <dt className="label">Last lap</dt>
            <dd className={`mono ${bestClass(row.lastLapStatus)}`}>{fmtLap(row.lastLap)}</dd>
          </div>
          <SectorFacts row={row} />
          <TrapFact row={row} />
          <PassFacts row={row} />
        </dl>
        <p className="panel__note rp-tele__note">
          {row.dns
            ? "Did not start."
            : row.retired
              ? `Retired${row.lap ? ` on lap ${row.lap}` : ""}.`
              : "Speed, pedals and gear weren't processed for this session."}
        </p>
      </div>
    );
  }
  const dash = status === "loading" ? "…" : "—";
  return (
    <div className={`rp-tele ${big ? "rp-tele--big" : ""}`}>
      <div className="rp-tele__speed">
        <span className="mono">{tele?.speed ?? dash}</span>
        <span className="label">km/h</span>
      </div>
      <div className="rp-tele__gear">
        <span className="mono">{tele ? tele.gear || "N" : dash}</span>
        <span className="label">Gear</span>
      </div>
      <div className="rp-tele__bars">
        <Bar label="Throttle" value={tele?.throttle} kind="throttle" />
        <Bar label="Brake" value={tele?.brake} kind="brake" />
      </div>
      <dl className="rp-tele__facts">
        <div>
          <dt className="label">RPM</dt>
          <dd className="mono">{tele?.rpm != null ? tele.rpm.toLocaleString("en-GB") : dash}</dd>
        </div>
        {/* Sessions without DRS (2026 on, or a wet race where it never opened) have no DRS to show. */}
        {hasDrs && (
          <div>
            <dt className="label">DRS</dt>
            <dd className={tele?.drs ? "up" : ""}>{!tele ? dash : tele.drs ? "Open" : tele.drsEligible ? "Eligible" : "Closed"}</dd>
          </div>
        )}
        <div>
          <dt className="label">Last lap</dt>
          <dd className={`mono ${bestClass(row.lastLapStatus)}`}>{fmtLap(row.lastLap)}</dd>
        </div>
        <SectorFacts row={row} />
        <TrapFact row={row} />
        <PassFacts row={row} />
      </dl>
      {status === "error" && (
        <p className="panel__note rp-tele__note">
          Car data didn't load.{" "}
          {onRetry && (
            <button type="button" className="btn btn--sm" onClick={onRetry}>
              Retry
            </button>
          )}
        </p>
      )}
    </div>
  );
}

const flagClass = (m) => (m.flag ? `rp-rc__msg--${m.flag.toLowerCase().replace(/\s/g, "-")}` : "");

export function RaceControlList({ messages, limit = 8 }) {
  if (!messages.length) return <p className="panel__note">No messages yet.</p>;
  return (
    <ol className="rp-rc">
      {messages.slice(0, limit).map((m) => (
        <li key={`${m.t}${m.message}`}>
          <span className="rp-rc__lap mono">L{m.lap ?? "–"}</span>
          <span className={`rp-rc__msg ${flagClass(m)}`}>{m.message}</span>
        </li>
      ))}
    </ol>
  );
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

export function Weather({ w }) {
  if (!w) return null;
  const dir = w.windDir != null ? ` ${COMPASS[Math.round(w.windDir / 45) % 8]}` : "";
  // Each reading stays on one line; the row breaks only between readings.
  const items = [
    `Air ${w.air.toFixed(0)}°`,
    `Track ${w.track.toFixed(0)}°`,
    w.rain ? <span className="rp-weather__rain">Rain</span> : "Dry",
    `Wind ${w.wind.toFixed(1)} m/s${dir}`,
  ];
  return (
    <p className="rp-weather mono">
      {items.map((item, i) => (
        <span key={i} className="rp-weather__item">
          {item}
        </span>
      ))}
    </p>
  );
}

/**
 * The focused car in one line, shown above the timeline where no driver panel
 * sits next to the map (tablet Track view, phones). Not a live region: it
 * changes several times a second.
 */
export function FocusLine({ row, tele }) {
  if (!row) return null;
  return (
    <p className="rp-focusline mono" style={{ "--team": row.colour }}>
      <span className="rp-focusline__code">{row.code}</span>
      <span>{row.dns ? "Did not start" : row.rank ? `P${row.rank}` : "Out"}</span>
      {row.rank > 1 && <span>{fmtGap(row)}</span>}
      {!row.retired && tele && (
        <>
          <span>{tele.speed} km/h</span>
          <span>Gear {tele.gear || "N"}</span>
        </>
      )}
    </p>
  );
}

/**
 * Arrow-key movement inside a list of driver buttons, so a 20-car list is one
 * Tab stop (the focused driver's button) rather than twenty. Put it on the
 * list's container; the buttons carry data-roving.
 */
export function rovingKeys(e) {
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll("[data-roving]")];
  const i = items.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const last = items.length - 1;
  const next = e.key === "Home" ? 0 : e.key === "End" ? last : Math.max(0, Math.min(last, i + (e.key === "ArrowDown" ? 1 : -1)));
  items[next].focus();
}

const KEYS = [
  [["Space"], "Play or pause"],
  [["←", "→"], "Back or forward 5 seconds"],
  [["Shift", "←", "→"], "Back or forward one lap"],
  [["[", "]"], "Slower or faster"],
  [["F"], "Follow the focused car"],
  [["↑", "↓"], "Move between drivers in a list"],
  [["+", "−"], "Zoom the map in or out"],
  [["0"], "Reset the map view"],
  [["?"], "Show this list"],
];

/**
 * The replay's keyboard shortcuts. A <dialog>, so focus trapping and Escape
 * come from the browser; no open/close motion, like the search palette.
 */
export function KeysDialog({ open, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    // Clicking the backdrop (the dialog element itself, outside its content) closes it.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog ref={ref} className="rp-keys" aria-labelledby="rp-keys-title" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="rp-keys__body">
        <h2 id="rp-keys-title" className="rp-keys__title">
          Keyboard shortcuts
        </h2>
        <dl className="rp-keys__list">
          {KEYS.map(([keys, what]) => (
            <div key={what} className="rp-keys__row">
              <dt>
                {keys.map((k) => (
                  <kbd key={k} className="mono">
                    {k}
                  </kbd>
                ))}
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <button type="button" className="btn btn--sm" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}

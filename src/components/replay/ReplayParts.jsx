// Small pieces shared by the replay views: tyre and flag chips, the focused
// driver's telemetry, race control and weather.

import { fmtLap } from "../../replay/model";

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
          <span className="visually-hidden"> laps old</span>
        </span>
      )}
    </span>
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

/** Lap counter and track status, shown in every view's header. */
export function RaceStatus({ frame }) {
  return (
    <div className="rp-status">
      <span className="rp-lap mono">
        <span className="visually-hidden">Lap </span>
        {frame.lap}
        <span className="rp-lap__of">/{frame.totalLaps}</span>
      </span>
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

/**
 * Speed, gear, pedals and DRS for the focused car. `tele` is null while the
 * driver's file loads, or when the session was baked without telemetry.
 */
export function TelemetryReadout({ row, tele, status, big = false }) {
  if (!row) return null;
  if (status === "none") {
    return (
      <div className="rp-tele">
        <dl className="rp-tele__facts">
          <div>
            <dt className="label">Last lap</dt>
            <dd className="mono">{fmtLap(row.lastLap)}</dd>
          </div>
        </dl>
        <p className="panel__note rp-tele__note">Speed, pedals and gear weren't processed for this session.</p>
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
        <div>
          <dt className="label">DRS</dt>
          <dd className={tele?.drs ? "up" : ""}>{!tele ? dash : tele.drs ? "Open" : tele.drsEligible ? "Eligible" : "Closed"}</dd>
        </div>
        <div>
          <dt className="label">Last lap</dt>
          <dd className="mono">{fmtLap(row.lastLap)}</dd>
        </div>
      </dl>
      {status === "error" && <p className="panel__note rp-tele__note">Car data didn't load.</p>}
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
  return (
    <p className="rp-weather mono">
      Air {w.air.toFixed(0)}° · Track {w.track.toFixed(0)}° · {w.rain ? <span className="rp-weather__rain">Rain</span> : "Dry"} · Wind {w.wind.toFixed(1)} m/s
      {dir}
    </p>
  );
}

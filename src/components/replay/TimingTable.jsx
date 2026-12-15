import { fmtGap, fmtInterval, fmtLap } from "../../replay/model";
import { bestClass, rovingKeys, SectorStrip, SectorTime, Tyre } from "./ReplayParts";

/**
 * Which columns each density shows:
 *  - compact: the Track view's slim tower (position, driver, gap)
 *  - tower:   the Broadcast view's tower
 *  - full:    the Timing view's table
 */
const COLUMNS = {
  compact: ["gap"],
  tower: ["gap", "interval", "last", "sectors", "tyre", "pits"],
  full: ["gained", "passes", "gap", "interval", "s1", "s2", "s3", "last", "trap", "tyre", "pits"],
};

function Gained({ n }) {
  if (n == null) return null;
  if (n === 0) return <span className="rp-gained">–</span>;
  return (
    <span className={`rp-gained ${n > 0 ? "up" : "dn"}`}>
      <span aria-hidden="true">{n > 0 ? "▲" : "▼"}</span>
      {Math.abs(n)}
      <span className="visually-hidden">{n > 0 ? " places gained" : " places lost"}</span>
    </span>
  );
}

/**
 * The running order as a real table: what screen readers read for the
 * state of the race. It is not a live region (it changes several times a
 * second); the page's "Read race state" button announces it on demand.
 */
export function TimingTable({ frame, focus, onFocus, density = "tower", className = "" }) {
  const cols = new Set(COLUMNS[density]);
  if (!frame.rows.some((r) => r.passes)) cols.delete("passes"); // session baked without overtakes
  if (!frame.rows.some((r) => r.trap)) cols.delete("trap"); // baked without speed traps, or before any lap ends
  return (
    <table className={`rp-table rp-table--${density} ${className}`}>
      <caption className="visually-hidden">
        Running order, lap {frame.lap} of {frame.totalLaps}. Choose a driver to focus them on the map; arrow keys move between drivers.
      </caption>
      <thead>
        <tr>
          <th scope="col" className="label rp-table__pos">
            Pos
          </th>
          <th scope="col" className="label">
            Driver
          </th>
          {cols.has("gained") && (
            <th scope="col" className="label num">
              <abbr title="Places gained since the start">+/−</abbr>
            </th>
          )}
          {cols.has("passes") && (
            <th scope="col" className="label num rp-col-passes">
              <abbr title="On-track overtakes made">Passes</abbr>
            </th>
          )}
          {cols.has("gap") && (
            <th scope="col" className="label num">
              <abbr title="Gap to the leader">Gap</abbr>
            </th>
          )}
          {cols.has("interval") && (
            <th scope="col" className="label num rp-col-int">
              <abbr title="Interval to the car ahead">Int</abbr>
            </th>
          )}
          {[1, 2, 3].map(
            (k) =>
              cols.has(`s${k}`) && (
                <th key={k} scope="col" className="label num rp-col-sector">
                  <abbr title={`Sector ${k}`}>S{k}</abbr>
                </th>
              ),
          )}
          {cols.has("last") && (
            <th scope="col" className="label num rp-col-last">
              Last lap
            </th>
          )}
          {cols.has("trap") && (
            <th scope="col" className="label num rp-col-trap">
              <abbr title="Speed trap on the last lap, km/h">Trap</abbr>
            </th>
          )}
          {cols.has("sectors") && (
            <th scope="col" className="label rp-col-sectors">
              <abbr title="Latest sectors: purple fastest overall, green personal best">Sec</abbr>
            </th>
          )}
          {cols.has("tyre") && (
            <th scope="col" className="label">
              Tyre
            </th>
          )}
          {cols.has("pits") && (
            <th scope="col" className="label num rp-col-pits">
              <abbr title="Pit stops">Pits</abbr>
            </th>
          )}
        </tr>
      </thead>
      <tbody onKeyDown={rovingKeys}>
        {frame.rows.map((r) => {
          const focused = r.n === focus;
          return (
            <tr key={r.n} className={`${focused ? "is-focus" : ""} ${r.retired ? "is-out" : ""}`} style={{ "--team": r.colour }} onClick={() => onFocus(r.n)}>
              <td className="mono rp-table__pos">{r.rank ?? "–"}</td>
              <th scope="row" className="rp-table__driver">
                <button
                  type="button"
                  className="rp-table__btn"
                  onClick={(e) => (e.stopPropagation(), onFocus(r.n))}
                  aria-pressed={focused}
                  tabIndex={focused ? 0 : -1}
                  data-roving
                >
                  <span className="rp-table__code">{r.code}</span>
                  {density === "full" && <span className="rp-table__name">{r.name}</span>}
                </button>
                {density === "full" && <span className="rp-table__team">{r.team}</span>}
                {r.inPit && <span className="tag rp-pit">Pit</span>}
              </th>
              {cols.has("gained") && (
                <td className="mono num">
                  <Gained n={r.gained} />
                </td>
              )}
              {cols.has("passes") && <td className="mono num rp-table__faint rp-col-passes">{r.passes?.made || "–"}</td>}
              {cols.has("gap") && <td className="mono num">{fmtGap(r)}</td>}
              {cols.has("interval") && <td className="mono num rp-table__faint rp-col-int">{fmtInterval(r)}</td>}
              {[0, 1, 2].map(
                (i) =>
                  cols.has(`s${i + 1}`) && (
                    <td key={i} className="mono num rp-col-sector">
                      <SectorTime sectors={r.sectors} i={i} />
                    </td>
                  ),
              )}
              {cols.has("last") && <td className={`mono num rp-col-last ${bestClass(r.lastLapStatus)}`}>{fmtLap(r.lastLap)}</td>}
              {cols.has("trap") && (
                <td className={`mono num rp-col-trap ${bestClass(r.trap?.status)}`}>
                  {r.trap?.speed ?? "–"}
                  {r.trap?.status && <span className="visually-hidden">, {r.trap.status === "purple" ? "fastest overall" : "personal best"}</span>}
                </td>
              )}
              {cols.has("sectors") && (
                <td className="rp-col-sectors">
                  <SectorStrip sectors={r.sectors} />
                </td>
              )}
              {cols.has("tyre") && <td>{!r.dns && <Tyre compound={r.compound} age={r.tyreAge} />}</td>}
              {cols.has("pits") && <td className="mono num rp-table__faint rp-col-pits">{r.pits}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

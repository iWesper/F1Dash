import { useDocumentTitle } from "../hooks/useNow";
import "../css/credits.css";

// Each source links to its site; the terms cell links to the licence or terms page.
const SOURCES = [
  {
    name: "Jolpica F1 API",
    href: "https://github.com/jolpica/jolpica-f1",
    use: "Results, standings, schedules and circuit history",
    terms: "Jolpica terms",
    termsHref: "https://github.com/jolpica/jolpica-f1",
  },
  {
    name: "OpenF1",
    href: "https://openf1.org",
    use: "Positions, laps and telemetry behind every replay",
    terms: "CC BY-NC-SA 4.0",
    termsHref: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  },
  {
    name: "OpenFreeMap",
    href: "https://openfreemap.org",
    use: "Map tiles",
    terms: "OpenFreeMap",
    termsHref: "https://openfreemap.org",
  },
  {
    name: "OpenMapTiles",
    href: "https://openmaptiles.org",
    use: "Map style schema",
    terms: "© OpenMapTiles",
    termsHref: "https://www.openmaptiles.org/",
  },
  {
    name: "OpenStreetMap",
    href: "https://www.openstreetmap.org",
    use: "Map data",
    terms: "© OpenStreetMap contributors (ODbL)",
    termsHref: "https://www.openstreetmap.org/copyright",
  },
  {
    name: "bacinger/f1-circuits",
    href: "https://github.com/bacinger/f1-circuits",
    use: "Circuit layouts",
    terms: "Repository licence",
    termsHref: "https://github.com/bacinger/f1-circuits",
  },
  {
    name: "World Weather Online",
    href: "https://www.worldweatheronline.com",
    use: "Race-day forecasts",
    terms: "API terms",
    termsHref: "https://www.worldweatheronline.com",
  },
  {
    name: "Webz.io",
    href: "https://webz.io",
    use: "News",
    terms: "API terms",
    termsHref: "https://webz.io",
  },
  {
    name: "YouTube Data API",
    href: "https://developers.google.com/youtube/v3",
    use: "Videos",
    terms: "YouTube Terms of Service",
    termsHref: "https://www.youtube.com/t/terms",
  },
  {
    name: "Wikipedia and Wikimedia Commons",
    href: "https://www.wikipedia.org",
    use: "Driver photos",
    terms: "Licence on each image's page",
    termsHref: "https://commons.wikimedia.org",
  },
  {
    name: "flagcdn",
    href: "https://flagcdn.com",
    use: "Country flags",
    terms: "flagcdn",
    termsHref: "https://flagcdn.com",
  },
];

function Credits() {
  useDocumentTitle("Credits");
  return (
    <main className="page credits" id="main">
      <div className="page__head">
        <h1 className="page__title">Credits</h1>
      </div>

      <div className="credits__stack">
        <section className="panel" aria-labelledby="credits-data">
          <h2 className="panel__title" id="credits-data">
            Data and services
          </h2>
          <table className="credits__table" aria-labelledby="credits-data">
            <thead>
              <tr>
                <th scope="col" className="label">
                  Source
                </th>
                <th scope="col" className="label">
                  Used for
                </th>
                <th scope="col" className="label">
                  Terms
                </th>
              </tr>
            </thead>
            <tbody>
              {SOURCES.map((s) => (
                <tr key={s.name}>
                  <th scope="row">
                    <a href={s.href} rel="noreferrer">
                      {s.name}
                    </a>
                  </th>
                  <td data-label="Used for">{s.use}</td>
                  <td data-label="Terms">
                    <a href={s.termsHref} rel="noreferrer">
                      {s.terms}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="panel credits__prose" aria-labelledby="credits-replay">
          <h2 className="panel__title" id="credits-replay">
            Replay data
          </h2>
          <p>
            Replays are derived from OpenF1 data and shared under the same licence, CC BY-NC-SA 4.0. They&apos;re
            processed once after each session and served as static files.
          </p>
        </section>

        <section className="panel credits__prose" aria-labelledby="credits-type">
          <h2 className="panel__title" id="credits-type">
            Type and icons
          </h2>
          <ul>
            <li>Titillium Web and IBM Plex Mono (SIL Open Font License)</li>
            <li>Icons from Font Awesome Free via react-icons (CC BY 4.0)</li>
          </ul>
        </section>

        <section className="panel credits__prose" aria-labelledby="credits-marks">
          <h2 className="panel__title" id="credits-marks">
            Trademarks
          </h2>
          <p>
            F1 Dash is an unofficial fan project and isn&apos;t associated in any way with the Formula 1 companies. F1,
            FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks are trade marks
            of Formula One Licensing B.V.
          </p>
        </section>

        <section className="panel credits__prose" aria-labelledby="credits-source">
          <h2 className="panel__title" id="credits-source">
            Source code
          </h2>
          <p>
            F1 Dash is open source.{" "}
            <a href="https://github.com/iWesper/F1Dash" rel="noreferrer">
              View the code on GitHub
            </a>
          </p>
        </section>
      </div>
    </main>
  );
}

export default Credits;

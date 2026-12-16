# CLAUDE.md

Guidance for AI agents working in this repository. The [README](./README.md)
covers features, full API list, and setup — this file captures the
non-obvious context and conventions that aren't easy to discover from the code.

## What this is

A single-page F1 dashboard (React 18 + Vite): next-race info with a live
circuit map, driver/constructor standings, a season race calendar, news,
videos, and Firebase-backed user auth + favorite drivers. Originally a
university project; the live site is [f1.luiscosta.dev](https://f1.luiscosta.dev).

## Commands

```bash
npm run dev       # Vite dev server on http://localhost:3000 (opens browser)
npm run build     # production build -> dist/
npm run preview   # serve the production build (http://localhost:4173)
npm test          # Vitest: replay format + bake maths only
npm run bake:replays -- --out <dir> [--season 2024 --round 12 --cache <dir>]
```

**Vitest covers only pure data code** (`src/**/*.test.js`,
`scripts/**/*.test.js`): the replay container format and the bake's
geometry/timing maths, where off-by-one errors produce plausible-looking but
wrong replays. There are no UI tests and no linter (`npm start` and
`npm run lint` don't exist) — verify UI changes by building and exercising
the app in a browser.

## Critical: this was migrated from Create React App to Vite

This is the single most common source of mistakes here.

- Environment variables keep the **`REACT_APP_`** prefix (a CRA convention) but
  are read the **Vite** way, via `import.meta.env.REACT_APP_*` — **not**
  `process.env`, and **not** the usual `VITE_` prefix. `vite.config.js` enables
  this with `envPrefix: ["VITE_", "REACT_APP_"]`. When adding a new env var, use
  `REACT_APP_` and read it through `import.meta.env`.
- Required keys (in a root `.env`, see README): `REACT_APP_FIREBASE_API_KEY`,
  `REACT_APP_WEATHER_API_KEY`, `REACT_APP_NEWS_API_KEY`,
  `REACT_APP_YOUTUBE_API_KEY`.
- Leftover CRA artifacts still live in `public/` (`manifest.json`, `robots.txt`,
  logos) — not all are wired up.
- `react-scripts` is gone. Entry is `index.html` -> `src/index.jsx` -> `App.jsx`.
- `.geojson` is treated as an asset (`assetsInclude`); importing one yields a URL.

## Conventions

- **Write comments in English.** Much of the existing code has Portuguese
  comments (legacy), but new and edited comments should be in English. No need
  to mass-translate the old ones unless asked.
- **User-facing toasts** flow through a `setAlert({ visible, message, color })`
  callback created in `App.jsx` and passed down as a prop (e.g. to `Dashboard` →
  `StandingsBox`). Reuse this pattern instead of adding new notification systems.
- **Graceful degradation is expected.** Every data panel has explicit loading
  (skeleton), error (with retry), empty and success states, built from
  `State` / `QueryError` / `Skeleton` in `src/components/State.jsx`. A missing
  API key surfaces as `MissingKeyError` and renders "not configured" rather
  than an error. Keep this when adding data-fetching UI — the external APIs go
  down and must not blank the page. A state's title is an `<h3>` (it sits
  under a panel's `<h2>`); a state that is a page's main content passes
  `level={2}`.
- **Data fetching goes through TanStack Query.** Fetchers live in `src/api/`
  (`f1.js` for Jolpica, `media.js` for weather/news/YouTube/Wikipedia) on top
  of the `getJson` fetch wrapper in `api/http.js` (no axios). Shared retry
  policy: transient errors and 429s retry with backoff; 404/config errors
  don't. Reuse query keys (e.g. `["circuits"]`, `["driver", id]`) so data is
  shared across panels instead of refetched.
- **Routing is `react-router` v7** — import from `"react-router"`, not
  `react-router-dom` (v6 had an unpatched open-redirect advisory).
- **Design system: "Timing screen".** Read `docs/design-system.md` before
  touching UI. Tokens are in `src/css/tokens.css` and components must use
  them (no literal colours/radii/easings). No eyebrow labels, no glass, no
  gradients or glows; numbers are always `.mono`.
- **Motion** follows the table in `docs/design-system.md`: Motion (`m.*` from
  `motion/react-m`, constants in `src/motion.js`) for component animation,
  the View Transitions API for route changes. High-frequency interactions
  (countdown, search, hover, keyboard) deliberately have none.
- **Routing uses a data router** (`createBrowserRouter` in `App.jsx`), which
  is what makes `<Link viewTransition>` work. Add `viewTransition` to
  internal links. Pages get `setAlert` through `withAlert()`. On
  navigation the shell moves focus to the new page's `#main h1`, so every
  page keeps its `<h1>` inside `<main id="main">`.

## Architecture

- `App.jsx` — router + providers. **All pages are lazy-loaded** with
  `React.lazy` + `<Suspense>` for code-splitting; add new routes the same way.
  Routes: `/`, `/login`, `/favorites`, `/calendar`, `/driver/:driverId`,
  `/replay` (index), `/replay/:season/:round/:kind?`, `/credits`, and a
  `*` 404.
- `src/components/` — pages and panels. `Dashboard.jsx` picks a layout from
  the race-week phase (`racePhase` in `utils/race.js`: buildup, weekend,
  result, offseason; preview any with `?phase=`); `docs/dashboard-prd.md`
  has the layout and the reasons. Under the slim `SeasonStrip`, two
  mirrored rows: lead 5 | stage 7, then standings 8 | rail 4. The lead is
  what matters now (`RaceHero` with the weather folded in, the `LastRace`
  result, or the champions); the stage is that race's circuit, playing a
  `ReplayTeaser` of the latest race there, or the street map when there's
  no replay. The rail holds `LastRace` or a compact next race, then
  `LatestReplays`. Small panels sit at their natural height, and nothing
  scrolls inside a panel. On desktop the stage's picture stretches to the
  lead's height, and the standings show as many drivers as
  fit beside the rail (`fitTo`, measured from the rail so there's no
  layout loop), never fewer than 10. `StandingsBox` (timing tower + `TitleFight`
  chart) and `Paddock` (news/videos) complete it; `Footer` is one line
  linking to `/credits` (every data source and its terms); replay sessions
  credit OpenF1 under their timeline instead. `Search.jsx` is the "/"
  palette; `Prefs.jsx` holds the your-time / track-time preference.
- `auth.jsx` exports `Auth` as a **named** export (sign in / sign up / reset
  modes); it's lazy-imported in `App.jsx` via `.then(m => ({ default: m.Auth }))`.
- `src/config/firebase.js` — Firebase init. Config is hardcoded except the API
  key (from env). Without a key, `firebaseEnabled` is false and `auth` is null
  (getAuth would otherwise throw and blank the app); `AuthProvider` exposes
  `enabled` and `authReady` — gate account UI on those.
- `RaceMap.jsx` — MapLibre GL map on OpenFreeMap vector tiles (no API key),
  repainted in the palette by `restyle()`. Falls back to the SVG drawing
  (`CircuitTrack.jsx`) if WebGL or the tile server is unavailable.
- `src/utils/circuits.js` — circuit layouts from
  `src/extra/f1-circuits.geojson` (a copy of
  [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits); refresh
  it from there when a new venue joins the calendar), matched by name, then by nearest
  coordinates (names differ between sources, e.g. Losail/Lusail).
- `src/data/` — team colours and circuit timezones (the API only gives UTC).
- `src/utils/race.js` — session list, local-time formatting, countdown helpers.
- `src/utils/flags.jsx` — shared `Flag` component + nationality/country → ISO
  code maps (see performance note below).

## External data sources

- **Jolpica** (`https://api.jolpi.ca/ergast/f1`) — drop-in successor to the
  shut-down Ergast API; powers standings, calendar, and historical results.
  Supports CORS directly.
- **flagcdn.com** — country flag SVGs, loaded on demand by `Flag`.
- **OpenFreeMap** (`tiles.openfreemap.org`) — keyless vector map tiles.
  CARTO's free tiles now require an API key; don't switch to a keyed provider.
- Jolpica allows ~4 requests/second: every call goes through the slot
  queue in `api/f1.js`. Don't call `getJson` on Jolpica directly.
- Weather (WorldWeatherOnline — forecasts only exist ~14 days out), News
  (webz.io), YouTube Data API (reads the channel's uploads playlist: 1 quota
  unit vs 100 for search), Wikipedia (driver photos, unkeyed).

## Race replays

Plan and scope: `docs/replay-prd.md`. Replays are **baked, not fetched live**:
OpenF1 (`api.openf1.org`, positions from 2023 on, 3 req/s and 30 req/min,
CC BY-NC-SA 4.0) is far too slow and heavy to call from the browser
(~25 requests, tens of MB of JSON per race). Viewers never call OpenF1.

- `scripts/replay/bake.mjs` — CLI. Finds finished races/sprints, maps them
  to Jolpica rounds by date, skips ones already baked, writes files, rebuilds
  `v1/index.json`. Uses only Node built-ins (no `npm ci` in CI). A session
  OpenF1 has too little data for throws `IncompleteDataError`: it's skipped
  with a warning and retried next run, without failing the job (2026
  Monaco: OpenF1 has car positions only for laps 1–5). `--cache`
  stores API responses on disk for local iteration.
- `scripts/replay/bake-session.js` — one session: resample every car onto a
  4 Hz clock, fit the track north-up against `f1-circuits.geojson`
  (Procrustes over every start offset/direction/mirror), detect the pit lane,
  compute gaps, encode.
- `scripts/replay/derive.js` — lights out, SC/VSC/red periods (from race
  control text: OpenF1 has no track-status feed), lap-anchored progress, and
  gaps. Gap = how long ago (on a clock that stops during red flags) the
  leader passed this car's current point; it matches official results to
  ~0.05 s. Don't switch to OpenF1 `intervals`: it's 4 s granular and missing
  for some sessions.
- `src/replay/format.js` — the binary container, **shared by the bake and the
  browser decoder**. Change the layout only here, and bump `FORMAT_VERSION`
  (files live under `v{version}/`, so old and new can coexist).
- The page: `src/replay/` holds the pure parts (`model.js` derives the tower,
  flags and gaps at any time; `track.js` is the 2D/3D camera; `clock.js` the
  playback clock; `source.js` loads files, decoding binaries in
  `decode.worker.js`). `src/components/replay/` holds the React side. One
  `requestAnimationFrame` loop (`useReplayClock`) advances the clock and
  calls the canvases, which redraw only when `clock.version` changes; React
  re-renders at most 10 times a second. Don't move per-frame work into
  React state. Replay breakpoints are in `em` (`PHONE` in `ReplayPage.jsx`
  matches) so a larger text size picks the narrower layout. URL state:
  `?view=`, `?t=` (seconds from lights out), `?driver=`. Locally, bake into
  `public/replay-data` (gitignored) and the dev server serves it;
  `REACT_APP_REPLAY_DATA_URL` overrides the source.
- Entry points (Calendar, LastRace, search, the `/replay` index) find
  replays through `useReplayIndex` in `src/replay/catalog.js`, which reads
  `v1/index.json` and hides links quietly when it can't load. It imports
  from `data-root.js`, not `source.js`, so the search palette in the initial
  bundle doesn't pull in the decoding worker. Replay surfaces are
  spoiler-free: the index holds no results, and the `/replay` page shows
  winners only behind "Show results".
- OpenF1 quirks: positions are decimetres in an arbitrary local frame; the
  pit `date` is ~30 s before pit entry (the lane is found geometrically
  instead); an empty result is a 404; lap 1 `date_start` is often null (it's
  lights out); `drs` is a status code (0/1 off, 8 eligible, 10/12/14
  open). Jolpica's Cloudflare rejects Node's default User-Agent.
- Lap rows are `lapFields`: lap, start, duration, pitOut, s1–s3, trap
  (speed trap km/h, OpenF1's `st_speed`; absent in sessions baked before
  it was stored, which hide the Trap column). New fields go on the end so
  older manifests still read.
- Sectors need no bake data beyond the lap rows (S1–S3). `model.js`
  replays them in time order: purple beats the session's best so far,
  green the driver's own, so colours never use later laps. A sector from a
  previous lap is shown dimmed. Map boundaries come from
  `sectorBoundaries` in `track.js`: the median point where cars were when
  their sector times stopped.
- Overtakes: the bake stores OpenF1's `overtakes` log as is (empty when a
  session has none; sessions baked before it have no `overtakes` key and
  the UI hides passes). The log also lists swaps from pit stops,
  retirements and neutralisations, so `classifyOvertakes` in `model.js`
  keeps a pass only under green, with no pit stop for either car around
  it, the passed car not about to retire, and the passed car moving at
  70%+ of the passer's speed (that last check catches pit-lane swaps the
  pit times miss, and stricken cars). Roughly half the log survives.
- DRS zones: OpenF1 doesn't publish them, so the bake finds them while
  writing telemetry: it splits the lap into 10 m stretches, counts how
  often cars there had DRS open (`drs` 10/12/14), and keeps stretches at
  25%+ of the busiest one's share (`drsZones` in `derive.js`). Stored as
  outline index pairs in `track.drsZones` (null without telemetry, empty
  when DRS stayed off, e.g. a wet race or 2026 on).
- Elevation: OpenF1's `z` is altitude in decimetres (checked against real
  relief: Monaco ~42 m, Silverstone ~11 m) with zero dropouts. Its zero is
  arbitrary per circuit (Yas Marina reads below it), so the UI shows only
  relief, never absolute height. The bake
  despikes it, takes the per-point median across all cars for the outline
  (`track.elevation`), and stores each car's altitude on that surface at
  1 Hz in 0.2 m steps (`z`, ~30 KB per race).
- Positions are stored at 0.5 m (OpenF1 isn't more accurate than that) and
  gaps at 1 Hz (`meta.gapEvery` ticks); both streams are delta-coded and
  byte-shuffled before gzip. A race is ~0.6 MB of positions, ~90 KB of
  manifest, and ~65 KB of telemetry per driver (loaded on demand).
- Gap accuracy against OpenF1's official intervals: median ~0.08 s, p90
  ~0.3 s; seconds apart only during pit cycles and neutralisations, where the
  official feed is stale. Re-check with real sessions after changing
  `derive.js`: the leader is the official P1, the clock stops from a red flag
  until the field passes where it parked, and finishers freeze at their
  official gap.
- `.github/workflows/bake-replays.yml` — Mondays and Tuesdays at 06:17 UTC,
  March to December, plus manual dispatch for backfill. Scheduled runs
  start with a cheap `check` job (`--recent 14 --baked-index <live index>
  --dry-run`) and only check out the data repo and bake when a session
  from the last 14 days is missing. Pushes to the public data repo (Pages)
  with the `DATA_REPO_TOKEN` secret. The UI promises replays "on Monday"
  and treats a race 3+ days old without one as unavailable.

## Performance / bundle discipline

The initial bundle was once ~1.5 MB gzipped, dominated by a flags dependency
that bundled every flag in the world. Lessons now baked in — please preserve:

- **Don't add deps that bundle large static datasets.** Flags come from
  flagcdn.com via `src/utils/flags.jsx`, not a bundled flag library.
- **Firestore and Analytics are dynamically imported** (`FavoritesService.js`,
  `config/firebase.js`) — only Auth ships in the initial chunk. Keep them lazy.
- **Keep route components lazy** in `App.jsx`.
- **MapLibre (~300 KB gzipped plus its worker) is imported inside
  `RaceMap`** only when the panel scrolls into view. Keep it lazy. Stay on
  maplibre-gl 6+ (5.x has a critical advisory). The dashboard only shows
  the map when the stage has no replay to play.
- **The dashboard's `ReplayTeaser` is its own lazy chunk** and fetches the
  positions file only when the browser is idle and the stage is near the
  viewport (never with Save-Data). It shares the replay page's query keys,
  so opening the replay reuses the download.
- **Motion features load through `LazyMotion`** (`src/motion-features.js`);
  use `m.*`, never the full `motion.*` components.

## Firebase

Uses the **modular v12 SDK**. The app only touches stable modular APIs
(`initializeApp`, `getAuth`, `getFirestore`, `GoogleAuthProvider`,
`sendPasswordResetEmail`, `doc/setDoc/deleteDoc/collection/query/where/getDocs`).
Do not downgrade firebase — v10/v11 pulled in a vulnerable `undici`. Every
firebase 12/13 release still pins `@grpc/grpc-js ~1.9` (vulnerable,
server-side only), so `package.json` `overrides` forces `^1.14.7`; keep it
until firebase bumps its own range. Favorites are stored in Firestore via
`FavoritesService.js` and read/written through the `useFavorites` hook.

# F1 Dash

Race replays, standings and the season calendar for Formula 1 fans.

**Live site: [f1.luiscosta.dev](https://f1.luiscosta.dev)**

![A race replay on F1 Dash: cars on a 3D track beside the timing tower](docs/screenshots/replay-track.webp)

## Features

### Race replays

Every Grand Prix and sprint since 2023, replayed car by car.

- **2D or 3D track** with real elevation, DRS zones and sector boundaries. Drag to orbit in 3D, scroll or pinch to zoom, or follow one car.
- **Three views.** Track (map, tower and telemetry), Broadcast (map beside the timing table) and Timing (the full table).
- **Timing tower** with gaps, intervals, places gained or lost, sector times (purple for the session's best so far, green for the driver's own), last lap, speed trap, overtakes, tyre compound and age, and pit stops.
- **Strategy chart** of every driver's stints, and an elevation profile with the cars on it.
- **Focused-car telemetry:** speed, gear, throttle, brake, RPM and DRS, for the driver you pick.
- **Race control** messages, with safety car, virtual safety car, red flag and rain bands marked on the timeline.
- **Playback from 1x to 32x,** keyboard shortcuts (press `?` for the list), and shareable links: the URL carries the view, the time and the focused driver (`?view=`, `?t=`, `?driver=`).
- **Spoiler-free.** The replay index holds no results; winners only show behind "Show results".

![Timing view with gaps, sectors, tyres and pit stops](docs/screenshots/replay-timing.webp)

![Broadcast view: track map beside the timing table](docs/screenshots/replay-broadcast.webp)

### A dashboard that follows the race week

The home page changes with where the season is: build-up, race weekend, result, or off-season. The result view shows the podium, fastest lap and biggest climb beside a live preview of the race at that circuit. Add `?phase=buildup|weekend|result|offseason` to preview any of them.

![Dashboard in the off-season: the champion beside a preview of the last race](docs/screenshots/dashboard.webp)

### Everything else

- Driver and constructor standings as a timing tower, with a title-fight chart.
- Season calendar with times in your timezone or the track's, and "add to calendar" (`.ics`) for every session.
- Search palette (press `/`) for drivers, races and replays.
- Accounts with favourite drivers (Firebase).
- Next-race countdown, session schedule, race-day forecast, circuit map and past winners.
- Latest news and videos from the official Formula 1 YouTube channel.

![Season calendar](docs/screenshots/calendar.webp)

### Accessibility and phones

- Operable by keyboard throughout, including the replay.
- The running order is a real table for screen readers, and "Read race state" announces it on demand.
- Reduced-motion preferences are respected.
- Works on phones; the replay switches to a narrower layout.

<p align="center">
  <img src="docs/screenshots/replay-phone.webp" alt="The replay on a phone" width="320">
</p>

## How replays work

Replays are baked ahead of time, not fetched live. [OpenF1](https://openf1.org) is too slow and heavy to call from a browser (about 25 requests and tens of MB of JSON per race), so viewers never talk to it.

```mermaid
flowchart LR
    A[OpenF1 API] -->|weekly GitHub Action<br/>scripts/replay/bake.mjs| B[Compact binary files]
    B -->|published to| C[Static data host<br/>GitHub Pages]
    C -->|fetch| D[Browser]
    D -->|decode in a Web Worker| E[Canvas playback]
```

1. A GitHub Action runs `scripts/replay/bake.mjs` on the Monday after each race weekend (with a Tuesday catch-up), March to December. A quick check against the published index comes first, so a run with nothing new ends in seconds. It bakes the finished races and sprints that are missing and resamples every car onto a 4 Hz clock.
2. It fits the track outline to the circuit layout, finds the pit lane, DRS zones and elevation, and computes gaps and timing.
3. The result is written as gzip-compressed binary files (format in `src/replay/format.js`) and pushed to a static data repository served by GitHub Pages.
4. The browser downloads them, decodes them in a Web Worker and draws on canvas.

A race is about 0.6 MB of car positions, 90 KB of manifest, and about 65 KB of telemetry per driver, which is loaded only when you focus that driver.

## Tech stack

- React 18 and Vite
- React Router 7 (data router, view transitions)
- TanStack Query for data fetching
- Motion for component animation
- MapLibre GL with OpenFreeMap tiles (no API key)
- Firebase Authentication and Firestore
- Hand-written CSS on a token system (see [`docs/design-system.md`](docs/design-system.md))
- Vitest for the replay format and bake maths

## Running locally

Requires a current Node.js (20.19 or newer, or 22.12+).

```bash
git clone https://github.com/iWesper/F1Dash.git
cd F1Dash
npm install
npm run dev        # http://localhost:3000
```

Other scripts:

```bash
npm test           # Vitest: replay format and bake maths
npm run build      # production build into dist/
npm run preview    # serve the production build locally
```

### API keys

Create a `.env` file in the project root. Every key is optional:

```plaintext
REACT_APP_WEATHER_API_KEY=your_weather_api_key
REACT_APP_NEWS_API_KEY=your_news_api_key
REACT_APP_YOUTUBE_API_KEY=your_youtube_api_key
REACT_APP_FIREBASE_API_KEY=your_firebase_api_key
```

> The `REACT_APP_` prefix is kept for backwards compatibility; Vite is configured to read it.
> A panel whose key is missing shows a "not configured" state, and without the Firebase key accounts are disabled while the rest of the app works.

Standings, the calendar and replays need no key.

### Replays locally

In development the app reads replays from `public/replay-data`. Bake one race to try it:

```bash
npm run bake:replays -- --out public/replay-data --season 2024 --round 12
```

Useful options (see the header of `scripts/replay/bake.mjs` for all of them):

| Option | Effect |
| --- | --- |
| `--season 2023,2024` | Seasons to consider (default: 2023 to this year) |
| `--round N` | Only this round |
| `--kind race\|sprint` | Only this session type |
| `--cache DIR` | Cache API responses on disk while iterating |
| `--no-telemetry` | Skip per-driver telemetry files |
| `--force` | Re-bake sessions that already exist |
| `--dry-run` | List what would be baked and exit |

To read replays from another data host, set `REACT_APP_REPLAY_DATA_URL` in `.env`.

## Data and credits

- [Jolpica F1 API](https://github.com/jolpica/jolpica-f1): standings, calendar and results (the successor to Ergast).
- [OpenF1](https://openf1.org): car positions, laps, tyres, race control and telemetry for replays, under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- [OpenFreeMap](https://openfreemap.org) and OpenStreetMap: map tiles.
- [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits): circuit layouts.
- WorldWeatherOnline (forecasts), webz.io (news), YouTube Data API (videos), Wikipedia (driver photos).

Every source and its terms are listed on the in-app [Credits page](https://f1.luiscosta.dev/credits).

F1 Dash is an unofficial fan project and isn't associated in any way with the Formula 1 companies. F1, FORMULA ONE, FORMULA 1, FIA FORMULA ONE WORLD CHAMPIONSHIP, GRAND PRIX and related marks are trade marks of Formula One Licensing B.V.

Started as a university project, rebuilt since.

# Race replay — PRD

## Problem

F1 Dash shows standings, results and the next race, but there is no way to
re-live a race that already happened. Lap charts and results tables say who
won, not how. A replay should show every car moving on track, the timing
tower changing, flags, pit stops and a driver's telemetry, scrubbable like a
video, for any race with positional data.

## Success criteria

- Every Grand Prix and Sprint from 2023 onward is replayable at
  `/replay/:season/:round` (Sprint: `/replay/:season/:round/sprint`).
- First frame in under 2 s on a warm cache and under 5 s cold on a decent
  connection.
- 60 fps at 32× on a mid-range laptop and 30+ fps on a mid-range phone. Data
  loading never blocks the main thread for more than 50 ms.
- Encoder and decoder share one format module and round-trip exactly under
  test.
- A finished race becomes replayable within about 24 h without manual work.
- Works with keyboard and screen reader, respects `prefers-reduced-motion`,
  and is fully supported on mobile.

## Scope

### In (v1)

- Track map (Canvas 2D) with cars in team colours, three-letter codes and
  pit lane state; north-up orientation matching the dashboard circuit map.
- Elevation for every track: a 3D view (tilted, orbitable, height
  exaggerated by a stated factor) alongside the flat map, and an elevation
  profile of the lap with every car on it.
- Three views of the same replay, chosen by the reader: Track (the map
  fills the screen), Broadcast (map and timing side by side) and Timing
  (the timing table first). See Layout.
- Timing tower: position, gap to leader, interval, tyre compound and age,
  pit stop count, retired state.
- Lap counter; race control feed; flag state (green, yellow, SC, VSC, red)
  on the timeline and tower; pit stops with duration; weather strip.
- Focused-driver panel: speed, gear, throttle, brake, DRS, loaded on demand.
- Playback: play/pause; 1×, 2×, 4×, 8×, 16×, 32×; timeline with lap ticks,
  flag bands and pit markers; jump to lap; follow-driver camera; starts at
  lights out; current time in the URL (`?t=`, rewritten every few seconds
  while playing and when playback rests). Flag and rain bands show the
  whole race (as a broadcast would); the focused driver's pit and pass marks
  appear only once playback reaches them. Phones get one speed button that
  steps through the speeds, so the timeline stays on one row. Holding the
  timeline thumb pauses playback until it's released, so the thumb stays
  under the pointer.
- Keyboard: space play/pause, ←/→ ±5 s, shift+←/→ ±1 lap, `[`/`]` speed,
  F follow, +/− zoom and 0 reset the map, `?` a list of these (also behind
  a button next to the speeds). The last speed is remembered. After a
  mouse click on a control, space still plays and pauses; it presses a
  button only when the keyboard moved focus there.
- The header's lap counter is a lap picker (a native select over the
  counter), so touch screens can jump to a lap too.
- A car that never started reads "DNS" / "Did not start", not a lap-1
  retirement. Sessions with no DRS (2026 on, or DRS never enabled) hide
  the DRS readout.
- Race / Sprint switch in the header on weekends where both are baked; it
  keeps the view and the focused driver.
- Red flags: shaded on the timeline, a "Skip to restart" action while one is
  active. Time stays linear.
- Spoiler-free replay surfaces (no winners on the index or before playback
  reaches the end), with a "show results" toggle on the index. The toggle
  lasts for the browser tab only, so a reveal doesn't spoil races added
  later.
- Entry points: `/replay` index, "Replay" on past races in `Calendar` and on
  `LastRace`, replays in the `/` search palette.
- "Not processed yet" state for finished races that are not baked yet. The
  season calendar tells it apart from a weekend without a sprint, a round
  that doesn't exist, a race still to come, and a race whose processing
  failed (retried for two weeks).

### Out (v1)

- Corner numbers, yellow-flag sector highlighting and a pit-rejoin marker:
  they need corner positions, marshal sectors and pit-loss times, which
  OpenF1 doesn't publish. The only source is an unofficial API with unclear
  terms, so the replay uses OpenF1 alone.
- Races before 2023 (no positional data). The timeline and tower are built
  so a lap-chart mode for older races can be added later.
- Qualifying and practice sessions.
- Team radio (audio is hosted by F1, with unclear rights and no CORS).
- Head-to-head comparison. (Overtakes moved to slice 5.)
- Mini-sectors: OpenF1 gives each lap's mini-sector colour codes but not
  where the mini-sectors sit on track, so they can't be drawn on the map.
- Live (in-session) data.

## Constraints

- **Data source:** OpenF1 (`api.openf1.org`), historical data free, no key,
  3 req/s and 30 req/min, licensed CC BY-NC-SA 4.0. The replay page credits
  OpenF1. Jolpica stays the source for the calendar and results.
- **Viewers never call OpenF1.** Data is baked once and served as static
  files.
- Bundle discipline from `CLAUDE.md`: the replay route is lazy, the decoder
  runs in a Web Worker, no new dependency that ships large datasets.
- Design system "Timing screen" (`docs/design-system.md`): tokens only,
  numbers in `.mono`, no animation on high-frequency interactions.
- Hosting stays free: Vercel Hobby for the app, GitHub Pages for data.

## Plan

### Architecture

```
OpenF1 ──(scheduled GitHub Action, once per session)──▶ bake script
   bake: fetch → resample to 4 Hz → fit north-up rotation against
         src/extra/f1-circuits.geojson → compute gaps → encode → gzip
   ──push──▶ f1dash-data repo (GitHub Pages, CORS *)
                    │
Browser: /replay route ─▶ Worker: fetch + DecompressionStream + decode
                    │       ▼
                    └─ playback clock ─▶ Canvas 2D track + React tower/timeline
```

### Data format (one shared module, `src/replay/format.js`)

Per session, under `/{season}/{round}[-sprint]/`:

- `manifest.json`: format version, drivers (number, code, team, colour),
  lap start times, track outline and pit lane polyline (rotated), timeline
  events (race control, flags, pit stops, retirements), stints, weather,
  position order changes, tick rate and start time.
- `positions.bin.gz`: for every 250 ms tick and every driver, `x`, `y` as
  `Int16` (delta-encoded before gzip), plus computed gap to leader and the
  car's altitude at 1 Hz.
- `telemetry/{driverNumber}.bin.gz`: speed, RPM, gear, throttle, brake, DRS
  at the native ~3.7 Hz with timestamps.

An `index.json` at the root lists baked sessions so the app can tell
"not processed yet" from "not available".

Expected size: ~0.6–1 MB compressed per race for positions, ~100 KB per
driver for telemetry.

### Derived data

- **Order:** official OpenF1 `position`.
- **Gap to leader:** time since the leader passed the same distance along
  the track (computed at bake time, continuous, for every race).
- **Interval:** difference to the car ahead in the official order.
- **Rotation:** best-fit rotation and scale of the location trace against
  the circuit geojson, so replay and dashboard maps match.
- **Elevation:** OpenF1's `z` is altitude in decimetres, noisy per sample
  with occasional zero dropouts. Spikes are removed per car, then each
  outline point takes the median altitude of every car that passed it; cars
  ride on that surface (or the pit lane's) rather than on their own noisy
  samples. Sessions without altitude fall back to the flat map.

### Rendering and playback

- Playback clock driven by `requestAnimationFrame`, decoupled from React;
  React state updates for the tower are throttled to the tick rate.
- Static track drawn once to an offscreen canvas; only cars redrawn per
  frame, and only when the clock, camera or focus changed. High-DPI scaling
  is capped at 2×: past that, phones pay frame time for no visible gain.
- While following a car the track is redrawn every frame, skipping the
  chunks that fall outside the viewport.
- While car positions download, the page already shows the race name and
  the track outline (both in the small manifest).
- `/replay/:season` redirects to the index on that season.
- Car positions interpolated with Catmull-Rom between 4 Hz samples.
- Follow-driver camera pans smoothly, or snaps under reduced motion. Once
  the focused car has retired and left the map, Follow is disabled and the
  camera returns to the overview.
- 3D view: orthographic, drawn far to near in chunks with walls down to the
  ground, so slopes and crossovers (Suzuka) read correctly. Height is
  exaggerated ×2–8 per track so relief shows at ~6% of the track's size;
  the factor is always on screen so flat tracks stay honestly flat. Orbit by
  dragging, or with rotate buttons from the keyboard.
- Zoom: scroll, pinch or the +/− buttons, about the pointer (on the car
  while following). Where the page itself scrolls, only a pinch (ctrl +
  wheel) zooms, so scrolling past the map still scrolls. A zoomed map pans
  by dragging in 2D or with two fingers; "Reset view" returns to the
  overview. Zoom and pan are on-screen transforms of the orthographic
  view, so they're exact in 3D too.

### Accessibility

- Timing tower is a semantic `<table>`, not a live region. Driver lists
  (tower, strategy chart) are one Tab stop each; arrow keys move between
  drivers.
- Phones, and the Track view on tablets, show the focused car in one line
  above the timeline, so choosing a driver anywhere on the page has a
  visible effect.
- Layout breakpoints and side columns are in em/rem, so a larger browser
  text size moves to the narrower layouts (as zoom does) instead of clipping.
- With a mouse, hovering the timeline names the moment ("Lap 23 · 34:10 ·
  Safety car · Rain · HAM pit stop"); the slider's value text covers
  keyboards and screen readers. The playhead keeps a dark edge so it stays
  visible on the red-flag band.
- Windows contrast themes (forced colours): the timeline, pedal bars,
  sector pips and strategy lanes keep their own colours; selected toggles
  use the system highlight and the focused driver gets an outline. Map
  labels are drawn above every car, with a halo.
- "Read race state" reads the current race state on demand (an icon button
  on phones, never hidden); pressing it again repeats the announcement.
- Every replay page has an `<h1>`, including the "no replay" and error
  states. Text meets 4.5:1 contrast, including previous-lap sector times
  and retired drivers.
- Race control messages go to a polite live region only at 1–2×.
- Timeline is a slider with `aria-valuetext` (e.g. "Lap 34 of 57").
- Canvas has a label and a text alternative pointing to the tower.

### Delivery slices (one PR each)

1. **Domain:** `f1.luiscosta.dev` as primary on Vercel, 308 redirect from
   `f1dash.vercel.app`, domain added to Firebase Auth authorized domains,
   README / `CLAUDE.md` / manifest updated.
2. **Data pipeline:** format module, bake script, Vitest (scoped to bake and
   decode), GitHub Action (the Monday after each race weekend, a Tuesday catch-up, and manual dispatch), backfill of
   2023 onward into `f1dash-data`.
3. **Replay engine and page:** layout prototype first, then worker decoder,
   playback clock, canvas, tower, timeline, controls, URL state. The three
   views needed the telemetry panel, race control feed, weather and the
   "not processed yet" state, so those ship here too.
4. **Entry points:** the `/replay` index with its spoiler toggle, "Replay"
   actions on past races in `Calendar` and `LastRace`, replays in search.
5. **Data layers (OpenF1 only):** purple/green sectors (done: S1–S3 and
   last-lap colours in the tables and the focused-driver panel, sector
   boundaries on the map), overtakes (done: on-track passes only, as a
   count in the Timing view and the driver panel, marks on the timeline
   and a ring on the map), tyre strategy chart (done: Timing and Broadcast
   views, laps driven so far only, used sets outlined), rain bands on the
   timeline (done: a blue strip from the weather's rainfall samples),
   DRS zones (done: found where cars opened DRS, drawn on the map; none
   for wet races or under the 2026 rules, which removed DRS) and speed
   traps (done: each lap's trap speed, coloured like lap times, in the
   Timing view and the driver panel).

### Layout

The reader picks what matters to them in the moment: the picture or the
numbers. All views share one clock, focus and URL; the choice is kept in
`?view=` and remembered locally.

- **Track:** the map fills the viewport (3D by default), a slim running
  order on the left, the focused driver's telemetry on the right, the
  elevation profile and latest race control message over the map, timeline
  docked below. No page scroll on desktop.
- **Broadcast:** track canvas 8 cols, timing tower 4 cols; telemetry and race
  control in a row below; timeline pinned to the viewport bottom.
- **Timing:** a dense timing table (places gained since the start, gap,
  interval, last lap, tyre, pits) first; track, telemetry and race control
  in a side rail.
- The timeline dock sits at the bottom in every view, so switching views
  never moves the controls.
- **Mobile:** two views, because Track and Broadcast collapse to the same
  stack on a phone. Track: map on top (~58% viewport height), compact tower
  and telemetry below, timeline pinned to the bottom of the screen. Timing:
  the table, then telemetry and race control, with the map behind a "Show
  track" toggle.
- **Phone on its side** (landscape, under 30em tall): the site bar scrolls
  away on open, the header and the dock take one row each, and in the
  Track view the order and the map sit side by side, filling the screen.
- Clicking a tower row or a car focuses that driver.

## Manual setup (outside the codebase)

- Vercel: add `f1.luiscosta.dev` to the project, make it primary, redirect
  `f1dash.vercel.app` to it.
- Firebase console: add `f1.luiscosta.dev` to Auth authorized domains.
- GitHub: create a public `f1dash-data` repo, enable Pages from its default
  branch, create a fine-grained token with Contents: write on that repo
  only, store it as `DATA_REPO_TOKEN` in this repo's Actions secrets.

## Open questions

- Exact OpenF1 coverage gaps (sessions with missing location or position
  data) are discovered during backfill; such sessions are listed as
  unavailable rather than baked partially.
- GitHub Pages bandwidth (100 GB/month soft limit) is ample for current
  traffic; if it ever is not, the data moves to another static host by
  changing one base URL.

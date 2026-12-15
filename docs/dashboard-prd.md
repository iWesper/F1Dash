# Dashboard redesign

## Problem

Race replays are the most distinctive part of F1 Dash, but the dashboard only
mentions them in a small button inside "Last race". The rest of the page has
grown panel by panel:

- the season strip opens the page with 23 grey boxes that read like a loading
  skeleton;
- weather takes a whole rail panel, often to say the forecast isn't open yet;
- in the off-season the lead panel is mostly empty and the map shows open sea;
- the site has no footer, so data sources and their licences (OpenF1 is
  CC BY-NC-SA 4.0) are credited nowhere, and nothing says the site is
  unofficial.

## Success criteria

- A first visit shows a replay moving on the dashboard, and one click opens it.
- Each race-week phase shows fewer, fuller panels than before; nothing sits in
  an empty-state panel when a quiet line would do.
- The initial bundle grows by less than 2 KB gzipped. Replay code loads in its
  own chunk, and its data only once the page has settled and the stage is near
  the viewport.
- The automated accessibility scan (axe) stays clean. The moving preview has a
  pause control and starts paused under `prefers-reduced-motion`.
- Every data source is credited, with licences where they require it.

## Layout

Desktop (12 columns), top to bottom:

```
[ season bar                                  ]
[ lead 5        ][ stage 7                    ]
[ standings 8                ][ rail 4        ]
[ paddock                                     ]
footer
```

Between 761 and 1100 px wide: lead and stage side by side, standings full
width, the rail as two columns. Below 761 px: one column in DOM order (season
bar, lead, stage, standings, rail, paddock).

### Season bar

The season strip keeps its job (every round, hover or focus shows the winner
or date, links to the calendar) but becomes a slim bar: each round is a thin
segment (done, next in red, to come) inside a 24 px tall hit area, with round
numbers dropped from the bar. The detail line underneath stays.

### Lead (what matters now)

| Phase | Lead |
| --- | --- |
| buildup, weekend | Next race: name, countdown, schedule, then race-day weather inside the same panel. No forecast yet is one hint line, not an empty state. |
| result | Last race: podium and a replay link. The stage beside it carries the red "Watch the replay", so the screen has one primary action. |
| offseason | Drivers' and constructors' champions, the season in numbers (races, different winners, replays), and a link to every replay. |

### Stage (the circuit the lead is about)

The stage shows the circuit the lead is about: the next race's circuit in
buildup and weekend, the last race's in result and offseason.

- When a replay exists at that circuit, the stage plays it: the latest race
  there (last year's for an upcoming race, the race itself once it's baked).
  Cars run laps 1–3 at 8× on a loop, in 3D when the track has elevation. No
  car labels or overtake rings, a lap counter with the race it's playing, a
  pause button, and "Watch the replay" linking to the full replay. Circuit facts (length, first Grand Prix, past winners) sit
  under it.
- Otherwise the stage is the street map, as before.

The preview shares the replay page's query keys, so opening the replay reuses
the downloaded data. It loads the manifest first and draws the track outline,
then the positions file once the browser is idle and the stage is within
200 px of the viewport. With Save-Data on it stops at the outline. It pauses
when scrolled out of view or when the tab is hidden, and advances at most 30
times a second.

### Rail

| Phase | Rail |
| --- | --- |
| buildup, weekend, offseason | Last race, then Replays |
| result | Next race (compact), then Replays |

"Replays" lists the four latest weekends with a replay, newest first: race
name, season and round, and "▶ Race" / "▶ Sprint" (or "▶ Replay" when there is
no sprint). It ends with a link to all replays and holds no results, like
every replay surface. It's hidden when the replay index can't load or is
empty.

### Footer

On every page except a replay session (whose layout fills the screen; it
credits OpenF1 itself): data credits with links and licences, the standard
unofficial-site notice, and a link to the source code.

## Out of scope

- Previews for individual replay links (the site is a single-page app, so a
  link card can't name the race without server-side rendering).
- New data sources, analytics, a separate landing page.

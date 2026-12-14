// Where baked replay files are served from. Kept apart from source.js so
// pages that only list replays don't pull in the decoding worker.

import { getJson } from "../api/http";
import { INDEX_PATH, sessionDir } from "./format.js";

/**
 * Baked files are served from the public data repo's GitHub Pages site.
 * Override with REACT_APP_REPLAY_DATA_URL; in development the default is
 * `public/replay-data`, which `npm run bake:replays -- --out public/replay-data`
 * fills.
 */
export const DATA_ROOT = (
  import.meta.env.REACT_APP_REPLAY_DATA_URL ?? (import.meta.env.DEV ? `${window.location.origin}/replay-data` : "https://iwesper.github.io/f1dash-data")
).replace(/\/$/, "");

export const sessionBase = (season, round, kind) => `${DATA_ROOT}/${sessionDir({ season, round, kind })}`;

/** The list of every baked session (no results in it, so it can't spoil anything). */
export const fetchReplayIndex = ({ signal }) => getJson(`${DATA_ROOT}/${INDEX_PATH}`, { signal });

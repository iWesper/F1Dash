// Where replay data lives and how the page loads it. JSON goes through the
// shared fetch wrapper (so TanStack Query's retry policy applies); binaries
// are fetched and decoded in a worker.

import { getJson, HttpError, NotFoundError } from "../api/http";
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

const notBaked = (error) => {
  if (error instanceof HttpError && error.status === 404) throw new NotFoundError("This race hasn't been processed for replay.");
  throw error;
};

export const fetchReplayIndex = ({ signal }) => getJson(`${DATA_ROOT}/${INDEX_PATH}`, { signal });

export const fetchManifest = ({ signal, queryKey: [, season, round, kind] }) =>
  getJson(`${sessionBase(season, round, kind)}/manifest.json`, { signal }).catch(notBaked);

let worker = null;
let nextId = 0;
const pending = new Map();

const getWorker = () => {
  if (worker) return worker;
  worker = new Worker(new URL("./decode.worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => {
    const job = pending.get(data.id);
    if (!job) return;
    pending.delete(data.id);
    if (data.error) job.reject(new HttpError(data.error.status, data.error.message));
    else job.resolve({ meta: data.meta, arrays: data.arrays });
  };
  return worker;
};

/** Fetch and decode one binary container (positions or telemetry) in the worker. */
export const fetchBinary = (url) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, url });
  });

export const fetchPositions = ({ queryKey: [, season, round, kind, file] }) => fetchBinary(`${sessionBase(season, round, kind)}/${file}`);

export const fetchTelemetry = ({ queryKey: [, season, round, kind, file] }) => fetchBinary(`${sessionBase(season, round, kind)}/${file}`);

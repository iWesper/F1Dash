// Where replay data lives and how the page loads it. JSON goes through the
// shared fetch wrapper (so TanStack Query's retry policy applies); binaries
// are fetched and decoded in a worker.

import { getJson, HttpError, NotFoundError } from "../api/http";
import { sessionBase } from "./data-root";

// A host with a single-page-app fallback answers a missing file with HTML, which reads as "not baked" too.
const notBaked = (error) => {
  if ((error instanceof HttpError && error.status === 404) || error instanceof SyntaxError)
    throw new NotFoundError("This race hasn't been processed for replay.");
  throw error;
};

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

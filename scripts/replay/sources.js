// HTTP sources for the replay bake: OpenF1 (positions, timing, telemetry)
// and Jolpica (the season schedule, used to map sessions to rounds).

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const OPENF1 = "https://api.openf1.org/v1";
const JOLPICA = "https://api.jolpi.ca/ergast/f1";

// OpenF1's free tier allows 3 requests/second and 30/minute. One request
// every 2.1 s stays under both with a little headroom.
const MIN_INTERVAL_MS = 2100;
const MAX_ATTEMPTS = 6;
// Jolpica sits behind Cloudflare, which rejects Node's default User-Agent.
const USER_AGENT = "replay-bake/1.0";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A rate-limited JSON fetcher. Responses can be cached on disk (keyed by
 * URL) so repeated local bakes don't spend the rate limit again.
 */
export const createClient = ({ cacheDir = null, log = () => {} } = {}) => {
  let nextSlot = 0;
  let requests = 0;

  const waitForSlot = async () => {
    const now = Date.now();
    const at = Math.max(now, nextSlot);
    nextSlot = at + MIN_INTERVAL_MS;
    if (at > now) await sleep(at - now);
  };

  const cachePath = (url) =>
    cacheDir && path.join(cacheDir, `${createHash("sha1").update(url).digest("hex")}.json`);

  const getJson = async (url, { allowEmpty = true } = {}) => {
    const file = cachePath(url);
    if (file) {
      try {
        return JSON.parse(await readFile(file, "utf8"));
      } catch {
        // Not cached yet.
      }
    }

    for (let attempt = 1; ; attempt++) {
      await waitForSlot();
      requests++;
      let res;
      try {
        res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT } });
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) throw error;
        log(`  network error (${error.message}), retrying`);
        await sleep(2000 * attempt);
        continue;
      }

      // OpenF1 answers an empty result set with 404.
      if (res.status === 404 && allowEmpty) {
        await res.body?.cancel();
        return cacheAndReturn(file, []);
      }
      if (res.status === 429 || res.status >= 500) {
        await res.body?.cancel();
        if (attempt >= MAX_ATTEMPTS) throw new Error(`${res.status} from ${url}`);
        const retryAfter = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5000 * attempt;
        log(`  ${res.status}, waiting ${Math.round(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      if (!res.ok) throw new Error(`${res.status} from ${url}`);
      return cacheAndReturn(file, await res.json());
    }
  };

  const cacheAndReturn = async (file, data) => {
    if (file) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(data));
    }
    return data;
  };

  const openf1 = (endpoint, params) => {
    const query = new URLSearchParams(params).toString();
    return getJson(`${OPENF1}/${endpoint}?${query}`);
  };

  const jolpica = async (pathname) => getJson(`${JOLPICA}/${pathname}`, { allowEmpty: false });

  return { openf1, jolpica, stats: () => ({ requests }) };
};

/** Jolpica schedule for a season: [{ round, raceName, date, time, Circuit, Sprint? }]. */
export const fetchSchedule = async (client, season) => {
  const data = await client.jolpica(`${season}.json?limit=100`);
  return data.MRData.RaceTable.Races;
};

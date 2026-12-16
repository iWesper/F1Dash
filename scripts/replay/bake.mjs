#!/usr/bin/env node
// Bake race replays from OpenF1 into static files.
//
//   node scripts/replay/bake.mjs --out ../f1dash-data [options]
//
// Options:
//   --out DIR          data root to write into (required)
//   --season LIST      seasons to consider, e.g. 2024 or 2023,2024 (default: 2023 to this year)
//   --round N          only this round
//   --kind race|sprint only this session kind
//   --force            re-bake sessions that already exist
//   --max N            stop after baking N sessions (keeps scheduled runs short)
//   --cache DIR        cache API responses on disk (local development)
//   --no-telemetry     skip per-driver telemetry files
//   --dry-run          list what would be baked and exit
//   --recent DAYS      only sessions that ended in the last DAYS days
//                      (seasons default to the years that window touches)
//   --baked-index URL  also treat the sessions listed in this index.json
//                      (a URL or file) as baked, so a check needs no data checkout
//   --pending-file F   write the number of sessions to bake to F
//   --index-only       only rebuild index.json (and the data root's README)
//
// A session is baked once it ended more than an hour ago (OpenF1 treats data
// as live until 30 minutes after a session). Existing sessions are skipped,
// so the same command serves the daily schedule and the backfill. The index
// is rebuilt from the manifests on disk at the end of every run.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { FORMAT_VERSION, INDEX_PATH, sessionDir } from "../../src/replay/format.js";
import { bakeSession, IncompleteDataError } from "./bake-session.js";
import { createClient, fetchSchedule } from "./sources.js";

const FIRST_SEASON = 2023;
const SETTLE_MS = 60 * 60 * 1000;
const MATCH_WINDOW_MS = 4 * 24 * 60 * 60 * 1000;

const here = path.dirname(fileURLToPath(import.meta.url));
const GEOJSON = path.join(here, "../../src/extra/f1-circuits.geojson");

const log = (...args) => console.log(...args);

const { values: args } = parseArgs({
  options: {
    out: { type: "string" },
    season: { type: "string" },
    round: { type: "string" },
    kind: { type: "string" },
    force: { type: "boolean", default: false },
    max: { type: "string" },
    cache: { type: "string" },
    "no-telemetry": { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    "index-only": { type: "boolean", default: false },
    recent: { type: "string" },
    "baked-index": { type: "string" },
    "pending-file": { type: "string" },
  },
});

if (!args.out) {
  console.error("Missing --out DIR");
  process.exit(2);
}

const thisYear = new Date().getUTCFullYear();
const recentMs = args.recent ? Number(args.recent) * 86400e3 : null;
const firstYear = recentMs ? new Date(Date.now() - recentMs).getUTCFullYear() : FIRST_SEASON;
const seasons = args.season
  ? args.season.split(",").map(Number)
  : Array.from({ length: thisYear - firstYear + 1 }, (_, i) => firstYear + i);
const maxBakes = args.max ? Number(args.max) : Infinity;

const kindOf = (session) => {
  if (session.session_name === "Race") return "race";
  if (session.session_name === "Sprint") return "sprint";
  return null;
};

/** Jolpica race weekend closest to an OpenF1 session (within a few days). */
const matchRace = (schedule, session) => {
  const at = Date.parse(session.date_start);
  let best = null;
  let bestDiff = Infinity;
  for (const race of schedule) {
    const raceAt = Date.parse(`${race.date}T${race.time ?? "12:00:00Z"}`);
    const diff = Math.abs(raceAt - at);
    if (diff < bestDiff) {
      best = race;
      bestDiff = diff;
    }
  }
  return bestDiff <= MATCH_WINDOW_MS ? best : null;
};

const writeSession = async (root, id, { manifest, positionsBytes, telemetryFiles }) => {
  const dir = path.join(root, sessionDir(id));
  await mkdir(path.join(dir, "telemetry"), { recursive: true });
  let bytes = 0;
  const write = async (rel, data) => {
    await writeFile(path.join(dir, rel), data);
    bytes += data.length;
  };
  await write("positions.bin.gz", gzipSync(positionsBytes, { level: 9 }));
  for (const [n, data] of telemetryFiles) await write(`telemetry/${n}.bin.gz`, gzipSync(data, { level: 9 }));
  // Manifest last: its presence marks the session as complete.
  await write("manifest.json", Buffer.from(JSON.stringify(manifest)));
  return bytes;
};

/** Rebuild index.json from every manifest under the data root. */
const writeIndex = async (root) => {
  const base = path.join(root, `v${FORMAT_VERSION}`);
  const sessions = [];
  if (existsSync(base)) {
    for (const season of await readdir(base)) {
      if (!/^\d{4}$/.test(season)) continue;
      for (const round of await readdir(path.join(base, season))) {
        for (const kind of await readdir(path.join(base, season, round))) {
          const file = path.join(base, season, round, kind, "manifest.json");
          if (!existsSync(file)) continue;
          const { session, clock } = JSON.parse(await readFile(file, "utf8"));
          sessions.push({
            season: session.season,
            round: session.round,
            kind: session.kind,
            raceName: session.raceName,
            circuit: session.circuit,
            country: session.country,
            lightsOut: session.lightsOut,
            durationS: Math.round(clock.end - clock.lightsOut),
            path: sessionDir(session),
          });
        }
      }
    }
  }
  sessions.sort((a, b) => a.season - b.season || a.round - b.round || (a.kind === "sprint" ? -1 : 1));

  // Only rewrite when the list changed, so a run with nothing new commits nothing.
  const file = path.join(root, INDEX_PATH);
  const previous = existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : null;
  if (JSON.stringify(previous?.sessions) !== JSON.stringify(sessions)) {
    const index = { format: FORMAT_VERSION, updated: new Date().toISOString(), sessions };
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(index));
  }
  return sessions.length;
};

const DATA_README = `# Race replay data

Static race replay files baked from [OpenF1](https://openf1.org) data and
served with GitHub Pages. Start at \`v${FORMAT_VERSION}/index.json\`.

Each session directory holds \`manifest.json\` (timing, events, track),
\`positions.bin.gz\` (car positions and gaps on a fixed 4 Hz clock) and
\`telemetry/{driver}.bin.gz\`. The binary layout is documented in the
replay format module of the app repository.

## Licence

Derived from OpenF1 data and shared under the same licence,
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
Not affiliated with Formula 1. F1 and related marks are trademarks of
Formula One Licensing B.V.
`;

/** Files GitHub Pages needs at the data root: no Jekyll, plus the licence. */
const writeRootFiles = async (root) => {
  await mkdir(root, { recursive: true });
  const nojekyll = path.join(root, ".nojekyll");
  if (!existsSync(nojekyll)) await writeFile(nojekyll, "");
  await writeFile(path.join(root, "README.md"), DATA_README);
};

const main = async () => {
  await writeRootFiles(args.out);
  if (args["index-only"]) {
    log(`index: ${await writeIndex(args.out)} session(s)`);
    return 0;
  }

  const client = createClient({ cacheDir: args.cache ?? null, log });
  const geojson = JSON.parse(await readFile(GEOJSON, "utf8"));
  const now = Date.now();

  // Sessions already published, from an index elsewhere (the live data host).
  const bakedElsewhere = new Set();
  if (args["baked-index"]) {
    const src = args["baked-index"];
    const index = /^https?:/.test(src) ? await (await fetch(src)).json() : JSON.parse(await readFile(src, "utf8"));
    for (const s of index.sessions ?? []) bakedElsewhere.add(sessionDir(s));
  }

  const queue = [];
  for (const season of seasons) {
    const [sessions, schedule] = await Promise.all([
      client.openf1("sessions", { year: season, session_type: "Race" }),
      fetchSchedule(client, season),
    ]);
    for (const session of sessions) {
      const kind = kindOf(session);
      if (!kind || session.is_cancelled) continue;
      if (args.kind && args.kind !== kind) continue;
      if (Date.parse(session.date_end) + SETTLE_MS > now) continue;
      if (recentMs && Date.parse(session.date_end) < now - recentMs) continue;
      const race = matchRace(schedule, session);
      if (!race) {
        log(`skip ${season} ${session.circuit_short_name} ${kind}: no matching round`);
        continue;
      }
      if (args.round && Number(args.round) !== Number(race.round)) continue;
      const id = { season, round: Number(race.round), kind };
      const exists =
        bakedElsewhere.has(sessionDir(id)) || existsSync(path.join(args.out, sessionDir(id), "manifest.json"));
      if (exists && !args.force) continue;
      queue.push({ id, session, race });
    }
  }

  log(`${queue.length} session(s) to bake`);
  if (args["pending-file"]) await writeFile(args["pending-file"], String(queue.length));
  if (args["dry-run"]) {
    for (const { id, race } of queue) log(`  ${id.season} R${id.round} ${id.kind} ${race.raceName}`);
    return 0;
  }

  const failures = [];
  const incomplete = [];
  let baked = 0;
  for (const { id, session, race } of queue) {
    if (baked >= maxBakes) {
      log(`stopping after ${maxBakes} (--max)`);
      break;
    }
    const label = `${id.season} R${id.round} ${id.kind} (${race.raceName}, session ${session.session_key})`;
    log(`bake ${label}`);
    const started = Date.now();
    try {
      const result = await bakeSession(client, session, race, id.kind, geojson, {
        telemetry: !args["no-telemetry"],
        log,
      });
      const bytes = await writeSession(args.out, id, result);
      baked++;
      log(`  done in ${Math.round((Date.now() - started) / 1000)} s, ${(bytes / 1e6).toFixed(2)} MB`);
    } catch (error) {
      if (error instanceof IncompleteDataError) {
        incomplete.push(`${label}: ${error.message}`);
        log(`  SKIPPED: ${error.message} (OpenF1's data is incomplete; retried next run)`);
      } else {
        failures.push(label);
        log(`  FAILED: ${error.stack ?? error.message}`);
      }
    }
  }

  const total = await writeIndex(args.out);
  log(`index: ${total} session(s); ${baked} baked this run; ${client.stats().requests} requests`);
  if (incomplete.length) {
    log(`incomplete data, skipped:\n  ${incomplete.join("\n  ")}`);
    // Shows as a warning on the workflow run without failing it.
    if (process.env.GITHUB_ACTIONS) for (const line of incomplete) log(`::warning::Replay skipped, ${line}`);
  }
  if (failures.length) {
    log(`failed:\n  ${failures.join("\n  ")}`);
    return 1;
  }
  return 0;
};

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);

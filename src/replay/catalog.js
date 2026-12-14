// Which sessions have a baked replay, for the pages that link to one. The
// index is a small JSON file; every entry point shares one cached copy and
// hides its replay links quietly when the file can't be loaded.

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchReplayIndex } from "./data-root";

/** Car positions exist from this season on; nothing earlier can be replayed. */
export const FIRST_REPLAY_SEASON = 2023;

const NONE = [];

export const replayPath = ({ season, round, kind }) => `/replay/${season}/${round}${kind === "sprint" ? "/sprint" : ""}`;

/**
 * The replay index plus a lookup by season and round.
 * `find(season, round)` returns `{ race, sprint }` (either may be undefined).
 */
export function useReplayIndex({ enabled = true } = {}) {
  const query = useQuery({
    queryKey: ["replay", "index"],
    queryFn: fetchReplayIndex,
    enabled,
    staleTime: 10 * 60 * 1000,
  });
  const lookup = useMemo(() => {
    const map = new Map();
    for (const s of query.data?.sessions ?? []) {
      const key = `${s.season}/${s.round}`;
      map.set(key, { ...map.get(key), [s.kind]: s });
    }
    return map;
  }, [query.data]);
  const find = (season, round) => lookup.get(`${Number(season)}/${Number(round)}`) ?? {};
  return { ...query, sessions: query.data?.sessions ?? NONE, find };
}

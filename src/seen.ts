import type { Catalog } from "./catalog";
import { DAY_MS } from "./time";

const STATUS_RULES = {
  completedShare: 0.8,
  droppedShare: 0.4,
  droppedAfterDays: 90,
};
const STATUS_WEIGHT: Record<Status, number> = {
  completed: 1,
  watching: 0.5,
  planned: 0.25,
  dropped: -0.5,
};
const FAVORITE_BOOST = 1.5;

export type Status = "completed" | "watching" | "planned" | "dropped";

/** One played episode. */
export interface HistoryRow {
  seriesId: string;
  seriesTitle: string | undefined;
  episodeId: string;
  /** Epoch milliseconds, or 0 when Crunchyroll gave no readable date. */
  datePlayed: number;
}

/** One series on the watchlist. */
export interface WatchlistItem {
  seriesId: string;
  title: string | undefined;
  favorite: boolean;
  neverWatched: boolean;
  fullyWatched: boolean;
}

/** A series from the user's lists, with the status and weight derived for it. */
export interface SeenSeries {
  id: string;
  title: string | undefined;
  status: Status;
  /** Negative for a dropped series, so its tags count against similar candidates. */
  weight: number;
  episodesWatched: number;
  lastPlayed: number | null;
  favorite: boolean;
}

interface StatusFacts {
  episodesWatched: number;
  neverWatched: boolean;
  listedFullyWatched: boolean;
  share: number;
  idleDays: number;
}

// A series that passes no test is "watching".
const STATUS_TESTS: [Status, (facts: StatusFacts) => boolean][] = [
  ["planned", (f) => f.episodesWatched === 0 && f.neverWatched],
  [
    "completed",
    (f) => f.listedFullyWatched || f.share >= STATUS_RULES.completedShare,
  ],
  [
    "dropped",
    (f) =>
      f.share < STATUS_RULES.droppedShare &&
      f.idleDays > STATUS_RULES.droppedAfterDays,
  ],
];

interface SeriesFacts {
  id: string;
  title: string | undefined;
  episodes: Set<string>;
  lastPlayed: number;
  favorite: boolean;
  neverWatched: boolean;
  listedFullyWatched: boolean;
}

/**
 * Decides whether a series is planned, completed, dropped, or still being watched.
 * @param facts - What the history and the watchlist say about the series.
 * @param episodeCount - Without a count the watched share is unknown, so the share rules do not apply.
 * @param now - Epoch milliseconds that the idle time is measured against.
 * @returns The first status whose rule holds, or "watching".
 */
function deriveStatus(
  facts: SeriesFacts,
  episodeCount: number | undefined,
  now: number,
): Status {
  const episodesWatched = facts.episodes.size;
  const statusFacts = {
    episodesWatched,
    neverWatched: facts.neverWatched,
    listedFullyWatched: facts.listedFullyWatched,
    share:
      episodeCount !== undefined && episodeCount > 0
        ? episodesWatched / episodeCount
        : NaN,
    idleDays: facts.lastPlayed ? (now - facts.lastPlayed) / DAY_MS : 0,
  };
  return STATUS_TESTS.find(([, test]) => test(statusFacts))?.[0] ?? "watching";
}

/**
 * Collects one record for each series that appears in the history or on the watchlist.
 * @param history - An episode that was played twice counts one time.
 * @param watchlist - Its flags replace the defaults of a series that the history already named.
 * @returns The records in first-seen order.
 */
function collectFacts(
  history: HistoryRow[],
  watchlist: WatchlistItem[],
): SeriesFacts[] {
  const facts = new Map<string, SeriesFacts>();
  const factsFor = (id: string, title: string | undefined): SeriesFacts => {
    const known = facts.get(id);
    if (known) return known;
    const created = {
      id,
      title,
      episodes: new Set<string>(),
      lastPlayed: 0,
      favorite: false,
      neverWatched: false,
      listedFullyWatched: false,
    };
    facts.set(id, created);
    return created;
  };
  for (const row of history) {
    const f = factsFor(row.seriesId, row.seriesTitle);
    f.episodes.add(row.episodeId);
    f.lastPlayed = Math.max(f.lastPlayed, row.datePlayed || 0);
  }
  for (const item of watchlist) {
    Object.assign(factsFor(item.seriesId, item.title), {
      favorite: item.favorite,
      neverWatched: item.neverWatched,
      listedFullyWatched: item.fullyWatched,
    });
  }
  return [...facts.values()];
}

/** The inputs of `deriveSeen`. */
export interface SeenInput {
  history: HistoryRow[];
  watchlist: WatchlistItem[];
  catalog: Catalog;
  /** Epoch milliseconds. A series is dropped only after it was idle for a time. */
  now: number;
}

/**
 * Turns the raw lists into one weighted entry for each series.
 * @param input - A series that is missing from the catalog keeps its list title and is never "completed" or "dropped" by share.
 * @returns One entry for each series. A favorite with a positive weight counts 1.5 times.
 */
export function deriveSeen(input: SeenInput): SeenSeries[] {
  return collectFacts(input.history, input.watchlist).map((f) => {
    const series = input.catalog.byId.get(f.id);
    const status = deriveStatus(f, series?.episodeCount, input.now);
    const base = STATUS_WEIGHT[status];
    return {
      id: f.id,
      title: series?.title ?? f.title,
      status,
      weight: f.favorite && base > 0 ? base * FAVORITE_BOOST : base,
      episodesWatched: f.episodes.size,
      lastPlayed: f.lastPlayed || null,
      favorite: f.favorite,
    };
  });
}

/**
 * Picks the series whose recommendations are worth asking for.
 * @param seen - Series with a weight of zero or less are never seeds.
 * @param limit - The cap that keeps the number of AniList requests bounded.
 * @returns The heaviest series first. Among equal weights the latest played comes first.
 */
export function pickSeeds(seen: SeenSeries[], limit: number): SeenSeries[] {
  return seen
    .filter((s) => s.weight > 0)
    .sort(
      (a, b) =>
        b.weight - a.weight || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0),
    )
    .slice(0, limit);
}

/**
 * Counts the series in each status for the dashboard summary.
 * @param seen - The weighted series from `deriveSeen`.
 * @returns A count for every status, zero included.
 */
export function countByStatus(seen: SeenSeries[]): Record<Status, number> {
  const counts = { completed: 0, watching: 0, planned: 0, dropped: 0 };
  for (const s of seen) counts[s.status] += 1;
  return counts;
}

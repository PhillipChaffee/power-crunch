import type { CatalogSeries } from "./catalog";
import {
  hasSeries,
  toCatalogSeries,
  toHistoryRow,
  toWatchlistItem,
  type RawHistoryItem,
  type RawSeriesPanel,
  type RawWatchlistItem,
  type Unlisted,
} from "./crunchyroll-panels";
import {
  byOffset,
  byPage,
  get,
  login,
  readPages,
  sessionOf,
  type CrunchyrollDeps,
  type Link,
  type PageBody,
} from "./crunchyroll-session";
import type { HistoryRow, WatchlistItem } from "./seen";
import { DAY_MS } from "./time";

const TTL_DAYS = { catalogFull: 30, similar: 14, historyFull: 30 };

const LISTS = {
  historyPages: 20,
  listPages: 40,
  similarCount: 20,
  catalogFullTtlMs: TTL_DAYS.catalogFull * DAY_MS,
  catalogCheckTtlMs: DAY_MS,
  similarTtlMs: TTL_DAYS.similar * DAY_MS,
  historyFullTtlMs: TTL_DAYS.historyFull * DAY_MS,
};

/** The read-only Crunchyroll client. Every method except `login` needs a successful `login` first. */
export interface Crunchyroll {
  /** Trades the session cookie of the page for a short-lived access token. Rejects with `NotLoggedIn` when there is no session. */
  login: () => Promise<void>;
  watchlist: () => Promise<WatchlistItem[]>;
  /** Newest plays first, at most 2,000, one row for each episode. */
  history: () => Promise<HistoryRow[]>;
  catalog: () => Promise<CatalogSeries[]>;
  /** Ids of the series that Crunchyroll lists as similar, best first. */
  similar: (seriesId: string) => Promise<string[]>;
}

const historyKey = (row: Unlisted<HistoryRow>): string =>
  `${row.episodeId}@${String(row.datePlayed)}`;

/**
 * Reads the watchlist. It is read fresh on each run.
 * @param link - The client state.
 * @returns The entries that name a series.
 */
async function readWatchlist(link: Link): Promise<WatchlistItem[]> {
  const rows = await readPages<RawWatchlistItem>(link, {
    step: "Reading your watchlist",
    maxPages: LISTS.listPages,
    path: `/content/v2/discover/${sessionOf(link).accountId}/watchlist`,
    paramsFor: byOffset({}),
  });
  return rows.map(toWatchlistItem).filter(hasSeries);
}

/**
 * Reads the watch history, and after the first run only the plays that are new.
 * Crunchyroll lists the newest plays first, and it refuses pages past an undocumented depth.
 * @param link - The client state. The cached history keeps the time of its last full read, so a full read still happens every 30 days.
 * @returns One row for each episode, the newest play of it.
 */
async function readHistory(link: Link): Promise<HistoryRow[]> {
  const { cache } = link;
  const cached = cache.get("history", LISTS.historyFullTtlMs) as
    HistoryRow[] | undefined;
  const known = new Set((cached ?? []).map(historyKey));
  const pages = await readPages<RawHistoryItem>(link, {
    step: cached ? "Reading new watch history" : "Reading your watch history",
    maxPages: LISTS.historyPages,
    path: `/content/v2/${sessionOf(link).accountId}/watch-history`,
    paramsFor: byPage,
    reachedKnown: (data) =>
      data.some((item) => known.has(historyKey(toHistoryRow(item)))),
    keepPartial: true,
  });
  const newestByEpisode = new Map<string, HistoryRow>();
  for (const row of [...pages.map(toHistoryRow), ...(cached ?? [])]) {
    if (hasSeries(row) && !newestByEpisode.has(row.episodeId)) {
      newestByEpisode.set(row.episodeId, row);
    }
  }
  const rows = [...newestByEpisode.values()];
  cache.set("history", rows, cached ? cache.writtenAt("history") : undefined);
  return rows;
}

/**
 * Reads the series catalog: in full one time each 30 days, and only the newly added series one time each day.
 * @param link - The client state. Within a day of the last look the cached catalog is returned with no request.
 * @returns Every series of the catalog.
 */
async function readCatalog(link: Link): Promise<CatalogSeries[]> {
  const { cache } = link;
  const browse = async (
    step: string,
    sortBy: string,
    reachedKnown: (data: RawSeriesPanel[]) => boolean = () => false,
  ): Promise<CatalogSeries[]> => {
    const rows = await readPages<RawSeriesPanel>(link, {
      step,
      maxPages: LISTS.listPages,
      path: "/content/v2/discover/browse",
      paramsFor: byOffset({ type: "series", ratings: "true", sort_by: sortBy }),
      reachedKnown,
    });
    return rows.filter((panel) => panel.type === "series").map(toCatalogSeries);
  };
  const cached = cache.get("catalog", LISTS.catalogFullTtlMs) as
    { series: CatalogSeries[] } | undefined;
  if (cached && cache.get("catalogChecked", LISTS.catalogCheckTtlMs)) {
    return cached.series;
  }

  let series;
  if (cached) {
    const known = new Map(cached.series.map((entry) => [entry.id, entry]));
    const newest = await browse(
      "Reading new series from the Crunchyroll catalog",
      "newly_added",
      (data) => data.some((panel) => known.has(panel.id)),
    );
    for (const entry of newest) known.set(entry.id, entry);
    series = [...known.values()];
  } else {
    series = await browse("Reading the Crunchyroll catalog", "alphabetical");
  }
  // The catalog entry keeps the time of its last full read, so a full read still happens every 30 days.
  cache.set(
    "catalog",
    { series },
    cached ? cache.writtenAt("catalog") : undefined,
  );
  cache.set("catalogChecked", true);
  return series;
}

/**
 * Reads the series that Crunchyroll lists as similar to one series. The list is cached for 14 days.
 * @param link - The client state.
 * @param seriesId - The series to find similar series for.
 * @returns Series ids, best first.
 */
async function readSimilar(link: Link, seriesId: string): Promise<string[]> {
  const key = `similar:${seriesId}`;
  const cached = link.cache.get(key, LISTS.similarTtlMs) as
    string[] | undefined;
  if (cached) return cached;
  const path = `/content/v2/discover/${sessionOf(link).accountId}/similar_to/${seriesId}`;
  const body = (await get(link, path, {
    n: LISTS.similarCount,
  })) as PageBody<RawSeriesPanel>;
  const ids = (body.data ?? []).map((panel) => panel.id);
  link.cache.set(key, ids);
  return ids;
}

/**
 * Creates the Crunchyroll client. It reads lists and the catalog, and it never changes the account.
 * @param deps - The page services. Content requests can overlap, with starts at least 300 ms apart.
 * @returns The client.
 */
export function createCrunchyroll(deps: CrunchyrollDeps): Crunchyroll {
  const { now = () => Date.now(), origin = "" } = deps;
  const link: Link = {
    ...deps,
    now,
    origin,
    session: undefined,
    turn: Promise.resolve(),
    retryAt: 0,
  };
  return {
    login: () => login(link),
    watchlist: () => readWatchlist(link),
    history: () => readHistory(link),
    catalog: () => readCatalog(link),
    similar: (seriesId) => readSimilar(link, seriesId),
  };
}

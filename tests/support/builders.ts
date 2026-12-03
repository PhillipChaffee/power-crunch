import type { Media } from "../../src/candidates";
import type { CatalogSeries } from "../../src/catalog";
import type { HistoryRow, SeenSeries, WatchlistItem } from "../../src/seen";

export const NOW = Date.parse("2026-06-01T00:00:00Z");
export const DAY = 86_400_000;

/**
 * Builds a catalog series with 12 episodes and a 4-star rating.
 * @param id - Also shapes the title ("Title " + id) and the slug.
 * @param extra - Fields that the test cares about.
 * @returns A catalog entry that a test can index or rank.
 */
export function series(
  id: string,
  extra: Partial<CatalogSeries> = {},
): CatalogSeries {
  return {
    id,
    title: `Title ${id}`,
    slug: `slug-${id.toLowerCase()}`,
    description: "",
    categories: [],
    year: 2020,
    episodeCount: 12,
    rating: 4,
    ratingCount: 100,
    poster: null,
    ...extra,
  };
}

/**
 * Builds history rows for the first episodes of a series, all played on one day.
 * @param seriesId - The series that was watched.
 * @param count - The number of different episodes.
 * @param daysAgo - The age of the plays, counted back from `NOW`.
 * @returns One row for each episode.
 */
export function episodes(
  seriesId: string,
  count: number,
  daysAgo: number,
): HistoryRow[] {
  return Array.from({ length: count }, (_, i) => ({
    seriesId,
    seriesTitle: `Title ${seriesId}`,
    episodeId: `${seriesId}-${String(i)}`,
    datePlayed: NOW - daysAgo * DAY,
  }));
}

/**
 * Builds a watchlist entry with every flag off.
 * @param seriesId - Also shapes the title ("Title " + id).
 * @param flags - The flags to turn on.
 * @returns The entry.
 */
export function listed(
  seriesId: string,
  flags: Partial<WatchlistItem> = {},
): WatchlistItem {
  return {
    seriesId,
    title: `Title ${seriesId}`,
    favorite: false,
    neverWatched: false,
    fullyWatched: false,
    ...flags,
  };
}

/**
 * Builds a trimmed AniList entry with no titles, tags, or Crunchyroll link.
 * @param extra - Fields that the test cares about.
 * @returns The entry.
 */
export function media(extra: Partial<Media> = {}): Media {
  return {
    id: 1,
    titles: [],
    tags: [],
    quality: 0.8,
    popularity: 0,
    ...extra,
  };
}

/**
 * Builds a completed series of weight 1 that was last played at `NOW`.
 * @param id - Also shapes the title ("Title " + id).
 * @param extra - Fields that the test cares about.
 * @returns An entry for the lists that ranking starts from.
 */
export function seenSeries(
  id: string,
  extra: Partial<SeenSeries> = {},
): SeenSeries {
  return {
    id,
    title: `Title ${id}`,
    status: "completed",
    weight: 1,
    episodesWatched: 12,
    lastPlayed: NOW,
    favorite: false,
    ...extra,
  };
}

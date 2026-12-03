import type { CatalogSeries } from "./catalog";
import type { HistoryRow, WatchlistItem } from "./seen";

const WANTED_IMAGE_WIDTH = 240;
const DESCRIPTION_LENGTH = 200;

export interface RawSeriesPanel {
  id: string;
  type?: string;
  title: string;
  slug_title?: string;
  description?: string;
  images?: { poster_tall?: { width: number; source: string }[][] };
  series_metadata?: {
    tenant_categories?: string[];
    series_launch_year?: number;
    episode_count?: number;
  };
  rating?: { average?: string; total?: number };
}

interface RawEpisodeMetadata {
  series_id?: string;
  series_title?: string;
}

export interface RawWatchlistItem {
  panel?: {
    id?: string;
    type?: string;
    title?: string;
    episode_metadata?: RawEpisodeMetadata;
  };
  is_favorite?: boolean;
  never_watched?: boolean;
  fully_watched?: boolean;
}

export interface RawHistoryItem {
  id: string;
  date_played: string;
  panel?: { episode_metadata?: RawEpisodeMetadata };
}

export type Unlisted<Row extends { seriesId: string }> = Omit<
  Row,
  "seriesId"
> & {
  seriesId: string | undefined;
};

/**
 * Trims a catalog panel to the fields that ranking and display need.
 * @param panel - The poster is the smallest image that is at least 240 pixels wide, or the largest one.
 * @returns The catalog entry. A rating of zero or no rating becomes null.
 */
export function toCatalogSeries(panel: RawSeriesPanel): CatalogSeries {
  const meta = panel.series_metadata ?? {};
  const posters = panel.images?.poster_tall?.[0] ?? [];
  const poster =
    posters.find((image) => image.width >= WANTED_IMAGE_WIDTH) ??
    posters.at(-1);
  return {
    id: panel.id,
    title: panel.title,
    slug: panel.slug_title ?? "",
    description: (panel.description ?? "").slice(0, DESCRIPTION_LENGTH),
    categories: meta.tenant_categories ?? [],
    year: meta.series_launch_year ?? null,
    episodeCount: meta.episode_count ?? 0,
    rating: Number(panel.rating?.average) || null,
    ratingCount: panel.rating?.total ?? 0,
    poster: poster?.source ?? null,
  };
}

/**
 * Reads the series of a watchlist entry.
 * The watchlist panel is the next episode in some sources and the series itself in others.
 * @param item - An entry of any other kind yields no series id.
 * @returns The series and its list flags.
 */
export function toWatchlistItem(
  item: RawWatchlistItem,
): Unlisted<WatchlistItem> {
  const panel = item.panel ?? {};
  const episode = panel.episode_metadata;
  return {
    seriesId:
      episode?.series_id ?? (panel.type === "series" ? panel.id : undefined),
    title: episode?.series_title ?? panel.title,
    favorite: Boolean(item.is_favorite),
    neverWatched: Boolean(item.never_watched),
    fullyWatched: Boolean(item.fully_watched),
  };
}

/**
 * Trims one play of the watch history.
 * @param item - A play of something that is not a series episode yields no series id.
 * @returns The played episode. An unreadable date becomes 0.
 */
export function toHistoryRow(item: RawHistoryItem): Unlisted<HistoryRow> {
  const episode = item.panel?.episode_metadata ?? {};
  return {
    seriesId: episode.series_id,
    seriesTitle: episode.series_title,
    episodeId: item.id,
    datePlayed: Date.parse(item.date_played) || 0,
  };
}

/**
 * Tells whether a list row names a series. Rows that do not are dropped before ranking.
 * @param row - A trimmed watchlist entry or history row.
 * @returns True when the row has a series id.
 */
export function hasSeries<Row extends { seriesId: string | undefined }>(
  row: Row,
): row is Row & { seriesId: string } {
  return Boolean(row.seriesId);
}

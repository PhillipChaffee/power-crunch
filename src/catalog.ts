/** Crunchyroll rates a series with 1 to 5 stars. */
export const STAR_COUNT = 5;

/** One series of the Crunchyroll catalog, trimmed to what ranking and display need. */
export interface CatalogSeries {
  id: string;
  title: string;
  slug: string;
  description: string;
  categories: string[];
  year: number | null;
  /** 0 when Crunchyroll gives no count. */
  episodeCount: number;
  /** Stars from 1 to 5, or null when nobody rated the series. */
  rating: number | null;
  ratingCount: number;
  poster: string | null;
}

/** The catalog, reachable by each key that an AniList entry can carry. */
export interface Catalog {
  byId: Map<string, CatalogSeries>;
  bySlug: Map<string, CatalogSeries>;
  /** Keyed by the normalized title. */
  byTitle: Map<string, CatalogSeries>;
}

/**
 * Reduces a title to its lowercase letters and digits, so that titles from two services compare equal.
 * @param title - Accents, case, spaces, and punctuation are ignored. A missing title becomes "".
 * @returns The comparison key.
 */
export function normalizeTitle(title: string | undefined): string {
  return (title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Indexes the catalog by id, slug, and normalized title.
 * @param seriesList - A series with an empty key is left out of that index. A later duplicate key wins.
 * @returns The three indexes.
 */
export function indexCatalog(seriesList: CatalogSeries[]): Catalog {
  const keyed = (
    key: (series: CatalogSeries) => string,
  ): Map<string, CatalogSeries> =>
    new Map(seriesList.filter((s) => key(s)).map((s) => [key(s), s]));
  return {
    byId: keyed((s) => s.id),
    bySlug: keyed((s) => s.slug),
    byTitle: keyed((s) => normalizeTitle(s.title)),
  };
}

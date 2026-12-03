import {
  STAR_COUNT,
  normalizeTitle,
  type Catalog,
  type CatalogSeries,
} from "./catalog";
import { categoryTags, sum, type Tags } from "./tags";

const NEUTRAL_QUALITY = 0.5;

/** An AniList entry, trimmed. The Crunchyroll keys exist only when AniList links to Crunchyroll. */
export interface Media {
  id: number;
  titles: string[];
  /** Entries and not a Map, so that the value survives the JSON cache. */
  tags: [string, number][];
  quality: number | null;
  popularity: number;
  crId?: string | undefined;
  crSlug?: string | undefined;
}

/** What AniList knows about one seed: the entry itself and what its users recommend with it. */
export interface Lookup {
  media: Media;
  recs: { rating: number; media: Media }[];
}

/** A series that could be recommended, with the share of each seed's votes that points at it. */
export interface Candidate {
  crId: string;
  tags: Tags;
  quality: number;
  popularity: number;
  crowd: { seedId: string; share: number }[];
}

type PoolCandidate = Omit<Candidate, "quality"> & { quality: number | null };

/** Candidates from one data source, with the tags that the source knows for the seeds. */
export interface CandidateSource {
  /** Empty when the source has no tags. The profile then falls back to catalog categories. */
  seedTags: Map<string, Tags>;
  candidates: Candidate[];
}

/**
 * Finds the Crunchyroll series of an AniList entry.
 * @param media - Its Crunchyroll id wins over its slug, and the slug wins over its titles.
 * @param catalog - Series outside the catalog cannot be recommended, so they do not match.
 * @returns The series, or `undefined` when no key matches.
 */
export function mapToCatalog(
  media: Media,
  catalog: Catalog,
): CatalogSeries | undefined {
  const keyed = (
    index: Map<string, CatalogSeries>,
    key: string | undefined,
  ): CatalogSeries | undefined =>
    key === undefined ? undefined : index.get(key);
  return (
    keyed(catalog.byId, media.crId) ??
    keyed(catalog.bySlug, media.crSlug) ??
    media.titles
      .map((title) => catalog.byTitle.get(normalizeTitle(title)))
      .find(Boolean)
  );
}

const catalogQuality = (series: CatalogSeries | undefined): number =>
  series?.rating ? series.rating / STAR_COUNT : NEUTRAL_QUALITY;

/**
 * Starts an empty set of candidates that are created on first mention.
 * @returns `addShare` adds to the share that a seed already gave the candidate.
 */
function candidatePool(): {
  candidateFor: (crId: string) => PoolCandidate;
  addShare: (candidate: PoolCandidate, seedId: string, share: number) => void;
  list: () => PoolCandidate[];
} {
  const pool = new Map<string, PoolCandidate>();
  const candidateFor = (crId: string): PoolCandidate => {
    const known = pool.get(crId);
    if (known) return known;
    const created: PoolCandidate = {
      crId,
      tags: new Map<string, number>(),
      quality: null,
      popularity: 0,
      crowd: [],
    };
    pool.set(crId, created);
    return created;
  };
  const addShare = (
    candidate: PoolCandidate,
    seedId: string,
    share: number,
  ): void => {
    const entry = candidate.crowd.find((c) => c.seedId === seedId);
    if (entry) entry.share += share;
    else candidate.crowd.push({ seedId, share });
  };
  return { candidateFor, addShare, list: () => [...pool.values()] };
}

/**
 * Folds one AniList entry into a candidate. Several AniList seasons can be one Crunchyroll series.
 * @param candidate - Keeps the strongest value of each tag, of the quality, and of the popularity.
 * @param media - One season or entry that maps to the candidate.
 */
function mergeMedia(candidate: PoolCandidate, media: Media): void {
  for (const [name, value] of media.tags) {
    candidate.tags.set(name, Math.max(candidate.tags.get(name) ?? 0, value));
  }
  if (media.quality !== null) {
    candidate.quality = Math.max(candidate.quality ?? 0, media.quality);
  }
  candidate.popularity = Math.max(candidate.popularity, media.popularity);
}

/**
 * Builds candidates from AniList user recommendations.
 * Each seed spreads a total share of 1 over its recommendations, so a seed with huge vote counts weighs the same as a seed with few votes.
 * @param lookups - Seed id to its AniList data, or null for a seed that AniList does not know.
 * @param catalog - Recommendations outside the catalog are dropped. A candidate with no AniList score takes its quality from the Crunchyroll rating.
 * @returns The candidates and the AniList tags of each seed.
 */
export function candidatesFromAnilist(
  lookups: Map<string, Lookup | null>,
  catalog: Catalog,
): CandidateSource {
  const pool = candidatePool();
  const seedTags = new Map<string, Tags>();
  for (const [seedId, lookup] of lookups) {
    if (!lookup) continue;
    seedTags.set(seedId, new Map(lookup.media.tags));
    const positive = lookup.recs.filter((rec) => rec.rating > 0);
    const total = sum(positive.map((rec) => rec.rating));
    for (const rec of positive) {
      const series = mapToCatalog(rec.media, catalog);
      if (!series) continue;
      const candidate = pool.candidateFor(series.id);
      mergeMedia(candidate, rec.media);
      pool.addShare(candidate, seedId, rec.rating / total);
    }
  }
  const candidates = pool.list().map((c) => ({
    ...c,
    quality: c.quality ?? catalogQuality(catalog.byId.get(c.crId)),
  }));
  return { seedTags, candidates };
}

/**
 * Builds candidates from Crunchyroll "similar series" lists, for runs that cannot reach AniList.
 * @param similar - Seed id to similar series ids, best first. A higher position earns a larger share of the seed.
 * @param catalog - Supplies categories as tags and the star rating as quality. Ids outside the catalog are dropped.
 * @returns The candidates, with no seed tags.
 */
export function candidatesFromSimilar(
  similar: Map<string, string[]>,
  catalog: Catalog,
): CandidateSource {
  const pool = candidatePool();
  for (const [seedId, ids] of similar) {
    const known = ids
      .map((id) => catalog.byId.get(id))
      .filter((series) => series !== undefined);
    const total = sum(known.map((_, rank) => 1 / (rank + 1)));
    known.forEach((series, rank) => {
      const candidate = pool.candidateFor(series.id);
      candidate.tags = categoryTags(series);
      candidate.popularity = series.ratingCount;
      pool.addShare(candidate, seedId, 1 / (rank + 1) / total);
    });
  }
  const candidates = pool.list().map((c) => ({
    ...c,
    quality: catalogQuality(catalog.byId.get(c.crId)),
  }));
  return { seedTags: new Map(), candidates };
}

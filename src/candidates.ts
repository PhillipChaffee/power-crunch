import { normalizeTitle, type Catalog, type CatalogSeries } from "./catalog";
import { sum, type Tags } from "./tags";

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

/**
 * Seed id to series id to share. A share is the fraction of the votes of one seed that point at one series.
 * A seed is present only when the source answered for it, which means that it returned at least one catalog series. The shares of one seed add up to 1.
 */
export type Shares = Map<string, Map<string, number>>;

/** What one source knows about a series. */
export interface Facts {
  tags: Tags;
  /** From 0 to 1, or null when the source has no rating. */
  quality: number | null;
  popularity: number;
}

/** A series that could be recommended, with the share of each seed's votes that points at it. */
export interface Candidate {
  crId: string;
  crowd: { seedId: string; share: number }[];
  /** Present only when AniList returned the series as a recommendation. */
  anilist?: Facts;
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

/**
 * Spreads a total share of 1 over the votes of one seed, so a seed with huge vote counts weighs the same as a seed with few votes.
 * @param votes - Series id and the weight of one vote, in vote order. Votes for one series add up.
 * @returns Series id to share. The map is empty when there are no votes.
 */
function spread(votes: [string, number][]): Map<string, number> {
  const total = sum(votes.map(([, weight]) => weight));
  const shares = new Map<string, number>();
  for (const [crId, weight] of votes) {
    shares.set(crId, (shares.get(crId) ?? 0) + weight / total);
  }
  return shares;
}

/**
 * Folds one AniList entry into what AniList knows about a series. Several AniList seasons can be one Crunchyroll series.
 * @param facts - Keeps the strongest value of each tag, of the quality, and of the popularity.
 * @param media - One season or entry that maps to the series.
 */
function mergeMedia(facts: Facts, media: Media): void {
  for (const [name, value] of media.tags) {
    facts.tags.set(name, Math.max(facts.tags.get(name) ?? 0, value));
  }
  if (media.quality !== null) {
    facts.quality = Math.max(facts.quality ?? 0, media.quality);
  }
  facts.popularity = Math.max(facts.popularity, media.popularity);
}

/**
 * Reads the shares of AniList user recommendations. The share of a recommendation is its rating divided by the positive ratings of the seed that are in the catalog.
 * @param lookups - Seed id to its AniList data, or null for a seed that AniList does not know.
 * @param catalog - Recommendations outside the catalog are dropped before the shares are computed.
 * @returns The shares, what AniList knows about each series that it recommended, and the AniList tags of each seed that it knows.
 */
export function sharesFromAnilist(
  lookups: Map<string, Lookup | null>,
  catalog: Catalog,
): { shares: Shares; facts: Map<string, Facts>; seedTags: Map<string, Tags> } {
  const shares: Shares = new Map();
  const facts = new Map<string, Facts>();
  const seedTags = new Map<string, Tags>();
  const factsFor = (crId: string): Facts => {
    const known = facts.get(crId);
    if (known) return known;
    const created = {
      tags: new Map<string, number>(),
      quality: null,
      popularity: 0,
    };
    facts.set(crId, created);
    return created;
  };
  for (const [seedId, lookup] of lookups) {
    if (!lookup) continue;
    seedTags.set(seedId, new Map(lookup.media.tags));
    const votes: [string, number][] = [];
    for (const { rating, media } of lookup.recs) {
      const series = rating > 0 ? mapToCatalog(media, catalog) : undefined;
      if (!series) continue;
      mergeMedia(factsFor(series.id), media);
      votes.push([series.id, rating]);
    }
    if (votes.length) shares.set(seedId, spread(votes));
  }
  return { shares, facts, seedTags };
}

/**
 * Reads the shares of Crunchyroll "similar series" lists. This source sends nothing outside Crunchyroll.
 * @param similar - Seed id to similar series ids, best first. The vote of a position is 1 divided by the position.
 * @param catalog - Ids outside the catalog are dropped before the shares are computed.
 * @returns The shares of each seed that has a similar series in the catalog.
 */
export function sharesFromSimilar(
  similar: Map<string, string[]>,
  catalog: Catalog,
): Shares {
  const shares: Shares = new Map();
  for (const [seedId, ids] of similar) {
    const votes = ids
      .filter((id) => catalog.byId.has(id))
      .map((id, rank) => [id, 1 / (rank + 1)] satisfies [string, number]);
    if (votes.length) shares.set(seedId, spread(votes));
  }
  return shares;
}

/**
 * Merges the shares of the sources that ran into candidates.
 * For each seed, a candidate gets the mean of its shares over the sources that answered for the seed. A source that answered and does not list the candidate gave it no votes, so it counts as 0. The merged shares of one seed still add up to 1.
 * @param seedIds - The seeds in ranking order. The order decides which of two equal candidates comes first, so it must not depend on which answer arrived first. Shares of other seeds are ignored.
 * @param sources - The shares of each source.
 * @param facts - What AniList knows about the series that it recommended.
 * @returns One candidate for each series that a source lists, in order of first mention.
 */
export function mergeShares(
  seedIds: string[],
  sources: Shares[],
  facts = new Map<string, Facts>(),
): Candidate[] {
  const crowds = new Map<string, Candidate["crowd"]>();
  for (const seedId of seedIds) {
    const answers = sources.flatMap((shares) => {
      const answer = shares.get(seedId);
      return answer ? [answer] : [];
    });
    const merged = new Map<string, number>();
    for (const [crId, share] of answers.flatMap((answer) => [...answer])) {
      merged.set(crId, (merged.get(crId) ?? 0) + share / answers.length);
    }
    for (const [crId, share] of merged) {
      crowds.set(crId, [...(crowds.get(crId) ?? []), { seedId, share }]);
    }
  }
  return [...crowds].map(([crId, crowd]) => {
    const anilist = facts.get(crId);
    return { crId, crowd, ...(anilist && { anilist }) };
  });
}

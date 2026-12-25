import {
  mergeShares,
  sharesFromAnilist,
  sharesFromSimilar,
  type Candidate,
  type Facts,
  type Lookup,
} from "../../src/candidates";
import type { Catalog } from "../../src/catalog";
import type { Recommendation, RecommendInput } from "../../src/recommend";

/** The part of the input of `recommend` that the sources supply. */
type Source = Pick<RecommendInput, "candidates" | "seedTags" | "sources">;

export const ANILIST = { anilist: true, crunchyroll: false };
const CRUNCHYROLL = { anilist: false, crunchyroll: true };
export const BOTH = { anilist: true, crunchyroll: true };

/**
 * Lists the picks by id.
 * @param recommendations - The picks in display order.
 * @returns The series ids in the same order.
 */
export function idsOf(recommendations: Recommendation[]): string[] {
  return recommendations.map((r) => r.series.id);
}

/**
 * Builds tags of full strength.
 * @param names - The tag names.
 * @returns One tag for each name.
 */
export function tagsOf(...names: string[]): Map<string, number> {
  return new Map(names.map((name) => [name, 1]));
}

/**
 * Builds what a source knows about a series: no tags, a quality of 0.8, and no popularity.
 * @param extra - Fields that the test cares about.
 * @returns A value for `Candidate.anilist`.
 */
export function facts(extra: Partial<Facts> = {}): Facts {
  return { tags: new Map(), quality: 0.8, popularity: 0, ...extra };
}

/**
 * Builds a candidate that the seed "SEED" points at.
 * @param crId - The series.
 * @param share - The share of the votes of "SEED".
 * @param anilist - What AniList knows. Leave it out for a series that AniList did not recommend.
 * @returns A candidate with one crowd entry.
 */
export function candidate(
  crId: string,
  share: number,
  anilist?: Partial<Facts>,
): Candidate {
  return {
    crId,
    crowd: [{ seedId: "SEED", share }],
    ...(anilist && { anilist: facts(anilist) }),
  };
}

/**
 * Builds the input of a run that has AniList on and Crunchyroll off.
 * @param lookups - Seed id to its AniList data, in seed order.
 * @param catalog - The catalog that the recommendations are mapped to.
 * @returns The candidates, the seed tags, and the sources.
 */
export function fromAnilist(
  lookups: Map<string, Lookup>,
  catalog: Catalog,
): Source {
  const source = sharesFromAnilist(lookups, catalog);
  const seedIds = [...lookups.keys()];
  return {
    candidates: mergeShares(seedIds, [source.shares], source.facts),
    seedTags: source.seedTags,
    sources: ANILIST,
  };
}

/**
 * Builds the input of a run that has Crunchyroll on and AniList off.
 * @param similar - Seed id to similar series ids, in seed order.
 * @param catalog - The catalog that the similar lists are checked against.
 * @returns The candidates and the sources. This source has no seed tags.
 */
export function fromSimilar(
  similar: Map<string, string[]>,
  catalog: Catalog,
): Source {
  const shares = sharesFromSimilar(similar, catalog);
  return {
    candidates: mergeShares([...similar.keys()], [shares]),
    seedTags: new Map(),
    sources: CRUNCHYROLL,
  };
}

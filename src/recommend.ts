import type { Catalog, CatalogSeries } from "./catalog";
import type { Candidate, CandidateSource } from "./candidates";
import type { SeenSeries } from "./seen";
import { categoryTags, cosine, sum, type Tags } from "./tags";

const SCORING = {
  crowd: 0.55,
  taste: 0.3,
  quality: 0.15,
  popularityPenalty: 0.05,
  mmrLambda: 0.75,
  mmrPool: 90,
  limit: 30,
  reasonCount: 3,
  profileTagCount: 8,
};

/** The three scores that blend into the final score, each from 0 to 1. */
interface ScoreParts {
  crowd: number;
  taste: number;
  quality: number;
}

/** One pick, with the evidence that the dashboard shows for it. */
export interface Recommendation {
  series: CatalogSeries;
  score: number;
  parts: ScoreParts;
  reasons: { seeds: (string | undefined)[]; tags: string[] };
}

interface Scored {
  candidate: Candidate;
  series: CatalogSeries;
  parts: ScoreParts;
  score: number;
}

const byDescending =
  <T>(value: (item: T) => number) =>
  (a: T, b: T): number =>
    value(b) - value(a);

/**
 * Adds up the tags of every seen series into one taste profile.
 * @param seen - A dropped series has a negative weight, so it subtracts its tags.
 * @param tagsOf - Supplies the tags of a series by id.
 * @returns Tag name to its summed, weighted strength.
 */
function buildProfile(seen: SeenSeries[], tagsOf: (id: string) => Tags): Tags {
  const profile = new Map<string, number>();
  for (const s of seen) {
    for (const [name, value] of tagsOf(s.id)) {
      profile.set(name, (profile.get(name) ?? 0) + s.weight * value);
    }
  }
  return profile;
}

/**
 * Reorders the best picks so that near-duplicates do not fill the top (maximal marginal relevance).
 * @param scored - Sorted by score, best first. Only the head of the list takes part.
 * @param limit - The number of picks to return.
 * @returns Picks in display order. Each next pick trades score against likeness to the picks before it.
 */
function diversify(scored: Scored[], limit: number): Scored[] {
  const pool = scored.slice(0, SCORING.mmrPool);
  const picked: Scored[] = [];
  const marginal = (item: Scored): number =>
    SCORING.mmrLambda * item.score -
    (1 - SCORING.mmrLambda) *
      Math.max(
        0,
        ...picked.map((p) => cosine(item.candidate.tags, p.candidate.tags)),
      );
  while (picked.length < limit && pool.length) {
    const best = pool.reduce((a, b) => (marginal(b) > marginal(a) ? b : a));
    pool.splice(pool.indexOf(best), 1);
    picked.push(best);
  }
  return picked;
}

/** The inputs of `recommend`. */
export interface RecommendInput extends CandidateSource {
  seen: SeenSeries[];
  /** Ids of series with any played episode. They are hidden even when they shaped no pick. */
  watched?: Set<string>;
  catalog: Catalog;
  limit?: number;
}

/**
 * Scores every candidate that the user has not seen.
 * @param input - Candidates that are seen, watched, or outside the catalog are left out.
 * @param profile - The taste profile that the taste score compares each candidate with.
 * @param pull - The weight that one crowd entry adds to its candidate.
 * @returns Scored candidates, best first. The crowd score is scaled so that the weakest is 0 and the strongest is 1.
 */
function scoreFresh(
  input: RecommendInput,
  profile: Tags,
  pull: (entry: { seedId: string; share: number }) => number,
): Scored[] {
  const { seen, watched = new Set<string>(), catalog, candidates } = input;
  const seenIds = new Set(seen.map((s) => s.id));
  const fresh = candidates.flatMap((candidate) => {
    const series = catalog.byId.get(candidate.crId);
    const hidden = seenIds.has(candidate.crId) || watched.has(candidate.crId);
    return series && !hidden
      ? [{ candidate, series, raw: sum(candidate.crowd.map(pull)) }]
      : [];
  });
  const low = Math.min(...fresh.map((item) => item.raw));
  const spread = Math.max(...fresh.map((item) => item.raw)) - low;
  const maxPopularity = Math.max(
    1,
    ...fresh.map((item) => item.candidate.popularity),
  );
  return fresh
    .map(({ candidate, series, raw }) => {
      const parts = {
        crowd: spread > 0 ? (raw - low) / spread : 1,
        taste: Math.max(0, cosine(profile, candidate.tags)),
        quality: candidate.quality,
      };
      const blend =
        SCORING.crowd * parts.crowd +
        SCORING.taste * parts.taste +
        SCORING.quality * parts.quality;
      const fame = Math.log1p(candidate.popularity) / Math.log1p(maxPopularity);
      const score = blend - SCORING.popularityPenalty * fame;
      return { candidate, series, parts, score };
    })
    .sort(byDescending((item) => item.score));
}

/**
 * Ranks the candidates against the user's lists.
 * The score is 55% crowd, 30% taste, and 15% quality, minus a small penalty for very popular series.
 * @param input - Every seed id in a candidate's crowd must be the id of a seen series.
 * @returns At most `limit` picks, each with its top seeds and shared tags, and the strongest tags of the profile.
 */
export function recommend(input: RecommendInput): {
  recommendations: Recommendation[];
  topTags: string[];
} {
  const { seen, catalog, seedTags, limit = SCORING.limit } = input;
  const seenById = new Map(seen.map((s) => [s.id, s]));
  const seedOf = (seedId: string): SeenSeries => {
    const seed = seenById.get(seedId);
    if (!seed) throw new Error(`Seed ${seedId} is not a seen series`);
    return seed;
  };
  const profile = buildProfile(
    seen,
    (id) => seedTags.get(id) ?? categoryTags(catalog.byId.get(id)),
  );
  const pull = (entry: { seedId: string; share: number }): number =>
    seedOf(entry.seedId).weight * entry.share;
  const strongest = (entries: [string, number][], count: number): string[] =>
    entries
      .filter(([, value]) => value > 0)
      .sort(byDescending(([, value]) => value))
      .slice(0, count)
      .map(([name]) => name);

  const scored = scoreFresh(input, profile, pull);
  const recommendations = diversify(scored, limit).map(
    ({ candidate, series, parts, score }) => ({
      series,
      score,
      parts,
      reasons: {
        seeds: [...candidate.crowd]
          .sort(byDescending(pull))
          .slice(0, SCORING.reasonCount)
          .map(({ seedId }) => seedOf(seedId).title),
        tags: strongest(
          [...candidate.tags].map(([name, value]) => [
            name,
            value * (profile.get(name) ?? 0),
          ]),
          SCORING.reasonCount,
        ),
      },
    }),
  );
  return {
    recommendations,
    topTags: strongest([...profile], SCORING.profileTagCount),
  };
}

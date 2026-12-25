import { STAR_COUNT, type Catalog, type CatalogSeries } from "./catalog";
import type { Candidate, Facts } from "./candidates";
import type { SeenSeries } from "./seen";
import { categoryTags, cosine, sum, type Tags } from "./tags";

const SCORING = {
  crowd: 0.55,
  taste: 0.3,
  quality: 0.15,
  popularityPenalty: 0.05,
  neutralQuality: 0.5,
  mmrLambda: 0.75,
  mmrPool: 90,
  limit: 30,
  reasonCount: 3,
  profileTagCount: 8,
};

/** Which sources supply data for a run. */
export interface Sources {
  anilist: boolean;
  crunchyroll: boolean;
}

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
  /** The seen series and the shared tags behind the pick. A seen series with no title cannot be named, so it is left out. */
  reasons: { seeds: { id: string; title: string }[]; tags: string[] };
}

/**
 * One source's side of the scoring. The two sources name their tags differently and spread their ratings differently,
 * so each source is compared inside itself and only the results are averaged.
 */
interface Lens {
  /** The taste profile in the tag names of this source. */
  profile: Tags;
  /** What the source knows about a candidate, or `undefined` when it knows nothing. */
  factsOf: (candidate: Candidate, series: CatalogSeries) => Facts | undefined;
  /** The ratings that a rating is ranked among when both sources are on. */
  ratedAmong: (candidateRatings: number[]) => number[];
}

interface Fresh {
  candidate: Candidate;
  series: CatalogSeries;
  /** What each source knows about the candidate, in the order of the lenses. */
  facts: (Facts | undefined)[];
  raw: number;
}

type Scored = Omit<Fresh, "raw"> & { parts: ScoreParts; score: number };

const byDescending =
  <T>(value: (item: T) => number) =>
  (a: T, b: T): number =>
    value(b) - value(a);

const meanOr = (values: number[], whenEmpty: number): number =>
  values.length ? sum(values) / values.length : whenEmpty;

/**
 * Adds up the tags of every seen series into one taste profile.
 * @param seen - A dropped series has a negative weight, so it subtracts its tags.
 * @param tagsOf - Supplies the tags of a series by id, or `undefined` when the source does not know the series.
 * @returns Tag name to its summed, weighted strength.
 */
function buildProfile(
  seen: SeenSeries[],
  tagsOf: (id: string) => Tags | undefined,
): Tags {
  const profile = new Map<string, number>();
  for (const s of seen) {
    for (const [name, value] of tagsOf(s.id) ?? []) {
      profile.set(name, (profile.get(name) ?? 0) + s.weight * value);
    }
  }
  return profile;
}

/** The inputs of `recommend`. */
export interface RecommendInput {
  seen: SeenSeries[];
  /** Ids of series with any played episode. They are hidden even when they shaped no pick. */
  watched?: Set<string>;
  catalog: Catalog;
  candidates: Candidate[];
  /** The sources that supplied data. A source that is on and could not be reached is off here. */
  sources: Sources;
  /** The AniList tags of each seen series that AniList matched. */
  seedTags: Map<string, Tags>;
  limit?: number;
}

/**
 * Lists one lens for each source that is on, AniList first.
 * AniList knows a candidate only when it recommended it, and it knows a seen series only when it matched it. Crunchyroll knows every series of the catalog.
 * @param input - The sources that are on and their data.
 * @returns The lenses. AniList ratings are ranked among the candidates of the run. Crunchyroll stars are ranked among all rated series of the catalog.
 */
function lensesFor(input: RecommendInput): Lens[] {
  const { sources, seen, seedTags, catalog } = input;
  const facts = (series: CatalogSeries): Facts => ({
    tags: categoryTags(series),
    quality: series.rating ? series.rating / STAR_COUNT : null,
    popularity: series.ratingCount,
  });
  const anilist = (): Lens => ({
    profile: buildProfile(seen, (id) => seedTags.get(id)),
    factsOf: (candidate) => candidate.anilist,
    ratedAmong: (candidateRatings) => candidateRatings,
  });
  const crunchyroll = (): Lens => {
    const stars = [...catalog.byId.values()].flatMap(
      (series) => facts(series).quality ?? [],
    );
    return {
      profile: buildProfile(seen, (id) => categoryTags(catalog.byId.get(id))),
      factsOf: (_, series) => facts(series),
      ratedAmong: () => stars,
    };
  };
  return [
    ...(sources.anilist ? [anilist()] : []),
    ...(sources.crunchyroll ? [crunchyroll()] : []),
  ];
}

/**
 * Ranks a rating inside its source on a scale from 0 for the lowest to 1 for the highest.
 * @param rating - A member of `ratings`.
 * @param ratings - The ratings of the source. Equal ratings share the middle of their positions, so the mean rank is 0.5.
 * @returns The rank. A rating that is alone ranks 0.5, the value that a missing rating gets.
 */
function midrank(rating: number, ratings: number[]): number {
  let below = 0;
  let ties = 0;
  for (const other of ratings) {
    if (other < rating) below += 1;
    else if (other === rating) ties += 1;
  }
  const last = ratings.length - 1;
  const middleOfTies = meanOr([below, below + ties - 1], 0);
  return last > 0 ? middleOfTies / last : SCORING.neutralQuality;
}

/**
 * Prepares the scores that one source gives a candidate.
 * @param lens - Supplies the taste profile and the ratings to rank among.
 * @param known - The facts of every scored candidate that the source knows.
 * @param ranked - True when both sources are on. Quality is then a rank inside the source, so that two rating scales can be averaged.
 * @returns A function from the facts of one candidate to its taste, quality, and fame. A score is null when the source has no value for it.
 */
function sourceScorer(
  lens: Lens,
  known: Facts[],
  ranked: boolean,
): (
  facts: Facts | undefined,
) => Record<"taste" | "quality" | "fame", number | null> {
  const ratings = lens.ratedAmong(
    known.flatMap((facts) => facts.quality ?? []),
  );
  const scale = (quality: number): number =>
    ranked ? midrank(quality, ratings) : quality;
  const loudest = Math.max(1, ...known.map((facts) => facts.popularity));
  return (facts) => ({
    taste: facts?.tags.size
      ? Math.max(0, cosine(lens.profile, facts.tags))
      : null,
    quality: facts?.quality == null ? null : scale(facts.quality),
    fame: facts ? Math.log1p(facts.popularity) / Math.log1p(loudest) : null,
  });
}

/**
 * Scores every candidate that the user has not seen.
 * Taste, quality, and fame are each the mean over the sources that have a value. A missing value is not a zero.
 * @param input - Candidates that are seen, watched, or outside the catalog are left out.
 * @param lenses - One lens for each source that is on.
 * @param pull - The weight that one crowd entry adds to its candidate.
 * @returns Scored candidates, best first. The crowd score is scaled so that the weakest is 0 and the strongest is 1.
 */
function scoreFresh(
  input: RecommendInput,
  lenses: Lens[],
  pull: (entry: { seedId: string; share: number }) => number,
): Scored[] {
  const { seen, watched = new Set<string>(), catalog, candidates } = input;
  const seenIds = new Set(seen.map((s) => s.id));
  const fresh: Fresh[] = candidates.flatMap((candidate) => {
    const series = catalog.byId.get(candidate.crId);
    const hidden = seenIds.has(candidate.crId) || watched.has(candidate.crId);
    if (!series || hidden) return [];
    const facts = lenses.map((lens) => lens.factsOf(candidate, series));
    return [{ candidate, series, facts, raw: sum(candidate.crowd.map(pull)) }];
  });
  const low = Math.min(...fresh.map((item) => item.raw));
  const spread = Math.max(...fresh.map((item) => item.raw)) - low;
  const scorers = lenses.map((lens, i) =>
    sourceScorer(
      lens,
      fresh.flatMap((item) => item.facts[i] ?? []),
      lenses.length > 1,
    ),
  );
  return fresh
    .map(({ candidate, series, facts, raw }) => {
      const scores = scorers.map((score, i) => score(facts[i]));
      const mean = (
        part: "taste" | "quality" | "fame",
        whenEmpty: number,
      ): number =>
        meanOr(
          scores.flatMap((score) => score[part] ?? []),
          whenEmpty,
        );
      const parts = {
        crowd: spread > 0 ? (raw - low) / spread : 1,
        taste: mean("taste", 0),
        quality: mean("quality", SCORING.neutralQuality),
      };
      const blend =
        SCORING.crowd * parts.crowd +
        SCORING.taste * parts.taste +
        SCORING.quality * parts.quality;
      const score = blend - SCORING.popularityPenalty * mean("fame", 0);
      return { candidate, series, facts, parts, score };
    })
    .sort(byDescending((item) => item.score));
}

/**
 * Measures how alike two candidates are.
 * @param a - A scored candidate.
 * @param b - The candidate that `a` is compared with.
 * @returns The mean cosine over the sources in which both have tags, or 0 when no source has tags for both.
 */
function likeness(a: Scored, b: Scored): number {
  return meanOr(
    a.facts.flatMap((facts, i) => {
      const other = b.facts[i];
      return facts?.tags.size && other?.tags.size
        ? [cosine(facts.tags, other.tags)]
        : [];
    }),
    0,
  );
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
      Math.max(0, ...picked.map((p) => likeness(item, p)));
  while (picked.length < limit && pool.length) {
    const best = pool.reduce((a, b) => (marginal(b) > marginal(a) ? b : a));
    pool.splice(pool.indexOf(best), 1);
    picked.push(best);
  }
  return picked;
}

/**
 * Ranks the candidates against the user's lists.
 * The score is 55% crowd, 30% taste, and 15% quality, minus a small penalty for very popular series.
 * With one source on, quality is the rating of that source. With both on, it is the mean of the ranks of the two ratings.
 * @param input - Every seed id in a candidate's crowd must be the id of a seen series.
 * @returns At most `limit` picks, each with its top seeds and shared tags, and the strongest tags of the profile. Tags are AniList tags when the candidate or the profile has them, and Crunchyroll categories otherwise.
 */
export function recommend(input: RecommendInput): {
  recommendations: Recommendation[];
  topTags: string[];
} {
  const { seen, limit = SCORING.limit } = input;
  const seenById = new Map(seen.map((s) => [s.id, s]));
  const seedOf = (seedId: string): SeenSeries => {
    const seed = seenById.get(seedId);
    if (!seed) throw new Error(`Seed ${seedId} is not a seen series`);
    return seed;
  };
  const pull = (entry: { seedId: string; share: number }): number =>
    seedOf(entry.seedId).weight * entry.share;
  const strongest = (entries: [string, number][], count: number): string[] =>
    entries
      .filter(([, value]) => value > 0)
      .sort(byDescending(([, value]) => value))
      .slice(0, count)
      .map(([name]) => name);
  const lenses = lensesFor(input);
  const sharedTags = (facts: Scored["facts"]): [string, number][] => {
    const tagged = facts.findIndex((known) => known?.tags.size);
    return [...(facts[tagged]?.tags ?? [])].map(([name, value]) => [
      name,
      value * (lenses[tagged]?.profile.get(name) ?? 0),
    ]);
  };

  const scored = scoreFresh(input, lenses, pull);
  const recommendations = diversify(scored, limit).map(
    ({ candidate, series, facts, parts, score }) => ({
      series,
      score,
      parts,
      reasons: {
        seeds: [...candidate.crowd]
          .sort(byDescending(pull))
          .flatMap(({ seedId }) => {
            const { id, title } = seedOf(seedId);
            return title ? [{ id, title }] : [];
          })
          .slice(0, SCORING.reasonCount),
        tags: strongest(sharedTags(facts), SCORING.reasonCount),
      },
    }),
  );
  const profile = lenses.find((lens) => lens.profile.size)?.profile;
  return {
    recommendations,
    topTags: strongest([...(profile ?? [])], SCORING.profileTagCount),
  };
}

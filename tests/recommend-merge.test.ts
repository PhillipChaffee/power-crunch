import { expect, test } from "vitest";
import { indexCatalog } from "../src/catalog";
import { recommend, type Recommendation } from "../src/recommend";
import { seenSeries, series } from "./support/builders";
import { BOTH, candidate, idsOf, tagsOf } from "./support/ranking";

const BLEND = { crowd: 0.55, taste: 0.3, quality: 0.15, fame: 0.05 };
const byId = (
  recommendations: Recommendation[],
): Record<string, Recommendation> =>
  Object.fromEntries(recommendations.map((r) => [r.series.id, r]));
// The fame of a pick is not shown, so it is read back from the published blend.
const fameOf = ({ parts, score }: Recommendation): number =>
  (BLEND.crowd * parts.crowd +
    BLEND.taste * parts.taste +
    BLEND.quality * parts.quality -
    score) /
  BLEND.fame;

test("with both sources on, taste is the mean of the cosines that the candidate has tags for", () => {
  const catalog = indexCatalog([
    series("SEED", { categories: ["Sports"] }),
    series("MATCH", { categories: ["Sports"] }),
    series("HALF", { categories: ["Sports"] }),
    series("UNTAGGED", { categories: ["Sports"] }),
    series("UNSORTED", { categories: [] }),
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    sources: BOTH,
    seedTags: new Map([["SEED", tagsOf("Tournament")]]),
    candidates: [
      candidate("MATCH", 0.4, { tags: tagsOf("Tournament") }),
      candidate("HALF", 0.3, { tags: tagsOf("Idols") }),
      candidate("UNTAGGED", 0.2),
      candidate("UNSORTED", 0.1, { tags: tagsOf("Tournament") }),
    ],
  });
  const taste = Object.fromEntries(
    recommendations.map((r) => [r.series.id, r.parts.taste]),
  );
  expect(taste).toStrictEqual({
    MATCH: 1,
    HALF: 0.5,
    UNTAGGED: 1,
    UNSORTED: 1,
  });
});

test("with both sources on, quality is the mean of the ranks that exist, and 0.5 when none exists", () => {
  const rated = (
    id: string,
    rating: number | null,
  ): ReturnType<typeof series> => series(id, { rating });
  const catalog = indexCatalog([
    rated("SEED", null),
    rated("SEEN2", null),
    rated("OTHER1", 2),
    rated("OTHER2", 3),
    rated("TOP", 5),
    rated("TIED1", 4),
    rated("TIED2", 4),
    rated("BLANK", null),
    rated("LOW", 3),
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED"), seenSeries("SEEN2")],
    catalog,
    sources: BOTH,
    seedTags: new Map(),
    candidates: [
      candidate("TOP", 0.3, { quality: 0.7 }),
      candidate("TIED1", 0.2, { quality: 0.9 }),
      candidate("TIED2", 0.2),
      candidate("BLANK", 0.1, { quality: null }),
      candidate("LOW", 0.1, { quality: 0.8 }),
      // A seen series is not scored, so its AniList score is not ranked.
      candidate("SEEN2", 0.1, { quality: 0.75 }),
    ],
  });
  const quality = byId(recommendations);

  // Stars rank among all six rated series of the catalog: 5 is the top, 4 ties at 0.7, 3 ties at 0.3.
  // AniList scores rank among the three scored candidates that have one: 0.7, 0.8, 0.9.
  expect(quality["TOP"]?.parts.quality).toBeCloseTo((0 + 1) / 2, 9);
  expect(quality["TIED1"]?.parts.quality).toBeCloseTo((1 + 0.7) / 2, 9);
  expect(quality["TIED2"]?.parts.quality).toBeCloseTo(0.7, 9);
  expect(quality["BLANK"]?.parts.quality).toBe(0.5);
  expect(quality["LOW"]?.parts.quality).toBeCloseTo((0.5 + 0.3) / 2, 9);
});

test("a rating that is alone in its source ranks in the middle", () => {
  const catalog = indexCatalog([
    series("SEED", { rating: null }),
    series("ONLY", { rating: 5 }),
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    sources: BOTH,
    seedTags: new Map(),
    candidates: [candidate("ONLY", 1, { quality: 0.95 })],
  });
  expect(recommendations[0]?.parts.quality).toBe(0.5);
});

test("with both sources on, fame is measured inside each source and averaged over the sources that have a value", () => {
  const counted = (
    id: string,
    ratingCount: number,
  ): ReturnType<typeof series> => series(id, { ratingCount });
  const catalog = indexCatalog([
    counted("SEED", 0),
    counted("BIGONANILIST", 0),
    counted("BIGONCRUNCHYROLL", 99),
    counted("CRUNCHYROLLONLY", 99),
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    sources: BOTH,
    seedTags: new Map(),
    candidates: [
      candidate("BIGONANILIST", 0.5, { popularity: 9999 }),
      candidate("BIGONCRUNCHYROLL", 0.3, { popularity: 99 }),
      candidate("CRUNCHYROLLONLY", 0.2),
    ],
  });
  const fame = Object.fromEntries(
    recommendations.map((r) => [r.series.id, fameOf(r)]),
  );
  // The logarithm of 1 + 99 is half of the logarithm of 1 + 9999, so 99 AniList users give a fame of 0.5.
  expect(fame["BIGONANILIST"]).toBeCloseTo((1 + 0) / 2, 9);
  expect(fame["BIGONCRUNCHYROLL"]).toBeCloseTo((0.5 + 1) / 2, 9);
  expect(fame["CRUNCHYROLLONLY"]).toBeCloseTo(1, 9);
});

test("with both sources on, tags are AniList tags when the candidate or the profile has them, and categories otherwise", () => {
  const catalog = indexCatalog([
    series("SEED", { categories: ["Sports"] }),
    series("KNOWN", { categories: ["Sports"] }),
    series("UNKNOWN", { categories: ["Sports"] }),
  ]);
  const input = {
    seen: [seenSeries("SEED")],
    catalog,
    sources: BOTH,
    candidates: [
      candidate("KNOWN", 0.6, { tags: tagsOf("Tournament") }),
      candidate("UNKNOWN", 0.4),
    ],
  };
  const matched = recommend({
    ...input,
    seedTags: new Map([["SEED", tagsOf("Tournament")]]),
  });
  const unmatched = recommend({ ...input, seedTags: new Map() });

  expect(matched.recommendations.map((r) => r.reasons.tags)).toStrictEqual([
    ["Tournament"],
    ["Sports"],
  ]);
  expect(matched.topTags).toStrictEqual(["Tournament"]);
  expect(unmatched.topTags).toStrictEqual(["Sports"]);
});

test("with both sources on, the diversity rerank compares each kind of tag that both series have", () => {
  const plain = (id: string, categories: string[]): ReturnType<typeof series> =>
    series(id, { categories, ratingCount: 0 });
  const catalog = indexCatalog([
    plain("SEED", ["Sports"]),
    plain("TOP", ["Sports"]),
    plain("HALFALIKE", ["Music"]),
    plain("TWIN", ["Sports"]),
    plain("FILLER", []),
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    sources: BOTH,
    seedTags: new Map([["SEED", tagsOf("Tournament")]]),
    candidates: [
      candidate("TOP", 0.5, { tags: tagsOf("Tournament") }),
      // Like TOP in AniList tags and unlike it in categories: half alike.
      candidate("HALFALIKE", 0.47, { tags: tagsOf("Tournament") }),
      // AniList did not recommend it, so only categories compare: fully alike.
      candidate("TWIN", 0.4),
      candidate("FILLER", 0.01),
    ],
    limit: 3,
  });

  expect(idsOf(recommendations)).toStrictEqual(["TOP", "HALFALIKE", "TWIN"]);
  expect(recommendations[1]?.score).toBeLessThan(
    recommendations[2]?.score ?? 0,
  );
});

import { expect, test } from "vitest";
import type { Candidate, Lookup } from "../src/candidates";
import { indexCatalog } from "../src/catalog";
import { recommend } from "../src/recommend";
import { media, seenSeries, series } from "./support/builders";
import {
  ANILIST,
  candidate,
  facts,
  fromAnilist,
  fromSimilar,
  idsOf,
  tagsOf,
} from "./support/ranking";

const ACTION: [string, number][] = [
  ["Action", 1],
  ["Swordplay", 0.9],
  ["Gore", 0.3],
];

test("ranking follows crowd share, skips seen and off-catalog series, and explains each pick", () => {
  const catalog = indexCatalog(
    ["SEED", "SEED2", "BIG", "SMALL"].map((id) => series(id)),
  );
  const seen = [seenSeries("SEED"), seenSeries("SEED2", { weight: 0.5 })];
  const big = media({ crId: "BIG", tags: ACTION });
  const lookups = new Map<string, Lookup>([
    [
      "SEED",
      {
        media: media({ tags: ACTION }),
        recs: [
          { rating: 60, media: big },
          {
            rating: 30,
            media: media({ crId: "SMALL", tags: [["Action", 1]] }),
          },
          {
            rating: 500,
            media: media({ crId: "GONE", titles: ["Elsewhere"] }),
          },
          { rating: 400, media: media({ crId: "SEED2" }) },
        ],
      },
    ],
    ["SEED2", { media: media(), recs: [{ rating: 5, media: big }] }],
  ]);

  const { recommendations, topTags } = recommend({
    seen,
    catalog,
    ...fromAnilist(lookups, catalog),
  });
  const [first, second] = recommendations;

  expect(idsOf(recommendations)).toStrictEqual(["BIG", "SMALL"]);
  expect(first?.score).toBeGreaterThan(second?.score ?? Infinity);
  expect(first?.reasons).toStrictEqual({
    seeds: [
      { id: "SEED2", title: "Title SEED2" },
      { id: "SEED", title: "Title SEED" },
    ],
    tags: ["Action", "Swordplay", "Gore"],
  });
  expect([first?.parts.crowd, first?.parts.quality]).toStrictEqual([1, 0.8]);
  expect(first?.parts.taste).toBeGreaterThan(0.99);
  expect(second?.parts.crowd).toBe(0);
  expect(topTags).toStrictEqual(["Action", "Swordplay", "Gore"]);
});

test("with AniList only, nothing falls back to Crunchyroll stars or categories", () => {
  const catalog = indexCatalog([
    series("SEED", { categories: ["Drama"] }),
    series("QUIT", { categories: ["Horror"] }),
    series("PICK", { categories: ["Drama"], rating: 4.5 }),
  ]);
  const lookups = new Map<string, Lookup>([
    [
      "SEED",
      {
        media: media(),
        recs: [
          {
            rating: 10,
            media: media({ crId: "PICK", quality: null, tags: [["Drama", 1]] }),
          },
        ],
      },
    ],
  ]);
  const source = fromAnilist(lookups, catalog);
  const quit = seenSeries("QUIT", { status: "dropped", weight: -0.5 });
  const alone = recommend({ seen: [seenSeries("SEED")], catalog, ...source });
  const withQuit = recommend({
    seen: [seenSeries("SEED"), quit],
    catalog,
    ...source,
  });

  expect(alone.recommendations[0]?.parts).toStrictEqual({
    crowd: 1,
    taste: 0,
    quality: 0.5,
  });
  expect(alone.topTags).toStrictEqual([]);
  // A dropped series is never a seed, so AniList is never asked for its tags.
  expect(withQuit).toStrictEqual(alone);
});

test("with Crunchyroll on, a dropped series lowers the taste score of look-alike candidates", () => {
  const catalog = indexCatalog([
    series("LIKED", { categories: ["Comedy"] }),
    series("QUIT", { categories: ["Horror"] }),
    series("FUNNY", { categories: ["Comedy"] }),
    series("SCARY", { categories: ["Horror", "Comedy"] }),
  ]);
  const source = fromSimilar(new Map([["LIKED", ["FUNNY", "SCARY"]]]), catalog);
  const liked = seenSeries("LIKED");
  const quit = seenSeries("QUIT", { status: "dropped", weight: -0.5 });
  const withQuit = recommend({ seen: [liked, quit], catalog, ...source });
  const withoutQuit = recommend({ seen: [liked], catalog, ...source });
  const tasteOfScary = (result: typeof withQuit): number | undefined =>
    result.recommendations.find((r) => r.series.id === "SCARY")?.parts.taste;

  expect(tasteOfScary(withQuit)).toBeLessThan(tasteOfScary(withoutQuit) ?? 0);
  expect(idsOf(withQuit.recommendations)).toStrictEqual(["FUNNY", "SCARY"]);
});

test("with Crunchyroll only, similar series rank by list position, categories, and rating", () => {
  const sports = { categories: ["Sports"], rating: 4.5, ratingCount: 900 };
  const catalog = indexCatalog([
    series("SEED", { categories: ["Sports"] }),
    series("SEEN2", { categories: ["Sports"] }),
    series("FIRST", sports),
    series("SECOND", sports),
    series("THIRD", { ...sports, categories: ["Music"] }),
    series("UNRATED", { ...sports, rating: null }),
  ]);
  // LEFT is no longer in the catalog, so it has no categories to add.
  const seen = [seenSeries("SEED"), seenSeries("SEEN2"), seenSeries("LEFT")];
  const similar = new Map([
    ["SEED", ["SEEN2", "FIRST", "SECOND", "REMOVED", "THIRD", "UNRATED"]],
  ]);

  const { recommendations, topTags } = recommend({
    seen,
    catalog,
    ...fromSimilar(similar, catalog),
  });

  expect(idsOf(recommendations)).toStrictEqual([
    "FIRST",
    "SECOND",
    "THIRD",
    "UNRATED",
  ]);
  expect(recommendations[0]?.reasons).toStrictEqual({
    seeds: [{ id: "SEED", title: "Title SEED" }],
    tags: ["Sports"],
  });
  expect(recommendations.map((r) => r.parts.quality)).toStrictEqual([
    0.9, 0.9, 0.9, 0.5,
  ]);
  expect(recommendations[2]?.parts.taste).toBe(0);
  expect(topTags).toStrictEqual(["Sports"]);
});

test("the diversity rerank lifts a different kind of series above a near-duplicate", () => {
  const catalog = indexCatalog(
    ["SX", "SY", "X1", "X2", "X3", "Y1"].map((id) => series(id)),
  );
  const seen = [seenSeries("SX"), seenSeries("SY")];
  const tagged = (crId: string, tag: string, share: number): Candidate => ({
    crId,
    anilist: facts({ tags: tagsOf(tag) }),
    crowd: [{ seedId: "SX", share }],
  });
  const source = {
    sources: ANILIST,
    seedTags: new Map([
      ["SX", tagsOf("x")],
      ["SY", tagsOf("y")],
    ]),
    candidates: [
      tagged("X1", "x", 0.5),
      tagged("X2", "x", 0.45),
      tagged("X3", "x", 0.4),
      tagged("Y1", "y", 0.44),
    ],
  };

  const { recommendations } = recommend({ seen, catalog, ...source, limit: 3 });

  expect(idsOf(recommendations)).toStrictEqual(["X1", "Y1", "X2"]);
  expect(recommendations[1]?.score).toBeLessThan(
    recommendations[2]?.score ?? 0,
  );
});

test("the limit caps the number of recommendations", () => {
  const ids = Array.from({ length: 50 }, (_, i) => `C${String(i)}`);
  const catalog = indexCatalog([
    series("SEED"),
    ...ids.map((id) => series(id)),
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    ...fromSimilar(new Map([["SEED", ids]]), catalog),
  });
  expect(recommendations).toHaveLength(30);
  expect(new Set(idsOf(recommendations)).size).toBe(30);
});

test("a watched series is never recommended, even when it shaped no pick", () => {
  const catalog = indexCatalog(
    ["SEED", "WATCHED", "NEW"].map((id) => series(id)),
  );
  const lookups = new Map<string, Lookup>([
    [
      "SEED",
      {
        media: media(),
        recs: [
          { rating: 9, media: media({ crId: "WATCHED" }) },
          { rating: 1, media: media({ crId: "NEW" }) },
        ],
      },
    ],
  ]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    watched: new Set(["WATCHED"]),
    catalog,
    ...fromAnilist(lookups, catalog),
  });
  expect(idsOf(recommendations)).toStrictEqual(["NEW"]);
});

test("a candidate that no longer has a catalog entry is left out", () => {
  const catalog = indexCatalog([series("KEPT")]);
  const { recommendations, topTags } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    sources: ANILIST,
    seedTags: new Map(),
    candidates: [candidate("KEPT", 0.5), candidate("REMOVED", 0.5)],
  });
  expect(idsOf(recommendations)).toStrictEqual(["KEPT"]);
  expect(recommendations[0]?.parts).toStrictEqual({
    crowd: 1,
    taste: 0,
    quality: 0.5,
  });
  expect(recommendations[0]?.reasons.tags).toStrictEqual([]);
  expect(topTags).toStrictEqual([]);
});

test("a candidate whose seed is not a seen series is a programming error", () => {
  const catalog = indexCatalog([series("SEED"), series("PICK")]);
  const orphan: Candidate = {
    crId: "PICK",
    crowd: [{ seedId: "STRANGER", share: 1 }],
  };
  expect(() =>
    recommend({
      seen: [seenSeries("SEED")],
      catalog,
      sources: ANILIST,
      seedTags: new Map(),
      candidates: [orphan],
    }),
  ).toThrow("Seed STRANGER is not a seen series");
});

test("a pick names its three strongest seen series, and leaves out one that has no title", () => {
  const ids = ["A", "B", "NAMELESS", "C", "D"];
  const catalog = indexCatalog([series("PICK")]);
  const seen = ids.map((id, i) =>
    seenSeries(id, {
      weight: ids.length - i,
      ...(id === "NAMELESS" ? { title: undefined } : {}),
    }),
  );
  const { recommendations } = recommend({
    seen,
    catalog,
    sources: ANILIST,
    seedTags: new Map(),
    candidates: [
      {
        crId: "PICK",
        crowd: ids.map((seedId) => ({ seedId, share: 1 })),
        anilist: facts(),
      },
    ],
  });
  expect(recommendations[0]?.reasons.seeds).toStrictEqual([
    { id: "A", title: "Title A" },
    { id: "B", title: "Title B" },
    { id: "C", title: "Title C" },
  ]);
});

import { expect, test } from "vitest";
import {
  candidatesFromAnilist,
  candidatesFromSimilar,
  type Candidate,
  type Lookup,
} from "../src/candidates";
import { indexCatalog } from "../src/catalog";
import { recommend, type Recommendation } from "../src/recommend";
import { media, seenSeries, series } from "./support/builders";

const ACTION: [string, number][] = [
  ["Action", 1],
  ["Swordplay", 0.9],
  ["Gore", 0.3],
];
const idsOf = (recommendations: Recommendation[]): string[] =>
  recommendations.map((r) => r.series.id);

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
    ...candidatesFromAnilist(lookups, catalog),
  });
  const [first, second] = recommendations;

  expect(idsOf(recommendations)).toStrictEqual(["BIG", "SMALL"]);
  expect(first?.score).toBeGreaterThan(second?.score ?? Infinity);
  expect(first?.reasons).toStrictEqual({
    seeds: ["Title SEED2", "Title SEED"],
    tags: ["Action", "Swordplay", "Gore"],
  });
  expect([first?.parts.crowd, first?.parts.quality]).toStrictEqual([1, 0.8]);
  expect(first?.parts.taste).toBeGreaterThan(0.99);
  expect(second?.parts.crowd).toBe(0);
  expect(topTags).toStrictEqual(["Action", "Swordplay", "Gore"]);
});

test("a dropped series lowers the taste score of look-alike candidates", () => {
  const catalog = indexCatalog([
    series("LIKED", { categories: ["Comedy"] }),
    series("QUIT", { categories: ["Horror"] }),
    series("FUNNY"),
    series("SCARY"),
  ]);
  const scary = media({
    crId: "SCARY",
    tags: [
      ["Horror", 1],
      ["Comedy", 0.5],
    ],
  });
  const lookups = new Map<string, Lookup>([
    [
      "LIKED",
      {
        media: media({ tags: [["Comedy", 1]] }),
        recs: [
          {
            rating: 10,
            media: media({ crId: "FUNNY", tags: [["Comedy", 1]] }),
          },
          { rating: 10, media: scary },
        ],
      },
    ],
  ]);
  const source = candidatesFromAnilist(lookups, catalog);
  const liked = seenSeries("LIKED");
  const quit = seenSeries("QUIT", { status: "dropped", weight: -0.5 });
  const withQuit = recommend({ seen: [liked, quit], catalog, ...source });
  const withoutQuit = recommend({ seen: [liked], catalog, ...source });
  const tasteOfScary = (result: typeof withQuit): number | undefined =>
    result.recommendations.find((r) => r.series.id === "SCARY")?.parts.taste;

  expect(tasteOfScary(withQuit)).toBeLessThan(tasteOfScary(withoutQuit) ?? 0);
  expect(idsOf(withQuit.recommendations)).toStrictEqual(["FUNNY", "SCARY"]);
});

test("crunchyroll-only mode ranks similar series by list position, categories, and rating", () => {
  const sports = { categories: ["Sports"], rating: 4.5, ratingCount: 900 };
  const catalog = indexCatalog([
    series("SEED", { categories: ["Sports"] }),
    series("SEEN2", { categories: ["Sports"] }),
    series("FIRST", sports),
    series("SECOND", sports),
    series("THIRD", { ...sports, categories: ["Music"] }),
  ]);
  const seen = [seenSeries("SEED"), seenSeries("SEEN2")];
  const similar = new Map([
    ["SEED", ["SEEN2", "FIRST", "SECOND", "REMOVED", "THIRD"]],
  ]);

  const source = candidatesFromSimilar(similar, catalog);
  const { recommendations, topTags } = recommend({ seen, catalog, ...source });

  expect(idsOf(recommendations)).toStrictEqual(["FIRST", "SECOND", "THIRD"]);
  expect(recommendations[0]?.reasons).toStrictEqual({
    seeds: ["Title SEED"],
    tags: ["Sports"],
  });
  expect(recommendations[0]?.parts.quality).toBe(0.9);
  expect(recommendations[2]?.parts.taste).toBe(0);
  expect(topTags).toStrictEqual(["Sports"]);
  const shares = source.candidates.map((c) => c.crowd[0]?.share ?? 0);
  expect(shares.reduce((a, b) => a + b)).toBeCloseTo(1, 9);
});

test("the diversity rerank lifts a different kind of series above a near-duplicate", () => {
  const catalog = indexCatalog(
    ["SX", "SY", "X1", "X2", "X3", "Y1"].map((id) => series(id)),
  );
  const seen = [seenSeries("SX"), seenSeries("SY")];
  const candidate = (crId: string, tag: string, share: number): Candidate => ({
    crId,
    tags: new Map([[tag, 1]]),
    quality: 0.8,
    popularity: 0,
    crowd: [{ seedId: "SX", share }],
  });
  const source = {
    seedTags: new Map([
      ["SX", new Map([["x", 1]])],
      ["SY", new Map([["y", 1]])],
    ]),
    candidates: [
      candidate("X1", "x", 0.5),
      candidate("X2", "x", 0.45),
      candidate("X3", "x", 0.4),
      candidate("Y1", "y", 0.44),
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
  const similar = new Map([["SEED", ids]]);
  const { recommendations } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    ...candidatesFromSimilar(similar, catalog),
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
    ...candidatesFromAnilist(lookups, catalog),
  });
  expect(idsOf(recommendations)).toStrictEqual(["NEW"]);
});

test("a candidate that no longer has a catalog entry is left out", () => {
  const catalog = indexCatalog([series("KEPT")]);
  const candidate = (crId: string): Candidate => ({
    crId,
    tags: new Map(),
    quality: 0.8,
    popularity: 10,
    crowd: [{ seedId: "SEED", share: 0.5 }],
  });
  const { recommendations, topTags } = recommend({
    seen: [seenSeries("SEED")],
    catalog,
    seedTags: new Map(),
    candidates: [candidate("KEPT"), candidate("REMOVED")],
  });
  expect(idsOf(recommendations)).toStrictEqual(["KEPT"]);
  expect(recommendations[0]?.parts).toStrictEqual({
    crowd: 1,
    taste: 0,
    quality: 0.8,
  });
  expect(topTags).toStrictEqual([]);
});

test("a candidate whose seed is not a seen series is a programming error", () => {
  const catalog = indexCatalog([series("SEED"), series("PICK")]);
  const orphan: Candidate = {
    crId: "PICK",
    tags: new Map(),
    quality: 0.8,
    popularity: 0,
    crowd: [{ seedId: "STRANGER", share: 1 }],
  };
  expect(() =>
    recommend({
      seen: [seenSeries("SEED")],
      catalog,
      seedTags: new Map(),
      candidates: [orphan],
    }),
  ).toThrow("Seed STRANGER is not a seen series");
});

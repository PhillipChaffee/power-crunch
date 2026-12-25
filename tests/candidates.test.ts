import { expect, test } from "vitest";
import {
  mapToCatalog,
  mergeShares,
  sharesFromAnilist,
  sharesFromSimilar,
  type Lookup,
  type Shares,
} from "../src/candidates";
import { indexCatalog } from "../src/catalog";
import { media, series } from "./support/builders";
import { facts } from "./support/ranking";

const lookupsFor = (
  seedId: string,
  recs: Lookup["recs"],
): Map<string, Lookup | null> => new Map([[seedId, { media: media(), recs }]]);
const catalogOf = (...ids: string[]): ReturnType<typeof indexCatalog> =>
  indexCatalog(ids.map((id) => series(id)));
const sharesOf = (entries: Record<string, Record<string, number>>): Shares =>
  new Map(
    Object.entries(entries).map(([seedId, ofSeed]) => [
      seedId,
      new Map(Object.entries(ofSeed)),
    ]),
  );

test("AniList media map to the catalog by series id, then slug, then title", () => {
  const catalog = indexCatalog([
    series("AAA", { title: "Señor Robot!", slug: "senor-robot" }),
    series("BBB"),
  ]);
  const idOf = (extra: Parameters<typeof media>[0]): string | undefined =>
    mapToCatalog(media(extra), catalog)?.id;
  expect(idOf({ crId: "BBB", titles: ["Señor Robot!"] })).toBe("BBB");
  expect(idOf({ crSlug: "senor-robot" })).toBe("AAA");
  expect(idOf({ titles: ["Unknown", "senor robot"] })).toBe("AAA");
  expect(idOf({ crId: "ZZZ", titles: ["Nothing"] })).toBeUndefined();
});

test("a series with an empty slug is not reachable by slug", () => {
  const catalog = indexCatalog([series("AAA", { slug: "" })]);
  expect(catalog.bySlug.size).toBe(0);
  expect(mapToCatalog(media({ crSlug: "" }), catalog)).toBeUndefined();
});

test("a seed with huge vote counts weighs the same as a seed with few votes", () => {
  const catalog = catalogOf("LOUD", "QUIET", "FROMLOUD", "FROMQUIET");
  const votes = (rating: number, ...crIds: string[]): Lookup => ({
    media: media(),
    recs: crIds.map((crId) => ({ rating, media: media({ crId }) })),
  });
  const lookups = new Map([
    ["LOUD", votes(9000, "FROMLOUD", "LOUD")],
    ["QUIET", votes(3, "FROMQUIET", "QUIET")],
  ]);
  const { shares } = sharesFromAnilist(lookups, catalog);
  expect(shares.get("LOUD")?.get("FROMLOUD")).toBe(0.5);
  expect(shares.get("QUIET")?.get("FROMQUIET")).toBe(0.5);
});

test("AniList shares count only the catalog, so the shares of a seed add up to 1", () => {
  const catalog = catalogOf("SEED", "MOST", "LESS");
  const lookups = lookupsFor("SEED", [
    { rating: 600, media: media({ crId: "GONE", titles: ["Elsewhere"] }) },
    { rating: 30, media: media({ crId: "MOST" }) },
    { rating: 10, media: media({ crId: "LESS" }) },
  ]);
  const { shares, facts: known } = sharesFromAnilist(lookups, catalog);
  expect(shares).toStrictEqual(sharesOf({ SEED: { MOST: 0.75, LESS: 0.25 } }));
  expect([...known.keys()]).toStrictEqual(["MOST", "LESS"]);
});

test("recommendations with a zero or negative rating are ignored", () => {
  const catalog = catalogOf("SEED", "GOOD", "BAD", "MEH");
  const lookups = lookupsFor("SEED", [
    { rating: 10, media: media({ crId: "GOOD" }) },
    { rating: 0, media: media({ crId: "MEH" }) },
    { rating: -40, media: media({ crId: "BAD" }) },
  ]);
  const { shares, facts: known } = sharesFromAnilist(lookups, catalog);
  expect(shares).toStrictEqual(sharesOf({ SEED: { GOOD: 1 } }));
  expect([...known.keys()]).toStrictEqual(["GOOD"]);
});

test("a seed that AniList does not know adds no shares and no tags", () => {
  const source = sharesFromAnilist(
    new Map([["SEED", null]]),
    catalogOf("SEED"),
  );
  expect(source.shares.size).toBe(0);
  expect(source.seedTags.size).toBe(0);
});

test("a seed with no recommendation in the catalog keeps its tags and has no shares", () => {
  const lookups = new Map<string, Lookup | null>([
    [
      "SEED",
      {
        media: media({ tags: [["Drama", 1]] }),
        recs: [{ rating: 50, media: media({ crId: "GONE" }) }],
      },
    ],
  ]);
  const source = sharesFromAnilist(lookups, catalogOf("SEED"));
  expect(source.shares.has("SEED")).toBe(false);
  expect(source.seedTags).toStrictEqual(
    new Map([["SEED", new Map([["Drama", 1]])]]),
  );
});

test("several AniList seasons of one Crunchyroll series merge into one series", () => {
  const catalog = indexCatalog([
    series("SEED"),
    series("SHOW", { title: "The Show" }),
  ]);
  const seasons = [
    { id: 2, crId: "SHOW", quality: 0.7, popularity: 10 },
    { id: 3, titles: ["The Show"], quality: 0.9, popularity: 50 },
    { id: 4, crId: "SHOW", quality: null, popularity: 5 },
  ];
  const lookups = lookupsFor("SEED", [
    { rating: 30, media: media({ ...seasons[0], tags: [["Drama", 1]] }) },
    { rating: 10, media: media({ ...seasons[1], tags: [["Music", 0.6]] }) },
    { rating: 10, media: media({ ...seasons[2], tags: [["Drama", 0.2]] }) },
  ]);
  const { shares, facts: known } = sharesFromAnilist(lookups, catalog);
  expect(shares).toStrictEqual(sharesOf({ SEED: { SHOW: 1 } }));
  expect(known).toStrictEqual(
    new Map([
      [
        "SHOW",
        {
          tags: new Map([
            ["Drama", 1],
            ["Music", 0.6],
          ]),
          quality: 0.9,
          popularity: 50,
        },
      ],
    ]),
  );
});

test("a series with no AniList score has no quality, whatever its Crunchyroll rating", () => {
  const catalog = indexCatalog([
    series("SEED"),
    series("RATED", { rating: 4.5 }),
  ]);
  const lookups = lookupsFor("SEED", [
    { rating: 1, media: media({ crId: "RATED", quality: null }) },
  ]);
  const { facts: known } = sharesFromAnilist(lookups, catalog);
  expect(known.get("RATED")?.quality).toBeNull();
});

test("similar lists give earlier positions a larger share, and skip series outside the catalog", () => {
  const catalog = catalogOf("FIRST", "SECOND");
  const similar = new Map([
    ["SEED", ["FIRST", "REMOVED", "SECOND"]],
    ["UNANSWERED", ["REMOVED"]],
  ]);
  expect(sharesFromSimilar(similar, catalog)).toStrictEqual(
    sharesOf({ SEED: { FIRST: 2 / 3, SECOND: 1 / 3 } }),
  );
});

test("the shares of one source count in full", () => {
  const shares = sharesOf({ SEED: { A: 0.75, B: 0.25 } });
  expect(mergeShares(["SEED"], [shares])).toStrictEqual([
    { crId: "A", crowd: [{ seedId: "SEED", share: 0.75 }] },
    { crId: "B", crowd: [{ seedId: "SEED", share: 0.25 }] },
  ]);
});

test("two sources that answered for a seed are averaged, and a candidate that one of them lists gets half", () => {
  const anilist = sharesOf({ SEED: { BOTH: 0.5, ANILIST: 0.5 } });
  const similar = sharesOf({ SEED: { BOTH: 0.25, SIMILAR: 0.75 } });
  const candidates = mergeShares(["SEED"], [anilist, similar]);
  const shareOf = Object.fromEntries(
    candidates.map((c) => [c.crId, c.crowd[0]?.share]),
  );
  expect(shareOf).toStrictEqual({ BOTH: 0.375, ANILIST: 0.25, SIMILAR: 0.375 });
});

test("a seed that one source answered for keeps the full shares of that source", () => {
  const anilist = sharesOf({ FIRST: { A: 1 }, LATE: { A: 0.5, B: 0.5 } });
  const similar = sharesOf({ FIRST: { A: 1 } });
  expect(mergeShares(["FIRST", "LATE"], [anilist, similar])).toStrictEqual([
    {
      crId: "A",
      crowd: [
        { seedId: "FIRST", share: 1 },
        { seedId: "LATE", share: 0.5 },
      ],
    },
    { crId: "B", crowd: [{ seedId: "LATE", share: 0.5 }] },
  ]);
});

test("candidates and their seeds follow the seed order, whatever order the answers arrived in", () => {
  const anilist = sharesOf({ THIRD: { C: 1 }, FIRST: { A: 1 } });
  const similar = sharesOf({ SECOND: { A: 0.5, B: 0.5 }, FIRST: { A: 1 } });
  const candidates = mergeShares(
    ["FIRST", "SECOND", "THIRD"],
    [anilist, similar],
  );
  expect(candidates.map((c) => c.crId)).toStrictEqual(["A", "B", "C"]);
  expect(candidates[0]?.crowd.map((entry) => entry.seedId)).toStrictEqual([
    "FIRST",
    "SECOND",
  ]);
});

test("a candidate carries AniList facts only when AniList recommended it", () => {
  const anilist = sharesOf({ SEED: { KNOWN: 1 } });
  const similar = sharesOf({ SEED: { KNOWN: 0.5, UNKNOWN: 0.5 } });
  const known = new Map([["KNOWN", facts({ popularity: 7 })]]);
  const candidates = mergeShares(["SEED"], [anilist, similar], known);
  expect(candidates.map((c) => c.anilist)).toStrictEqual([
    facts({ popularity: 7 }),
    undefined,
  ]);
});

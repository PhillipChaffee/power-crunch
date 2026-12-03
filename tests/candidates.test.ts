import { expect, test } from "vitest";
import {
  candidatesFromAnilist,
  candidatesFromSimilar,
  mapToCatalog,
  type Lookup,
} from "../src/candidates";
import { indexCatalog } from "../src/catalog";
import { media, series } from "./support/builders";

const lookupsFor = (
  seedId: string,
  recs: Lookup["recs"],
): Map<string, Lookup | null> => new Map([[seedId, { media: media(), recs }]]);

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
  const catalog = indexCatalog(
    ["LOUD", "QUIET", "FROMLOUD", "FROMQUIET"].map((id) => series(id)),
  );
  const votes = (rating: number, ...crIds: string[]): Lookup => ({
    media: media(),
    recs: crIds.map((crId) => ({ rating, media: media({ crId }) })),
  });
  const lookups = new Map([
    ["LOUD", votes(9000, "FROMLOUD", "LOUD")],
    ["QUIET", votes(3, "FROMQUIET", "QUIET")],
  ]);
  const { candidates } = candidatesFromAnilist(lookups, catalog);
  const share = (id: string): number | undefined =>
    candidates.find((c) => c.crId === id)?.crowd[0]?.share;
  expect(share("FROMLOUD")).toBe(0.5);
  expect(share("FROMQUIET")).toBe(0.5);
});

test("recommendations with a zero or negative rating are ignored", () => {
  const catalog = indexCatalog(
    ["SEED", "GOOD", "BAD", "MEH"].map((id) => series(id)),
  );
  const lookups = lookupsFor("SEED", [
    { rating: 10, media: media({ crId: "GOOD" }) },
    { rating: 0, media: media({ crId: "MEH" }) },
    { rating: -40, media: media({ crId: "BAD" }) },
  ]);
  const { candidates } = candidatesFromAnilist(lookups, catalog);
  expect(candidates.map((c) => [c.crId, c.crowd])).toStrictEqual([
    ["GOOD", [{ seedId: "SEED", share: 1 }]],
  ]);
});

test("a seed that AniList does not know adds no candidates and no tags", () => {
  const catalog = indexCatalog([series("SEED")]);
  const source = candidatesFromAnilist(new Map([["SEED", null]]), catalog);
  expect(source.candidates).toStrictEqual([]);
  expect(source.seedTags.size).toBe(0);
});

test("several AniList seasons of one Crunchyroll series merge into one candidate", () => {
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
  const { candidates } = candidatesFromAnilist(lookups, catalog);
  expect(candidates).toHaveLength(1);
  expect(candidates[0]).toStrictEqual({
    crId: "SHOW",
    crowd: [{ seedId: "SEED", share: 1 }],
    tags: new Map([
      ["Drama", 1],
      ["Music", 0.6],
    ]),
    quality: 0.9,
    popularity: 50,
  });
});

test("quality falls back to the Crunchyroll rating when AniList has no score", () => {
  const catalog = indexCatalog([
    series("SEED"),
    series("RATED", { rating: 4.5 }),
    series("UNRATED", { rating: null }),
  ]);
  const lookups = lookupsFor("SEED", [
    { rating: 1, media: media({ crId: "RATED", quality: null }) },
    { rating: 1, media: media({ crId: "UNRATED", quality: null }) },
  ]);
  const { candidates } = candidatesFromAnilist(lookups, catalog);
  expect(candidates.map((c) => c.quality)).toStrictEqual([0.9, 0.5]);
});

test("similar lists give earlier positions a larger share, and skip series outside the catalog", () => {
  const catalog = indexCatalog([
    series("FIRST", { categories: ["Sports"], rating: 4.5, ratingCount: 900 }),
    series("SECOND", { categories: ["Music"], rating: null }),
  ]);
  const similar = new Map([["SEED", ["FIRST", "REMOVED", "SECOND"]]]);
  const { candidates, seedTags } = candidatesFromSimilar(similar, catalog);

  expect(seedTags.size).toBe(0);
  expect(candidates).toStrictEqual([
    {
      crId: "FIRST",
      tags: new Map([["Sports", 1]]),
      quality: 0.9,
      popularity: 900,
      crowd: [{ seedId: "SEED", share: 2 / 3 }],
    },
    {
      crId: "SECOND",
      tags: new Map([["Music", 1]]),
      quality: 0.5,
      popularity: 100,
      crowd: [{ seedId: "SEED", share: 1 / 3 }],
    },
  ]);
});

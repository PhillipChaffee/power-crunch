import { expect, test } from "vitest";
import { indexCatalog } from "../src/catalog";
import {
  countByStatus,
  deriveSeen,
  focusOn,
  pickSeeds,
  weightOfOthers,
} from "../src/seen";
import {
  DAY,
  NOW,
  episodes,
  listed,
  seenSeries,
  series,
} from "./support/builders";

const STATUS_CATALOG = indexCatalog([
  series("DONE"),
  series("FAVE"),
  series("LISTDONE", { episodeCount: 24 }),
  series("QUIT", { episodeCount: 24 }),
  series("QUITFAVE", { episodeCount: 24 }),
  series("FRESH", { episodeCount: 24 }),
  series("HALF"),
  series("LATER"),
  series("UNCOUNTED", { episodeCount: 0 }),
]);
const STATUS_HISTORY = [
  ...episodes("DONE", 10, 300),
  ...episodes("FAVE", 12, 300),
  ...episodes("LISTDONE", 3, 300),
  ...episodes("QUIT", 2, 200),
  ...episodes("QUITFAVE", 2, 200),
  ...episodes("FRESH", 2, 10),
  ...episodes("HALF", 6, 400),
  ...episodes("GONE", 40, 400),
  ...episodes("UNCOUNTED", 1, 400),
];
const STATUS_WATCHLIST = [
  listed("FAVE", { favorite: true }),
  listed("LISTDONE", { fullyWatched: true }),
  listed("QUITFAVE", { favorite: true }),
  listed("LATER", { neverWatched: true }),
];

test("status and weight come from history, watchlist, and catalog episode counts", () => {
  const seen = deriveSeen({
    catalog: STATUS_CATALOG,
    now: NOW,
    history: STATUS_HISTORY,
    watchlist: STATUS_WATCHLIST,
  });

  expect(seen.map((s) => [s.id, s.status, s.weight])).toStrictEqual([
    ["DONE", "completed", 1],
    ["FAVE", "completed", 1.5],
    ["LISTDONE", "completed", 1],
    ["QUIT", "dropped", -0.5],
    ["QUITFAVE", "dropped", -0.5],
    ["FRESH", "watching", 0.5],
    ["HALF", "watching", 0.5],
    ["GONE", "watching", 0.5],
    ["UNCOUNTED", "watching", 0.5],
    ["LATER", "planned", 0.25],
  ]);
  expect(countByStatus(seen)).toStrictEqual({
    completed: 3,
    watching: 4,
    planned: 1,
    dropped: 2,
  });
});

test("a series keeps its list title when the catalog does not have it", () => {
  const seen = deriveSeen({
    catalog: indexCatalog([series("KNOWN", { title: "Catalog Title" })]),
    now: NOW,
    history: [],
    watchlist: [listed("KNOWN"), listed("GONE")],
  });
  expect(seen.map((s) => [s.title, s.lastPlayed])).toStrictEqual([
    ["Catalog Title", null],
    ["Title GONE", null],
  ]);
});

test("a play with no readable date leaves the series without a last play", () => {
  const undated = episodes("A", 2, 0).map((row) => ({ ...row, datePlayed: 0 }));
  const [seen] = deriveSeen({
    history: undated,
    watchlist: [],
    catalog: indexCatalog([series("A")]),
    now: NOW,
  });
  expect(seen?.lastPlayed).toBeNull();
  expect(seen?.status).toBe("watching");
});

test("an episode played twice counts once", () => {
  const catalog = indexCatalog([series("A", { episodeCount: 10 })]);
  const twice = [...episodes("A", 3, 5), ...episodes("A", 3, 2)];
  const [seen] = deriveSeen({
    history: twice,
    watchlist: [],
    catalog,
    now: NOW,
  });
  expect(seen?.episodesWatched).toBe(3);
  expect(seen?.lastPlayed).toBe(NOW - 2 * DAY);
});

test("seeds are positively weighted series ordered by weight, then by recency", () => {
  const seen = [
    seenSeries("OLD", { lastPlayed: NOW - 50 * DAY }),
    seenSeries("DROPPED", { status: "dropped", weight: -0.5 }),
    seenSeries("PLANNED", {
      status: "planned",
      weight: 0.25,
      lastPlayed: null,
    }),
    seenSeries("NEW", { lastPlayed: NOW - DAY }),
    seenSeries("FAVE", { weight: 1.5, lastPlayed: NOW - 90 * DAY }),
    seenSeries("NEVER", { lastPlayed: null }),
  ];
  expect(pickSeeds(seen, 10).map((s) => s.id)).toStrictEqual([
    "FAVE",
    "NEW",
    "OLD",
    "NEVER",
    "PLANNED",
  ]);
  expect(pickSeeds(seen, 2).map((s) => s.id)).toStrictEqual(["FAVE", "NEW"]);
});

const LISTS = [
  seenSeries("DONE"),
  seenSeries("FAVE", { weight: 1.5, favorite: true }),
  seenSeries("HALF", { status: "watching", weight: 0.5 }),
  seenSeries("LATER", { status: "planned", weight: 0.25 }),
  seenSeries("QUIT", { status: "dropped", weight: -0.5 }),
];
const weights = (seen: typeof LISTS): [string, number][] =>
  seen.map((s) => [s.id, s.weight]);

test("the selected series weighs twice the positive weights of all other series, and they keep their weights", () => {
  expect(weights(focusOn(LISTS, "HALF"))).toStrictEqual([
    ["DONE", 1],
    ["FAVE", 1.5],
    ["HALF", 5.5],
    ["LATER", 0.25],
    ["QUIT", -0.5],
  ]);
  expect(weightOfOthers(LISTS, "HALF")).toBe(2.75);
});

test.each([
  ["a favorite", "FAVE", 3.5],
  ["a planned series", "LATER", 6],
  ["a dropped series", "QUIT", 6.5],
])(
  "the new weight replaces the normal weight of %s, so it becomes the first seed",
  (_, id, weight) => {
    const focused = focusOn(LISTS, id);
    expect(focused.find((s) => s.id === id)?.weight).toBe(weight);
    expect(pickSeeds(focused, 1).map((s) => s.id)).toStrictEqual([id]);
    expect(countByStatus(focused)).toStrictEqual(countByStatus(LISTS));
  },
);

test("the selected series holds two thirds of the positive weight on a list of any size", () => {
  for (const size of [2, 10, 28, 150]) {
    const seen = Array.from({ length: size }, (_, i) =>
      seenSeries(`S${String(i)}`, { weight: i % 2 ? 1 : 0.25 }),
    );
    const focused = focusOn(seen, "S0");
    const total = focused.reduce((all, s) => all + s.weight, 0);
    expect((focused[0]?.weight ?? 0) / total).toBeCloseTo(2 / 3, 10);
  }
});

test("a series with no other positive weight next to it gets a weight of 1", () => {
  const alone = [
    seenSeries("ONLY", { status: "planned", weight: 0.25 }),
    seenSeries("QUIT", { status: "dropped", weight: -0.5 }),
  ];
  expect(weights(focusOn(alone, "ONLY"))).toStrictEqual([
    ["ONLY", 1],
    ["QUIT", -0.5],
  ]);
  expect(weights(focusOn(alone, "QUIT"))).toStrictEqual([
    ["ONLY", 0.25],
    ["QUIT", 0.5],
  ]);
  expect(weightOfOthers(alone, "ONLY")).toBe(0);
});

test("focusing returns a new list and leaves the given list as it was", () => {
  const before = weights(LISTS);
  const focused = focusOn(LISTS, "DONE");
  expect(focused).not.toBe(LISTS);
  expect(weights(LISTS)).toStrictEqual(before);

  const missing = focusOn(LISTS, "NOT-LISTED");
  expect(missing).not.toBe(LISTS);
  expect(missing).toStrictEqual(LISTS);
});

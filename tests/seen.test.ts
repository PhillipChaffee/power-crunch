import { expect, test } from "vitest";
import { indexCatalog } from "../src/catalog";
import { countByStatus, deriveSeen, pickSeeds } from "../src/seen";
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

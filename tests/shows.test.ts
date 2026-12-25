import { expect, test } from "vitest";
import { indexCatalog } from "../src/catalog";
import { listShows, standingOf } from "../src/shows";
import { seenSeries, series } from "./support/builders";
import { show } from "./support/overlay";

const CATALOG = indexCatalog([
  series("DONE", { poster: "/poster/1.svg", categories: ["Action", "Shonen"] }),
  series("QUIT"),
]);
const SEEN = [
  seenSeries("DONE", { favorite: true, weight: 1.5 }),
  seenSeries("QUIT", { status: "dropped", weight: -0.5 }),
  seenSeries("GONE", { status: "watching", weight: 0.5 }),
  seenSeries("NAMELESS", { title: undefined }),
];

test("each named series of the lists is a show, with the poster and the categories of the catalog", () => {
  expect(listShows(SEEN, CATALOG)).toStrictEqual([
    {
      id: "DONE",
      title: "Title DONE",
      status: "completed",
      favorite: true,
      poster: "/poster/1.svg",
      categories: ["Action", "Shonen"],
    },
    {
      id: "QUIT",
      title: "Title QUIT",
      status: "dropped",
      favorite: false,
      poster: null,
      categories: [],
    },
    {
      id: "GONE",
      title: "Title GONE",
      status: "watching",
      favorite: false,
      poster: null,
      categories: [],
    },
  ]);
});

test("the selected show is found on the lists as they are now, with the count of all other series", () => {
  const shows = listShows(SEEN, CATALOG);
  const quit = shows.find(({ id }) => id === "QUIT");
  // The show was picked while the lists called it a series that is being watched.
  const picked = show("QUIT", "Title QUIT", { status: "watching" });
  expect(standingOf(SEEN, shows, picked)).toStrictEqual({
    show: quit,
    others: 3,
    alone: false,
  });
  expect(quit?.status).toBe("dropped");
  expect(standingOf(SEEN, shows, null)).toBeNull();
  expect(standingOf(SEEN, shows, show("ELSEWHERE", "Elsewhere"))).toBeNull();
});

test("a show stands alone when no other series has a positive weight", () => {
  const seen = [
    seenSeries("DONE"),
    seenSeries("QUIT", { status: "dropped", weight: -0.5 }),
  ];
  const shows = listShows(seen, CATALOG);
  expect(standingOf(seen, shows, shows[0] ?? null)).toMatchObject({
    others: 1,
    alone: true,
  });
  expect(standingOf(seen, shows, shows[1] ?? null)).toMatchObject({
    others: 1,
    alone: false,
  });
});

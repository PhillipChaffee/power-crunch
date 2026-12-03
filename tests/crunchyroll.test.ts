import { expect, test } from "vitest";
import {
  queriesTo,
  repeat,
  setupCrunchyroll as setup,
} from "./support/clients";
import { loadFixtures } from "./support/fixtures";

const DAY = 86_400_000;
const IRON_TIDE_ID = "GFAKE00XQ";
const HISTORY_PATH = "/watch-history";
const BROWSE_PATH = "/browse";

test("watchlist, history, catalog, and similar lists arrive in the trimmed shapes", async () => {
  const { client, fixtures } = setup();
  await client.login();

  const watchlist = await client.watchlist();
  expect(watchlist[0]).toStrictEqual({
    seriesId: IRON_TIDE_ID,
    title: "Iron Tide",
    favorite: true,
    neverWatched: false,
    fullyWatched: true,
  });
  expect(watchlist).toHaveLength(4);

  const history = await client.history();
  expect(history).toHaveLength(fixtures.history.length);
  expect(Object.keys(history[0] ?? {})).toStrictEqual([
    "seriesId",
    "seriesTitle",
    "episodeId",
    "datePlayed",
  ]);
  expect(history[0]?.datePlayed).toBe(
    Date.parse(fixtures.history[0]?.date_played ?? ""),
  );

  const catalog = await client.catalog();
  expect(catalog).toHaveLength(48);
  expect(catalog[0]).toStrictEqual({
    id: IRON_TIDE_ID,
    title: "Iron Tide",
    slug: "iron-tide",
    description:
      "Iron Tide is a made-up action, adventure, shonen series for the Power Crunch test harness.",
    categories: ["Action", "Adventure", "Shonen"],
    year: 2008,
    episodeCount: 24,
    rating: 4,
    ratingCount: 800,
    poster: "/poster/0.svg",
  });

  const similar = await client.similar(IRON_TIDE_ID);
  expect(similar.slice(0, 2)).toStrictEqual(["GFAKE01XQ", "GFAKE02XQ"]);
});

test("a watchlist entry whose panel is the series itself is also understood", async () => {
  const fixtures = loadFixtures();
  fixtures.watchlist = [
    {
      panel: { id: "GSERIES", type: "series", title: "Whole Series" },
      is_favorite: true,
      never_watched: true,
    },
    { panel: { id: "GMOVIE", type: "movie_listing", title: "A Movie" } },
    {},
  ];
  const { client } = setup({ fixtures });
  await client.login();
  expect(await client.watchlist()).toStrictEqual([
    {
      seriesId: "GSERIES",
      title: "Whole Series",
      favorite: true,
      neverWatched: true,
      fullyWatched: false,
    },
  ]);
});

test("long lists are read page by page, spaced 300 ms apart, with progress", async () => {
  const fixtures = loadFixtures();
  fixtures.catalog = repeat(fixtures.catalog, 230, "G");
  fixtures.history = repeat(fixtures.history, 250, "E");
  const { client, requests, waits, steps } = setup({ fixtures });
  await client.login();

  expect(await client.catalog()).toHaveLength(230);
  expect(await client.history()).toHaveLength(250);

  const browses = queriesTo(requests, BROWSE_PATH);
  expect(browses.map((q) => [q["start"], q["n"]])).toStrictEqual([
    ["0", "100"],
    ["100", "100"],
    ["200", "100"],
  ]);
  expect(
    browses.every((q) => q["type"] === "series" && q["ratings"] === "true"),
  ).toBe(true);
  expect(
    queriesTo(requests, HISTORY_PATH).map((q) => [q["page"], q["page_size"]]),
  ).toStrictEqual([
    ["1", "100"],
    ["2", "100"],
    ["3", "100"],
  ]);
  expect(waits).toStrictEqual(Array(6).fill(300));
  const step = "Reading the Crunchyroll catalog";
  expect(steps.slice(0, 3)).toStrictEqual([
    [step, null],
    [step, 2],
    [step, 1],
  ]);
});

test("watch history stops after 20 pages", async () => {
  const fixtures = loadFixtures();
  fixtures.history = repeat(fixtures.history, 2500, "E");
  const { client, requests } = setup({ fixtures });
  await client.login();
  expect(await client.history()).toHaveLength(2000);
  expect(queriesTo(requests, HISTORY_PATH)).toHaveLength(20);
});

test("the catalog is read in full once, then only newly added series are fetched", async () => {
  const fixtures = loadFixtures();
  fixtures.catalog = repeat(fixtures.catalog, 230, "G");
  const { client, requests, clock } = setup({ fixtures });
  const browses = (): (string | undefined)[] =>
    queriesTo(requests, BROWSE_PATH).map((q) => q["sort_by"]);
  const fullRead = ["alphabetical", "alphabetical", "alphabetical"];
  await client.login();
  await client.catalog();
  expect(browses()).toStrictEqual(fullRead);

  // No request within a day of the last look.
  clock.now = 0.5 * DAY;
  expect(await client.catalog()).toHaveLength(230);
  expect(browses()).toHaveLength(3);

  clock.now = 2 * DAY;
  const added = { ...fixtures.catalog[0], id: "GNEW", title: "Brand New Show" };
  fixtures.catalog.push(added);
  const updated = await client.catalog();
  // One page, because it already reaches a known series.
  expect(browses().slice(3)).toStrictEqual(["newly_added"]);
  expect(updated).toHaveLength(231);
  expect(updated.map((entry) => entry.title)).toContain("Brand New Show");

  clock.now = 2.5 * DAY;
  expect(await client.catalog()).toHaveLength(231);
  expect(browses()).toHaveLength(4);

  // A full read every 30 days.
  clock.now = 31 * DAY;
  await client.catalog();
  expect(browses().slice(4)).toStrictEqual(fullRead);
});

test("similar lists are cached for each series", async () => {
  const { client, requests } = setup();
  await client.login();
  const first = await client.similar(IRON_TIDE_ID);
  expect(await client.similar(IRON_TIDE_ID)).toStrictEqual(first);
  expect(requests.filter((r) => r.path.includes("/similar_to/"))).toHaveLength(
    1,
  );
});

test("watch history is cached and a later run reads only the new plays", async () => {
  const fixtures = loadFixtures();
  const template = fixtures.history[0] ?? { id: "", date_played: "" };
  const play = (i: number, at = 1e12 + i * 60000): typeof template => ({
    ...structuredClone(template),
    id: `E${String(i)}`,
    date_played: new Date(at).toISOString(),
  });
  fixtures.history = Array.from({ length: 250 }, (_, i) => play(249 - i));
  const { client, requests, clock } = setup({ fixtures });
  const pages = (): (string | undefined)[] =>
    queriesTo(requests, HISTORY_PATH).map((q) => q["page"]);
  await client.login();
  expect(await client.history()).toHaveLength(250);
  expect(pages()).toStrictEqual(["1", "2", "3"]);

  fixtures.history = [
    play(250),
    play(7, 2e12),
    ...fixtures.history.filter((row) => row.id !== "E7"),
  ];
  const later = await client.history();
  // One page, because it already reaches a known play.
  expect(pages().slice(3)).toStrictEqual(["1"]);
  // A rewatch replaces the older play of the same episode.
  expect(later).toHaveLength(251);
  expect(later.find((row) => row.episodeId === "E7")?.datePlayed).toBe(2e12);

  // A full read every 30 days.
  clock.now = 31 * DAY;
  await client.history();
  expect(pages().slice(4)).toStrictEqual(["1", "2", "3"]);
});

test("a history page that Crunchyroll refuses ends the read and keeps the earlier pages", async () => {
  const fixtures = loadFixtures();
  fixtures.history = repeat(fixtures.history, 450, "E");
  const { client } = setup({ fixtures, backendOptions: { history: "capped" } });
  await client.login();
  expect(await client.history()).toHaveLength(200);
});

test("a refused first history page is an error", async () => {
  const { client } = setup({ backendOptions: { history: "down" } });
  await client.login();
  await expect(client.history()).rejects.toThrow(
    /answered 400.*content\.get_watch_history\.invalid/,
  );
});

test("a catalog panel with missing fields gets defaults", async () => {
  const narrow = [{ width: 60, source: "/small.svg" }];
  const fixtures = loadFixtures();
  fixtures.catalog = [
    { id: "GBARE", type: "series", title: "Bare Show" },
    {
      id: "GNARROW",
      type: "series",
      title: "Narrow Poster",
      images: { poster_tall: [narrow] },
      rating: { average: "0.0" },
    },
    { id: "GMOVIE", type: "movie_listing", title: "A Movie" },
  ];
  const { client } = setup({ fixtures });
  await client.login();

  expect(await client.catalog()).toStrictEqual([
    {
      id: "GBARE",
      title: "Bare Show",
      slug: "",
      description: "",
      categories: [],
      year: null,
      episodeCount: 0,
      rating: null,
      ratingCount: 0,
      poster: null,
    },
    expect.objectContaining({ id: "GNARROW", poster: "/small.svg" }),
  ]);
});

test("a play with no series or no readable date is handled", async () => {
  const fixtures = loadFixtures();
  const [play] = fixtures.history;
  fixtures.history = [
    { ...play, id: "E-UNDATED", date_played: "never" },
    { id: "E-NOT-A-SERIES", date_played: "2025-01-01T00:00:00Z" },
  ];
  const { client } = setup({ fixtures });
  await client.login();
  expect(await client.history()).toStrictEqual([
    expect.objectContaining({ episodeId: "E-UNDATED", datePlayed: 0 }),
  ]);
});

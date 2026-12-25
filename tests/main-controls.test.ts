import { expect, test, vi } from "vitest";
import { start } from "../src/main";
import { isSearch, variablesOf } from "./support/clients";
import { FAKE } from "./support/fake-backend";
import { loadFixtures } from "./support/fixtures";
import {
  LABELS,
  PREFS,
  cacheKeys,
  lines,
  scene,
  toAnilist,
  withWideWatchlist,
} from "./support/scene";

const TOKEN_PATH = "/auth/v1/token";
const HISTORY_PATH = "/watch-history";

test("a second click on the bookmark closes the dashboard and stops the run", async () => {
  const { page, view, requests } = scene();
  start(page);
  await vi.waitFor(() => {
    expect(requests.length).toBeGreaterThan(0);
  });
  start(page);
  expect(view.isOpen()).toBe(false);

  const sent = requests.length;
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(requests.length).toBeLessThanOrEqual(sent + 1);
  expect(lines(requests)).not.toContain("GET /content/v2/discover/browse");
});

test("a later open shows the last result before any answer arrives", async () => {
  const { page, view, run, settled, requests } = scene();
  await run();
  const titles = view.cardTitles();
  start(page);
  expect(view.isOpen()).toBe(false);

  const sent = requests.length;
  start(page);
  expect(view.cardTitles()).toStrictEqual(titles);
  expect(lines(requests.slice(sent))).toStrictEqual([`POST ${TOKEN_PATH}`]);
  await settled();
  expect(lines(requests.slice(sent))).toStrictEqual([
    `POST ${TOKEN_PATH}`,
    `GET /content/v2/discover/${FAKE.accountId}/watchlist`,
    `GET /content/v2/${FAKE.accountId}${HISTORY_PATH}`,
  ]);
  expect(view.cardTitles()).toStrictEqual(titles);
});

test("Refresh data clears the cache and reads everything again", async () => {
  const { page, view, run, settled, requests } = scene();
  page.localStorage.setItem("someoneElse", "keep");
  await run();
  const browsed = (): number =>
    requests.filter((r) => r.path.endsWith("/browse")).length;
  expect(browsed()).toBe(1);

  view.all("button")[0]?.click();
  expect(cacheKeys(page)).toStrictEqual([]);
  expect(view.cardTitles()).toStrictEqual([]);
  await settled();

  expect(browsed()).toBe(2);
  expect(lines(requests).filter((l) => l.endsWith(TOKEN_PATH))).toHaveLength(2);
  expect(page.document.body.children).toHaveLength(1);
  expect(page.localStorage.getItem("someoneElse")).toBe("keep");
});

test("the history checkbox is remembered and restarts the run", async () => {
  const { page, view, run, settled } = scene();
  await run();
  view.checkbox(LABELS.useHistory).click();
  expect(page.localStorage.getItem(PREFS.useHistory)).toBe("yes");
  await settled();
  expect(view.checkbox(LABELS.useHistory).checked).toBe(true);
  expect(view.text(".summary")).toContain("Dropped 1");

  view.checkbox(LABELS.useHistory).click();
  expect(page.localStorage.getItem(PREFS.useHistory)).toBe("no");
  await settled();
  expect(view.text(".summary")).not.toContain("Dropped");
});

test("each source checkbox is remembered and restarts the run with the sources that are on", async () => {
  const { page, view, run, settled, requests } = scene();
  const sentTo = (from: number): { anilist: number; similar: number } => ({
    anilist: toAnilist(requests.slice(from)).length,
    similar: requests.slice(from).filter((r) => r.path.includes("/similar_to/"))
      .length,
  });
  await run();
  expect(view.checkbox(LABELS.anilist).checked).toBe(true);
  expect(view.checkbox(LABELS.crunchyroll).checked).toBe(true);

  view.checkbox(LABELS.crunchyroll).click();
  expect(page.localStorage.getItem(PREFS.crunchyroll)).toBe("no");
  expect(view.cardTitles()).toStrictEqual([]);
  await settled();
  expect(view.checkbox(LABELS.crunchyroll).checked).toBe(false);
  expect(view.cardTitles().length).toBeGreaterThan(0);

  const beforeNone = requests.length;
  view.checkbox(LABELS.anilist).click();
  expect(page.localStorage.getItem(PREFS.anilist)).toBe("no");
  await settled();
  expect(view.text(".notice")).toMatch(
    /^Turn on AniList, Crunchyroll, or both/,
  );
  expect(view.cardTitles()).toStrictEqual([]);
  expect(requests).toHaveLength(beforeNone);

  // The AniList answers are cached, so only the similar lists tell the two sources apart.
  cacheKeys(page).forEach((key) => {
    page.localStorage.removeItem(key);
  });
  const beforeCrunchyroll = requests.length;
  view.checkbox(LABELS.crunchyroll).click();
  expect(page.localStorage.getItem(PREFS.crunchyroll)).toBe("yes");
  await settled();
  expect(view.cardTitles().length).toBeGreaterThan(0);
  expect(sentTo(beforeCrunchyroll).anilist).toBe(0);
  expect(sentTo(beforeCrunchyroll).similar).toBeGreaterThan(0);
});

test("each combination of the settings keeps its own last result", async () => {
  const { page, view, run, settled } = scene();
  await run();
  const both = view.cardTitles();
  view.checkbox(LABELS.anilist).click();
  await settled();
  const crunchyrollOnly = view.cardTitles();
  expect(crunchyrollOnly).not.toStrictEqual(both);

  view.checkbox(LABELS.anilist).click();
  expect(view.cardTitles()).toStrictEqual(both);
  await settled();
  view.checkbox(LABELS.anilist).click();
  expect(view.cardTitles()).toStrictEqual(crunchyrollOnly);
  expect(cacheKeys(page).filter((k) => k.includes("lastResult"))).toStrictEqual(
    [
      "powerCrunch:4:lastResult:watchlist:anilist+crunchyroll",
      "powerCrunch:4:lastResult:watchlist:crunchyroll",
    ],
  );
});

test("more than 25 seeds are looked up in rounds, and the list is shown after each round", async () => {
  const fixtures = withWideWatchlist(loadFixtures());
  const shownAfterRound: number[] = [];
  const { view, run, requests } = scene({
    fixtures,
    wrapFetch: (fetch) => (url, init) => {
      const cards = view.isOpen() ? view.cardTitles().length : 0;
      if (url.includes("anilist")) shownAfterRound.push(cards);
      return fetch(url, init);
    },
  });
  await run();

  const searched = toAnilist(requests)
    .filter(isSearch)
    .map((r) => Object.keys(variablesOf(r)).length);
  // A round of 25 seeds is three searches, and the 15 seeds that are left are two.
  expect(searched).toStrictEqual([10, 10, 5, 10, 5]);
  expect(shownAfterRound[0]).toBe(0);
  expect(shownAfterRound.at(-1)).toBeGreaterThan(0);
  // Crunchyroll is asked about the first 30 seeds only.
  expect(requests.filter((r) => r.path.includes("/similar_to/"))).toHaveLength(
    30,
  );
  expect(view.text(".status")).toBeNull();
});

test.each([
  ["is off", { off: ["anilist" as const] }, 0],
  ["cannot be reached", { backendOptions: { anilist: "down" as const } }, 1],
])(
  "with more than 25 seeds, an AniList that %s is not asked in later rounds",
  async (_, scenario, asked) => {
    const fixtures = withWideWatchlist(loadFixtures());
    const { run, requests } = scene({ fixtures, ...scenario });
    await run();
    expect(toAnilist(requests)).toHaveLength(asked);
  },
);

test("when AniList fails in a later round, the picks of the earlier rounds stay", async () => {
  const fixtures = withWideWatchlist(loadFixtures());
  let calls = 0;
  const { view, run } = scene({
    fixtures,
    wrapFetch: (fetch) => (url, init) => {
      if (!url.includes("anilist")) return fetch(url, init);
      calls += 1;
      // The first round is three searches and one detail request.
      return calls > 4
        ? Promise.reject(new TypeError("Failed to fetch"))
        : fetch(url, init);
    },
  });
  await run();
  expect(view.text(".status")).toBeNull();
  expect(view.cardTitles().length).toBeGreaterThan(0);
  expect(view.text(".notice")).toBeNull();
});

test.each([
  ["the watch history", HISTORY_PATH],
  ["AniList", "anilist.co"],
])("closing while %s loads stops the run without a notice", async (_, mark) => {
  const fixtures = loadFixtures();
  fixtures.history = Array.from({ length: 250 }, (_unused, i) => ({
    ...(fixtures.history[0] ?? { id: "", date_played: "" }),
    id: `E${String(i)}`,
  }));
  const { page, view, requests } = scene({
    fixtures,
    wrapFetch: (fetch) => (url, init) => {
      if (url.includes(mark) && view.isOpen()) view.all("button")[1]?.click();
      return fetch(url, init);
    },
  });
  start(page);
  await vi.waitFor(() => {
    expect(view.isOpen()).toBe(false);
  });
  const sent = requests.length;
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(requests).toHaveLength(sent);
  expect(
    requests.filter((r) => r.path.includes(mark) || r.host.includes(mark)),
  ).toHaveLength(1);
  expect(page.document.body.children).toHaveLength(0);
});

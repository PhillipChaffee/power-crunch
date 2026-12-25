import { expect, test } from "vitest";
import { start } from "../src/main";
import { loadFixtures } from "./support/fixtures";
import {
  LABELS,
  cacheKeys,
  lines,
  scene,
  toAnilist,
  withWideWatchlist,
} from "./support/scene";

const ALL = "All my shows";
const TEA = "Tea Break Committee";
const TEA_BANNER = [`More like ${TEA}`, "Completed · Comedy, Slice of Life"];
const OTHER_EIGHT = "It counts twice as much as your other 8 shows together.";
const RESTART_READS = [
  "POST /auth/v1/token",
  "GET /content/v2/discover/acct-0000-fake/watchlist",
  "GET /content/v2/acct-0000-fake/watch-history",
];
type Scene = ReturnType<typeof scene>;

/**
 * Opens the dashboard with the watch history on, and waits for the picks of all shows.
 * @param scenario - Changes to the default scene.
 * @returns The scene, with `choose`, which selects a show in the picker by a part of its title and waits for the new picks.
 */
async function opened(scenario: Parameters<typeof scene>[0] = {}) {
  const s = scene({ useHistory: true, ...scenario });
  await s.run();
  const choose = async (text: string): Promise<void> => {
    s.view.search(text);
    s.view.key("Enter");
    await s.settled();
  };
  return { ...s, choose };
}
// Counts the cards among the first five whose reason line starts with one seen series.
const ledAtTop = (view: Scene["view"], title: string): number =>
  view
    .all(".card")
    .slice(0, 5)
    .filter((card) =>
      card
        .querySelector(".reason")
        ?.textContent.startsWith(`Because you watched ${title}`),
    ).length;
const lastResults = (page: Scene["page"]): string[] =>
  cacheKeys(page).filter((key) => key.includes("lastResult"));

test("a show picked in the list is shown at once, and the new picks lean toward it", async () => {
  const { page, view, settled, requests } = await opened();
  const forAll = view.cardTitles();
  expect(ledAtTop(view, TEA)).toBe(1);
  expect(view.picker().disabled).toBe(false);
  const stored = lastResults(page);
  const sent = requests.length;

  view.search("tea");
  view.key("Enter");
  expect(view.banner()).toStrictEqual(TEA_BANNER);
  expect([view.picker().value, view.picker().disabled]).toStrictEqual([
    TEA,
    true,
  ]);
  expect(view.cardTitles()).toStrictEqual([]);
  await settled();

  expect(view.banner()).toStrictEqual([...TEA_BANNER, OTHER_EIGHT]);
  expect(view.text(".summary")).toBeNull();
  expect(view.picker().disabled).toBe(false);
  expect(view.cardTitles().slice(0, 2)).toStrictEqual([
    "My Neighbor Plays Tuba",
    "After School Aquarium",
  ]);
  expect(ledAtTop(view, TEA)).toBeGreaterThanOrEqual(4);
  // Every other show keeps its say, and no show of the lists is a pick.
  expect(ledAtTop(view, "Iron Tide")).toBeGreaterThan(0);
  expect(view.cardTitles()).not.toContain(TEA);
  expect(new Set(view.cardTitles())).toStrictEqual(new Set(forAll));
  // The restart reads the lists again and takes everything else from the cache.
  expect(lines(requests.slice(sent))).toStrictEqual(RESTART_READS);
  expect(lastResults(page)).toStrictEqual(stored);
});

test("a name on a card selects its show, and Back to all shows returns to the picks for all shows", async () => {
  const { page, view, settled } = await opened();
  const forAll = view.cardTitles();
  const name = view.button("Lazy Sunday Bakery");
  expect(name.disabled).toBe(false);
  name.click();
  await settled();

  expect(view.banner()[0]).toBe("More like Lazy Sunday Bakery");
  expect(view.banner()[1]).toBe("Watching · Comedy, Slice of Life");
  expect(view.picker().value).toBe("Lazy Sunday Bakery");
  expect(view.cardTitles()).not.toStrictEqual(forAll);
  expect(view.button(TEA).disabled).toBe(false);

  view.button("Back to all shows").click();
  // The picks for all shows are the last result, so they show before any answer.
  expect(view.cardTitles()).toStrictEqual(forAll);
  expect(view.banner()).toStrictEqual([]);
  expect(view.picker().value).toBe(ALL);
  await settled();
  expect(view.cardTitles()).toStrictEqual(forAll);
  expect(view.text(".summary")).toMatch(/^Completed 4 · Watching 2/);
  expect(page.document.body.children).toHaveLength(1);
});

test("the selected show survives a source checkbox and Refresh data", async () => {
  const { view, settled, choose, requests } = await opened();
  await choose("tea");
  const focused = view.cardTitles();

  view.checkbox(LABELS.anilist).click();
  expect(view.banner()).toStrictEqual(TEA_BANNER);
  await settled();
  expect(view.banner()).toStrictEqual([...TEA_BANNER, OTHER_EIGHT]);
  expect(view.checkbox(LABELS.anilist).checked).toBe(false);
  expect(view.cardTitles()).not.toStrictEqual(focused);
  expect(ledAtTop(view, TEA)).toBeGreaterThanOrEqual(4);

  view.checkbox(LABELS.anilist).click();
  await settled();
  const browsed = requests.filter((r) => r.path.endsWith("/browse")).length;
  view.button("Refresh data").click();
  await settled();
  expect(requests.filter((r) => r.path.endsWith("/browse"))).toHaveLength(
    browsed + 1,
  );
  expect(view.banner()).toStrictEqual([...TEA_BANNER, OTHER_EIGHT]);
  expect(view.cardTitles()).toStrictEqual(focused);
});

test.each([
  [
    "Close",
    (s: Scene) => {
      s.view.button("Close").click();
    },
  ],
  [
    "a second click on the bookmark",
    (s: Scene) => {
      start(s.page);
    },
  ],
])("the selected show is gone after %s", async (_, close) => {
  const s = await opened();
  const forAll = s.view.cardTitles();
  await s.choose("tea");
  close(s);
  expect(s.view.isOpen()).toBe(false);
  expect(
    Array.from({ length: s.page.localStorage.length }, (_unused, i) =>
      s.page.localStorage.getItem(String(s.page.localStorage.key(i))),
    ).filter((value) => value?.includes(TEA_BANNER[0] ?? "")),
  ).toStrictEqual([]);

  await s.run();
  expect(s.view.banner()).toStrictEqual([]);
  expect(s.view.picker().value).toBe(ALL);
  expect(s.view.cardTitles()).toStrictEqual(forAll);
});

test("a dropped series can be selected, and it then becomes a seed", async () => {
  const { view, choose, requests } = await opened();
  const dropped = "Letters to Hoshino";
  expect(ledAtTop(view, dropped)).toBe(0);
  const sent = requests.length;
  await choose("hoshino");

  expect(view.banner()).toStrictEqual([
    `More like ${dropped}`,
    "Dropped · Romance, Drama, Shojo",
    OTHER_EIGHT,
  ]);
  expect(ledAtTop(view, dropped)).toBeGreaterThanOrEqual(4);
  expect(view.cardTitles()).not.toContain(dropped);
  // Both sources are now asked about the series.
  expect(toAnilist(requests.slice(sent)).length).toBeGreaterThan(0);
  expect(
    requests.slice(sent).filter((r) => r.path.includes("/similar_to/")),
  ).toHaveLength(1);
});

test("when a checkbox takes the selected show off the lists, all shows shape the picks from then on", async () => {
  const { view, settled, choose } = await opened();
  await choose("stormbreak");
  expect(view.banner()[0]).toBe("More like Stormbreak Academy");

  view.checkbox(LABELS.useHistory).click();
  expect(view.banner()[0]).toBe("More like Stormbreak Academy");
  await settled();
  expect(view.banner()).toStrictEqual([]);
  expect(view.picker().value).toBe(ALL);
  expect(view.text(".summary")).toMatch(/^Completed 1 · Watching 1/);
  const forWatchlist = view.cardTitles();
  expect(forWatchlist.length).toBeGreaterThan(0);

  view.checkbox(LABELS.useHistory).click();
  await settled();
  expect(view.banner()).toStrictEqual([]);
  expect(view.text(".summary")).toMatch(/^Completed 4 · Watching 2/);
});

test("with no source on, the picker is off, and a selected show waits for a source", async () => {
  const { page, view, settled, choose } = await opened();
  await choose("tea");
  view.checkbox(LABELS.anilist).click();
  await settled();
  view.checkbox(LABELS.crunchyroll).click();

  expect(view.text(".notice")).toMatch(/^Turn on AniList, Crunchyroll/);
  expect([view.picker().value, view.picker().disabled]).toStrictEqual([
    TEA,
    true,
  ]);
  expect(view.banner()).toStrictEqual(TEA_BANNER);

  view.checkbox(LABELS.crunchyroll).click();
  await settled();
  expect(view.banner()).toStrictEqual([...TEA_BANNER, OTHER_EIGHT]);
  expect(ledAtTop(view, TEA)).toBeGreaterThanOrEqual(4);

  const elsewhere = scene({ hostname: "example.com" });
  start(elsewhere.page);
  expect(elsewhere.view.picker().disabled).toBe(true);
  expect(page.document.body.children).toHaveLength(1);
});

test("picking the choice that is already current does not restart the run", async () => {
  const { view, choose, requests } = await opened();
  const sent = requests.length;
  view.picker().focus();
  view.key("Enter");
  expect(view.cardTitles().length).toBeGreaterThan(0);

  await choose("tea");
  const afterFocus = requests.length;
  expect(afterFocus).toBeGreaterThan(sent);
  view.search("tea");
  view.key("Enter");
  view.button(TEA).click();
  expect(view.cardTitles().length).toBeGreaterThan(0);
  expect(requests).toHaveLength(afterFocus);
});

test("a focused run keeps its weights through every AniList round", async () => {
  // What the dashboard shows each time that AniList is asked: nothing in the first round, the picks so far in each later round.
  const firstCards: (string | null | undefined)[] = [];
  const s = scene({
    fixtures: withWideWatchlist(loadFixtures()),
    wrapFetch: (fetch) => (url, init) => {
      if (url.includes("anilist")) firstCards.push(s.view.cardTitles()[0]);
      return fetch(url, init);
    },
  });
  const { page, view } = s;
  await s.run();
  expect(view.cardTitles()[0]).toBe("Zenith Brawlers");
  expect(view.cardTitles()[3]).toBe("Wolfpath");
  for (const key of cacheKeys(page).filter((k) => k.includes(":anilist:"))) {
    page.localStorage.removeItem(key);
  }
  firstCards.length = 0;
  view.search("net rush");
  view.key("Enter");
  await s.settled();

  expect(view.banner().at(-1)).toBe(
    "It counts twice as much as your other 39 shows together.",
  );
  const laterRounds = firstCards.filter((title) => title !== undefined);
  expect(laterRounds.length).toBeGreaterThan(0);
  expect(new Set(laterRounds)).toStrictEqual(new Set(["Wolfpath"]));
  expect(view.cardTitles()[0]).toBe("Wolfpath");
});

test("a selected show that AniList cannot match still leans the picks when Crunchyroll is on", async () => {
  const fixtures = loadFixtures();
  fixtures.anilist.media = fixtures.anilist.media.filter(
    (media) => media.title.english !== TEA,
  );
  const { view, settled, choose } = await opened({ fixtures });
  expect(ledAtTop(view, TEA)).toBe(1);
  await choose("tea");
  expect(view.banner()).toStrictEqual([...TEA_BANNER, OTHER_EIGHT]);
  expect(ledAtTop(view, TEA)).toBeGreaterThanOrEqual(3);

  // With AniList alone, the show has no votes to give. The run still ends with picks.
  view.checkbox(LABELS.crunchyroll).click();
  await settled();
  expect(view.banner()).toStrictEqual([...TEA_BANNER, OTHER_EIGHT]);
  expect(ledAtTop(view, TEA)).toBe(0);
  expect(view.cardTitles().length).toBeGreaterThan(0);
  expect(view.text(".notice")).toBeNull();
});

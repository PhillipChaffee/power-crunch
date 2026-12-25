import { expect, test, vi } from "vitest";
import { start, type PageWindow } from "../src/main";
import { FAKE } from "./support/fake-backend";
import { loadFixtures } from "./support/fixtures";
import { LABELS, cacheKeys, lines, scene, toAnilist } from "./support/scene";

type Fetch = PageWindow["fetch"];

const TOKEN_PATH = "/auth/v1/token";
const HISTORY_PATH = "/watch-history";
const SIMILAR_PATH = "/similar_to/";
const SEEDS_WITH_HISTORY = 8;
const similarReads = (requests: { path: string }[]): number =>
  requests.filter((r) => r.path.includes(SIMILAR_PATH)).length;
// An aborted request rejects with the abort reason, which need not be an Error.
const failing =
  (pathEnd: string, reason: unknown) =>
  (fetch: Fetch): Fetch =>
  (url, init) =>
    url.split("?")[0]?.endsWith(pathEnd)
      ? new Promise<Response>(() => {
          AbortSignal.abort(reason).throwIfAborted();
        })
      : fetch(url, init);

test("on another site the dashboard explains itself and sends nothing", () => {
  const { page, view, requests } = scene({ hostname: "example.com" });
  start(page);

  expect(view.text(".notice")).toBe(
    "Power Crunch reads your Crunchyroll lists, so it only runs on crunchyroll.com. Open Crunchyroll",
  );
  expect(view.all(".notice a")[0]?.getAttribute("href")).toBe(
    "https://www.crunchyroll.com/",
  );
  expect(requests).toStrictEqual([]);
});

test("a run on Crunchyroll reads the lists, asks both sources, and shows ranked cards", async () => {
  const { page, view, run, requests } = scene({
    useHistory: true,
    cookies: ["theme=dark", "device_id=device-from-cookie"],
    clientId: FAKE.clientId,
  });
  await run();
  const seen = ["Iron Tide", "Tea Break Committee", "Moss and Ember"];

  expect(view.text(".status")).toBeNull();
  expect(view.text(".summary")).toMatch(
    /^Completed 4 · Watching 2 · Planned 2 · Dropped 1\. Your top tags: /,
  );
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(10);
  expect(view.cardTitles().filter((t) => seen.includes(t ?? ""))).toEqual([]);
  expect(view.text(".notice")).toBeNull();
  expect(lines(requests).filter((l) => !l.startsWith("GET "))).toStrictEqual([
    `POST ${TOKEN_PATH}`,
    ...toAnilist(requests).map(() => "POST /"),
  ]);
  expect(toAnilist(requests).length).toBeGreaterThan(0);
  expect(similarReads(requests)).toBe(SEEDS_WITH_HISTORY);
  // The two sources are read together: each starts before the other ends.
  const fromAnilist = requests.map((r) => r.host === FAKE.anilistHost);
  const fromSimilar = requests.map((r) => r.path.includes(SIMILAR_PATH));
  expect(fromAnilist.indexOf(true)).toBeLessThan(fromSimilar.lastIndexOf(true));
  expect(fromSimilar.indexOf(true)).toBeLessThan(fromAnilist.lastIndexOf(true));
  const token = requests[0];
  expect(token?.headers["Authorization"]).toBe(
    `Basic ${btoa(`${FAKE.clientId}:`)}`,
  );
  expect(new URLSearchParams(token?.body ?? "").get("device_id")).toBe(
    "device-from-cookie",
  );
  expect(cacheKeys(page)).toContain(
    "powerCrunch:4:lastResult:history:anilist+crunchyroll",
  );
});

test("without the history setting, watched series are hidden but do not shape the picks", async () => {
  const { page, view, run, requests } = scene();
  await run();

  expect(view.checkbox(LABELS.useHistory).checked).toBe(false);
  expect(lines(requests)).toContain(
    `GET /content/v2/${FAKE.accountId}${HISTORY_PATH}`,
  );
  expect(view.text(".summary")).not.toContain("Dropped");
  expect(view.cardTitles()).not.toContain("Stormbreak Academy");
  expect(view.all(".reason").map((r) => r.textContent)).not.toContain(
    expect.stringMatching(/Stormbreak Academy|Moss and Ember/),
  );
  expect(new URLSearchParams(requests[0]?.body ?? "").get("device_id")).toBe(
    "uuid-from-crypto",
  );
  expect(cacheKeys(page)).toContain(
    "powerCrunch:4:lastResult:watchlist:anilist+crunchyroll",
  );
});

test("a rejected session asks the user to log in", async () => {
  const { view, run, requests } = scene({
    backendOptions: { loggedIn: false },
  });
  await run();
  expect(view.text(".notice")).toMatch(/Log in to Crunchyroll/);
  expect(view.cardTitles()).toStrictEqual([]);
  expect(lines(requests)).toStrictEqual([`POST ${TOKEN_PATH}`]);
});

test("with only Crunchyroll on, nothing is sent to AniList", async () => {
  const { page, view, run, requests } = scene({
    useHistory: true,
    off: ["anilist"],
  });
  await run();

  expect(toAnilist(requests)).toStrictEqual([]);
  expect(similarReads(requests)).toBe(SEEDS_WITH_HISTORY);
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(10);
  expect(view.text(".status")).toBeNull();
  expect(view.checkbox(LABELS.anilist).checked).toBe(false);
  expect(cacheKeys(page)).toContain(
    "powerCrunch:4:lastResult:history:crunchyroll",
  );
});

test("with only AniList on, no similar list is read", async () => {
  const { page, view, run, requests } = scene({
    useHistory: true,
    off: ["crunchyroll"],
  });
  await run();

  expect(similarReads(requests)).toBe(0);
  expect(toAnilist(requests).length).toBeGreaterThan(0);
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(10);
  expect(view.checkbox(LABELS.crunchyroll).checked).toBe(false);
  expect(cacheKeys(page)).toContain("powerCrunch:4:lastResult:history:anilist");
});

test("with no source on, the dashboard asks for one and sends nothing", async () => {
  const { page, view, run, requests } = scene({
    off: ["anilist", "crunchyroll"],
  });
  await run();

  expect(view.text(".notice")).toBe(
    "Turn on AniList, Crunchyroll, or both to get recommendations.",
  );
  expect(view.cardTitles()).toStrictEqual([]);
  expect(requests).toStrictEqual([]);
  expect(cacheKeys(page)).toStrictEqual([]);
});

test("when AniList cannot be reached and Crunchyroll is on, the picks come from Crunchyroll and the dashboard says so", async () => {
  const { view, run, requests } = scene({
    useHistory: true,
    backendOptions: { anilist: "down" },
  });
  await run();

  expect(view.text(".status")).toBe(
    "This page could not reach AniList, so the picks come from Crunchyroll only.",
  );
  expect(view.text(".notice")).toBeNull();
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(10);
  // With one source left, quality is the star rating and not a rank among two sources.
  for (const card of view.all(".card")) {
    const stars = Number(card.querySelector(".rating-value")?.textContent);
    expect(card.querySelector<HTMLElement>(".score")?.title).toMatch(
      new RegExp(`quality ${String(Math.round(stars * 20))}$`),
    );
  }
  expect(toAnilist(requests)).toHaveLength(1);
  expect(similarReads(requests)).toBe(SEEDS_WITH_HISTORY);
});

test("when AniList cannot be reached and it is the only source, a notice replaces the picks", async () => {
  let down = false;
  const { page, view, run, settled } = scene({
    useHistory: true,
    off: ["crunchyroll"],
    wrapFetch: (fetch) => (url, init) =>
      down && url.includes("anilist")
        ? Promise.reject(new TypeError("Failed to fetch"))
        : fetch(url, init),
  });
  await run();
  expect(view.cardTitles().length).toBeGreaterThan(0);
  start(page);

  down = true;
  for (const key of cacheKeys(page).filter((k) => k.includes(":anilist:"))) {
    page.localStorage.removeItem(key);
  }
  start(page);
  // The last result shows first, so wait for the notice.
  await vi.waitFor(() => {
    expect(view.text(".notice")).not.toBeNull();
  });
  await settled();

  expect(view.text(".notice")).toBe(
    "This page could not reach AniList, so there are no recommendations. Turn on Crunchyroll to get recommendations without AniList.",
  );
  expect(view.cardTitles()).toStrictEqual([]);
  expect(view.text(".status")).toBeNull();
  expect(view.text(".summary")).toBe(
    "Completed 4 · Watching 2 · Planned 2 · Dropped 1",
  );
});

test("an unreadable history is reported, and the run continues without it", async () => {
  const { view, run } = scene({
    useHistory: true,
    backendOptions: { history: "down" },
  });
  await run();
  expect(view.text(".notice")).toMatch(
    /watched series are not hidden.*answered 400.*content\.get_watch_history\.invalid/,
  );
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(5);
});

test("an empty watchlist is explained", async () => {
  const fixtures = { ...loadFixtures(), watchlist: [] };
  const { view, run, requests } = scene({ fixtures });
  await run();
  expect(view.text(".notice")).toMatch(/^Your watchlist is empty/);
  expect(toAnilist(requests)).toStrictEqual([]);
});

test("lists that lead to no candidate are explained", async () => {
  const fixtures = { ...loadFixtures(), similar: {} };
  const { view, run } = scene({
    fixtures,
    backendOptions: { anilist: "down" },
  });
  await run();
  expect(view.text(".notice")).toBe(
    "No recommendations were found for your lists.",
  );
  expect(view.cardTitles()).toStrictEqual([]);
});

test("lists with only dropped series have nothing to ask AniList about", async () => {
  const fixtures = loadFixtures();
  fixtures.watchlist = [];
  fixtures.history = fixtures.history.filter((play) =>
    play.id.startsWith("GFAKE16XQ"),
  );
  const { view, run, requests } = scene({ fixtures, useHistory: true });
  await run();

  expect(view.text(".summary")).toBe("Dropped 1");
  expect(view.text(".notice")).toBe(
    "No recommendations were found for your lists.",
  );
  expect(toAnilist(requests)).toStrictEqual([]);
});

test("a failure stops the run with its reason, whatever was thrown", async () => {
  const withError = scene({
    wrapFetch: failing("/browse", new Error("socket hang up")),
  });
  await withError.run();
  expect(withError.view.text(".notice")).toBe(
    "Power Crunch stopped: socket hang up",
  );

  const withText = scene({ wrapFetch: failing("/browse", "offline") });
  await withText.run();
  expect(withText.view.text(".notice")).toBe("Power Crunch stopped: offline");
});

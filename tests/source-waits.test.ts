import { afterEach, expect, test, vi } from "vitest";
import { FAKE } from "./support/fake-backend";
import { cacheKeys, scene, startTimed, type Scenario } from "./support/scene";

type Wrap = NonNullable<Scenario["wrapFetch"]>;
type View = ReturnType<typeof scene>["view"];

const NOW = Date.UTC(2027, 0, 1);
const HALF_A_MINUTE = 30_000;
const WAITING = "Waiting 60 s for the AniList rate limit…";
const READING_SIMILAR =
  /^Reading similar series from Crunchyroll… \d requests? left$/;
const CRUNCHYROLL_ONLY =
  "This page could not reach AniList, so the picks come from Crunchyroll only.";
const SIMILAR = "/similar_to/";

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
const isAnilist = (url: string): boolean => url.includes(FAKE.anilistHost);
const progressLines = (view: View): string[] =>
  view.text(".progress")?.split("\n") ?? [];
const down = (): Promise<Response> =>
  Promise.reject(new TypeError("Failed to fetch"));

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Makes AniList answer its first request with a 429 that asks for a wait of one minute.
 * @param afterWait - Answers the requests that follow the wait. By default AniList works again.
 * @returns The wrapper for `wrapFetch`, and `limited`, which tells whether the wait has begun.
 */
function limitingAnilist(afterWait?: () => Promise<Response>): {
  wrap: Wrap;
  limited: () => boolean;
} {
  let asked = 0;
  const wrap: Wrap = (fetch) => (url, init) => {
    if (!isAnilist(url)) return fetch(url, init);
    asked += 1;
    if (asked > 1) return afterWait ? afterWait() : fetch(url, init);
    const headers = { "Retry-After": "60" };
    return Promise.resolve(new Response("{}", { status: 429, headers }));
  };
  return { wrap, limited: () => asked > 0 };
}

/**
 * Makes every similar list take one minute, so that AniList answers first.
 * @returns The wrapper for `wrapFetch`, and `asked`, which tells whether the first list was requested.
 */
function slowSimilar(): { wrap: Wrap; asked: () => boolean } {
  let asked = false;
  const wrap: Wrap = (fetch) => async (url, init) => {
    if (url.includes(SIMILAR)) {
      asked = true;
      await delay(2 * HALF_A_MINUTE);
    }
    return fetch(url, init);
  };
  return { wrap, asked: () => asked };
}

/**
 * Starts a run that uses the watch history, and stops the fake clock at a moment of the run.
 * @param scenario - The services of the run.
 * @param reached - Tells whether the run reached the moment.
 * @param later - The time to let pass after the moment, in milliseconds.
 * @returns The scene at that time.
 */
async function stoppedAt(
  scenario: Scenario,
  reached: () => boolean,
  later = HALF_A_MINUTE,
): Promise<ReturnType<typeof scene>> {
  const s = scene({ useHistory: true, ...scenario });
  startTimed(s.page, NOW);
  await vi.waitUntil(
    async () => {
      await vi.advanceTimersByTimeAsync(100);
      return reached();
    },
    { interval: 0 },
  );
  await vi.advanceTimersByTimeAsync(later);
  return s;
}

/**
 * Runs to the end with sources that answer at once.
 * @param off - The sources that are off.
 * @returns The card titles that the run ends with.
 */
async function titlesWith(off: Scenario["off"] = []): Promise<string[]> {
  const { page, view } = scene({ useHistory: true, off });
  startTimed(page, NOW);
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  return view.cardTitles().map(String);
}

test("each source reader has its own progress line, and the line goes away when its reader is done", async () => {
  const anilist = limitingAnilist();
  const { view } = await stoppedAt(
    { wrapFetch: anilist.wrap },
    anilist.limited,
    0,
  );
  expect
    .soft(progressLines(view))
    .toStrictEqual([WAITING, expect.stringMatching(READING_SIMILAR)]);

  await vi.advanceTimersByTimeAsync(HALF_A_MINUTE);
  expect.soft(progressLines(view)).toStrictEqual([WAITING]);

  await vi.runAllTimersAsync();
  expect(progressLines(view)).toStrictEqual([]);
  expect(view.cardTitles().length).toBeGreaterThan(0);
});

test("when AniList is done first, only the similar lists are in progress", async () => {
  const similar = slowSimilar();
  const { view } = await stoppedAt({ wrapFetch: similar.wrap }, similar.asked);
  expect(progressLines(view)).toStrictEqual([
    expect.stringMatching(READING_SIMILAR),
  ]);
});

test("the picks from Crunchyroll show while AniList waits for its rate limit, and the picks from both sources follow", async () => {
  const [crunchyrollOnly, both] = [
    await titlesWith(["anilist"]),
    await titlesWith(),
  ];
  expect(crunchyrollOnly).not.toStrictEqual(both);
  const anilist = limitingAnilist();
  const { view } = await stoppedAt(
    { wrapFetch: anilist.wrap },
    anilist.limited,
  );

  expect(view.cardTitles()).toStrictEqual(crunchyrollOnly);
  // AniList is late, not unreachable.
  expect(view.text(".status")).toBeNull();
  expect(view.text(".notice")).toBeNull();

  await vi.runAllTimersAsync();
  expect(view.cardTitles()).toStrictEqual(both);
  expect(view.text(".status")).toBeNull();
});

test("the picks from AniList show while the similar lists are read, and the picks from both sources follow", async () => {
  const [anilistOnly, both] = [
    await titlesWith(["crunchyroll"]),
    await titlesWith(),
  ];
  expect(anilistOnly).not.toStrictEqual(both);
  const similar = slowSimilar();
  const { view } = await stoppedAt({ wrapFetch: similar.wrap }, similar.asked);

  expect(view.cardTitles()).toStrictEqual(anilistOnly);
  expect(view.text(".notice")).toBeNull();

  await vi.runAllTimersAsync();
  expect(view.cardTitles()).toStrictEqual(both);
});

test("when AniList fails while the similar lists are read, the dashboard waits for Crunchyroll and then says where the picks come from", async () => {
  const crunchyrollOnly = await titlesWith(["anilist"]);
  const similar = slowSimilar();
  const { view } = await stoppedAt(
    { wrapFetch: similar.wrap, backendOptions: { anilist: "down" } },
    similar.asked,
  );

  expect(view.cardTitles()).toStrictEqual([]);
  expect(view.text(".status")).toBeNull();
  expect(view.text(".notice")).toBeNull();

  await vi.runAllTimersAsync();
  expect(view.cardTitles()).toStrictEqual(crunchyrollOnly);
  expect(view.text(".status")).toBe(CRUNCHYROLL_ONLY);
});

test("when AniList fails after the picks from Crunchyroll show, the picks stay and the dashboard says where they come from", async () => {
  const crunchyrollOnly = await titlesWith(["anilist"]);
  const anilist = limitingAnilist(down);
  const { view } = await stoppedAt(
    { wrapFetch: anilist.wrap },
    anilist.limited,
  );

  expect(view.cardTitles()).toStrictEqual(crunchyrollOnly);
  expect(view.text(".status")).toBeNull();

  await vi.runAllTimersAsync();
  expect(view.cardTitles()).toStrictEqual(crunchyrollOnly);
  expect(view.text(".status")).toBe(CRUNCHYROLL_ONLY);
  expect(view.text(".notice")).toBeNull();
});

test("an AniList answer that arrives after the run stopped shows no picks and stores none", async () => {
  const s = scene({
    useHistory: true,
    wrapFetch: (fetch) => async (url, init) => {
      if (url.includes(SIMILAR)) {
        await delay(2000);
        return new Response("{}", { status: 500 });
      }
      const response = await fetch(url, init);
      const { body: sent } = init;
      const isDetail = typeof sent === "string" && sent.includes('"ids"');
      if (!isAnilist(url) || !isDetail) return response;
      // The body of the last answer of the first AniList round is still being read when Crunchyroll fails.
      const body: unknown = await response.json();
      const json = async (): Promise<unknown> => {
        await delay(HALF_A_MINUTE);
        return body;
      };
      return Object.assign(response, { json });
    },
  });
  startTimed(s.page, NOW);
  await vi.runAllTimersAsync();

  expect(s.view.text(".notice")).toMatch(
    /^Power Crunch stopped: Crunchyroll answered 500 /,
  );
  expect(s.view.cardTitles()).toStrictEqual([]);
  expect(progressLines(s.view)).toStrictEqual([]);
  expect(
    cacheKeys(s.page).filter((key) => key.includes("lastResult")),
  ).toStrictEqual([]);
});

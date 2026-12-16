import { afterEach, expect, test, vi } from "vitest";
import { start, type PageWindow } from "../src/main";
import { setupCrunchyroll } from "./support/clients";
import { cacheKeys, scene, toAnilist } from "./support/scene";

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const startTimed = (page: PageWindow, now = 0): void => {
  vi.useFakeTimers({ now });
  page.setTimeout = (fn, ms) => setTimeout(fn, ms);
  start(page);
};

afterEach(() => {
  vi.useRealTimers();
});

test("history and catalog can start while the watchlist is pending, with paced GETs", async () => {
  const starts: number[] = [];
  const { page, requests, view } = scene({
    wrapFetch: (fetch) => async (url, init) => {
      if (init.method === "GET") starts.push(Date.now());
      const response = await fetch(url, init);
      if (url.includes("/watchlist")) await delay(1000);
      return response;
    },
  });
  startTimed(page);
  await vi.advanceTimersByTimeAsync(900);
  expect(starts).toStrictEqual([300, 600, 900]);
  expect(requests.slice(1).map((r) => r.path.split("/").at(-1))).toStrictEqual([
    "watchlist",
    "watch-history",
    "browse",
  ]);
  expect(toAnilist(requests)).toStrictEqual([]);
  await vi.runAllTimersAsync();
  expect(view.cardTitles().length).toBeGreaterThan(0);
});

test("a 429 during another read's spacing pauses all waiting GETs", async () => {
  const starts: number[] = [];
  const renewals: number[] = [];
  const { page, view } = scene({
    wrapFetch: (fetch) => async (url, init) => {
      if (url.endsWith("/token")) {
        renewals.push(Date.now());
        const token = (await (await fetch(url, init)).json()) as Record<
          string,
          unknown
        >;
        // The client renews 30 seconds early, so this token needs renewal at 500 ms.
        return Response.json({
          ...token,
          expires_in: renewals.length === 1 ? 30.5 : 300,
        });
      }
      if (init.method === "GET") {
        starts.push(Date.now());
        if (starts.length === 1) {
          await delay(100);
          return new Response("{}", {
            status: 429,
            headers: { "Retry-After": "2" },
          });
        }
      }
      return fetch(url, init);
    },
  });
  startTimed(page);
  await vi.runAllTimersAsync();
  expect(renewals[1]).toBeGreaterThanOrEqual(2400);
  expect(starts[1]).toBeGreaterThanOrEqual(2400);
  expect(starts.length).toBeGreaterThanOrEqual(4);
  expect(view.cardTitles().length).toBeGreaterThan(0);
});

test("concurrent reads of an expired session share a single renewal", async () => {
  const { client, requests, clock } = setupCrunchyroll();
  await client.login();
  clock.now = 300_000;
  await Promise.all([client.watchlist(), client.history(), client.catalog()]);
  expect(requests.filter((r) => r.method === "POST")).toHaveLength(2);
});

test("slow similar lists overlap at most three at a time without changing card order", async () => {
  const options = {
    useHistory: true,
    backendOptions: { anilist: "down" },
  } as const;
  const baseline = scene(options);
  const now = Date.UTC(2027, 0, 1);
  startTimed(baseline.page, now);
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  let active = 0;
  let peak = 0;
  let sent = 0;
  const { page, view } = scene({
    ...options,
    wrapFetch: (fetch) => async (url, init) => {
      if (url.includes("/similar_to/")) {
        active += 1;
        peak = Math.max(active, peak);
        sent += 1;
        await delay(sent === 1 ? 3000 : 1000);
        active -= 1;
      }
      return fetch(url, init);
    },
  });
  startTimed(page, now);
  await vi.runAllTimersAsync();
  expect(peak).toBe(3);
  expect(sent).toBe(8);
  expect(view.cardTitles()).toStrictEqual(baseline.view.cardTitles());
});

test("a fatal watchlist failure cancels active history and queued catalog reads", async () => {
  let historyAborted = false;
  const { page, requests, view } = scene({
    wrapFetch: (fetch) => async (url, init) => {
      if (url.includes("/watchlist")) {
        await delay(400);
        throw new Error("watchlist failed");
      }
      const response = await fetch(url, init);
      if (url.includes("/watch-history")) {
        await delay(500);
        historyAborted = Boolean(init.signal?.aborted);
      }
      return response;
    },
  });
  startTimed(page);
  await vi.runAllTimersAsync();
  expect(historyAborted).toBe(true);
  expect(requests.some((r) => r.path.endsWith("/browse"))).toBe(false);
  expect(cacheKeys(page)).toStrictEqual([]);
  expect(view.text(".notice")).toContain("watchlist failed");
  expect(view.text(".progress")).toBeNull();
});

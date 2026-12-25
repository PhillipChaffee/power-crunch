import { expect, vi } from "vitest";
import { start, type PageWindow } from "../../src/main";
import {
  FAKE,
  createFakeBackend,
  type BackendOptions,
  type FakeRequest,
  type Fixtures,
} from "./fake-backend";
import { loadFixtures } from "./fixtures";
import { createPage, dashboard, type PageOptions } from "./page";

type Fetch = PageWindow["fetch"];

export const PREFS = {
  anilist: "powerCrunchPref:useAnilist",
  crunchyroll: "powerCrunchPref:useCrunchyroll",
  useHistory: "powerCrunchPref:useHistory",
};
export const LABELS = {
  anilist: "AniList",
  crunchyroll: "Crunchyroll",
  useHistory: "Use watch history for recommendations",
};

/** What a test decides about the page, the account, and the services. */
export interface Scenario extends PageOptions {
  fixtures?: Fixtures;
  backendOptions?: BackendOptions;
  /** Wraps the fake fetch, to fail, watch, or replace chosen requests. */
  wrapFetch?: (fetch: Fetch) => Fetch;
  /** Turns on "Use watch history for recommendations" before the first run. */
  useHistory?: boolean;
  /** The sources to turn off before the first run. Both are on by default. */
  off?: ("anilist" | "crunchyroll")[];
}

/**
 * Sets up a Crunchyroll page with the bookmark ready to click.
 * @param scenario - By default the user is logged in and both services work.
 * @returns `run` clicks the bookmark and waits until loading ends with cards or a notice. `settled` only waits.
 */
export function scene(scenario: Scenario = {}): {
  page: PageWindow;
  view: ReturnType<typeof dashboard>;
  run: () => Promise<void>;
  settled: () => Promise<void>;
  requests: FakeRequest[];
} {
  const { fixtures = loadFixtures(), wrapFetch = (f: Fetch) => f } = scenario;
  const backend = createFakeBackend(fixtures, scenario.backendOptions);
  const page = createPage({ ...scenario, fetch: wrapFetch(backend.fetch) });
  if (scenario.useHistory) page.localStorage.setItem(PREFS.useHistory, "yes");
  for (const source of scenario.off ?? []) {
    page.localStorage.setItem(PREFS[source], "no");
  }
  const view = dashboard(page);
  const settled = (): Promise<void> =>
    vi.waitFor(() => {
      expect(view.text(".progress")).toBeNull();
      expect(
        view.text(".notice") ?? view.cardTitles()[0] ?? null,
      ).not.toBeNull();
    });
  const run = async (): Promise<void> => {
    start(page);
    await settled();
  };
  return { page, view, run, settled, requests: backend.requests };
}

/**
 * Clicks the bookmark on a fake clock, with every wait at its real length, so that a test can stop in the middle of a wait.
 * The test must go back to real timers when it ends.
 * @param page - The page of the scene.
 * @param now - The time that the fake clock starts at, in epoch milliseconds.
 */
export function startTimed(page: PageWindow, now = 0): void {
  vi.useFakeTimers({ now });
  page.setTimeout = (handler, ms) => setTimeout(handler, ms);
  start(page);
}

/**
 * Summarizes requests for comparison.
 * @param requests - The recorded requests.
 * @returns One "METHOD /path" line for each request.
 */
export function lines(requests: FakeRequest[]): string[] {
  return requests.map((r) => `${r.method} ${r.path}`);
}

/**
 * Picks the requests that left Crunchyroll for AniList.
 * @param requests - The recorded requests.
 * @returns The AniList requests.
 */
export function toAnilist(requests: FakeRequest[]): FakeRequest[] {
  return requests.filter((r) => r.host === FAKE.anilistHost);
}

/**
 * Lists what Power Crunch keeps in the page storage.
 * @param page - Its `localStorage` is shared with the site, so other keys can be present.
 * @returns The cache keys. A checkbox setting is not a cache key.
 */
export function cacheKeys(page: PageWindow): string[] {
  return Array.from({ length: page.localStorage.length }, (_, i) =>
    String(page.localStorage.key(i)),
  ).filter((key) => key.startsWith("powerCrunch:"));
}

/**
 * Lists 40 series, so that AniList needs two rounds of 25 seeds.
 * The first round already names the 8 series that are left to recommend.
 * @param fixtures - The fixtures to copy.
 * @returns The fixtures with the wide watchlist.
 */
export function withWideWatchlist(fixtures: Fixtures): Fixtures {
  const listed = 40;
  return {
    ...fixtures,
    watchlist: fixtures.catalog
      .slice(-listed)
      .reverse()
      .map((panel) => ({
        panel: { id: panel.id, type: "series", title: panel.title },
      })),
  };
}

import { createAnilist } from "./anilist";
import { createCache, type KeyValueStore } from "./cache";
import {
  mergeShares,
  sharesFromAnilist,
  sharesFromSimilar,
  type Lookup,
  type Shares,
} from "./candidates";
import { indexCatalog, type Catalog } from "./catalog";
import { createCrunchyroll, type Crunchyroll } from "./crunchyroll";
import { NotLoggedIn } from "./crunchyroll-session";
import type { ClientDeps } from "./http";
import { recommend, type Recommendation } from "./recommend";
import {
  countByStatus,
  deriveSeen,
  pickSeeds,
  type SeenSeries,
  type Status,
} from "./seen";
import { DAY_MS } from "./time";
import {
  CLOSE_EVENT,
  HOST_ID,
  createOverlay,
  type Mode,
  type Overlay,
  type OverlayPage,
} from "./ui";

const CRUNCHYROLL_HOST = /(^|\.)crunchyroll\.com$/;
const SIMILAR_WORKERS = 3;
const SEED_LIMIT = { anilist: 150, similar: 30 };
// Publish a first round before asking AniList about lower-priority seeds.
const ANILIST_ROUND = 30;
const HISTORY_PREF = "powerCrunchPref:useHistory";
const LAST_RESULT_DAYS = 30;
const LAST_RESULT_TTL_MS = LAST_RESULT_DAYS * DAY_MS;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const NOTICES = {
  wrongSite:
    "Power Crunch reads your Crunchyroll lists, so it only runs on crunchyroll.com.",
  loggedOut:
    "Crunchyroll did not accept your session. Log in to Crunchyroll, then click the bookmark again.",
  empty:
    "Your watchlist is empty, so there is nothing to base recommendations on yet.",
  historyFailed: (error: unknown): string =>
    `Watch history was not readable, so watched series are not hidden. ${messageOf(error)}`,
  noPicks: "No recommendations were found for your lists.",
  failed: (error: unknown): string =>
    `Power Crunch stopped: ${messageOf(error)}`,
};

class Closed extends Error {}

/** The part of the browser window that Power Crunch uses. */
export interface PageWindow extends OverlayPage {
  Event: typeof Event;
  setTimeout: (handler: () => void, ms: number) => unknown;
  localStorage: KeyValueStore;
  location: { hostname: string };
  fetch: ClientDeps["fetch"];
  crypto: { randomUUID: () => string };
  /** Set by the Crunchyroll page. It carries the client id that the page signs in with. */
  __APP_CONFIG__?: { cxApiParams?: { accountAuthClientId?: string } };
}

interface Result {
  mode: Mode;
  counts: Record<Status, number>;
  topTags: string[];
  recommendations: Recommendation[];
}

interface Run {
  win: PageWindow;
  ui: Overlay;
  deps: ClientDeps;
  useHistory: boolean;
  publish: (result: Result) => void;
}

interface Lists {
  crunchyroll: Crunchyroll;
  seen: SeenSeries[];
  watched: Set<string>;
  catalog: Catalog;
}

/**
 * Shows the result of the last run at once, so that the dashboard is useful while fresh data loads.
 * @param ui - The open dashboard.
 * @param cache - Holds one last result for each state of the watch history checkbox, for 30 days.
 * @param useHistory - Selects which last result applies.
 * @returns A function that shows a new result and stores it as the last result.
 */
function showLast(
  ui: Overlay,
  cache: ClientDeps["cache"],
  useHistory: boolean,
): Run["publish"] {
  const lastKey = `lastResult:${useHistory ? "history" : "watchlist"}`;
  const show = (result: Result): void => {
    ui.setMode(result.mode);
    ui.setSummary(result);
    ui.setRecommendations(result.recommendations);
  };
  const last = cache.get(lastKey, LAST_RESULT_TTL_MS) as Result | undefined;
  if (last) show(last);
  return (result) => {
    show(result);
    cache.set(lastKey, result);
  };
}

/**
 * Reads the "similar series" lists of the top seeds. This path sends nothing outside Crunchyroll.
 * @param run - Supplies the dashboard for progress.
 * @param lists - Supplies the Crunchyroll client and the catalog.
 * @param seeds - Ordered seeds. Only the first 30 are used, one request for each.
 * @returns The shares that the lists give.
 */
async function similarShares(
  run: Run,
  lists: Lists,
  seeds: SeenSeries[],
): Promise<Shares> {
  const similar = new Map<string, string[]>();
  const ids = seeds.slice(0, SEED_LIMIT.similar).map(({ id }) => id);
  const pending = ids.values();
  let remaining = ids.length;
  const step = "Reading similar series from Crunchyroll";
  run.ui.setProgress(step, remaining);
  const worker = async (): Promise<void> => {
    for (const id of pending) {
      similar.set(id, await lists.crunchyroll.similar(id));
      remaining -= 1;
      if (remaining) run.ui.setProgress(step, remaining);
    }
  };
  await Promise.all(Array.from({ length: SIMILAR_WORKERS }, worker));
  return sharesFromSimilar(similar, lists.catalog);
}

/**
 * Ranks and publishes recommendations for the user's lists.
 * AniList is asked in rounds of 30 seeds, and the list is published again after each round.
 * If the first round cannot reach AniList, the run uses Crunchyroll data only.
 * @param run - The services of this run.
 * @param lists - The user's lists and the catalog.
 */
async function rank(run: Run, lists: Lists): Promise<void> {
  const { ui, deps } = run;
  const { seen, watched, catalog } = lists;
  const anilist = createAnilist(deps);
  const seeds = pickSeeds(seen, SEED_LIMIT.anilist);
  const rounds: SeenSeries[][] = [];
  for (let i = 0; i < seeds.length; i += ANILIST_ROUND) {
    rounds.push(seeds.slice(i, i + ANILIST_ROUND));
  }
  const lookups = new Map<string, Lookup | null>();
  const lookUp = async (round: SeenSeries[]): Promise<boolean> => {
    try {
      for (const [seedId, lookup] of await anilist.lookup(round)) {
        lookups.set(seedId, lookup);
      }
      return true;
    } catch (error) {
      if (error instanceof Closed) throw error;
      return false;
    }
  };

  const mode = (await lookUp(rounds[0] ?? [])) ? "anilist" : "crunchyroll-only";
  ui.setMode(mode);
  const seedIds = seeds.map(({ id }) => id);
  const render = (similar?: Shares): number => {
    const { shares, facts, seedTags } = sharesFromAnilist(lookups, catalog);
    const { recommendations, topTags } = recommend({
      seen,
      watched,
      catalog,
      seedTags,
      sources: { anilist: !similar, crunchyroll: Boolean(similar) },
      candidates: mergeShares(seedIds, [similar ?? shares], facts),
    });
    run.publish({
      mode,
      counts: countByStatus(seen),
      topTags,
      recommendations,
    });
    return recommendations.length;
  };
  const afterEachRound = async (): Promise<undefined> => {
    for (const round of rounds.slice(1)) {
      render();
      if (!(await lookUp(round))) break;
    }
  };

  const similar = await (mode === "anilist"
    ? afterEachRound()
    : similarShares(run, lists, seeds));
  if (!render(similar)) ui.showNotice(NOTICES.noPicks);
}

/**
 * Signs in, reads the user's lists and the catalog, then ranks.
 * The history always hides watched series. It shapes the picks only when the user turned that on.
 * @param run - The services of this run. An unreadable history is reported on the dashboard and the run continues.
 */
async function load(run: Run): Promise<void> {
  const { win, ui, deps, useHistory } = run;
  const crunchyroll = createCrunchyroll({
    ...deps,
    clientId: win.__APP_CONFIG__?.cxApiParams?.accountAuthClientId,
    deviceId:
      /(?:^|; )device_id=([^;]+)/.exec(win.document.cookie)?.[1] ??
      win.crypto.randomUUID(),
  });
  ui.setProgress("Signing in with your Crunchyroll session", null);
  await crunchyroll.login();

  const [watchlist, history, series] = await Promise.all([
    crunchyroll.watchlist(),
    crunchyroll.history().catch((error: unknown) => {
      if (deps.signal?.aborted) throw error;
      ui.showNotice(NOTICES.historyFailed(error));
      return [];
    }),
    crunchyroll.catalog(),
  ]);
  const watched = new Set(history.map((row) => row.seriesId));
  const catalog = indexCatalog(series);
  const seen = deriveSeen({
    history: useHistory ? history : [],
    watchlist,
    catalog,
    now: Date.now(),
  });
  if (!seen.length) {
    ui.showNotice(NOTICES.empty);
    return;
  }
  await rank(run, { crunchyroll, seen, watched, catalog });
}

/**
 * Makes the wait that spaces requests apart.
 * @param win - Supplies the timer.
 * @param signal - Stops queued reads after the dashboard closes or a required read fails.
 * @returns A function that waits for a number of milliseconds.
 */
function sleeper(win: PageWindow, signal: AbortSignal): ClientDeps["sleep"] {
  return (ms) =>
    new Promise((resolve, reject) => {
      win.setTimeout(() => {
        if (signal.aborted) reject(new Closed());
        else resolve();
      }, ms);
    });
}

/**
 * Runs the bookmark: opens the dashboard and starts loading, or closes a dashboard that is already open.
 * Closing cancels outstanding requests and stops queued reads.
 * @param win - The window of the page that the bookmark was clicked on.
 */
export function start(win: PageWindow): void {
  const open = win.document.getElementById(HOST_ID);
  if (open) {
    open.dispatchEvent(new win.Event(CLOSE_EVENT));
    return;
  }

  const controller = CRUNCHYROLL_HOST.test(win.location.hostname)
    ? new AbortController()
    : null;
  const cache = createCache(win.localStorage);
  const restart = (): void => {
    ui.close();
    start(win);
  };
  const useHistory = win.localStorage.getItem(HISTORY_PREF) === "yes";
  const ui = createOverlay(win, {
    useHistory,
    onToggleHistory: (checked) => {
      win.localStorage.setItem(HISTORY_PREF, checked ? "yes" : "no");
      restart();
    },
    onClose: () => {
      controller?.abort(new Closed());
    },
    onRefresh: () => {
      cache.clear();
      restart();
    },
  });

  if (!controller) {
    ui.showNotice(NOTICES.wrongSite, {
      href: "https://www.crunchyroll.com/",
      label: "Open Crunchyroll",
    });
    return;
  }

  const publish = showLast(ui, cache, useHistory);
  const { signal } = controller;
  const deps: ClientDeps = {
    fetch: win.fetch.bind(win),
    signal,
    sleep: sleeper(win, signal),
    cache,
    progress: ui.setProgress,
  };
  void load({ win, ui, deps, useHistory, publish })
    .catch((error: unknown) => {
      if (signal.aborted) return;
      controller.abort(new Closed());
      ui.showNotice(
        error instanceof NotLoggedIn
          ? NOTICES.loggedOut
          : NOTICES.failed(error),
      );
    })
    .finally(() => {
      ui.setProgress(null);
    });
}

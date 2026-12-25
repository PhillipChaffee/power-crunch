import { createCache, type KeyValueStore } from "./cache";
import { mergeShares, sharesFromAnilist, type Shares } from "./candidates";
import { indexCatalog, type Catalog } from "./catalog";
import { createCrunchyroll, type Crunchyroll } from "./crunchyroll";
import { NotLoggedIn } from "./crunchyroll-session";
import type { ClientDeps } from "./http";
import { recommend, type Recommendation } from "./recommend";
import {
  countByStatus,
  deriveSeen,
  focusOn,
  pickSeeds,
  type SeenSeries,
  type Status,
} from "./seen";
import {
  readSettings,
  saveSetting,
  settingsKey,
  type Settings,
} from "./settings";
import { listShows, standingOf, type Focus } from "./shows";
import { SEED_LIMIT, readSources, type Answers } from "./source-reads";
import { DAY_MS } from "./time";
import {
  CLOSE_EVENT,
  HOST_ID,
  createOverlay,
  type Overlay,
  type OverlayPage,
} from "./ui";

const CRUNCHYROLL_HOST = /(^|\.)crunchyroll\.com$/;
const LAST_RESULT_DAYS = 30;
const LAST_RESULT_TTL_MS = LAST_RESULT_DAYS * DAY_MS;
// A source that is off, or that has not answered yet, answers for no seed.
const NO_SHARES: Shares = new Map();

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const NOTICES = {
  wrongSite:
    "Power Crunch reads your Crunchyroll lists, so it only runs on crunchyroll.com.",
  loggedOut:
    "Crunchyroll did not accept your session. Log in to Crunchyroll, then click the bookmark again.",
  noSource: "Turn on AniList, Crunchyroll, or both to get recommendations.",
  empty:
    "Your watchlist is empty, so there is nothing to base recommendations on yet.",
  historyFailed: (error: unknown): string =>
    `Watch history was not readable, so watched series are not hidden. ${messageOf(error)}`,
  noPicks: "No recommendations were found for your lists.",
  anilistDown:
    "This page could not reach AniList, so there are no recommendations. Turn on Crunchyroll to get recommendations without AniList.",
  crunchyrollOnly:
    "This page could not reach AniList, so the picks come from Crunchyroll only.",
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
  /** True when AniList is on and could not be reached, so that only Crunchyroll shaped the picks. */
  anilistDown: boolean;
  counts: Record<Status, number>;
  topTags: string[];
  recommendations: Recommendation[];
}

interface Run {
  win: PageWindow;
  ui: Overlay;
  /** The page services. Each reader adds its own progress line. */
  deps: Omit<ClientDeps, "progress">;
  settings: Settings;
  /** The show that was selected when the run started, or null for all shows. */
  focus: Focus;
  /** Forgets the selected show, because the lists of this run do not hold it. */
  unfocus: () => void;
  publish: (result: Result) => void;
}

interface Lists {
  crunchyroll: Crunchyroll;
  seen: SeenSeries[];
  watched: Set<string>;
  catalog: Catalog;
}

const shower =
  (ui: Overlay): Run["publish"] =>
  (result) => {
    ui.setStatus(result.anilistDown ? NOTICES.crunchyrollOnly : null);
    ui.setSummary(result);
    ui.setRecommendations(result.recommendations);
  };

/**
 * Shows the result of the last run at once, so that the dashboard is useful while fresh data loads.
 * @param show - Puts a result on the dashboard.
 * @param cache - Holds one last result for each combination of the settings, for 30 days.
 * @param settings - Selects which last result applies.
 * @returns A function that shows a new result and stores it as the last result.
 */
function showLast(
  show: Run["publish"],
  cache: ClientDeps["cache"],
  settings: Settings,
): Run["publish"] {
  const lastKey = `lastResult:${settingsKey(settings)}`;
  const last = cache.get(lastKey, LAST_RESULT_TTL_MS) as Result | undefined;
  if (last) show(last);
  return (result) => {
    show(result);
    cache.set(lastKey, result);
  };
}

/**
 * Ranks and publishes recommendations for the user's lists from the sources that are on.
 * The list shows as soon as one source has answered, ranked with the sources that have answered so far. It shows again when the other source answers, and after each later AniList round.
 * If the first round cannot reach AniList, the run continues with Crunchyroll when it is on, and says so. A later failed round keeps the picks of the earlier rounds.
 * @param run - The services of this run. At least one source is on.
 * @param lists - The user's lists and the catalog.
 */
async function rank(run: Run, lists: Lists): Promise<void> {
  const { ui, settings } = run;
  const { seen, watched, catalog } = lists;
  const counts = countByStatus(seen);
  const seeds = pickSeeds(seen, SEED_LIMIT.anilist);
  const seedIds = seeds.map(({ id }) => id);
  let shown = 0;
  const show = ({ lookups, reached, similar }: Answers): void => {
    // After a first round that could not reach AniList, only Crunchyroll can supply picks.
    if (!reached && !similar) return;
    const { shares, facts, seedTags } = sharesFromAnilist(lookups, catalog);
    const { recommendations, topTags } = recommend({
      seen,
      watched,
      catalog,
      seedTags,
      sources: { anilist: Boolean(reached), crunchyroll: Boolean(similar) },
      candidates: mergeShares(seedIds, [shares, similar ?? NO_SHARES], facts),
    });
    const anilistDown = reached === false;
    run.publish({ anilistDown, counts, topTags, recommendations });
    shown = recommendations.length;
  };
  const { reached } = await readSources(run, { ...lists, seeds }, show);
  if (reached === false && !settings.crunchyroll) {
    ui.setSummary({ counts, topTags: [] });
    ui.setRecommendations([]);
    ui.showNotice(NOTICES.anilistDown);
  } else if (!shown) {
    ui.showNotice(NOTICES.noPicks);
  }
}

/**
 * Signs in, reads the user's lists and the catalog, then ranks.
 * The history always hides watched series. It shapes the picks only when the user turned that on.
 * A selected show gets its weight here, one time, so that every source and every AniList round ranks with the same weights. If the lists do not hold the show, all shows shape the picks.
 * @param run - The services of this run. An unreadable history is reported on the dashboard and the run continues.
 */
async function load(run: Run): Promise<void> {
  const { win, ui, deps, settings } = run;
  const progress = ui.progressLine();
  const crunchyroll = createCrunchyroll({
    ...deps,
    progress,
    clientId: win.__APP_CONFIG__?.cxApiParams?.accountAuthClientId,
    deviceId:
      /(?:^|; )device_id=([^;]+)/.exec(win.document.cookie)?.[1] ??
      win.crypto.randomUUID(),
  });
  progress("Signing in with your Crunchyroll session");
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
  progress(null);
  const watched = new Set(history.map((row) => row.seriesId));
  const catalog = indexCatalog(series);
  const listed = deriveSeen({
    history: settings.useHistory ? history : [],
    watchlist,
    catalog,
    now: Date.now(),
  });
  const shows = listShows(listed, catalog);
  const standing = standingOf(listed, shows, run.focus);
  if (!standing) run.unfocus();
  ui.setShows(shows, standing);
  if (!listed.length) {
    ui.showNotice(NOTICES.empty);
    return;
  }
  const seen = standing ? focusOn(listed, standing.show.id) : listed;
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
 * Starts loading in the background and reports on the dashboard how the run ends.
 * @param run - The window, the dashboard, the settings, and the selected show of the run. A run that starts with a selected show neither shows nor stores a last result.
 * @param cache - Holds the last result and what the clients keep.
 * @param controller - Cancels outstanding requests when the dashboard closes or the run fails.
 */
function launch(
  run: Omit<Run, "deps" | "publish">,
  cache: ClientDeps["cache"],
  controller: AbortController,
): void {
  const { win, ui, settings } = run;
  const show = shower(ui);
  const publish = run.focus ? show : showLast(show, cache, settings);
  const { signal } = controller;
  const deps = {
    fetch: win.fetch.bind(win),
    signal,
    sleep: sleeper(win, signal),
    cache,
  };
  void load({ ...run, deps, publish })
    .catch((error: unknown) => {
      if (signal.aborted) return;
      controller.abort(new Closed());
      ui.showNotice(
        error instanceof NotLoggedIn
          ? NOTICES.loggedOut
          : NOTICES.failed(error),
      );
    })
    .finally(ui.clearProgress);
}

/**
 * Runs the bookmark: opens the dashboard and starts loading, or closes a dashboard that is already open.
 * Closing cancels outstanding requests and stops queued reads. With no source turned on, nothing is requested.
 * @param win - The window of the page that the bookmark was clicked on.
 * @param selected - The show that a restart of the run hands over. It is kept in memory only, so a click on the bookmark starts with all shows.
 */
export function start(win: PageWindow, selected: Focus = null): void {
  const open = win.document.getElementById(HOST_ID);
  if (open) {
    open.dispatchEvent(new win.Event(CLOSE_EVENT));
    return;
  }

  const controller = CRUNCHYROLL_HOST.test(win.location.hostname)
    ? new AbortController()
    : null;
  const cache = createCache(win.localStorage);
  let focus = selected;
  const restart = (): void => {
    ui.close();
    start(win, focus);
  };
  const settings = readSettings(win.localStorage);
  const ui = createOverlay(win, {
    settings,
    focus,
    onFocus: (next) => {
      focus = next;
      restart();
    },
    onToggle: (setting, checked) => {
      saveSetting(win.localStorage, setting, checked);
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
  } else if (settings.anilist || settings.crunchyroll) {
    const unfocus = (): void => {
      focus = null;
    };
    launch({ win, ui, settings, focus, unfocus }, cache, controller);
  } else {
    ui.showNotice(NOTICES.noSource);
  }
}

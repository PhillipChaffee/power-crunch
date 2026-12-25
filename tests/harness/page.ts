// Runs in Chrome on the fake Crunchyroll page. It replaces fetch with the fake
// backend, runs the built bookmarklet script, and writes what a user would see
// into the page as JSON for the scenario runner to read.
import {
  FAKE,
  createFakeBackend,
  type BackendOptions,
  type FakeRequest,
  type Fixtures,
} from "../support/fake-backend.js";

const HOST_ID = "power-crunch-host";
const POLL_MS = 50;

/** One recommendation card as the user sees it. */
export interface CardSnapshot {
  title: string | null;
  href: string | null;
  poster: string | null;
  meta: string | null;
  rating: string | null;
  litStars: string | null;
  score: number;
  barWidth: string;
  reasons: (string | null)[];
}

/** The dashboard as the user sees it. */
export interface Snapshot {
  status: string | null;
  summary: string | null;
  notice: string | null;
  noticeLink: string | null;
  /** The text of each header part, in order. */
  header: (string | null)[];
  /** The labels of the settings row that are checked, in row order. */
  checked: (string | null)[];
  /** The labels of the settings row that are not checked, in row order. */
  unchecked: (string | null)[];
  buttons: (string | null)[];
  cards: CardSnapshot[];
  injectedStyleOrScript: number;
  styleSheets: number;
  cachedKeys: number;
  foreignKeys: number;
}

/** What one scenario reports back. */
export interface Report extends Snapshot {
  scenario: string;
  error?: string;
  reopened?: {
    cardsBeforeFirstAnswer: number;
    cards: number;
    requests: string[];
  };
  afterRefresh?: { cards: number; hosts: number };
  closedBySecondClick?: boolean;
  /** What shows after a click on a checkbox, and the requests that the click led to. */
  afterToggle?: Pick<Snapshot, "checked" | "unchecked" | "notice"> & {
    cards: number;
    requests: string[];
    savedSources: (string | null)[];
  };
  requests: (Omit<FakeRequest, "headers"> & { authorization: string | null })[];
}

const params = new URLSearchParams(location.search);
const readJson = async (name: string): Promise<unknown> =>
  (await fetch(`/tests/harness/fixtures/${name}.json`)).json();
const [crunchyroll, anilist] = await Promise.all([
  readJson("crunchyroll"),
  readJson("anilist"),
]);
// With "bookmark" in the query, the page runs the text of the bookmark itself and not the readable script.
const bookmark = params.has("bookmark")
  ? await (await fetch("/dist/bookmarklet.txt")).text()
  : null;

const backend = createFakeBackend(
  {
    ...(crunchyroll as Omit<Fixtures, "anilist">),
    anilist: anilist as Fixtures["anilist"],
  },
  {
    anilist: (params.get("anilist") ?? "up") as BackendOptions["anilist"],
    loggedIn: params.get("session") !== "none",
    history: (params.get("history") ?? "up") as BackendOptions["history"],
  } as BackendOptions,
);
Object.assign(window, {
  fetch: backend.fetch,
  __APP_CONFIG__: { cxApiParams: { accountAuthClientId: FAKE.clientId } },
});
document.cookie = "device_id=device-fake-0001; path=/";
localStorage.clear();
const SOURCE_PREFS = {
  anilist: "powerCrunchPref:useAnilist",
  crunchyroll: "powerCrunchPref:useCrunchyroll",
};
if (params.has("history")) {
  localStorage.setItem("powerCrunchPref:useHistory", "yes");
}
for (const [source, pref] of Object.entries(SOURCE_PREFS)) {
  if (params.getAll("off").includes(source)) localStorage.setItem(pref, "no");
}

const overlay = (): ShadowRoot | null =>
  document.getElementById(HOST_ID)?.shadowRoot ?? null;
const loadScript = (): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement("script"), {
      src: "/dist/power-crunch.js",
      onload: resolve,
      onerror: reject,
    });
    document.head.append(script);
  });
// A click on a real bookmark navigates to its `javascript:` URL, which runs later. Each click opens or closes the dashboard.
const clickBookmark = async (url: string): Promise<void> => {
  const wasOpen = overlay() !== null;
  location.href = url;
  await waitUntil(() => (overlay() !== null) !== wasOpen);
};
const runBookmarklet = (): Promise<unknown> =>
  bookmark === null ? loadScript() : clickBookmark(bookmark);

const openOverlay = (): ShadowRoot => {
  const root = overlay();
  if (!root) throw new Error("The dashboard is not open");
  return root;
};
const within = (root: ParentNode, selector: string): HTMLElement => {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Nothing matches ${selector}`);
  return element;
};
const visibleText = (selector: string): string | null => {
  const element = overlay()?.querySelector<HTMLElement>(selector);
  return element && !element.hidden ? element.textContent : null;
};
const settled = (): boolean =>
  overlay() !== null &&
  visibleText(".progress") === null &&
  (Boolean(visibleText(".notice")) ||
    overlay()?.querySelector(".card") !== null);
const requestCount = (): number => backend.requests.length;

/**
 * Waits until the page reaches a state.
 * @param condition - Checked every 50 ms. Chrome runs the page on virtual time, so the wait costs no real time.
 */
async function waitUntil(condition: () => boolean): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * Reads one card.
 * @param card - The card element.
 * @returns The text and attributes that a user can see or follow.
 */
function cardSnapshot(card: HTMLElement): CardSnapshot {
  const title = within(card, ".title");
  return {
    title: title.textContent,
    href: title.getAttribute("href"),
    poster: card.querySelector("img.poster")?.getAttribute("src") ?? null,
    meta: within(card, ".meta").textContent,
    rating: card.querySelector(".rating-value")?.textContent ?? null,
    litStars:
      card.querySelector<HTMLElement>(".stars .lit")?.style.width ?? null,
    score: Number(within(card, ".score span").textContent),
    barWidth: within(card, ".fill").style.width,
    reasons: [...card.querySelectorAll(".reason")].map(
      (reason) => reason.textContent,
    ),
  };
}

/**
 * Reads the open dashboard and the state of `localStorage`.
 * @returns What the user sees, and counts that show how the dashboard is built.
 */
function snapshot(): Snapshot {
  const root = openOverlay();
  const keys = Object.keys(localStorage);
  const cached = keys.filter((key) => key.startsWith("powerCrunch:"));
  const toggles = [...root.querySelectorAll(".settings .toggle")];
  const labelsWhere = (checked: boolean): (string | null)[] =>
    toggles
      .filter(
        (toggle) => within(toggle, "input").matches(":checked") === checked,
      )
      .map((toggle) => toggle.textContent);
  return {
    status: visibleText(".status"),
    summary: visibleText(".summary"),
    notice: visibleText(".notice"),
    noticeLink:
      root.querySelector<HTMLAnchorElement>(".notice a")?.href ?? null,
    header: [...root.querySelectorAll("header > *")].map(
      (part) => part.textContent,
    ),
    checked: labelsWhere(true),
    unchecked: labelsWhere(false),
    buttons: [...root.querySelectorAll("button")].map(
      (button) => button.textContent,
    ),
    cards: [...root.querySelectorAll<HTMLElement>(".card")].map(cardSnapshot),
    injectedStyleOrScript: root.querySelectorAll("style, script").length,
    styleSheets: root.adoptedStyleSheets.length,
    cachedKeys: cached.length,
    foreignKeys: keys.length - cached.length,
  };
}

/**
 * Closes the dashboard, opens it again, and records what shows before the first answer.
 * @returns The card counts and the requests of the second run.
 */
async function reopen(): Promise<NonNullable<Report["reopened"]>> {
  await runBookmarklet();
  const before = requestCount();
  await runBookmarklet();
  const cardsBeforeFirstAnswer =
    requestCount() <= before + 1 ? snapshot().cards.length : -1;
  await waitUntil(() => requestCount() > before);
  await waitUntil(settled);
  return {
    cardsBeforeFirstAnswer,
    cards: snapshot().cards.length,
    requests: backend.requests
      .slice(before)
      .map((r) => `${r.method} ${r.path}`),
  };
}

/**
 * Presses "Refresh data", waits for the new run, then clicks the bookmark again.
 * @returns What the refreshed dashboard shows, and whether the last click closed it.
 */
async function refresh(): Promise<
  Pick<Report, "afterRefresh" | "closedBySecondClick">
> {
  const before = requestCount();
  within(openOverlay(), "button").click();
  await waitUntil(() => requestCount() > before);
  await waitUntil(settled);
  const afterRefresh = {
    cards: snapshot().cards.length,
    hosts: document.querySelectorAll(`#${HOST_ID}`).length,
  };
  await runBookmarklet();
  return {
    afterRefresh,
    closedBySecondClick: document.getElementById(HOST_ID) === null,
  };
}

/**
 * Clicks a checkbox of the settings row and waits for the dashboard that the click leads to.
 * @param label - The text of the checkbox label.
 * @returns What the new dashboard shows, the requests since the click, and the source settings that were saved.
 */
async function toggle(
  label: string,
): Promise<NonNullable<Report["afterToggle"]>> {
  const before = requestCount();
  const box = [...openOverlay().querySelectorAll(".settings .toggle")].find(
    (candidate) => candidate.textContent === label,
  );
  if (!box) throw new Error(`No checkbox is labelled ${label}`);
  within(box, "input").click();
  await waitUntil(settled);
  const { checked, unchecked, notice, cards } = snapshot();
  return {
    checked,
    unchecked,
    notice,
    cards: cards.length,
    requests: backend.requests
      .slice(before)
      .map((r) => `${r.method} ${r.host}${r.path}`),
    savedSources: Object.values(SOURCE_PREFS).map((pref) =>
      localStorage.getItem(pref),
    ),
  };
}

const report: Partial<Report> = { scenario: location.search };
try {
  await runBookmarklet();
  await waitUntil(settled);
  Object.assign(report, snapshot());
  if (params.has("reopen")) report.reopened = await reopen();
  if (params.has("rerun")) Object.assign(report, await refresh());
  for (const label of params.getAll("toggle")) {
    report.afterToggle = await toggle(label);
  }
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? "") : String(error);
}
report.requests = backend.requests.map(({ headers, ...request }) => ({
  ...request,
  authorization: headers["Authorization"] ?? null,
}));

const output = within(document, "#harness-report");
output.textContent = JSON.stringify(report);
output.dataset["done"] = "true";

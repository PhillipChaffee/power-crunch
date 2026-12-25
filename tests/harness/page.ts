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
import {
  TOGGLES,
  openOverlay,
  overlay,
  picker,
  settled,
  snapshot,
  visibleText,
  waitUntil,
  within,
  type Snapshot,
} from "./snapshot.js";

/** The dashboard after one step, or `closed` when the step closed it. */
export type StepReport = (Snapshot | { closed: true }) & {
  step: string;
  /** The requests that the step led to. */
  requests: string[];
  /** The time from the step to the first card or notice of the run that it started. Chrome runs the page on virtual time, so only the waits of the code count. */
  firstPicksMs: number;
};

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
  /** What shows after each "do" step of the query, in order. */
  steps?: StepReport[];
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

const requestCount = (): number => backend.requests.length;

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
    hosts: document.querySelectorAll("#power-crunch-host").length,
  };
  await runBookmarklet();
  return {
    afterRefresh,
    closedBySecondClick: overlay() === null,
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
  const box = [...openOverlay().querySelectorAll(TOGGLES)].find(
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

const press = (key: string): void => {
  const init = { key, bubbles: true, composed: true, cancelable: true };
  picker().dispatchEvent(new KeyboardEvent("keydown", init));
};
// What a user can do to the dashboard, by the name that a "do" step of the query uses. A step is "name:argument".
const ACTIONS: Record<string, (argument: string) => unknown> = {
  type: (text) => {
    picker().focus();
    picker().value = text;
    const init = { bubbles: true, composed: true, data: text };
    picker().dispatchEvent(new InputEvent("input", init));
  },
  press,
  click: (text) => {
    const button = [...openOverlay().querySelectorAll("button")].find(
      (candidate) => candidate.textContent === text,
    );
    if (!button) throw new Error(`No button says ${text}`);
    button.click();
  },
  option: (text) => {
    const option = [...openOverlay().querySelectorAll("[role=option]")].find(
      (candidate) => candidate.textContent === text,
    );
    if (!option) throw new Error(`The list has no entry ${text}`);
    for (const type of ["mousedown", "mouseup", "click"]) {
      option.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  },
  check: (label) => {
    const box = [...openOverlay().querySelectorAll(TOGGLES)].find(
      (candidate) => candidate.textContent === label,
    );
    if (!box) throw new Error(`No checkbox is labelled ${label}`);
    within(box, "input").click();
  },
  bookmark: runBookmarklet,
};

/**
 * Does one step of a scenario and waits for the dashboard that it leads to.
 * @param step - The action and its argument, as "name:argument".
 * @returns What the dashboard shows then, the requests since the step, and the time to the first card or notice.
 */
async function act(step: string): Promise<StepReport> {
  const [name = "", ...argument] = step.split(":");
  const before = requestCount();
  const started = performance.now();
  await ACTIONS[name]?.(argument.join(":"));
  const answered = (): boolean =>
    visibleText(".notice") !== null ||
    overlay()?.querySelector(".card") !== null;
  await waitUntil(() => overlay() === null || answered(), 1);
  const firstPicksMs = Math.round(performance.now() - started);
  await waitUntil(() => overlay() === null || settled());
  return {
    step,
    requests: backend.requests
      .slice(before)
      .map((r) => `${r.method} ${r.host}${r.path}`),
    firstPicksMs,
    ...(overlay() ? snapshot() : { closed: true }),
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
  for (const step of params.getAll("do")) {
    report.steps = [...(report.steps ?? []), await act(step)];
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

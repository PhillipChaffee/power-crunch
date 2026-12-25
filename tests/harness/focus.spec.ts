import { expect, test } from "vitest";
import type { Report, StepReport } from "./page";
import type { Snapshot } from "./snapshot";
import { useHarness } from "./visit";

const ALL = "All my shows";
const TEA = "Tea Break Committee";
const BACK = "Back to all shows";
const BAKERY = "Lazy Sunday Bakery";
const ORBITAL = "Orbital Decay";
const TEA_BANNER = [
  `More like ${TEA}`,
  "Completed · Comedy, Slice of Life",
  "It counts twice as much as your other 8 shows together.",
];
const PICK_TEA = "&do=type:tea&do=press:Enter";
const RESTART_READS = [
  "POST www.crunchyroll.com/auth/v1/token",
  "GET www.crunchyroll.com/content/v2/discover/acct-0000-fake/watchlist",
  "GET www.crunchyroll.com/content/v2/acct-0000-fake/watch-history",
];
const FULL_LIST = [
  ALL,
  "Favorites",
  "Iron Tide",
  "Watching",
  BAKERY,
  "Moss and Ember",
  "Completed",
  "Blade of the Ninth Sun",
  "Stormbreak Academy",
  TEA,
  "Planned",
  "Ashen Vanguard",
  ORBITAL,
  "Dropped",
  "Letters to Hoshino",
];

const visit = useHarness();

/**
 * Loads a scenario that starts with the watch history on and then does the given steps.
 * @param name - Names the report and the screenshot.
 * @param steps - The "do" steps of the query.
 * @returns The report of the first run, and the dashboard after each step.
 */
async function after(
  name: string,
  steps: string,
): Promise<{ report: Report; steps: StepReport[]; last: Snapshot }> {
  const report = await visit(name, `?history=up${steps}`);
  const last = report.steps?.at(-1);
  if (!last || "closed" in last) throw new Error(`${name} ended closed`);
  return { report, steps: report.steps ?? [], last };
}
// Counts the cards among the first five whose reason line starts with one seen series.
const ledAtTop = (shown: Pick<Snapshot, "cards">, title: string): number =>
  shown.cards
    .slice(0, 5)
    .filter((card) =>
      card.reasons[0]?.startsWith(`Because you watched ${title}`),
    ).length;
const titles = (shown: Pick<Snapshot, "cards">): (string | null)[] =>
  shown.cards.map((card) => card.title);

test("focus-by-typing: typing narrows the list, and Enter starts a run that leans toward the show", async () => {
  const { report, steps, last } = await after("focus-by-typing", PICK_TEA);
  expect(report.picker).toStrictEqual({ value: ALL, disabled: false });
  expect(report.banner).toStrictEqual([]);
  expect(ledAtTop(report, TEA)).toBe(1);
  expect(steps[0]).toMatchObject({
    listed: [ALL, "Completed", TEA],
    picker: { value: "tea", disabled: false },
    requests: [],
  });

  expect(last.banner).toStrictEqual(TEA_BANNER);
  expect(last.picker).toStrictEqual({ value: TEA, disabled: false });
  expect(last.listed).toStrictEqual([]);
  expect(last.summary).toBeNull();
  expect(last.notice).toBeNull();
  expect(last.buttons).toStrictEqual(["Refresh data", "Close", BACK]);
  expect(ledAtTop(last, TEA)).toBeGreaterThanOrEqual(4);
  expect(titles(last)).not.toContain(TEA);
  expect(new Set(titles(last))).toStrictEqual(new Set(titles(report)));
  // The restart signs in and reads the lists. Everything else comes from the cache.
  expect(steps[1]?.requests).toStrictEqual(RESTART_READS);
  // The focused run stores no last result of its own.
  expect(last.cachedKeys).toBe(report.cachedKeys);
});

test("focus-by-name: a name on a card selects its show", async () => {
  const { report, last } = await after("focus-by-name", `&do=click:${BAKERY}`);
  expect(last.banner.slice(0, 2)).toStrictEqual([
    `More like ${BAKERY}`,
    "Watching · Comedy, Slice of Life",
  ]);
  expect(last.picker.value).toBe(BAKERY);
  expect(titles(last)).not.toStrictEqual(titles(report));
  expect(ledAtTop(last, BAKERY)).toBeGreaterThan(ledAtTop(report, BAKERY));
});

test("focus-by-keyboard: Space on a name that has the keyboard focus selects its show", async () => {
  const { steps, last } = await after(
    "focus-by-keyboard",
    `&do=focus:${BAKERY}&do=press:%20`,
  );
  expect(steps[0]).toMatchObject({ focused: BAKERY, banner: [], requests: [] });
  expect(last.banner[0]).toBe(`More like ${BAKERY}`);
  expect(last.picker.value).toBe(BAKERY);
});

test("focus-back: Back to all shows returns to the picks for all shows", async () => {
  const { report, last } = await after(
    "focus-back",
    `${PICK_TEA}&do=click:${BACK}`,
  );
  expect(last.banner).toStrictEqual([]);
  expect(last.picker).toStrictEqual({ value: ALL, disabled: false });
  expect(last.buttons).toStrictEqual(["Refresh data", "Close"]);
  expect(last.summary).toBe(report.summary);
  expect(last.cards).toStrictEqual(report.cards);
});

test("focus-survives-checkbox: a source checkbox restarts the run with the same show", async () => {
  const { steps, last } = await after(
    "focus-survives-checkbox",
    `${PICK_TEA}&do=check:Crunchyroll`,
  );
  expect(last.unchecked).toStrictEqual(["Crunchyroll"]);
  expect(last.banner).toStrictEqual(TEA_BANNER);
  expect(last.picker.value).toBe(TEA);
  expect(ledAtTop(last, TEA)).toBeGreaterThanOrEqual(4);
  expect(
    steps.at(-1)?.requests.filter((r) => r.includes("/similar_to/")),
  ).toStrictEqual([]);
});

test("focus-gone-after-reopen: closing the dashboard forgets the show", async () => {
  const { report, steps, last } = await after(
    "focus-gone-after-reopen",
    `${PICK_TEA}&do=bookmark&do=bookmark`,
  );
  expect(steps[2]).toMatchObject({ closed: true });
  expect(last.banner).toStrictEqual([]);
  expect(last.picker).toStrictEqual({ value: ALL, disabled: false });
  expect(last.cards).toStrictEqual(report.cards);
});

test("focus-dropped: a dropped series can be the selected show", async () => {
  const dropped = "Letters to Hoshino";
  const { report, last } = await after(
    "focus-dropped",
    "&do=type:hoshino&do=press:Enter",
  );
  expect(ledAtTop(report, dropped)).toBe(0);
  expect(last.banner).toStrictEqual([
    `More like ${dropped}`,
    "Dropped · Romance, Drama, Shojo",
    TEA_BANNER[2],
  ]);
  expect(ledAtTop(last, dropped)).toBeGreaterThanOrEqual(4);
  expect(titles(last)).not.toContain(dropped);
});

test("picker-open: the focus opens the list with every show by group", async () => {
  const { last } = await after("picker-open", "&do=type:");
  expect(last.listed).toStrictEqual(FULL_LIST);
  expect(last.picker).toStrictEqual({ value: "", disabled: false });
});

test("picker-keys: the arrow keys and Enter pick an entry, and Escape closes only the list", async () => {
  const { steps, last } = await after(
    "picker-keys",
    "&do=type:orb&do=press:Escape&do=type:&do=press:ArrowDown&do=press:ArrowDown&do=press:Enter",
  );
  expect(steps[0]).toMatchObject({ listed: [ALL, "Planned", ORBITAL] });
  expect(steps[1]).toMatchObject({
    listed: [],
    picker: { value: ALL },
    banner: [],
    requests: [],
  });
  expect(last.banner[0]).toBe(`More like ${BAKERY}`);
});

test("picker-mouse: a click on an entry picks it", async () => {
  const { last } = await after(
    "picker-mouse",
    `&do=type:&do=option:${ORBITAL}`,
  );
  expect(last.banner.slice(0, 2)).toStrictEqual([
    `More like ${ORBITAL}`,
    "Planned · Sci-Fi, Thriller, Seinen",
  ]);
  expect(last.picker.value).toBe(ORBITAL);
});

import { expect, test } from "vitest";
import type { Recommendation } from "../src/recommend";
import { series } from "./support/builders";
import { SHOWS, openDashboard, show } from "./support/overlay";

const COUNTS = { completed: 4, watching: 2, planned: 2, dropped: 1 };
const MORE_LIKE_IRON_TIDE = "More like Iron Tide";
const AMONG_NINE = { show: SHOWS.IRON_TIDE, others: 8, alone: false };
const pick = (...seeds: [id: string, title: string][]): Recommendation => ({
  series: series("GPICK"),
  score: 0.5,
  parts: { crowd: 1, taste: 0.5, quality: 0.8 },
  reasons: { seeds: seeds.map(([id, title]) => ({ id, title })), tags: [] },
});
type Opened = ReturnType<typeof openDashboard>;
const names = (view: Opened["view"]) => view.all(".reason .seed");
// What makes a name a button for a keyboard and for a screen reader.
const buttonMarks = (view: Opened["view"]) =>
  names(view).map((name) => [
    name.getAttribute("role"),
    name.getAttribute("tabindex"),
  ]);
/**
 * Presses a key on a name.
 * @param page - Supplies the event.
 * @param name - The name that has the keyboard focus.
 * @param key - The key, as `KeyboardEvent.key` names it.
 * @returns True when the dashboard stopped what the browser does for the key, for example the scroll of the page for Space.
 */
function pressOn(
  page: Opened["page"],
  name: HTMLElement | undefined,
  key: string,
): boolean {
  const init = { bubbles: true, cancelable: true };
  const event = Object.assign(new page.Event("keydown", init), { key });
  name?.dispatchEvent(event);
  return event.defaultPrevented;
}

test("the banner shows the selected show at once, and the line about the other series when the lists are loaded", () => {
  const { ui, view } = openDashboard({ focus: SHOWS.IRON_TIDE });
  expect(view.banner()).toStrictEqual([
    MORE_LIKE_IRON_TIDE,
    "Completed · Favorite · Action, Adventure, Shonen",
  ]);
  const [poster] = view.all<HTMLImageElement>(".banner img.poster");
  expect([poster?.getAttribute("src"), poster?.alt]).toStrictEqual([
    "/poster/1.svg",
    "",
  ]);

  ui.setShows(SHOWS.all, AMONG_NINE);
  expect(view.banner()).toStrictEqual([
    MORE_LIKE_IRON_TIDE,
    "Completed · Favorite · Action, Adventure, Shonen",
    "It counts twice as much as your other 8 shows together.",
  ]);
  expect(view.all(".banner > *").map((part) => part.localName)).toStrictEqual([
    "img",
    "div",
    "button",
  ]);
  expect(view.picker().value).toBe("Iron Tide");
});

test("the banner follows the show as the lists of the run have it", () => {
  const { ui, view } = openDashboard({ focus: SHOWS.IRON_TIDE });
  const watching = show("TIDE", "Iron Tide", { status: "watching" });
  ui.setShows([watching], { show: watching, others: 0, alone: true });

  expect(view.banner()).toStrictEqual([
    MORE_LIKE_IRON_TIDE,
    "Watching",
    "It is the only show that shapes these picks.",
  ]);
  expect(view.all(".banner img")).toStrictEqual([]);
  expect(view.all(".banner div.poster")).toHaveLength(1);
});

test('the banner does not say "1 shows" when the lists hold one other series', () => {
  const { ui, view } = openDashboard({ focus: SHOWS.IRON_TIDE });
  ui.setShows(SHOWS.all, { show: SHOWS.IRON_TIDE, others: 1, alone: false });

  expect(view.banner().at(-1)).toBe(
    "It counts twice as much as your other show.",
  );
});

test("with no show selected there is no banner and no way back", () => {
  const { ui, view } = openDashboard();
  ui.setShows(SHOWS.all, null);
  expect(view.banner()).toStrictEqual([]);
  expect(view.all("button").map((b) => b.textContent)).toStrictEqual([
    "Refresh data",
    "Close",
  ]);
});

test("the banner takes the place of the summary line", () => {
  const { ui, view } = openDashboard({ focus: SHOWS.IRON_TIDE });
  ui.setSummary({ counts: COUNTS, topTags: ["Action"] });
  expect(view.text(".summary")).toBeNull();
  ui.setShows(SHOWS.all, AMONG_NINE);
  ui.setSummary({ counts: COUNTS, topTags: ["Action"] });
  expect(view.text(".summary")).toBeNull();
  expect(view.text(".banner")).not.toBeNull();
});

test("a selected show that the lists do not hold gives way to all shows", () => {
  const { ui, view } = openDashboard({ focus: show("GONE", "Gone Show") });
  expect(view.banner()[0]).toBe("More like Gone Show");
  ui.setShows(SHOWS.all, null);
  ui.setSummary({ counts: COUNTS, topTags: [] });

  expect(view.banner()).toStrictEqual([]);
  expect(view.text(".banner")).toBeNull();
  expect(view.picker().value).toBe("All my shows");
  expect(view.text(".summary")).toBe(
    "Completed 4 · Watching 2 · Planned 2 · Dropped 1",
  );
});

test("Back to all shows reports the choice of all shows", () => {
  const { view, handlers } = openDashboard({ focus: SHOWS.IRON_TIDE });
  view.button("Back to all shows").click();
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(null);
});

test("each name on a card selects its show, by a click and by Enter or Space", () => {
  const { page, ui, view, handlers } = openDashboard();
  ui.setShows(SHOWS.all, null);
  ui.setRecommendations([
    pick(["HOLLOW", "Hollow Signal"], ["TIDE", "Iron Tide"]),
  ]);
  const [hollow, tide] = names(view);

  expect(view.all(".reason").map((r) => r.textContent)).toStrictEqual([
    "Because you watched Hollow Signal, Iron Tide",
  ]);
  expect(buttonMarks(view)).toStrictEqual([
    ["button", "0"],
    ["button", "0"],
  ]);
  hollow?.click();
  expect(handlers.onFocus).toHaveBeenLastCalledWith(SHOWS.HOLLOW_SIGNAL);
  expect(pressOn(page, tide, "Enter")).toBe(true);
  expect(handlers.onFocus).toHaveBeenLastCalledWith(SHOWS.IRON_TIDE);
  expect(pressOn(page, hollow, " ")).toBe(true);
  expect(handlers.onFocus).toHaveBeenLastCalledWith(SHOWS.HOLLOW_SIGNAL);
  expect(handlers.onFocus).toHaveBeenCalledTimes(3);

  // Every other key keeps what the browser does for it, so Tab still moves on.
  expect(pressOn(page, tide, "Tab")).toBe(false);
  expect(handlers.onFocus).toHaveBeenCalledTimes(3);
});

test("a name on a card is plain text until the lists are loaded, and stays plain text for a show that they do not hold", () => {
  const { page, ui, view, handlers } = openDashboard();
  ui.setRecommendations([pick(["TIDE", "Iron Tide"], ["GONE", "Gone Show"])]);
  const [tide, gone] = names(view);
  expect(buttonMarks(view)).toStrictEqual([
    [null, null],
    [null, null],
  ]);
  tide?.click();
  expect(pressOn(page, tide, "Enter")).toBe(false);
  expect(handlers.onFocus).not.toHaveBeenCalled();

  ui.setShows(SHOWS.all, null);
  expect(buttonMarks(view)).toStrictEqual([
    ["button", "0"],
    [null, null],
  ]);
  gone?.click();
  expect(pressOn(page, gone, " ")).toBe(false);
  expect(handlers.onFocus).not.toHaveBeenCalled();
  tide?.click();
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(SHOWS.IRON_TIDE);
});

test("in a focused run the names still select, and the name of the selected show reports nothing", () => {
  const { ui, view, handlers } = openDashboard({ focus: SHOWS.IRON_TIDE });
  ui.setShows(SHOWS.all, AMONG_NINE);
  ui.setRecommendations([
    pick(["TIDE", "Iron Tide"], ["HOLLOW", "Hollow Signal"]),
  ]);

  names(view)[0]?.click();
  expect(handlers.onFocus).not.toHaveBeenCalled();
  names(view)[1]?.click();
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(SHOWS.HOLLOW_SIGNAL);
});

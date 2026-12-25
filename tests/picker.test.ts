import { expect, test } from "vitest";
import { SHOWS, openDashboard, show } from "./support/overlay";

const ALL = "All my shows";
const FAVORITES = "# Favorites";
const IRON_TIDE = "Iron Tide";
const COMPLETED = "# Completed";
const OPTION = "[role=option]";
const BLADE = "blade of the Ninth Sun";
const HOLLOW = "Hollow Signal";
const FULL_LIST = [
  ALL,
  FAVORITES,
  IRON_TIDE,
  "# Watching",
  "Lazy Sunday Bakery",
  "Moss and Ember",
  COMPLETED,
  BLADE,
  "Stormbreak Academy",
  "Tea Break Committee",
  "# Planned",
  "Ashen Vanguard",
  "Orbital Decay",
  "# Dropped",
  HOLLOW,
];

/**
 * Opens the dashboard and gives it the shows of the lists.
 * @param focus - The selected show, or null for all shows.
 * @returns The dashboard of `openDashboard`, with the picker turned on.
 */
function withShows(focus: (typeof SHOWS.all)[number] | null = null) {
  const opened = openDashboard({ focus });
  const standing = focus && { show: focus, others: 8, alone: false };
  opened.ui.setShows(SHOWS.all, standing);
  return opened;
}
const marked = (view: ReturnType<typeof withShows>["view"]): string | null => {
  const id = view.picker().getAttribute("aria-activedescendant");
  const [selected, ...more] = view.all("[aria-selected=true]");
  expect(more).toStrictEqual([]);
  expect(selected?.id ?? null).toBe(id);
  return selected?.textContent ?? null;
};

test("until the shows arrive, the picker is off and shows the choice that was handed over", () => {
  const all = openDashboard();
  expect([all.view.picker().value, all.view.picker().disabled]).toStrictEqual([
    ALL,
    true,
  ]);
  expect(all.view.all(".picker label")[0]?.textContent).toBe("Recommend from");

  const { ui, view } = openDashboard({ focus: SHOWS.IRON_TIDE });
  expect([view.picker().value, view.picker().disabled]).toStrictEqual([
    IRON_TIDE,
    true,
  ]);
  view.picker().focus();
  expect(view.listed()).toStrictEqual([]);

  ui.setShows([], null);
  expect([view.picker().value, view.picker().disabled]).toStrictEqual([
    ALL,
    true,
  ]);
  ui.setShows(SHOWS.all, null);
  expect(view.picker().disabled).toBe(false);
});

test("the focus opens the list with all shows first, then every show by group and in alphabetical order", () => {
  const { view } = withShows();
  expect(view.listed()).toStrictEqual([]);
  view.picker().focus();
  expect(view.listed()).toStrictEqual(FULL_LIST);
  expect(marked(view)).toBe(ALL);
});

test("a favorite is listed under Favorites only, and a group with no show is left out", () => {
  const { ui, view } = openDashboard();
  ui.setShows(
    [
      show("QUIT", "Quit Early", { status: "dropped", favorite: true }),
      show("LATER", "Later", { status: "planned", favorite: true }),
      show("DONE", "Done"),
    ],
    null,
  );
  view.picker().focus();
  expect(view.listed()).toStrictEqual([
    ALL,
    FAVORITES,
    "Later",
    "Quit Early",
    COMPLETED,
    "Done",
  ]);
});

test("typing narrows the list to the titles that contain the text, whatever the case", () => {
  const { view } = withShows();
  view.search("  THE ");
  expect(view.listed()).toStrictEqual([ALL, COMPLETED, BLADE]);
  expect(marked(view)).toBe(BLADE);

  view.search("a");
  expect(view.listed()).toStrictEqual(
    FULL_LIST.filter((row) => !/Iron Tide|Favorites/.test(row)),
  );
  view.search("zzz");
  expect(view.listed()).toStrictEqual([ALL, "No show matches."]);
  expect(marked(view)).toBeNull();
  view.search("");
  expect(view.listed()).toStrictEqual(FULL_LIST);
});

test("Enter picks the first match of a search", () => {
  const { view, handlers } = withShows();
  view.search("sto");
  view.key("Enter");
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(
    SHOWS.all.find((s) => s.title === "Stormbreak Academy"),
  );
  expect(view.listed()).toStrictEqual([]);
});

test("the arrow keys move the mark between the entries and stop at both ends", () => {
  const { view, handlers } = withShows();
  view.picker().focus();
  view.key("ArrowUp");
  expect(marked(view)).toBe(ALL);
  view.key("ArrowDown");
  view.key("ArrowDown");
  expect(marked(view)).toBe("Lazy Sunday Bakery");
  view.key("ArrowUp");
  expect(marked(view)).toBe(IRON_TIDE);
  for (let i = 0; i < 20; i += 1) view.key("ArrowDown");
  expect(marked(view)).toBe(HOLLOW);
  view.key("a");
  expect(marked(view)).toBe(HOLLOW);

  view.key("Enter");
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(SHOWS.HOLLOW_SIGNAL);
});

test("Enter picks nothing when no show matches, and an arrow key then marks all shows", () => {
  const { view, handlers } = withShows(SHOWS.IRON_TIDE);
  view.search("zzz");
  view.key("Enter");
  expect(handlers.onFocus).not.toHaveBeenCalled();
  expect(view.listed()).toStrictEqual([ALL, "No show matches."]);

  view.key("ArrowDown");
  expect(marked(view)).toBe(ALL);
  view.key("Enter");
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(null);
});

test("a click on an entry picks it, and a press on the list keeps the focus in the input", () => {
  const { page, view, handlers } = withShows();
  view.picker().focus();
  const press = new page.Event("mousedown", {
    bubbles: true,
    cancelable: true,
  });
  const orbital = view
    .all(OPTION)
    .find((option) => option.textContent === "Orbital Decay");
  orbital?.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  expect(view.listed()).toStrictEqual(FULL_LIST);

  orbital?.click();
  expect(handlers.onFocus).toHaveBeenCalledExactlyOnceWith(
    SHOWS.all.find((s) => s.id === "ORBIT"),
  );
  expect(view.listed()).toStrictEqual([]);
});

test("Escape closes the list and not the dashboard, and puts the current choice back", () => {
  const { view, handlers } = withShows(SHOWS.IRON_TIDE);
  view.search("orb");
  view.key("Escape");

  expect(view.listed()).toStrictEqual([]);
  expect(view.picker().value).toBe(IRON_TIDE);
  expect(view.isOpen()).toBe(true);
  expect(handlers.onFocus).not.toHaveBeenCalled();
  expect(handlers.onClose).not.toHaveBeenCalled();
  expect(view.root().activeElement).toBeNull();
});

test("a click elsewhere closes the list without a change", () => {
  const { view, handlers } = withShows();
  view.search("orb");
  view.picker().blur();

  expect(view.listed()).toStrictEqual([]);
  expect(view.picker().value).toBe(ALL);
  expect(handlers.onFocus).not.toHaveBeenCalled();
});

test("picking the current choice reports nothing", () => {
  const focused = withShows(SHOWS.IRON_TIDE);
  focused.view.picker().focus();
  expect(marked(focused.view)).toBe(IRON_TIDE);
  focused.view.key("Enter");
  expect(focused.handlers.onFocus).not.toHaveBeenCalled();
  expect(focused.view.picker().value).toBe(IRON_TIDE);

  const all = withShows();
  all.view.picker().focus();
  all.view.all(OPTION)[0]?.click();
  expect(all.handlers.onFocus).not.toHaveBeenCalled();
});

test("the picker is a combobox that names its list, its state, and its marked entry", () => {
  const { view } = withShows();
  const input = view.picker();
  const [list] = view.all(".list");
  const state = (): (string | null)[] =>
    ["aria-expanded", "aria-activedescendant"].map((name) =>
      input.getAttribute(name),
    );

  expect(input.getAttribute("role")).toBe("combobox");
  expect(input.getAttribute("aria-controls")).toBe(list?.id);
  expect(list?.getAttribute("role")).toBe("listbox");
  expect(state()).toStrictEqual(["false", null]);

  input.focus();
  view.key("ArrowDown");
  const options = view.all(OPTION);
  expect(state()).toStrictEqual(["true", options[1]?.id]);
  expect(new Set(options.map((option) => option.id)).size).toBe(10);
  // A heading is not an entry. It names its group.
  expect(view.all(".heading[role]")).toStrictEqual([]);
  expect(
    view
      .all(".list [role=group]")
      .map((group) => group.getAttribute("aria-label")),
  ).toStrictEqual(["Favorites", "Watching", "Completed", "Planned", "Dropped"]);

  input.blur();
  expect(state()).toStrictEqual(["false", null]);
});

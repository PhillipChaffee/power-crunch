import type { Build } from "./dom";
import { STATUS_NAMES, type Focus, type Show } from "./shows";

const ALL_SHOWS = "All my shows";
const INPUT_ID = "pc-from";
const LIST_ID = "pc-shows";
const ROLE = "role";
const EXPANDED = "aria-expanded";
const MARKED = "aria-activedescendant";
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
const GROUP_NAMES = { favorite: "Favorites", ...STATUS_NAMES };
const GROUP_ORDER = [
  "favorite",
  "watching",
  "completed",
  "planned",
  "dropped",
] as const;

/** The searchable list of the settings row. */
export interface Picker {
  /** The label and the input, with the list under the input. */
  element: HTMLElement;
  /** Shows a choice in the closed input. The input stays off until it gets a list with at least one show. */
  set: (choice: Focus, shows?: Show[]) => void;
}

/**
 * Sorts the shows that match a search text into the groups of the list.
 * @param shows - The shows of the lists. A favorite is listed under Favorites only.
 * @param query - A show matches when its title contains the text. Case and outer spaces are ignored, and an empty text matches every show.
 * @returns The name and the shows of each group that has a match, in the order Favorites, Watching, Completed, Planned, Dropped. The shows of a group are in alphabetical order.
 */
function groupsFor(shows: Show[], query: string): [string, Show[]][] {
  const needle = query.trim().toLowerCase();
  const hits = shows
    .filter((show) => show.title.toLowerCase().includes(needle))
    .sort((a, b) => a.title.localeCompare(b.title));
  return GROUP_ORDER.map((group): [string, Show[]] => [
    GROUP_NAMES[group],
    hits.filter((show) => (show.favorite ? "favorite" : show.status) === group),
  ]).filter(([, listed]) => listed.length);
}

/**
 * Builds the content of the open list.
 * @param h - The element factory.
 * @param groups - The groups from `groupsFor`.
 * @param option - Creates the entry of one choice. Null is the choice of all shows.
 * @returns The entry for all shows, then each group as a heading with its entries. With no group, a line says that no show matches.
 */
function listContent(
  h: Build,
  groups: [string, Show[]][],
  option: (focus: Focus) => HTMLElement,
): HTMLElement[] {
  return [
    option(null),
    ...groups.map(([name, listed]) => {
      const heading = h("div", { className: "heading", textContent: name });
      const group = h("div", {}, [heading, ...listed.map(option)]);
      heading.setAttribute("aria-hidden", "true");
      group.setAttribute(ROLE, "group");
      group.setAttribute("aria-label", name);
      return group;
    }),
    ...(groups.length
      ? []
      : [h("div", { className: "none", textContent: "No show matches." })]),
  ];
}

/**
 * Creates the label, the input, and the empty list of the picker, with the roles of a combobox.
 * @param h - The element factory.
 * @returns The input, which is off, the list, which is hidden, and `element`, which holds them with the label.
 */
function pickerParts(
  h: Build,
): Pick<Picker, "element"> & { input: HTMLInputElement; list: HTMLElement } {
  const input = h("input", {
    id: INPUT_ID,
    type: "text",
    autocomplete: "off",
    disabled: true,
  });
  const list = h("div", { id: LIST_ID, className: "list", hidden: true });
  input.setAttribute(ROLE, "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", LIST_ID);
  input.setAttribute(EXPANDED, "false");
  list.setAttribute(ROLE, "listbox");
  // A press on the list must not take the focus from the input, or the list would close before the click arrives.
  list.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  const element = h("span", { className: "picker" }, [
    h("label", {
      className: "label",
      htmlFor: INPUT_ID,
      textContent: "Recommend from",
    }),
    h("span", { className: "combo" }, [input, list]),
  ]);
  return { input, list, element };
}

/**
 * Shows which entry of the open list is marked, to the eye and to a screen reader.
 * @param input - Names the marked entry as its active descendant.
 * @param entries - The entries of the list.
 * @param marked - The index of the marked entry, or -1 to mark none.
 */
function showMark(
  input: HTMLInputElement,
  entries: { node: HTMLElement }[],
  marked: number,
): void {
  input.removeAttribute(MARKED);
  entries.forEach(({ node }, i) => {
    node.setAttribute("aria-selected", String(i === marked));
    if (i !== marked) return;
    input.setAttribute(MARKED, node.id);
    node.scrollIntoView({ block: "nearest" });
  });
}

/** What the keys and the typed text do to the list. */
interface ListActions {
  open: (query: string) => void;
  close: () => void;
  /** Moves the mark down by 1 or up by -1. */
  move: (step: number) => void;
  pickMarked: () => void;
}

/**
 * Connects the input to the list. The list is open while the input has the focus.
 * @param input - The input of the picker.
 * @param actions - The list as the input drives it.
 */
function listenTo(input: HTMLInputElement, actions: ListActions): void {
  input.addEventListener("focus", () => {
    input.select();
    actions.open("");
  });
  input.addEventListener("input", () => {
    actions.open(input.value);
  });
  input.addEventListener("blur", actions.close);
  input.addEventListener("keydown", (event) => {
    const step = STEPS[event.key];
    if (event.key === "Escape") {
      // The dashboard closes on Escape. This Escape only closes the list.
      event.stopPropagation();
      actions.close();
      input.blur();
    } else if (step) {
      event.preventDefault();
      actions.move(step);
    } else if (event.key === "Enter") {
      actions.pickMarked();
    }
  });
}

/**
 * Creates the searchable list that selects one show or all shows.
 * Typing narrows the list, the arrow keys move the mark, and Enter or a click picks. Escape or a click elsewhere closes the list and puts the current choice back in the input.
 * @param h - The element factory.
 * @param onPick - Receives the picked show, or null for all shows. It also runs when the user picks the current choice again.
 * @returns The control, and `set`, which gives it the current choice and the shows.
 */
export function createPicker(h: Build, onPick: (focus: Focus) => void): Picker {
  const { input, list, element } = pickerParts(h);
  let choice: Focus = null;
  let shows: Show[] = [];
  let entries: { node: HTMLElement; focus: Focus }[] = [];
  let marked = -1;
  const nameOf = (focus: Focus): string => focus?.title ?? ALL_SHOWS;
  const mark = (index: number): void => {
    marked = index;
    showMark(input, entries, marked);
  };
  const close = (): void => {
    list.hidden = true;
    input.setAttribute(EXPANDED, "false");
    input.removeAttribute(MARKED);
    input.value = nameOf(choice);
  };
  const pick = (focus: Focus): void => {
    close();
    input.blur();
    onPick(focus);
  };
  const option = (focus: Focus): HTMLElement => {
    const id = `${LIST_ID}-${String(entries.length)}`;
    const node = h("div", { id, textContent: nameOf(focus) });
    node.setAttribute(ROLE, "option");
    node.addEventListener("click", () => {
      pick(focus);
    });
    entries.push({ node, focus });
    return node;
  };
  const open = (query: string): void => {
    entries = [];
    list.replaceChildren(...listContent(h, groupsFor(shows, query), option));
    list.hidden = false;
    input.setAttribute(EXPANDED, "true");
    // A search marks its first match, or nothing when no show matches. The full list marks the current choice.
    const firstMatch = entries.length > 1 ? 1 : -1;
    const current = entries.findIndex(({ focus }) => focus?.id === choice?.id);
    mark(query.trim() ? firstMatch : current);
  };
  const move = (step: number): void => {
    mark(Math.max(0, Math.min(marked + step, entries.length - 1)));
  };
  const pickMarked = (): void => {
    const entry = entries[marked];
    if (entry) pick(entry.focus);
  };
  listenTo(input, { open, close, move, pickMarked });
  return {
    element,
    set(next, listed) {
      choice = next;
      shows = listed ?? shows;
      input.disabled = !shows.length;
      close();
    },
  };
}

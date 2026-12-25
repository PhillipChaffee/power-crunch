import { vi } from "vitest";
import type { Show } from "../../src/shows";
import { createOverlay, type OverlayOptions } from "../../src/ui";
import { createPage, dashboard } from "./page";

/**
 * Opens the dashboard on an empty page, with spies for its event handlers.
 * @param options - Overrides, for example the first checkbox state or the selected show.
 * @returns The page, the dashboard handle, the spies, and a reader for what the user sees.
 */
export function openDashboard(options: Partial<OverlayOptions> = {}) {
  const page = createPage();
  const handlers = {
    onClose: vi.fn<() => void>(),
    onRefresh: vi.fn<() => void>(),
    onToggle: vi.fn<OverlayOptions["onToggle"]>(),
    onFocus: vi.fn<OverlayOptions["onFocus"]>(),
  };
  const ui = createOverlay(page, {
    settings: { anilist: true, crunchyroll: true, useHistory: false },
    focus: null,
    ...handlers,
    ...options,
  });
  return { page, ui, handlers, view: dashboard(page) };
}

/**
 * Builds a completed show with no poster and no categories.
 * @param id - The series id.
 * @param title - The title that the picker lists.
 * @param extra - Fields that the test cares about.
 * @returns An entry for the picker, the banner, or a card name.
 */
export function show(
  id: string,
  title: string,
  extra: Partial<Show> = {},
): Show {
  return {
    id,
    title,
    status: "completed",
    favorite: false,
    poster: null,
    categories: [],
    ...extra,
  };
}

const IRON_TIDE = show("TIDE", "Iron Tide", {
  favorite: true,
  poster: "/poster/1.svg",
  categories: ["Action", "Adventure", "Shonen", "Fantasy"],
});
const HOLLOW_SIGNAL = show("HOLLOW", "Hollow Signal", { status: "dropped" });
/** Shows of every status, out of alphabetical order, with one favorite. */
export const SHOWS = {
  IRON_TIDE,
  HOLLOW_SIGNAL,
  all: [
    show("TEA", "Tea Break Committee"),
    show("MOSS", "Moss and Ember", { status: "watching" }),
    HOLLOW_SIGNAL,
    show("ORBIT", "Orbital Decay", { status: "planned" }),
    show("STORM", "Stormbreak Academy"),
    IRON_TIDE,
    show("BAKE", "Lazy Sunday Bakery", { status: "watching" }),
    show("ASH", "Ashen Vanguard", { status: "planned" }),
    show("BLADE", "blade of the Ninth Sun"),
  ],
};

import type { Catalog } from "./catalog";
import { weightOfOthers, type SeenSeries, type Status } from "./seen";

export const STATUS_NAMES: Record<Status, string> = {
  completed: "Completed",
  watching: "Watching",
  planned: "Planned",
  dropped: "Dropped",
};

/** What the dashboard knows about one series on the lists, for the picker and the banner. */
export interface Show {
  id: string;
  title: string;
  status: Status;
  favorite: boolean;
  poster: string | null;
  categories: string[];
}

/** The selected show, or null for all shows. It lives in memory for one open dashboard and is never saved. */
export type Focus = Show | null;

/** How the selected show stands among the lists of one run. */
export interface Standing {
  show: Show;
  /** The number of other series on the lists. */
  others: number;
  /** True when no other series has a positive weight, so that the selected show alone shapes the picks. */
  alone: boolean;
}

/**
 * Lists the series that the user can select.
 * @param seen - The series of the lists. A series with no title cannot be named, so it is left out.
 * @param catalog - Supplies the poster and the categories. A series outside the catalog has neither.
 * @returns One show for each named series, in list order.
 */
export function listShows(seen: SeenSeries[], catalog: Catalog): Show[] {
  return seen.flatMap(({ id, title, status, favorite }) => {
    const series = catalog.byId.get(id);
    const poster = series?.poster ?? null;
    const categories = series?.categories ?? [];
    return title ? [{ id, title, status, favorite, poster, categories }] : [];
  });
}

/**
 * Finds the selected show on the lists of a run.
 * @param seen - The series of the lists, with the weights that they have when no show is selected.
 * @param shows - The shows from `listShows` for the same lists.
 * @param focus - The show that the user selected, possibly on other lists. The watch history setting changes the lists and the status of a series.
 * @returns The show as these lists have it, with what the other series weigh, or null when nothing is selected or the lists do not hold the show.
 */
export function standingOf(
  seen: SeenSeries[],
  shows: Show[],
  focus: Focus,
): Standing | null {
  const show = shows.find(({ id }) => id === focus?.id);
  return show
    ? {
        show,
        others: seen.length - 1,
        alone: weightOfOthers(seen, show.id) === 0,
      }
    : null;
}

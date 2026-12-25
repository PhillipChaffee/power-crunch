import { posterBox } from "./card";
import type { Build } from "./dom";
import { FOCUS } from "./seen";
import { STATUS_NAMES, type Show, type Standing } from "./shows";

const CATEGORY_COUNT = 3;

/**
 * Says how much the selected show counts against the other series.
 * @param standing - What the lists say about the other series.
 * @returns One sentence for the banner.
 */
function swayOf(standing: Standing): string {
  if (standing.alone) return "It is the only show that shapes these picks.";
  const others =
    standing.others === 1
      ? "your other show"
      : `your other ${String(standing.others)} shows together`;
  return `It counts ${FOCUS.saidAs} as much as ${others}.`;
}

/**
 * Draws what the banner says about the selected show.
 * @param h - The element factory.
 * @param show - The selected show.
 * @param standing - Null until the lists are loaded. The line about the other series is left out until then.
 * @returns The poster, then the title line, the line with the status and up to three categories, and the line about the other series.
 */
export function bannerParts(
  h: Build,
  show: Show,
  standing: Standing | null,
): HTMLElement[] {
  const facts = [
    STATUS_NAMES[show.status],
    show.favorite && "Favorite",
    show.categories.slice(0, CATEGORY_COUNT).join(", "),
  ].filter(Boolean);
  return [
    posterBox(h, show.poster),
    h("div", {}, [
      h("p", { className: "more", textContent: `More like ${show.title}` }),
      h("p", { textContent: facts.join(" · ") }),
      ...(standing ? [h("p", { textContent: swayOf(standing) })] : []),
    ]),
  ];
}

import { STAR_COUNT } from "./catalog";
import type { Build } from "./dom";
import type { Recommendation } from "./recommend";

const STARS = "★★★★★";
const PERCENT = 100;

const percent = (fraction: number): number =>
  Math.round(Math.min(1, Math.max(0, fraction)) * PERCENT);

/**
 * Draws the poster of a series.
 * @param h - The element factory.
 * @param source - The address of the image, or null when the series has none.
 * @returns The image, or an empty box of the same size.
 */
export function posterBox(h: Build, source: string | null): HTMLElement {
  return source
    ? h("img", { className: "poster", src: source, alt: "", loading: "lazy" })
    : h("div", { className: "poster" });
}

/**
 * Draws a star rating as a lit row of stars over a dim one.
 * @param h - The element factory.
 * @param rating - Crunchyroll stars. A value above 5 lights all stars.
 * @returns The rating line.
 */
function stars(h: Build, rating: number): HTMLElement {
  const lit = h("span", { className: "lit", textContent: STARS });
  lit.style.width = `${String((Math.min(rating, STAR_COUNT) / STAR_COUNT) * PERCENT)}%`;
  return h("p", { className: "rating", title: "Crunchyroll star rating" }, [
    h("span", { className: "stars", textContent: STARS }, [lit]),
    h("span", { className: "rating-value", textContent: rating.toFixed(1) }),
  ]);
}

/**
 * Draws the lines that say why a series was picked.
 * @param h - The element factory.
 * @param reasons - The seen series and the tags behind the pick. A pick can have neither.
 * @returns One line for the series and one for the tags. Each series name is inline text that carries the series id, so that the line wraps as one paragraph. A button cannot wrap, because a browser lays it out as one block.
 */
function reasonLines(
  h: Build,
  reasons: Recommendation["reasons"],
): HTMLElement[] {
  const names = reasons.seeds.flatMap(({ id, title }, i) => {
    const name = h("span", { className: "seed", textContent: title });
    name.dataset["id"] = id;
    return [...(i ? [", "] : []), name];
  });
  return [
    ...(names.length ? [["Because you watched ", ...names]] : []),
    ...(reasons.tags.length ? [[`Tags: ${reasons.tags.join(", ")}`]] : []),
  ].map((line) => h("p", { className: "reason" }, line));
}

/**
 * Writes a count with its noun, such as "1 episode" or "12 episodes".
 * @param count - The number of things.
 * @param noun - The singular noun. It must form its plural with an "s".
 * @returns The count and the noun in the right number.
 */
export const counted = (count: number, noun: string): string =>
  `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

/**
 * Draws one recommendation.
 * @param h - The element factory.
 * @param recommendation - A series with no poster gets an empty box. A series with no rating gets no stars.
 * @returns The card, with a link that opens the series in a new tab.
 */
export function card(h: Build, recommendation: Recommendation): HTMLElement {
  const { series, score, parts, reasons } = recommendation;
  const fill = h("div", { className: "fill" });
  fill.style.width = `${String(percent(score))}%`;
  const meta = [
    series.year,
    series.episodeCount && counted(series.episodeCount, "episode"),
  ]
    .filter(Boolean)
    .join(" · ");
  const scoreTitle = `Crowd ${String(percent(parts.crowd))}, taste ${String(percent(parts.taste))}, quality ${String(percent(parts.quality))}`;
  return h("article", { className: "card" }, [
    posterBox(h, series.poster),
    h("div", { className: "body" }, [
      h("a", {
        className: "title",
        href: `/series/${encodeURIComponent(series.id)}/${encodeURIComponent(series.slug)}`,
        target: "_blank",
        rel: "noopener",
        title: series.description,
        textContent: series.title,
      }),
      h("p", { className: "meta", textContent: meta }),
      ...(series.rating ? [stars(h, series.rating)] : []),
      h("div", { className: "score", title: scoreTitle }, [
        h("div", { className: "bar" }, [fill]),
        h("span", { textContent: String(percent(score)) }),
      ]),
      ...reasonLines(h, reasons),
    ]),
  ]);
}

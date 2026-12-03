import { STAR_COUNT } from "./catalog";
import type { Recommendation } from "./recommend";
import type { Status } from "./seen";

export const HOST_ID = "power-crunch-host";
export const CLOSE_EVENT = "power-crunch:close";

/** The data source behind the picks. */
export type Mode = "anilist" | "crunchyroll-only";

const MODE_TEXT: Record<Mode, string> = {
  anilist:
    "Engine: AniList crowd recommendations, ranked with your tag profile.",
  "crunchyroll-only":
    'Engine: Crunchyroll only. This page could not reach AniList, so the picks come from Crunchyroll "similar series" lists and categories.',
};

const STARS = "★★★★★";
const PERCENT = 100;
const STATUS_LABELS: [Status, string][] = [
  ["completed", "Completed"],
  ["watching", "Watching"],
  ["planned", "Planned"],
  ["dropped", "Dropped"],
];

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.overlay {
  position: fixed; inset: 0; z-index: 2147483647; overflow-y: auto; padding: 24px clamp(16px, 4vw, 56px) 48px;
  background: #0b0b0d; color: #f1f1f1;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
h1 { margin: 0 auto 0 0; font-size: 22px; font-weight: 700; color: #ff640a; }
button {
  font: inherit; font-weight: 600; color: #f1f1f1; background: #23252b; border: 1px solid #4a4e58;
  border-radius: 4px; padding: 8px 14px; cursor: pointer;
}
button:hover, button:focus-visible { border-color: #ff640a; color: #ff640a; outline: none; }
a { color: #ff9a57; }
.rating { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; font-size: 13px; color: #dadada; }
.stars { position: relative; display: inline-block; color: #3a3a42; letter-spacing: 1px; }
.stars .lit { position: absolute; inset: 0 auto 0 0; overflow: hidden; white-space: nowrap; color: #ffb400; }
.toggle { display: flex; align-items: center; gap: 6px; color: #a0a0a0; cursor: pointer; }
.mode, .progress, .notice, .summary { margin: 0 0 10px; }
.mode { color: #a0a0a0; }
.mode[data-mode="crunchyroll-only"] { color: #ffd166; }
.progress { color: #2abdbb; }
.notice { font-size: 16px; padding: 16px; background: #141519; border-left: 3px solid #ff640a; }
.summary { color: #dadada; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; margin-top: 20px; }
.card { display: flex; gap: 12px; padding: 12px; background: #141519; border-radius: 6px; min-width: 0; }
.poster { flex: 0 0 96px; width: 96px; height: 144px; object-fit: cover; border-radius: 4px; background: #23252b; }
.body { min-width: 0; flex: 1; }
.title { display: block; font-size: 15px; font-weight: 700; color: #ffffff; text-decoration: none; }
.title:hover, .title:focus-visible { color: #ff640a; }
.meta, .reason { margin: 4px 0 0; color: #a0a0a0; font-size: 12.5px; }
.reason { color: #dadada; }
.score { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #a0a0a0; }
.bar { flex: 1; height: 6px; background: #23252b; border-radius: 3px; overflow: hidden; }
.fill { height: 100%; background: #ff640a; }
[hidden] { display: none; }
`;

/** The part of the page that the dashboard draws on. */
export interface OverlayPage {
  document: Document;
  CSSStyleSheet: typeof CSSStyleSheet;
}

/** The state that the dashboard opens with and the events that it reports. */
export interface OverlayOptions {
  /** Runs after the dashboard left the page, by button, by Escape, or by a second click on the bookmark. */
  onClose: () => void;
  onRefresh: () => void;
  onToggleHistory: (checked: boolean) => void;
  useHistory: boolean;
}

/** The handle that the run uses to fill the dashboard. */
export interface Overlay {
  close: () => void;
  /** A null step hides the progress line. A null count shows the step with no number. */
  setProgress: (step: string | null, remaining?: number | null) => void;
  setMode: (name: Mode) => void;
  setSummary: (summary: {
    counts: Record<Status, number>;
    topTags: string[];
  }) => void;
  setRecommendations: (recommendations: Recommendation[]) => void;
  showNotice: (text: string, link?: { href: string; label: string }) => void;
}

type Build = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  props?: Partial<HTMLElementTagNameMap[Tag]>,
  children?: (Node | string)[],
) => HTMLElementTagNameMap[Tag];

const percent = (fraction: number): number =>
  Math.round(Math.min(1, Math.max(0, fraction)) * PERCENT);

const show = (element: HTMLElement, text: string | null): void => {
  Object.assign(element, { textContent: text, hidden: !text });
};

/**
 * Makes the element factory of a document. Text reaches the page only as text nodes and properties, never as markup.
 * @param doc - The document that owns the new elements.
 * @returns A function that creates an element, assigns its properties, and appends its children.
 */
function builder(doc: Document): Build {
  return (tag, props = {}, children = []) => {
    const element = Object.assign(doc.createElement(tag), props);
    element.append(...children);
    return element;
  };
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
 * Draws one recommendation.
 * @param h - The element factory.
 * @param recommendation - A series with no poster gets an empty box. A series with no rating gets no stars.
 * @returns The card, with a link that opens the series in a new tab.
 */
function card(h: Build, recommendation: Recommendation): HTMLElement {
  const { series, score, parts, reasons } = recommendation;
  const poster = series.poster
    ? h("img", {
        className: "poster",
        src: series.poster,
        alt: "",
        loading: "lazy",
      })
    : h("div", { className: "poster" });
  const fill = h("div", { className: "fill" });
  fill.style.width = `${String(percent(score))}%`;
  const meta = [
    series.year,
    series.episodeCount && `${String(series.episodeCount)} episodes`,
  ]
    .filter(Boolean)
    .join(" · ");
  const reasonLines = [
    reasons.seeds.length && `Because you watched ${reasons.seeds.join(", ")}`,
    reasons.tags.length && `Tags: ${reasons.tags.join(", ")}`,
  ].filter((line) => typeof line === "string");
  const scoreTitle = `Crowd ${String(percent(parts.crowd))}, taste ${String(percent(parts.taste))}, quality ${String(percent(parts.quality))}`;
  return h("article", { className: "card" }, [
    poster,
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
      ...reasonLines.map((textContent) =>
        h("p", { className: "reason", textContent }),
      ),
    ]),
  ]);
}

/**
 * Creates the elements of the dashboard, not yet attached to the page.
 * @param h - The element factory.
 * @param useHistory - The first state of the watch history checkbox.
 * @returns The elements that change later, and `overlay`, the root that holds them all.
 */
function buildParts(
  h: Build,
  useHistory: boolean,
): Record<
  "mode" | "progress" | "notice" | "summary" | "grid" | "overlay",
  HTMLElement
> & {
  refreshButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
  historyBox: HTMLInputElement;
} {
  const mode = h("p", { className: "mode", hidden: true });
  const progress = h("p", { className: "progress", hidden: true });
  const notice = h("p", { className: "notice", hidden: true });
  const summary = h("p", { className: "summary", hidden: true });
  const grid = h("div", { className: "grid" });
  const refreshButton = h("button", {
    type: "button",
    textContent: "Refresh data",
  });
  const closeButton = h("button", { type: "button", textContent: "Close" });
  const historyBox = h("input", { type: "checkbox", checked: useHistory });
  const historyToggle = h("label", { className: "toggle" }, [
    historyBox,
    "Use watch history for recommendations",
  ]);
  const overlay = h("div", { className: "overlay" }, [
    h("header", {}, [
      h("h1", { textContent: "Power Crunch" }),
      historyToggle,
      refreshButton,
      closeButton,
    ]),
    mode,
    progress,
    notice,
    summary,
    grid,
  ]);
  return {
    mode,
    progress,
    notice,
    summary,
    grid,
    overlay,
    refreshButton,
    closeButton,
    historyBox,
  };
}

/**
 * Wraps the dashboard in a shadow root, so that page styles and dashboard styles cannot reach each other.
 * @param page - Supplies the stylesheet constructor. The styles are adopted, so no style element is injected.
 * @param h - The element factory.
 * @param overlay - The root element of the dashboard.
 * @returns The host element, not yet attached to the page.
 */
function createHost(
  page: OverlayPage,
  h: Build,
  overlay: HTMLElement,
): HTMLElement {
  const host = h("div", { id: HOST_ID });
  const shadow = host.attachShadow({ mode: "open" });
  const sheet = new page.CSSStyleSheet();
  sheet.replaceSync(CSS);
  shadow.adoptedStyleSheets = [sheet];
  shadow.append(overlay);
  return host;
}

/**
 * Opens the dashboard on top of the page.
 * @param page - The page to draw on. The host element also closes the dashboard when it receives `CLOSE_EVENT`.
 * @param options - The first checkbox state and the event handlers.
 * @returns The handle that fills and closes the dashboard.
 */
export function createOverlay(
  page: OverlayPage,
  options: OverlayOptions,
): Overlay {
  const doc = page.document;
  const h = builder(doc);
  const parts = buildParts(h, options.useHistory);
  const host = createHost(page, h, parts.overlay);

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };
  const close = (): void => {
    doc.removeEventListener("keydown", onKey);
    host.remove();
    options.onClose();
  };

  parts.refreshButton.addEventListener("click", options.onRefresh);
  parts.historyBox.addEventListener("change", () => {
    options.onToggleHistory(parts.historyBox.checked);
  });
  parts.closeButton.addEventListener("click", close);
  host.addEventListener(CLOSE_EVENT, close);
  doc.addEventListener("keydown", onKey);
  doc.body.append(host);

  return {
    close,
    setProgress(step, remaining) {
      const count =
        remaining == null ? "" : ` ${String(remaining)} requests left`;
      show(parts.progress, step && `${step}…${count}`);
    },
    setMode(name) {
      show(parts.mode, MODE_TEXT[name]);
      parts.mode.dataset["mode"] = name;
    },
    setSummary({ counts, topTags }) {
      const statusText = STATUS_LABELS.filter(([status]) => counts[status]).map(
        ([status, label]) => `${label} ${String(counts[status])}`,
      );
      const tagText = topTags.length
        ? `. Your top tags: ${topTags.join(", ")}.`
        : "";
      show(parts.summary, `${statusText.join(" · ")}${tagText}`);
    },
    setRecommendations(recommendations) {
      parts.grid.replaceChildren(
        ...recommendations.map((recommendation) => card(h, recommendation)),
      );
    },
    showNotice(text, link) {
      show(parts.notice, text);
      if (link) {
        parts.notice.append(
          " ",
          h("a", { href: link.href, textContent: link.label }),
        );
      }
    },
  };
}

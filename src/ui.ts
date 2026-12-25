import { bannerParts } from "./banner";
import { card, counted } from "./card";
import { builder, type Build } from "./dom";
import type { ProgressLine } from "./http";
import { createPicker, type Picker } from "./picker";
import type { Recommendation } from "./recommend";
import type { Status } from "./seen";
import type { Settings } from "./settings";
import { STATUS_NAMES, type Focus, type Show, type Standing } from "./shows";
import { CSS } from "./styles";

export const HOST_ID = "power-crunch-host";
export const CLOSE_EVENT = "power-crunch:close";

const SUMMARY_ORDER: Status[] = ["completed", "watching", "planned", "dropped"];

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
  /** Runs when the user changes a checkbox of the settings row. */
  onToggle: (setting: keyof Settings, checked: boolean) => void;
  settings: Settings;
  /** The show that is selected when the dashboard opens, or null for all shows. */
  focus: Focus;
  /** Runs when the user selects another show, or all shows with null. It does not run for the choice that is already current. */
  onFocus: (focus: Focus) => void;
}

/** The handle that the run uses to fill the dashboard. */
export interface Overlay {
  close: () => void;
  /** Opens a progress line for one reader. The dashboard shows the lines of all readers that are at work, in the order in which the lines were opened. Readers that work at the same time must not share a line, because the last writer would hide the others, even after it is done. */
  progressLine: () => ProgressLine;
  /** Removes every progress line, because the run ended. A line that was opened before cannot show again. */
  clearProgress: () => void;
  /** Shows one line above the progress line. Null hides it. */
  setStatus: (text: string | null) => void;
  /** The summary line gives way to the banner while one show is selected. */
  setSummary: (summary: {
    counts: Record<Status, number>;
    topTags: string[];
  }) => void;
  setRecommendations: (recommendations: Recommendation[]) => void;
  /**
   * Gives the dashboard the series of the lists once they are loaded. From then on the picker and the names on the cards select a show.
   * A null standing means that all shows shape the picks, so the banner goes away.
   */
  setShows: (shows: Show[], standing: Standing | null) => void;
  showNotice: (text: string, link?: { href: string; label: string }) => void;
}

const show = (element: HTMLElement, text: string | null): void => {
  Object.assign(element, { textContent: text, hidden: !text });
};

/**
 * Draws the settings row: the show picker, the two source checkboxes as one group, then the watch history checkbox.
 * @param h - The element factory.
 * @param options - Supplies the first state of each checkbox and the handler that a change is reported to.
 * @param picker - The searchable list of shows.
 * @returns The row, with a listener on each checkbox.
 */
function settingsRow(
  h: Build,
  options: Pick<OverlayOptions, "settings" | "onToggle">,
  picker: Picker,
): HTMLElement {
  const toggle = (setting: keyof Settings, text: string): HTMLElement => {
    const box = h("input", {
      type: "checkbox",
      checked: options.settings[setting],
    });
    box.addEventListener("change", () => {
      options.onToggle(setting, box.checked);
    });
    return h("label", { className: "toggle" }, [box, text]);
  };
  return h("div", { className: "settings" }, [
    picker.element,
    h("span", { className: "group", role: "group", ariaLabel: "Sources" }, [
      h("span", {
        className: "label",
        ariaHidden: "true",
        textContent: "Sources",
      }),
      toggle("anilist", "AniList"),
      toggle("crunchyroll", "Crunchyroll"),
    ]),
    toggle("useHistory", "Use watch history for recommendations"),
  ]);
}

/**
 * Writes the summary line.
 * @param summary - The number of series in each status, and the strongest tags of the taste profile.
 * @returns The statuses that have series, then the tags when there are any.
 */
function summaryText(summary: Parameters<Overlay["setSummary"]>[0]): string {
  const { counts, topTags } = summary;
  const statusText = SUMMARY_ORDER.filter((status) => counts[status]).map(
    (status) => `${STATUS_NAMES[status]} ${String(counts[status])}`,
  );
  const tagText = topTags.length
    ? `. Your top tags: ${topTags.join(", ")}.`
    : "";
  return `${statusText.join(" · ")}${tagText}`;
}

/** The parts of the dashboard that show and change the selected show. */
interface FocusView {
  picker: Picker;
  banner: HTMLElement;
  /** Tells whether one show is selected. */
  focused: () => boolean;
  setShows: Overlay["setShows"];
  /** Makes each name on the cards that is a show of the lists select that show, by click and by keyboard. Every other name stays plain text. */
  armSeeds: (grid: HTMLElement) => void;
}

/**
 * Creates the picker and the banner, and remembers which show is selected.
 * The picker, the names on the cards, and the way back on the banner all select through one function, so a choice that is already current is never reported.
 * @param h - The element factory.
 * @param options - Supplies the show that is selected at first and the handler that another choice is reported to.
 * @returns The two elements and the functions that keep them up to date. Until the shows are set, the picker is off and the banner has no line about the other series.
 */
function createFocusView(
  h: Build,
  options: Pick<OverlayOptions, "focus" | "onFocus">,
): FocusView {
  let current = options.focus;
  let known = new Map<string, Show>();
  const select = (next: Focus): void => {
    if (next?.id !== current?.id) options.onFocus(next);
  };
  const picker = createPicker(h, select);
  const banner = h("div", { className: "banner" });
  const back = h("button", {
    type: "button",
    textContent: "Back to all shows",
  });
  back.addEventListener("click", () => {
    select(null);
  });
  const draw = (standing: Standing | null, shows?: Show[]): void => {
    picker.set(current, shows);
    banner.hidden = !current;
    banner.replaceChildren(
      ...(current ? [...bannerParts(h, current, standing), back] : []),
    );
  };
  draw(null);
  return {
    picker,
    banner,
    focused: () => current !== null,
    setShows(shows, standing) {
      known = new Map(shows.map((listed) => [listed.id, listed]));
      current = standing?.show ?? null;
      draw(standing, shows);
    },
    armSeeds(grid) {
      for (const seed of grid.querySelectorAll<HTMLElement>(".seed")) {
        const listed = known.get(seed.dataset["id"] as string);
        if (!listed) continue;
        seed.setAttribute("role", "button");
        seed.tabIndex = 0;
        seed.onclick = () => {
          select(listed);
        };
        seed.onkeydown = (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          // Space would scroll the page.
          event.preventDefault();
          select(listed);
        };
      }
    },
  };
}

/**
 * Creates the elements of the dashboard, not yet attached to the page.
 * @param h - The element factory.
 * @param settings - The settings row.
 * @param banner - The banner of the selected show. It takes the place of the summary line.
 * @returns The elements that change later, and `overlay`, the root that holds them all.
 */
function buildParts(
  h: Build,
  settings: HTMLElement,
  banner: HTMLElement,
): Record<
  "status" | "progress" | "notice" | "summary" | "grid" | "overlay",
  HTMLElement
> & {
  refreshButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
} {
  const status = h("p", { className: "status", hidden: true });
  const progress = h("p", { className: "progress", hidden: true });
  const notice = h("p", { className: "notice", hidden: true });
  const summary = h("p", { className: "summary", hidden: true });
  const grid = h("div", { className: "grid" });
  const refreshButton = h("button", {
    type: "button",
    textContent: "Refresh data",
  });
  const closeButton = h("button", { type: "button", textContent: "Close" });
  const overlay = h("div", { className: "overlay" }, [
    h("header", {}, [
      h("h1", { textContent: "Power Crunch" }),
      refreshButton,
      closeButton,
    ]),
    settings,
    status,
    progress,
    notice,
    banner,
    summary,
    grid,
  ]);
  return {
    status,
    progress,
    notice,
    summary,
    grid,
    overlay,
    refreshButton,
    closeButton,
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
 * Keeps one progress line for each reader that is at work.
 * @param draw - Receives all lines as one text, with a line break between two lines. The text is empty when no reader is at work.
 * @returns The progress functions of the dashboard.
 */
function createProgress(
  draw: (text: string) => void,
): Pick<Overlay, "progressLine" | "clearProgress"> {
  const lines: { text?: string | null }[] = [];
  const redraw = (): void => {
    draw(lines.flatMap(({ text }) => text ?? []).join("\n"));
  };
  return {
    progressLine() {
      const line: (typeof lines)[number] = {};
      lines.push(line);
      return (step, remaining) => {
        const count =
          remaining == null ? "" : ` ${counted(remaining, "request")} left`;
        line.text = step && `${step}…${count}`;
        redraw();
      };
    },
    clearProgress() {
      lines.length = 0;
      redraw();
    },
  };
}

/**
 * Opens the dashboard on top of the page.
 * @param page - The page to draw on. The host element also closes the dashboard when it receives `CLOSE_EVENT`.
 * @param options - The first state of the checkboxes and the event handlers.
 * @returns The handle that fills and closes the dashboard.
 */
export function createOverlay(
  page: OverlayPage,
  options: OverlayOptions,
): Overlay {
  const doc = page.document;
  const h = builder(doc);
  const focus = createFocusView(h, options);
  const settings = settingsRow(h, options, focus.picker);
  const parts = buildParts(h, settings, focus.banner);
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
  parts.closeButton.addEventListener("click", close);
  host.addEventListener(CLOSE_EVENT, close);
  doc.addEventListener("keydown", onKey);
  doc.body.append(host);

  return {
    close,
    ...createProgress((text) => {
      show(parts.progress, text);
    }),
    setStatus(text) {
      show(parts.status, text);
    },
    setSummary(summary) {
      show(parts.summary, focus.focused() ? null : summaryText(summary));
    },
    setRecommendations(recommendations) {
      parts.grid.replaceChildren(
        ...recommendations.map((recommendation) => card(h, recommendation)),
      );
      focus.armSeeds(parts.grid);
    },
    setShows(shows, standing) {
      focus.setShows(shows, standing);
      focus.armSeeds(parts.grid);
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

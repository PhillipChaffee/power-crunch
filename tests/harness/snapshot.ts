// Reads the open dashboard in Chrome the way a user sees it, for tests/harness/page.ts.
import { nameLayout, type NameLayout } from "./names.js";

const HOST_ID = "power-crunch-host";
const POLL_MS = 50;
export const TOGGLES = ".settings .toggle";

/** One recommendation card as the user sees it. */
interface CardSnapshot extends NameLayout {
  title: string | null;
  href: string | null;
  poster: string | null;
  meta: string | null;
  rating: string | null;
  litStars: string | null;
  score: number;
  barWidth: string;
  reasons: (string | null)[];
}

/** The dashboard as the user sees it. */
export interface Snapshot {
  status: string | null;
  summary: string | null;
  notice: string | null;
  noticeLink: string | null;
  /** The text of each header part, in order. */
  header: (string | null)[];
  /** The labels of the settings row that are checked, in row order. */
  checked: (string | null)[];
  /** The labels of the settings row that are not checked, in row order. */
  unchecked: (string | null)[];
  /** The text of each button that is not a name on a card. */
  buttons: (string | null)[];
  /** The text in the show picker, and whether it is off. */
  picker: { value: string; disabled: boolean };
  /** The rows of the open list of the picker, top to bottom. Empty when the list is closed. */
  listed: (string | null)[];
  /** The lines of the banner. Empty when no show is selected. */
  banner: (string | null)[];
  /** The text of the part of the dashboard that has the keyboard focus, or null when no part has it. */
  focused: string | null;
  cards: CardSnapshot[];
  injectedStyleOrScript: number;
  styleSheets: number;
  cachedKeys: number;
  foreignKeys: number;
}

/**
 * Finds the dashboard.
 * @returns Its shadow root, or null when the dashboard is closed.
 */
export function overlay(): ShadowRoot | null {
  return document.getElementById(HOST_ID)?.shadowRoot ?? null;
}

/**
 * Finds the dashboard for a step that needs it.
 * @returns Its shadow root.
 * @throws {Error} When the dashboard is closed.
 */
export function openOverlay(): ShadowRoot {
  const root = overlay();
  if (!root) throw new Error("The dashboard is not open");
  return root;
}

/**
 * Finds one element that must exist.
 * @param root - Where to look.
 * @param selector - Selects the element.
 * @returns The first match.
 * @throws {Error} When nothing matches.
 */
export function within(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Nothing matches ${selector}`);
  return element;
}

/**
 * Reads a line of the dashboard.
 * @param selector - Selects the line.
 * @returns Its text, or null when the line is hidden or the dashboard is closed.
 */
export function visibleText(selector: string): string | null {
  const element = overlay()?.querySelector<HTMLElement>(selector);
  return element && !element.hidden ? element.textContent : null;
}

const texts = (selector: string): (string | null)[] =>
  [...openOverlay().querySelectorAll(selector)].map((el) => el.textContent);

/**
 * Finds the input of the show picker.
 * @returns The input of the open dashboard.
 */
export function picker(): HTMLInputElement {
  return within(openOverlay(), ".picker input") as HTMLInputElement;
}

/**
 * Tells whether a run has ended.
 * @returns True when the dashboard is open, shows no progress, and shows a notice or a card.
 */
export function settled(): boolean {
  return (
    overlay() !== null &&
    visibleText(".progress") === null &&
    (Boolean(visibleText(".notice")) ||
      overlay()?.querySelector(".card") !== null)
  );
}

/**
 * Waits until the page reaches a state.
 * @param condition - Checked every 50 ms, or as often as `everyMs` says. Chrome runs the page on virtual time, so the wait costs no real time.
 * @param everyMs - The time between two checks.
 */
export async function waitUntil(
  condition: () => boolean,
  everyMs = POLL_MS,
): Promise<void> {
  while (!condition()) {
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

/**
 * Reads one card.
 * @param card - The card element.
 * @returns The text and attributes that a user can see or follow.
 */
function cardSnapshot(card: HTMLElement): CardSnapshot {
  const title = within(card, ".title");
  return {
    title: title.textContent,
    href: title.getAttribute("href"),
    poster: card.querySelector("img.poster")?.getAttribute("src") ?? null,
    meta: within(card, ".meta").textContent,
    rating: card.querySelector(".rating-value")?.textContent ?? null,
    litStars:
      card.querySelector<HTMLElement>(".stars .lit")?.style.width ?? null,
    score: Number(within(card, ".score span").textContent),
    barWidth: within(card, ".fill").style.width,
    reasons: [...card.querySelectorAll(".reason")].map(
      (reason) => reason.textContent,
    ),
    ...nameLayout(card),
  };
}

/**
 * Reads the open dashboard and the state of `localStorage`.
 * @returns What the user sees, and counts that show how the dashboard is built.
 */
export function snapshot(): Snapshot {
  const root = openOverlay();
  const keys = Object.keys(localStorage);
  const cached = keys.filter((key) => key.startsWith("powerCrunch:"));
  const toggles = [...root.querySelectorAll(TOGGLES)];
  const labelsWhere = (checked: boolean): (string | null)[] =>
    toggles
      .filter(
        (toggle) => within(toggle, "input").matches(":checked") === checked,
      )
      .map((toggle) => toggle.textContent);
  return {
    status: visibleText(".status"),
    summary: visibleText(".summary"),
    notice: visibleText(".notice"),
    noticeLink:
      root.querySelector<HTMLAnchorElement>(".notice a")?.href ?? null,
    header: [...root.querySelectorAll("header > *")].map(
      (part) => part.textContent,
    ),
    checked: labelsWhere(true),
    unchecked: labelsWhere(false),
    buttons: texts("button"),
    picker: { value: picker().value, disabled: picker().disabled },
    listed: texts(".list:not([hidden]) :is([role=option], .heading, .none)"),
    banner: texts(".banner:not([hidden]) p"),
    focused: root.activeElement?.textContent ?? null,
    cards: [...root.querySelectorAll<HTMLElement>(".card")].map(cardSnapshot),
    injectedStyleOrScript: root.querySelectorAll("style, script").length,
    styleSheets: root.adoptedStyleSheets.length,
    cachedKeys: cached.length,
    foreignKeys: keys.length - cached.length,
  };
}

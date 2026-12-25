import { Window } from "happy-dom";
import type { PageWindow } from "../../src/main";
import { HOST_ID } from "../../src/ui";
import { createFakeStorage } from "./fake-backend";

/** What a test decides about the page that the bookmark runs on. */
export interface PageOptions {
  hostname?: string;
  fetch?: PageWindow["fetch"];
  /** The page cookies, each as "name=value". */
  cookies?: string[];
  clientId?: string;
}

/**
 * Creates a page with a real DOM (happy-dom) and fake browser services.
 * Timers fire on the next turn of the event loop, so request spacing costs no test time.
 * @param options - By default the page is www.crunchyroll.com and every fetch fails.
 * @returns The window for `start`, with an empty in-memory `localStorage`.
 */
export function createPage(options: PageOptions = {}): PageWindow {
  const { hostname = "www.crunchyroll.com", cookies = [] } = options;
  const window = new Window({ url: `https://${hostname}/` });
  for (const cookie of cookies) window.document.cookie = cookie;
  return {
    document: window.document as unknown as Document,
    CSSStyleSheet: window.CSSStyleSheet as unknown as typeof CSSStyleSheet,
    Event: window.Event as unknown as typeof Event,
    setTimeout: (handler) => setTimeout(handler, 0),
    localStorage: createFakeStorage(),
    location: { hostname },
    fetch:
      options.fetch ?? (() => Promise.reject(new TypeError("Failed to fetch"))),
    crypto: { randomUUID: () => "uuid-from-crypto" },
    ...(options.clientId === undefined
      ? {}
      : {
          __APP_CONFIG__: {
            cxApiParams: { accountAuthClientId: options.clientId },
          },
        }),
  };
}

type All = <E extends HTMLElement = HTMLElement>(selector: string) => E[];

/** How a test reads and drives the controls that select one show. */
interface FocusControls {
  /** The input of the show picker. */
  picker: () => HTMLInputElement;
  /** The rows of the open list of the picker, top to bottom. A group heading starts with "# ". An empty result means that the list is closed. */
  listed: () => string[];
  /** Types into the picker as a user does: the input gets the focus, then the text. */
  search: (text: string) => void;
  /** Presses a key while the picker has the focus. */
  key: (key: string) => void;
  /** The lines of the banner, or an empty result when no show is selected. */
  banner: () => (string | null)[];
  /** Finds a button, or a name on a card that selects its show, by its text. */
  button: (text: string) => HTMLElement;
}

/**
 * Reads and drives the picker, the banner, and the buttons of the open dashboard.
 * @param page - The page that the dashboard was opened on. Its window supplies the events.
 * @param all - Finds elements in the shadow root of the dashboard.
 * @returns The controls. Each one throws when the dashboard is closed.
 */
function focusControls(
  page: Pick<PageWindow, "document">,
  all: All,
): FocusControls {
  const picker = (): HTMLInputElement => {
    const [input] = all<HTMLInputElement>(".picker input");
    if (!input) throw new Error("The dashboard has no picker");
    return input;
  };
  const fire = (type: string, extra: object = {}): void => {
    const { Event } = page.document.defaultView as unknown as {
      Event: typeof globalThis.Event;
    };
    const event = new Event(type, { bubbles: true, composed: true });
    picker().dispatchEvent(Object.assign(event, extra));
  };
  return {
    picker,
    listed: () =>
      all(".list:not([hidden]) :is([role=option], .heading, .none)").map(
        (row) => `${row.className === "heading" ? "# " : ""}${row.textContent}`,
      ),
    search: (text) => {
      picker().focus();
      picker().value = text;
      fire("input");
    },
    key: (key) => {
      fire("keydown", { key });
    },
    banner: () =>
      all(".banner:not([hidden]) p").map((line) => line.textContent),
    button: (text) => {
      const found = all("button, [role=button]").find(
        (b) => b.textContent === text,
      );
      if (!found) throw new Error(`No button says ${text}`);
      return found;
    },
  };
}

/**
 * Reads the open dashboard the way a user sees it.
 * @param page - The page that the dashboard was opened on.
 * @returns Lookups into the shadow root. `text` gives null for an element that is hidden or missing.
 */
export function dashboard(page: Pick<PageWindow, "document">): {
  isOpen: () => boolean;
  root: () => ShadowRoot;
  text: (selector: string) => string | null;
  all: All;
  /** Finds a checkbox of the settings row by the text of its label. */
  checkbox: (label: string) => HTMLInputElement;
  cardTitles: () => (string | null)[];
} & FocusControls {
  const root = (): ShadowRoot => {
    const shadow = page.document.getElementById(HOST_ID)?.shadowRoot;
    if (!shadow) throw new Error("The dashboard is not open");
    return shadow;
  };
  const all: All = <E extends HTMLElement>(selector: string) => [
    ...root().querySelectorAll<E>(selector),
  ];
  return {
    isOpen: () => page.document.getElementById(HOST_ID) !== null,
    root,
    all,
    ...focusControls(page, all),
    checkbox: (label) => {
      const box = all(".settings .toggle")
        .find((toggle) => toggle.textContent === label)
        ?.querySelector("input");
      if (!box) throw new Error(`No checkbox is labelled ${label}`);
      return box;
    },
    text: (selector) => {
      const element = root().querySelector<HTMLElement>(selector);
      return element && !element.hidden ? element.textContent : null;
    },
    cardTitles: () => all(".card .title").map((title) => title.textContent),
  };
}

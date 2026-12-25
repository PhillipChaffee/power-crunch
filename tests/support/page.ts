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

/**
 * Reads the open dashboard the way a user sees it.
 * @param page - The page that the dashboard was opened on.
 * @returns Lookups into the shadow root. `text` gives null for an element that is hidden or missing.
 */
export function dashboard(page: Pick<PageWindow, "document">): {
  isOpen: () => boolean;
  root: () => ShadowRoot;
  text: (selector: string) => string | null;
  all: (selector: string) => HTMLElement[];
  /** Finds a checkbox of the settings row by the text of its label. */
  checkbox: (label: string) => HTMLInputElement;
  cardTitles: () => (string | null)[];
} {
  const root = (): ShadowRoot => {
    const shadow = page.document.getElementById(HOST_ID)?.shadowRoot;
    if (!shadow) throw new Error("The dashboard is not open");
    return shadow;
  };
  const all = (selector: string): HTMLElement[] => [
    ...root().querySelectorAll<HTMLElement>(selector),
  ];
  return {
    isOpen: () => page.document.getElementById(HOST_ID) !== null,
    root,
    all,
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

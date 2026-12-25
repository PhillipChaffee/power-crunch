import { expect, test } from "vitest";
import type { Recommendation } from "../src/recommend";
import { CLOSE_EVENT, HOST_ID } from "../src/ui";
import { series } from "./support/builders";
import { openDashboard } from "./support/overlay";
import type { createPage } from "./support/page";
import { LABELS } from "./support/scene";

const open = openDashboard;

const pick = (extra: Partial<Recommendation> = {}): Recommendation => ({
  series: series("GPICK", {
    title: "Picked Show",
    slug: "picked show",
    description: "About the show.",
    poster: "/poster/1.svg",
    rating: 4.5,
    year: 2019,
  }),
  score: 0.64,
  parts: { crowd: 1, taste: 0.5, quality: 0.8 },
  reasons: {
    seeds: [
      { id: "TIDE", title: "Iron Tide" },
      { id: "WOLF", title: "Wolfpath" },
    ],
    tags: ["Action", "Magic"],
  },
  ...extra,
});
const press = (page: ReturnType<typeof createPage>, key: string): void => {
  page.document.dispatchEvent(
    Object.assign(new page.Event("keydown"), { key }),
  );
};

test("the dashboard opens in a shadow root with one adopted stylesheet and no injected style", () => {
  const { page, view } = open();

  expect(page.document.body.children).toHaveLength(1);
  expect(page.document.body.firstElementChild?.id).toBe(HOST_ID);
  expect(view.root().adoptedStyleSheets).toHaveLength(1);
  expect(view.all("style, script")).toStrictEqual([]);
  expect(view.all("button").map((b) => b.textContent)).toStrictEqual([
    "Refresh data",
    "Close",
  ]);
  const lines = [".status", ".progress", ".notice", ".banner", ".summary"];
  for (const line of lines) {
    expect(view.text(line)).toBeNull();
  }
});

test("the header holds the title and the buttons, and one settings row under it holds the picker and every checkbox", () => {
  const { view } = open({
    settings: { anilist: false, crunchyroll: true, useHistory: true },
  });
  const [overlay] = view.all(".overlay");
  const kinds = [...(overlay?.children ?? [])].map(
    (child) => child.className || child.localName,
  );

  expect(kinds).toStrictEqual([
    "header",
    "settings",
    "status",
    "progress",
    "notice",
    "banner",
    "summary",
    "grid",
  ]);
  expect(view.all("header > *").map((part) => part.textContent)).toStrictEqual([
    "Power Crunch",
    "Refresh data",
    "Close",
  ]);
  expect(
    view.all(".settings > *").map((part) => part.textContent),
  ).toStrictEqual([
    "Recommend from",
    "SourcesAniListCrunchyroll",
    LABELS.useHistory,
  ]);
  expect(view.all(".group > *").map((part) => part.textContent)).toStrictEqual([
    "Sources",
    LABELS.anilist,
    LABELS.crunchyroll,
  ]);
  expect(
    Object.values(LABELS).map((label) => view.checkbox(label).checked),
  ).toStrictEqual([false, true, true]);
});

const CATALOG_STEP = "Reading the Crunchyroll catalog";

test("a progress line shows the step, the requests that are left, or nothing", () => {
  const { ui, view } = open();
  const line = ui.progressLine();
  expect(view.text(".progress")).toBeNull();
  line("Reading your watchlist", null);
  expect(view.text(".progress")).toBe("Reading your watchlist…");
  line(CATALOG_STEP, 3);
  expect(view.text(".progress")).toBe(
    "Reading the Crunchyroll catalog… 3 requests left",
  );
  line(CATALOG_STEP, 1);
  expect(view.text(".progress")).toBe(
    "Reading the Crunchyroll catalog… 1 request left",
  );
  line(CATALOG_STEP);
  expect(view.text(".progress")).toBe("Reading the Crunchyroll catalog…");
  line(null);
  expect(view.text(".progress")).toBeNull();
});

const SIMILAR_STEP = "Reading similar series";

test("each reader has its own progress line, and the lines keep the order in which they were opened", () => {
  const { ui, view } = open();
  const [anilist, similar] = [ui.progressLine(), ui.progressLine()];
  similar(SIMILAR_STEP, 8);
  anilist("Asking AniList", 3);
  anilist("Waiting for AniList");
  expect(view.text(".progress")).toBe(
    "Waiting for AniList…\nReading similar series… 8 requests left",
  );

  similar(null);
  expect(view.text(".progress")).toBe("Waiting for AniList…");
  similar(null);
  expect(view.text(".progress")).toBe("Waiting for AniList…");
});

test("when the run ends, every progress line goes away and cannot show again", () => {
  const { ui, view } = open();
  const [anilist, similar] = [ui.progressLine(), ui.progressLine()];
  anilist("Waiting for AniList");
  similar(SIMILAR_STEP, 2);
  ui.clearProgress();
  expect(view.text(".progress")).toBeNull();

  similar(SIMILAR_STEP, 1);
  expect(view.text(".progress")).toBeNull();
  ui.progressLine()("Signing in");
  expect(view.text(".progress")).toBe("Signing in…");
});

test("the status line shows a text, or nothing", () => {
  const { ui, view } = open();
  ui.setStatus("This page could not reach AniList.");
  expect(view.text(".status")).toBe("This page could not reach AniList.");
  ui.setStatus(null);
  expect(view.text(".status")).toBeNull();
});

test("the summary lists the statuses that have series, then the top tags", () => {
  const { ui, view } = open();
  const counts = { completed: 4, watching: 0, planned: 2, dropped: 1 };
  ui.setSummary({ counts, topTags: ["Action", "Magic"] });
  expect(view.text(".summary")).toBe(
    "Completed 4 · Planned 2 · Dropped 1. Your top tags: Action, Magic.",
  );
  ui.setSummary({ counts: { ...counts, watching: 3 }, topTags: [] });
  expect(view.text(".summary")).toBe(
    "Completed 4 · Watching 3 · Planned 2 · Dropped 1",
  );
});

test("a card shows the poster, a safe link, the stars, the score, and the reasons", () => {
  const { ui, view } = open();
  ui.setRecommendations([pick()]);
  const [card] = view.all(".card");
  const link = card?.querySelector<HTMLAnchorElement>("a.title");

  expect(card?.querySelector("img.poster")?.getAttribute("src")).toBe(
    "/poster/1.svg",
  );
  expect(link?.getAttribute("href")).toBe("/series/GPICK/picked%20show");
  expect([link?.target, link?.rel, link?.title]).toStrictEqual([
    "_blank",
    "noopener",
    "About the show.",
  ]);
  expect(link?.textContent).toBe("Picked Show");
  expect(view.text(".meta")).toBe("2019 · 12 episodes");
  expect(view.text(".rating-value")).toBe("4.5");
  expect(view.all(".stars .lit")[0]?.style.width).toBe("90%");
  expect(view.all(".fill")[0]?.style.width).toBe("64%");
  expect(view.text(".score span")).toBe("64");
  expect(view.all(".score")[0]?.title).toBe("Crowd 100, taste 50, quality 80");
  expect(view.all(".reason").map((r) => r.textContent)).toStrictEqual([
    "Because you watched Iron Tide, Wolfpath",
    "Tags: Action, Magic",
  ]);
});

test("a card leaves out what the series does not have", () => {
  const { ui, view } = open();
  const bare = series("GBARE", { year: null, episodeCount: 0, rating: null });
  ui.setRecommendations([
    pick({ series: bare, reasons: { seeds: [], tags: [] }, score: 1.4 }),
    pick({ series: series("GSIX", { rating: 6 }), score: -0.2 }),
  ]);

  expect(view.all(".card")).toHaveLength(2);
  expect(view.all("img.poster")).toStrictEqual([]);
  expect(view.all("div.poster")).toHaveLength(2);
  expect(view.all(".meta").map((m) => m.textContent)).toStrictEqual([
    "",
    "2020 · 12 episodes",
  ]);
  expect(view.all(".rating-value").map((r) => r.textContent)).toStrictEqual([
    "6.0",
  ]);
  expect(view.all(".stars .lit")[0]?.style.width).toBe("100%");
  expect(view.all(".fill").map((f) => f.style.width)).toStrictEqual([
    "100%",
    "0%",
  ]);
  expect(view.all(".reason")).toHaveLength(2);

  ui.setRecommendations([]);
  expect(view.all(".card")).toStrictEqual([]);
});

test('a card with one episode says "1 episode"', () => {
  const { ui, view } = open();
  ui.setRecommendations([
    pick({ series: series("GFILM", { year: null, episodeCount: 1 }) }),
  ]);
  expect(view.text(".meta")).toBe("1 episode");
});

test("a notice shows text, and a link when one is given", () => {
  const { ui, view } = open();
  ui.showNotice("Your watchlist is empty.");
  expect(view.text(".notice")).toBe("Your watchlist is empty.");
  expect(view.all(".notice a")).toStrictEqual([]);

  ui.showNotice("Wrong site.", { href: "https://x.test/", label: "Open it" });
  expect(view.text(".notice")).toBe("Wrong site. Open it");
  expect(view.all(".notice a")[0]?.getAttribute("href")).toBe(
    "https://x.test/",
  );
});

test("the buttons and the checkboxes report to their handlers", () => {
  const { handlers, view } = open();
  const [refresh] = view.all("button");

  refresh?.click();
  expect(handlers.onRefresh).toHaveBeenCalledTimes(1);

  view.checkbox(LABELS.useHistory).click();
  expect(handlers.onToggle).toHaveBeenLastCalledWith("useHistory", true);
  view.checkbox(LABELS.useHistory).click();
  expect(handlers.onToggle).toHaveBeenLastCalledWith("useHistory", false);
  view.checkbox(LABELS.anilist).click();
  expect(handlers.onToggle).toHaveBeenLastCalledWith("anilist", false);
  view.checkbox(LABELS.crunchyroll).click();
  expect(handlers.onToggle).toHaveBeenLastCalledWith("crunchyroll", false);
  expect(handlers.onToggle).toHaveBeenCalledTimes(4);
  expect(handlers.onClose).not.toHaveBeenCalled();
});

test("the Close button, the Escape key, and the close event each close the dashboard once", () => {
  const byButton = open();
  byButton.view.all("button")[1]?.click();
  expect(byButton.view.isOpen()).toBe(false);
  expect(byButton.handlers.onClose).toHaveBeenCalledTimes(1);

  const byKey = open();
  press(byKey.page, "Enter");
  expect(byKey.view.isOpen()).toBe(true);
  press(byKey.page, "Escape");
  expect(byKey.view.isOpen()).toBe(false);
  press(byKey.page, "Escape");
  expect(byKey.handlers.onClose).toHaveBeenCalledTimes(1);

  const byEvent = open();
  const host = byEvent.page.document.getElementById(HOST_ID);
  host?.dispatchEvent(new byEvent.page.Event(CLOSE_EVENT));
  expect(byEvent.view.isOpen()).toBe(false);
  expect(byEvent.handlers.onClose).toHaveBeenCalledTimes(1);
});

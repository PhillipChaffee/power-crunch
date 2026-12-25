import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FAKE } from "../support/fake-backend";
import { CHROME, OUT, drive, startServer, type Visit } from "./browser";
import type { Report } from "./page";

const SEEN_TITLES = [
  "Iron Tide",
  "Blade of the Ninth Sun",
  "Stormbreak Academy",
  "Ashen Vanguard",
  "Tea Break Committee",
  "Lazy Sunday Bakery",
  "Letters to Hoshino",
  "Orbital Decay",
  "Moss and Ember",
];
const LABELS = {
  anilist: "AniList",
  crunchyroll: "Crunchyroll",
  history: "Use watch history for recommendations",
};
const SEEDS_WITH_HISTORY = 8;
const SIMILAR_PATH = "/similar_to/";
const TOKEN_REQUEST = "POST /auth/v1/token";
const TOKEN_PATH = "/auth/v1/token";

type Requests = Report["requests"];

let server: Server;
let port: number;

beforeAll(async () => {
  if (!existsSync(CHROME)) {
    throw new Error(
      `Chrome was not found at ${CHROME}. Set CHROME_PATH to your Chrome binary.`,
    );
  }
  mkdirSync(OUT, { recursive: true });
  ({ server, port } = await startServer());
});

afterAll(() => {
  server.close();
});

const visit = async (
  name: string,
  query: string,
  host: Visit["host"] = "crunchyroll",
): Promise<Report> => {
  const report = await drive(port, { name, host, query });
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify(report, null, 1));
  expect(report.error).toBeUndefined();
  expect(existsSync(join(OUT, `${name}.png`))).toBe(true);
  return report;
};
const lines = (requests: Requests): string[] =>
  requests.map((r) => `${r.method} ${r.path}`);
const toAnilist = (requests: Requests): Requests =>
  requests.filter((r) => r.host === FAKE.anilistHost);
const toCrunchyroll = (requests: Requests): Requests =>
  requests.filter((r) => r.host !== FAKE.anilistHost);
const to = (requests: Requests, pathPart: string): Requests =>
  requests.filter((r) => r.path.includes(pathPart));
const titles = (report: Report): (string | null)[] =>
  report.cards.map((card) => card.title);
const seenOn = (report: Report): (string | null)[] =>
  titles(report).filter((title) => SEEN_TITLES.includes(title ?? ""));

/**
 * Checks the read-only guarantee on what the fake services received.
 * @param requests - The requests of one run. Crunchyroll gets one token request, then only GETs with the bearer token. AniList gets no credentials and no Crunchyroll ids.
 */
function expectReadOnly(requests: Requests): void {
  const crunchyroll = toCrunchyroll(requests);
  // Crunchyroll sees one request that is not a GET, and it comes first.
  expect(lines(crunchyroll).filter((l) => !l.startsWith("GET "))).toStrictEqual(
    [TOKEN_REQUEST],
  );
  expect(crunchyroll[0]?.path).toBe(TOKEN_PATH);
  expect(
    crunchyroll.slice(1).map((r) => [r.authorization, r.body]),
  ).toStrictEqual(
    crunchyroll.slice(1).map(() => [`Bearer ${FAKE.accessToken}`, null]),
  );
  const secrets = [FAKE.accessToken, FAKE.accountId, "GFAKE"];
  for (const r of toAnilist(requests)) {
    expect([r.method, r.credentials, r.authorization]).toStrictEqual([
      "POST",
      "omit",
      null,
    ]);
    expect(secrets.filter((s) => r.body?.includes(s))).toStrictEqual([]);
  }
}

/**
 * Checks the cards of a run that used the watch history.
 * @param report - The cards must be 10 to 30 unseen series, each with a link, poster, rating, score, and reasons.
 */
function expectCards(report: Report): void {
  expect(report.cards.length).toBeGreaterThanOrEqual(10);
  expect(report.cards.length).toBeLessThanOrEqual(30);
  expect(new Set(titles(report)).size).toBe(report.cards.length);
  expect(seenOn(report)).toStrictEqual([]);
  for (const card of report.cards) {
    expect(card.href).toMatch(/^\/series\/GFAKE\d\dXQ\/[a-z0-9-]+$/);
    expect(card.poster).toMatch(/^\/poster\/\d+\.svg$/);
    expect(card.meta).toMatch(/^\d{4} · \d+ episodes$/);
    expect(card.barWidth).toBe(`${String(card.score)}%`);
    expect(card.rating).toMatch(/^[1-5]\.\d$/);
    // The lit stars match the rating number.
    expect(parseFloat(card.litStars ?? "")).toBeCloseTo(
      Number(card.rating) * 20,
      2,
    );
    expect(card.reasons[0]).toMatch(/^Because you watched /);
    expect(card.reasons[1] ?? "Tags: none shared").toMatch(/^Tags: /);
  }
  expect(report.summary?.split(".")[0]).toBe(
    "Completed 4 · Watching 2 · Planned 2 · Dropped 1",
  );
  expect(report.buttons).toStrictEqual(["Refresh data", "Close"]);
  // The header holds the title and the buttons. Every checkbox is in the settings row.
  expect(report.header).toStrictEqual([
    "Power Crunch",
    "Refresh data",
    "Close",
  ]);
  expect([...report.checked, ...report.unchecked].sort()).toStrictEqual(
    Object.values(LABELS).sort(),
  );
  // The styles come from one adopted sheet.
  expect([report.injectedStyleOrScript, report.styleSheets]).toStrictEqual([
    0, 1,
  ]);
  // Most cards name shared tags.
  expect(
    report.cards.filter((c) => c.reasons.length === 2).length,
  ).toBeGreaterThanOrEqual(10);
  expect(report.notice).toBeNull();
}

test("both-sources: AniList and Crunchyroll together, with the watch history", async () => {
  const report = await visit("both-sources", "?history=up");
  expectReadOnly(report.requests);
  expectCards(report);
  expect(report.checked).toStrictEqual(Object.values(LABELS));
  expect(report.status).toBeNull();
  expect(toAnilist(report.requests).length).toBeGreaterThan(0);
  // One similar list for each seed.
  expect(to(report.requests, SIMILAR_PATH)).toHaveLength(SEEDS_WITH_HISTORY);
  expect(titles(report)).not.toContain("Not Streaming Here");
  expect(titles(report)).not.toContain("Final Chorus");
  // Two AniList seasons make one card.
  expect(titles(report).filter((t) => t === "Crimson Meridian")).toHaveLength(
    1,
  );
  // The catalog and the AniList results are cached.
  expect(report.cachedKeys).toBeGreaterThan(5);
});

test("bookmark-text: the text of the bookmark runs like the readable script", async () => {
  const [readable, report] = await Promise.all([
    visit("bookmark-text-readable", "?history=up"),
    visit("bookmark-text", "?history=up&bookmark"),
  ]);
  expectReadOnly(report.requests);
  expectCards(report);
  expect(report.cards).toStrictEqual(readable.cards);
  expect(lines(report.requests)).toStrictEqual(lines(readable.requests));
});

test("anilist-only: no similar list is read", async () => {
  const report = await visit("anilist-only", "?history=up&off=crunchyroll");
  expectReadOnly(report.requests);
  expectCards(report);
  expect(report.unchecked).toStrictEqual([LABELS.crunchyroll]);
  expect(report.status).toBeNull();
  expect(toAnilist(report.requests).length).toBeGreaterThan(0);
  expect(to(report.requests, SIMILAR_PATH)).toStrictEqual([]);
});

test("crunchyroll-only: nothing is sent to AniList", async () => {
  const report = await visit("crunchyroll-only", "?history=up&off=anilist");
  expectReadOnly(report.requests);
  expectCards(report);
  expect(report.unchecked).toStrictEqual([LABELS.anilist]);
  expect(report.status).toBeNull();
  expect(toAnilist(report.requests)).toStrictEqual([]);
  expect(to(report.requests, SIMILAR_PATH)).toHaveLength(SEEDS_WITH_HISTORY);
});

test("anilist-unreachable: Crunchyroll carries on, and the dashboard says so", async () => {
  const report = await visit("anilist-unreachable", "?history=up&anilist=down");
  expectReadOnly(report.requests);
  expectCards(report);
  expect(report.checked).toStrictEqual(Object.values(LABELS));
  expect(report.status).toBe(
    "This page could not reach AniList, so the picks come from Crunchyroll only.",
  );
  // One failed AniList attempt, then no more.
  expect(toAnilist(report.requests)).toHaveLength(1);
  expect(to(report.requests, SIMILAR_PATH)).toHaveLength(SEEDS_WITH_HISTORY);
});

test("anilist-only-unreachable: a notice and no picks", async () => {
  const report = await visit(
    "anilist-only-unreachable",
    "?history=up&off=crunchyroll&anilist=down",
  );
  expectReadOnly(report.requests);
  expect(report.notice).toMatch(
    /could not reach AniList, so there are no recommendations/,
  );
  expect(report.cards).toStrictEqual([]);
  expect(report.status).toBeNull();
  expect(toAnilist(report.requests)).toHaveLength(1);
  expect(to(report.requests, SIMILAR_PATH)).toStrictEqual([]);
});

test("no-source: the dashboard asks for a source and sends nothing", async () => {
  const report = await visit("no-source", "?off=anilist&off=crunchyroll");
  expect(report.notice).toBe(
    "Turn on AniList, Crunchyroll, or both to get recommendations.",
  );
  expect(report.unchecked).toStrictEqual(Object.values(LABELS));
  expect(report.cards).toStrictEqual([]);
  expect(report.requests).toStrictEqual([]);
});

test("toggle-source: a click on a source checkbox is saved and restarts the run", async () => {
  const report = await visit(
    "toggle-source",
    `?history=up&toggle=${LABELS.crunchyroll}`,
  );
  expect(report.checked).toStrictEqual(Object.values(LABELS));
  expect(report.afterToggle).toMatchObject({
    checked: [LABELS.anilist, LABELS.history],
    unchecked: [LABELS.crunchyroll],
    notice: null,
    savedSources: [null, "no"],
  });
  expect(report.afterToggle?.cards).toBeGreaterThanOrEqual(10);
  // The new run signs in again and reads no similar list.
  expect(report.afterToggle?.requests[0]).toBe(
    `POST www.crunchyroll.com${TOKEN_PATH}`,
  );
  expect(
    report.afterToggle?.requests.filter((r) => r.includes(SIMILAR_PATH)),
  ).toStrictEqual([]);
});

test("refresh-and-toggle: Refresh data reads again, and a second click closes", async () => {
  const report = await visit("refresh-and-toggle", "?history=up&rerun");
  const { requests } = report;
  const secondLogin = requests.findIndex(
    (r, i) => i > 0 && r.path === TOKEN_PATH,
  );
  expectReadOnly(requests.slice(0, secondLogin));
  // Refresh signs in once more.
  expect(
    lines(toCrunchyroll(requests)).filter((l) => !l.startsWith("GET ")),
  ).toStrictEqual([TOKEN_REQUEST, TOKEN_REQUEST]);
  // Refresh clears the catalog cache.
  expect(to(requests, "/browse")).toHaveLength(2);
  expect(report.afterRefresh).toStrictEqual({
    cards: report.cards.length,
    hosts: 1,
  });
  expect(report.closedBySecondClick).toBe(true);
});

test("second-open-uses-cache: the last result shows before the sign-in answers", async () => {
  const report = await visit("second-open-uses-cache", "?reopen");
  expect(report.reopened).toStrictEqual({
    cardsBeforeFirstAnswer: report.cards.length,
    cards: report.cards.length,
    requests: [
      TOKEN_REQUEST,
      `GET /content/v2/discover/${FAKE.accountId}/watchlist`,
      `GET /content/v2/${FAKE.accountId}/watch-history`,
    ],
  });
  expect(report.cards.length).toBeGreaterThan(0);
});

test("watchlist-only: the history hides series but does not shape the picks", async () => {
  const report = await visit("watchlist-only", "");
  expectReadOnly(report.requests);
  expect(report.unchecked).toStrictEqual([LABELS.history]);
  // The history is still read.
  expect(to(report.requests, "/watch-history").length).toBeGreaterThan(0);
  expect(report.cards.length).toBeGreaterThanOrEqual(5);
  expect(seenOn(report)).toStrictEqual([]);
  // Series that are only in the history are not seeds.
  const historyOnly =
    /Blade of the Ninth Sun|Stormbreak Academy|Moss and Ember/;
  expect(
    report.cards.filter((card) => historyOnly.test(card.reasons[0] ?? "")),
  ).toStrictEqual([]);
  expect(report.summary).not.toContain("Dropped");
  expect(report.notice).toBeNull();
});

test("history-unreadable: the reason is shown and the run continues", async () => {
  const report = await visit("history-unreadable", "?history=down");
  expectReadOnly(report.requests);
  expect(report.unchecked).toStrictEqual([]);
  expect(report.notice).toMatch(
    /watched series are not hidden.*answered 400.*content\.get_watch_history\.invalid/,
  );
  expect(report.cards.length).toBeGreaterThanOrEqual(5);
});

test("logged-out: the user is asked to log in", async () => {
  const report = await visit("logged-out", "?session=none");
  expect(report.notice).toMatch(/Log in to Crunchyroll/);
  expect(report.cards).toStrictEqual([]);
  expect(lines(report.requests)).toStrictEqual([TOKEN_REQUEST]);
});

test("wrong-site: nothing is sent from another site", async () => {
  const report = await visit("wrong-site", "", "local");
  expect(report.notice).toMatch(/only runs on crunchyroll\.com/);
  expect(report.noticeLink).toBe("https://www.crunchyroll.com/");
  expect(report.requests).toStrictEqual([]);
});

import { expect, test } from "vitest";
import { start, type PageWindow } from "../src/main";
import { FAKE } from "./support/fake-backend";
import { loadFixtures } from "./support/fixtures";
import { cacheKeys, lines, scene, toAnilist } from "./support/scene";

type Fetch = PageWindow["fetch"];

const TOKEN_PATH = "/auth/v1/token";
const HISTORY_PATH = "/watch-history";
// An aborted request rejects with the abort reason, which need not be an Error.
const failing =
  (pathEnd: string, reason: unknown) =>
  (fetch: Fetch): Fetch =>
  (url, init) =>
    url.split("?")[0]?.endsWith(pathEnd)
      ? new Promise<Response>(() => {
          AbortSignal.abort(reason).throwIfAborted();
        })
      : fetch(url, init);

test("on another site the dashboard explains itself and sends nothing", () => {
  const { page, view, requests } = scene({ hostname: "example.com" });
  start(page);

  expect(view.text(".notice")).toBe(
    "Power Crunch reads your Crunchyroll lists, so it only runs on crunchyroll.com. Open Crunchyroll",
  );
  expect(view.all(".notice a")[0]?.getAttribute("href")).toBe(
    "https://www.crunchyroll.com/",
  );
  expect(requests).toStrictEqual([]);
});

test("a run on Crunchyroll reads the lists, asks AniList, and shows ranked cards", async () => {
  const { page, view, run, requests } = scene({
    useHistory: true,
    cookies: ["theme=dark", "device_id=device-from-cookie"],
    clientId: FAKE.clientId,
  });
  await run();
  const seen = ["Iron Tide", "Tea Break Committee", "Moss and Ember"];

  expect(view.all(".mode")[0]?.dataset["mode"]).toBe("anilist");
  expect(view.text(".summary")).toMatch(
    /^Completed 4 · Watching 2 · Planned 2 · Dropped 1\. Your top tags: /,
  );
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(10);
  expect(view.cardTitles().filter((t) => seen.includes(t ?? ""))).toEqual([]);
  expect(view.text(".notice")).toBeNull();
  expect(lines(requests).filter((l) => !l.startsWith("GET "))).toStrictEqual([
    `POST ${TOKEN_PATH}`,
    ...toAnilist(requests).map(() => "POST /"),
  ]);
  expect(toAnilist(requests).length).toBeGreaterThan(0);
  const token = requests[0];
  expect(token?.headers["Authorization"]).toBe(
    `Basic ${btoa(`${FAKE.clientId}:`)}`,
  );
  expect(new URLSearchParams(token?.body ?? "").get("device_id")).toBe(
    "device-from-cookie",
  );
  expect(cacheKeys(page)).toContain("powerCrunch:2:lastResult:history");
});

test("without the history setting, watched series are hidden but do not shape the picks", async () => {
  const { page, view, run, requests } = scene();
  await run();

  expect(view.root().querySelector("input")?.checked).toBe(false);
  expect(lines(requests)).toContain(
    `GET /content/v2/${FAKE.accountId}${HISTORY_PATH}`,
  );
  expect(view.text(".summary")).not.toContain("Dropped");
  expect(view.cardTitles()).not.toContain("Stormbreak Academy");
  expect(view.all(".reason").map((r) => r.textContent)).not.toContain(
    expect.stringMatching(/Stormbreak Academy|Moss and Ember/),
  );
  expect(new URLSearchParams(requests[0]?.body ?? "").get("device_id")).toBe(
    "uuid-from-crypto",
  );
  expect(cacheKeys(page)).toContain("powerCrunch:2:lastResult:watchlist");
});

test("a rejected session asks the user to log in", async () => {
  const { view, run, requests } = scene({
    backendOptions: { loggedIn: false },
  });
  await run();
  expect(view.text(".notice")).toMatch(/Log in to Crunchyroll/);
  expect(view.cardTitles()).toStrictEqual([]);
  expect(lines(requests)).toStrictEqual([`POST ${TOKEN_PATH}`]);
});

test("when AniList cannot be reached, the picks come from Crunchyroll similar lists", async () => {
  const { view, run, requests } = scene({
    useHistory: true,
    backendOptions: { anilist: "down" },
  });
  await run();

  expect(view.all(".mode")[0]?.dataset["mode"]).toBe("crunchyroll-only");
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(10);
  expect(toAnilist(requests)).toHaveLength(1);
  expect(requests.filter((r) => r.path.includes("/similar_to/"))).toHaveLength(
    8,
  );
});

test("an unreadable history is reported, and the run continues without it", async () => {
  const { view, run } = scene({
    useHistory: true,
    backendOptions: { history: "down" },
  });
  await run();
  expect(view.text(".notice")).toMatch(
    /watched series are not hidden.*answered 400.*content\.get_watch_history\.invalid/,
  );
  expect(view.cardTitles().length).toBeGreaterThanOrEqual(5);
});

test("an empty watchlist is explained", async () => {
  const fixtures = { ...loadFixtures(), watchlist: [] };
  const { view, run, requests } = scene({ fixtures });
  await run();
  expect(view.text(".notice")).toMatch(/^Your watchlist is empty/);
  expect(toAnilist(requests)).toStrictEqual([]);
});

test("lists that lead to no candidate are explained", async () => {
  const fixtures = { ...loadFixtures(), similar: {} };
  const { view, run } = scene({
    fixtures,
    backendOptions: { anilist: "down" },
  });
  await run();
  expect(view.text(".notice")).toBe(
    "No recommendations were found for your lists.",
  );
  expect(view.cardTitles()).toStrictEqual([]);
});

test("lists with only dropped series have nothing to ask AniList about", async () => {
  const fixtures = loadFixtures();
  fixtures.watchlist = [];
  fixtures.history = fixtures.history.filter((play) =>
    play.id.startsWith("GFAKE16XQ"),
  );
  const { view, run, requests } = scene({ fixtures, useHistory: true });
  await run();

  expect(view.text(".summary")).toBe("Dropped 1");
  expect(view.text(".notice")).toBe(
    "No recommendations were found for your lists.",
  );
  expect(toAnilist(requests)).toStrictEqual([]);
});

test("a failure stops the run with its reason, whatever was thrown", async () => {
  const withError = scene({
    wrapFetch: failing("/browse", new Error("socket hang up")),
  });
  await withError.run();
  expect(withError.view.text(".notice")).toBe(
    "Power Crunch stopped: socket hang up",
  );

  const withText = scene({ wrapFetch: failing("/browse", "offline") });
  await withText.run();
  expect(withText.view.text(".notice")).toBe("Power Crunch stopped: offline");
});

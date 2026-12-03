import { expect, test } from "vitest";
import { createCache } from "../src/cache";
import { createCrunchyroll } from "../src/crunchyroll";
import { NotLoggedIn } from "../src/crunchyroll-session";
import {
  answeringReads,
  queriesTo,
  setupCrunchyroll as setup,
  type Fetch,
} from "./support/clients";
import {
  FAKE,
  createFakeBackend,
  createFakeStorage,
} from "./support/fake-backend";
import { loadFixtures, recordingSleep } from "./support/fixtures";

const IRON_TIDE_ID = "GFAKE00XQ";
const empty = (status: number) => (): Response =>
  new Response("{}", { status });

test("login sends one form POST with the page client id and the session cookie", async () => {
  const { client, requests } = setup();
  await client.login();

  expect(requests).toHaveLength(1);
  const [token] = requests;
  expect([token?.method, token?.path, token?.credentials]).toStrictEqual([
    "POST",
    "/auth/v1/token",
    "include",
  ]);
  expect(token?.headers["Authorization"]).toBe(
    `Basic ${btoa(`${FAKE.clientId}:`)}`,
  );
  expect(
    Object.fromEntries(new URLSearchParams(token?.body ?? "")),
  ).toStrictEqual({
    grant_type: "etp_rt_cookie",
    device_id: "device-fake",
    device_type: "Power Crunch",
  });
});

test("login falls back to the public web client id when the page exposes none", async () => {
  const { client, requests } = setup({ clientId: null });
  await client.login();
  const basic = requests[0]?.headers["Authorization"] ?? "";
  expect(atob(basic.replace("Basic ", ""))).toBe("noaihdevm_6iyg0a8l0q:");
});

test("a rejected session is reported as not logged in", async () => {
  const { client } = setup({ backendOptions: { loggedIn: false } });
  await expect(client.login()).rejects.toThrow(NotLoggedIn);
});

test("a token answer with no token is reported as not logged in", async () => {
  const { client } = setup({
    wrapFetch: () => () => Promise.resolve(new Response("{}")),
  });
  await expect(client.login()).rejects.toThrow("token request answered 200");
});

test("a read before login is an error", async () => {
  const { client, requests } = setup();
  await expect(client.watchlist()).rejects.toThrow(
    "Call login before any read",
  );
  expect(requests).toStrictEqual([]);
});

test("every content request is a GET with the bearer token", async () => {
  const { client, requests } = setup();
  await client.login();
  await client.watchlist();
  await client.history();
  await client.catalog();
  await client.similar(IRON_TIDE_ID);

  const content = requests.slice(1);
  expect(content.length).toBeGreaterThanOrEqual(5);
  expect(
    content.map((r) => [r.method, r.headers["Authorization"], r.body]),
  ).toStrictEqual(
    content.map(() => ["GET", `Bearer ${FAKE.accessToken}`, null]),
  );
  expect(requests.filter((r) => r.method !== "GET")).toHaveLength(1);
});

test("a 429 answer is retried after a growing wait", async () => {
  let failures = 2;
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) => {
      if (init.method !== "GET" || failures === 0) return fetch(url, init);
      failures -= 1;
      return Promise.resolve(new Response("{}", { status: 429 }));
    };
  const { client, waits } = setup({ wrapFetch });
  await client.login();
  expect(await client.watchlist()).toHaveLength(4);
  expect(waits).toStrictEqual([300, 2000, 300, 4000, 300]);
});

test("a 429 answer with Retry-After uses that delay, and gives up after four retries", async () => {
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) =>
      init.method === "GET"
        ? Promise.resolve(
            new Response("{}", {
              status: 429,
              headers: { "Retry-After": "3" },
            }),
          )
        : fetch(url, init);
  const { client, waits } = setup({ wrapFetch });
  await client.login();
  await expect(client.watchlist()).rejects.toThrow(/answered 429/);
  expect(waits.filter((ms) => ms === 3000)).toHaveLength(4);
});

test("a failing endpoint surfaces as an error that names the status", async () => {
  const { client } = setup({ wrapFetch: answeringReads(empty(503)) });
  await client.login();
  await expect(client.watchlist()).rejects.toThrow(/503/);
});

test("an expired token is renewed before the next read", async () => {
  const { client, requests, clock } = setup();
  await client.login();
  clock.now = 10 * 60 * 1000;
  await client.watchlist();
  expect(requests.map((r) => r.method)).toStrictEqual(["POST", "POST", "GET"]);
});

test("a token with no lifetime is renewed after 5 minutes, less a margin", async () => {
  const token = { access_token: FAKE.accessToken, account_id: FAKE.accountId };
  let logins = 0;
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) => {
      if (init.method !== "POST") return fetch(url, init);
      logins += 1;
      return Promise.resolve(new Response(JSON.stringify(token)));
    };
  const { client, clock } = setup({ wrapFetch });
  await client.login();

  clock.now = 269_000;
  await client.watchlist();
  expect(logins).toBe(1);
  clock.now = 270_000;
  await client.watchlist();
  expect(logins).toBe(2);
});

test("an error answer whose text cannot be read still names the status", async () => {
  const broken = {
    ok: false,
    status: 502,
    headers: new Headers(),
    text: () => Promise.reject(new Error("stream closed")),
  };
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) =>
      init.method === "GET"
        ? Promise.resolve(broken as unknown as Response)
        : fetch(url, init);
  const { client } = setup({ wrapFetch });
  await client.login();
  await expect(client.watchlist()).rejects.toThrow(
    /^Crunchyroll answered 502 for \/content\/v2\/discover\/acct-0000-fake\/watchlist$/,
  );
});

test("the token lifetime is measured on the real clock when none is given", async () => {
  const backend = createFakeBackend(loadFixtures());
  const client = createCrunchyroll({
    fetch: backend.fetch,
    sleep: recordingSleep().sleep,
    cache: createCache(createFakeStorage()),
    progress: () => undefined,
    clientId: FAKE.clientId,
    deviceId: "device-fake",
    origin: FAKE.origin,
  });
  await client.login();
  expect(await client.watchlist()).toHaveLength(4);
  expect(backend.requests.map((r) => r.method)).toStrictEqual(["POST", "GET"]);
});

test("a long watchlist is read across pages", async () => {
  const fixtures = loadFixtures();
  fixtures.watchlist = fixtures.catalog.flatMap((panel) =>
    ["a", "b", "c"].map((suffix) => ({
      panel: { id: `${panel.id}${suffix}`, type: "series", title: suffix },
    })),
  );
  const { client, requests } = setup({ fixtures });
  await client.login();
  expect(await client.watchlist()).toHaveLength(144);
  expect(
    queriesTo(requests, "/watchlist").map((q) => q["start"]),
  ).toStrictEqual(["0", "100"]);
});

test("a list that reports no total is read until Crunchyroll stops sending rows", async () => {
  const row = { panel: { id: "G1", type: "series", title: "One" } };
  const pages = [
    { data: Array(100).fill(row) },
    { data: [row], meta: { next_page: "/next" } },
    {},
  ];
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) =>
      init.method === "GET"
        ? Promise.resolve(new Response(JSON.stringify(pages.shift() ?? {})))
        : fetch(url, init);
  const { client, steps } = setup({ wrapFetch });
  await client.login();

  expect(await client.watchlist()).toHaveLength(101);
  expect(pages).toStrictEqual([]);
  expect(steps.map(([, remaining]) => remaining)).toStrictEqual([
    null,
    null,
    null,
  ]);
  expect(await client.similar(IRON_TIDE_ID)).toStrictEqual([]);
});

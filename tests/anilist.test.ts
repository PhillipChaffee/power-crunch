import { expect, test } from "vitest";
import {
  isSearch,
  setupAnilist as setup,
  variablesOf,
  type Fetch,
} from "./support/clients";
import { FAKE } from "./support/fake-backend";

const IRON_TIDE = { id: "GFAKE00XQ", title: "Iron Tide" };
const NO_MATCH = { id: "GNONE", title: "No Such Series Anywhere" };
const DAY = 86_400_000;

test("a seed resolves to its AniList tags and recommendations", async () => {
  const { client } = setup();
  const lookups = await client.lookup([IRON_TIDE]);
  const lookup = lookups.get(IRON_TIDE.id);

  expect(lookup?.media).toStrictEqual({
    id: 1000,
    titles: ["Iron Tide", "Iron Tide (romaji)"],
    tags: [
      ["Super Power", 0.9],
      ["Swordplay", 0.75],
      ["Tournament", 0.6],
      ["Action", 1],
      ["Adventure", 1],
    ],
    quality: 0.62,
    popularity: 5000,
    crId: "GFAKE00XQ",
    crSlug: "iron-tide",
  });
  expect(lookup?.recs).toHaveLength(11);
  expect(lookup?.recs[0]).toStrictEqual({
    rating: 100,
    media: {
      id: 1001,
      titles: ["Blade of the Ninth Sun", "Blade of the Ninth Sun (romaji)"],
      tags: [
        ["Super Power", 0.89],
        ["Swordplay", 0.74],
        ["Tournament", 0.59],
        ["Action", 1],
        ["Adventure", 1],
      ],
      quality: 0.73,
      popularity: 8100,
      crSlug: "blade-of-the-ninth-sun",
    },
  });
});

test("a search hit is accepted by Crunchyroll link or by exact title, otherwise the seed gets no data", async () => {
  const { client } = setup();
  const lookups = await client.lookup([
    { id: "GFAKE01XQ", title: "Blade of the Ninth Sun" },
    { id: "GFAKE02XQ", title: "stormbreak ACADEMY!" },
    { id: "GFAKE03XQ", title: "Ashen Vanguard" },
    { id: "GOTHER", title: "Iron" },
    NO_MATCH,
    { id: "GBLANK", title: "!!!" },
    { id: "GUNTITLED", title: undefined },
  ]);
  const mediaId = (seedId: string): number | undefined =>
    lookups.get(seedId)?.media.id;

  // The sequel links to the same Crunchyroll series.
  expect(mediaId("GFAKE01XQ")).toBe(2000);
  // The title match ignores case and punctuation.
  expect(mediaId("GFAKE02XQ")).toBe(1002);
  // The romaji title matches when there is no English title.
  expect(mediaId("GFAKE03XQ")).toBe(1003);
  expect(lookups.get("GOTHER")).toBeNull();
  expect(lookups.get(NO_MATCH.id)).toBeNull();
  expect(lookups.get("GBLANK")).toBeNull();
  expect(lookups.get("GUNTITLED")).toBeNull();
});

test("only anime titles go to AniList, with no credentials", async () => {
  const { client, requests, seeds } = setup();
  await client.lookup(seeds.slice(0, 12));

  expect(requests.length).toBeGreaterThanOrEqual(3);
  const titles = new Set<unknown>(seeds.map((seed) => seed.title));
  const secrets = [FAKE.accessToken, FAKE.accountId, FAKE.clientId, "GFAKE"];
  for (const request of requests) {
    expect([request.host, request.method, request.credentials]).toStrictEqual([
      FAKE.anilistHost,
      "POST",
      "omit",
    ]);
    expect(Object.keys(request.headers).sort()).toStrictEqual([
      "Accept",
      "Content-Type",
    ]);
    expect(secrets.filter((s) => request.body?.includes(s))).toStrictEqual([]);
    expect(request.body).not.toContain("device");
  }
  const searched = requests
    .filter(isSearch)
    .flatMap((request) => Object.values(variablesOf(request)));
  expect(searched.filter((value) => !titles.has(value))).toStrictEqual([]);
  for (const request of requests.filter((r) => !isSearch(r))) {
    expect(Object.keys(variablesOf(request))).toStrictEqual(["ids"]);
    expect(variablesOf(request)["ids"]).toSatisfy((ids: unknown[]) =>
      ids.every(Number.isInteger),
    );
  }
});

test("results are cached for each seed for 30 days, including seeds with no match", async () => {
  const { client, requests, clock } = setup();
  const seeds = [IRON_TIDE, NO_MATCH];
  const first = await client.lookup(seeds);
  const sent = requests.length;

  clock.now = 29 * DAY;
  expect(await client.lookup(seeds)).toStrictEqual(first);
  expect(requests).toHaveLength(sent);

  await client.lookup([...seeds, { id: "GFAKE05XQ", title: "Thunder Relay" }]);
  expect(requests[sent] && variablesOf(requests[sent])).toStrictEqual({
    t0: "Thunder Relay",
  });

  clock.now = 31 * DAY;
  await client.lookup(seeds);
  expect(requests.length).toBeGreaterThan(sent + 2);
});

test("a match whose details AniList does not return gets no data", async () => {
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) =>
      (init.body as string).includes('"ids"')
        ? Promise.resolve(new Response('{"data":{"Page":null}}'))
        : fetch(url, init);
  const { client } = setup({ wrapFetch });
  const lookups = await client.lookup([IRON_TIDE]);
  expect(lookups.get(IRON_TIDE.id)).toBeNull();
});

test("an AniList entry with missing fields is read with defaults", async () => {
  const bare = { id: 7, title: { romaji: "Bare Show" } };
  const removed = { rating: 9, mediaRecommendation: null };
  const unrated = { mediaRecommendation: { id: 8, title: null } };
  const nodes = [removed, unrated];
  const answers = [
    { s0: { media: [bare] }, s1: { media: [bare] } },
    { Page: { media: [{ ...bare, recommendations: { nodes } }] } },
  ];
  const wrapFetch = (): Fetch => () =>
    Promise.resolve(new Response(JSON.stringify({ data: answers.shift() })));
  const { client } = setup({ wrapFetch });
  const lookups = await client.lookup([
    { id: "GBARE", title: "bare show" },
    { id: "GUNTITLED", title: undefined },
  ]);

  const media = { titles: [], tags: [], quality: null, popularity: 0 };
  expect(lookups.get("GBARE")).toStrictEqual({
    media: { ...media, id: 7, titles: ["Bare Show"] },
    recs: [{ rating: 0, media: { ...media, id: 8 } }],
  });
  expect(lookups.get("GUNTITLED")).toBeNull();
});

test("a Crunchyroll link that is not a URL is ignored", async () => {
  const linked = (url: string): object => ({
    id: 7,
    title: { english: "Linked Show" },
    externalLinks: [{ site: "Crunchyroll", url }],
  });
  const answers = [
    { s0: { media: [linked("not a url")] } },
    { Page: { media: [linked("")] } },
  ];
  const wrapFetch = (): Fetch => () =>
    Promise.resolve(new Response(JSON.stringify({ data: answers.shift() })));
  const { client } = setup({ wrapFetch });
  const lookups = await client.lookup([{ id: "G1", title: "Linked Show" }]);
  expect(Object.keys(lookups.get("G1")?.media ?? {})).not.toContain("crSlug");
});

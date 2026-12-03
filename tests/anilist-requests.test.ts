import { expect, test } from "vitest";
import { createAnilist } from "../src/anilist";
import { createCache } from "../src/cache";
import {
  answeringFirst,
  isSearch,
  setupAnilist as setup,
  variablesOf,
  type Fetch,
} from "./support/clients";
import {
  createFakeBackend,
  createFakeStorage,
  type FakeRequest,
} from "./support/fake-backend";
import { loadFixtures, recordingSleep } from "./support/fixtures";

const IRON_TIDE = { id: "GFAKE00XQ", title: "Iron Tide" };
const searchSizes = (requests: FakeRequest[]): number[] =>
  requests.filter(isSearch).map((r) => Object.keys(variablesOf(r)).length);

test("searches go out in batches of 10 titles and details in batches of 25 ids", async () => {
  const { client, requests, seeds, waits } = setup();
  const lookups = await client.lookup(seeds);

  expect(lookups.size).toBe(48);
  expect([...lookups.values()].every(Boolean)).toBe(true);
  expect(searchSizes(requests)).toStrictEqual([10, 10, 10, 10, 8]);
  expect(
    requests
      .filter((r) => !isSearch(r))
      .map((r) => (variablesOf(r)["ids"] as unknown[]).length),
  ).toStrictEqual([25, 23]);
  expect(waits).toStrictEqual(Array(7).fill(300));
});

test("a 429 answer waits until the rate limit resets, then retries", async () => {
  const clock = { now: 1_000_000 };
  const reset = String((clock.now + 40_000) / 1000);
  const wrapFetch = answeringFirst(
    () =>
      new Response('{"data":null}', {
        status: 429,
        headers: { "X-RateLimit-Reset": reset },
      }),
  );
  const { client, waits, steps } = setup({ wrapFetch, clock });
  const lookups = await client.lookup([IRON_TIDE]);

  expect(lookups.get(IRON_TIDE.id)?.media.id).toBe(1000);
  expect(waits).toStrictEqual([300, 40_000, 300, 300]);
  expect(steps.map(([step]) => step)).toContain(
    "Waiting 40 s for the AniList rate limit",
  );
});

test("a 429 answer with Retry-After uses that delay", async () => {
  const wrapFetch = answeringFirst(
    () => new Response("{}", { status: 429, headers: { "Retry-After": "7" } }),
  );
  const { client, waits } = setup({ wrapFetch });
  await client.lookup([IRON_TIDE]);
  expect(waits[1]).toBe(7000);
});

test("a 429 answer with no readable header waits one minute", async () => {
  const wrapFetch = answeringFirst(() => new Response("{}", { status: 429 }));
  const { client, waits } = setup({ wrapFetch });
  await client.lookup([IRON_TIDE]);
  expect(waits[1]).toBe(60_000);
});

test("a rate limit that does not clear after three waits stops the lookup", async () => {
  const wrapFetch = (): Fetch => () =>
    Promise.resolve(
      new Response("{}", { status: 429, headers: { "Retry-After": "1" } }),
    );
  const { client, waits } = setup({ wrapFetch });
  await expect(client.lookup([IRON_TIDE])).rejects.toThrow(
    "AniList rate limit did not clear",
  );
  expect(waits.filter((ms) => ms === 1000)).toHaveLength(3);
});

test("a rejected query is split in half until it fits", async () => {
  const wrapFetch =
    (fetch: Fetch): Fetch =>
    (url, init) => {
      const { variables } = JSON.parse(init.body as string) as {
        variables: Record<string, unknown>;
      };
      const tooComplex = !variables["ids"] && Object.keys(variables).length > 3;
      return tooComplex
        ? Promise.resolve(
            new Response(
              '{"errors":[{"message":"Max query complexity"}],"data":null}',
              { status: 400 },
            ),
          )
        : fetch(url, init);
    };
  const { client, requests, seeds } = setup({ wrapFetch });
  const lookups = await client.lookup(seeds.slice(0, 10));

  expect(lookups.size).toBe(10);
  expect([...lookups.values()].every(Boolean)).toBe(true);
  // Only the halves that fit reach AniList.
  expect(searchSizes(requests)).toStrictEqual([2, 3, 2, 3]);
});

test("a query for one title that AniList rejects is an error", async () => {
  const wrapFetch = (): Fetch => () =>
    Promise.resolve(new Response("not json", { status: 500 }));
  const { client } = setup({ wrapFetch });
  await expect(client.lookup([IRON_TIDE])).rejects.toThrow(
    "AniList answered 500",
  );
});

test("a blocked network call rejects so that the caller can fall back", async () => {
  const { client, seeds } = setup({ backendOptions: { anilist: "down" } });
  await expect(client.lookup(seeds.slice(0, 3))).rejects.toThrow(TypeError);
});

test("the rate-limit wait uses the real clock when none is given", async () => {
  const backend = createFakeBackend(loadFixtures());
  const { sleep, waits } = recordingSleep();
  const reset = String(Date.now() / 1000 + 600);
  const client = createAnilist({
    fetch: answeringFirst(
      () =>
        new Response("{}", {
          status: 429,
          headers: { "X-RateLimit-Reset": reset },
        }),
    )(backend.fetch),
    sleep,
    cache: createCache(createFakeStorage()),
    progress: () => undefined,
  });
  await client.lookup([IRON_TIDE]);
  // The reset is 10 minutes away, and a wait is never longer than 2 minutes.
  expect(waits[1]).toBe(120_000);
});

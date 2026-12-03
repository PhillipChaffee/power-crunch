import { createAnilist, type Seed } from "../../src/anilist";
import { createCache } from "../../src/cache";
import { createCrunchyroll, type Crunchyroll } from "../../src/crunchyroll";
import type { ClientDeps } from "../../src/http";
import {
  FAKE,
  createFakeBackend,
  createFakeStorage,
  type BackendOptions,
  type FakeRequest,
  type Fixtures,
} from "./fake-backend";
import { loadFixtures, recordingSleep } from "./fixtures";

export type Fetch = ClientDeps["fetch"];

/** What a test decides about the services behind a client. */
export interface ClientOptions {
  fixtures?: Fixtures;
  backendOptions?: BackendOptions;
  /** Wraps the fake fetch, to fail or replace chosen requests. */
  wrapFetch?: (fetch: Fetch) => Fetch;
  clock?: { now: number };
}

interface Bench {
  requests: FakeRequest[];
  /** Every wait that the client asked for, in milliseconds. */
  waits: number[];
  /** Every progress report, as step text and requests left. */
  steps: [string, number | null][];
  /** The time that the client and its cache see. */
  clock: { now: number };
  fixtures: Fixtures;
}

/**
 * Wires the page services that both clients take to the fake backend.
 * @param options - The scenario.
 * @returns The services for the client, and the records that a test asserts on.
 */
function bench(options: ClientOptions): Bench & { deps: Required<ClientDeps> } {
  const { fixtures = loadFixtures(), clock = { now: 0 } } = options;
  const { wrapFetch = (f: Fetch) => f } = options;
  const backend = createFakeBackend(fixtures, options.backendOptions);
  const { sleep, waits } = recordingSleep();
  const steps: Bench["steps"] = [];
  const deps = {
    fetch: wrapFetch(backend.fetch),
    sleep,
    cache: createCache(createFakeStorage(), () => clock.now),
    progress: (step: string, remaining: number | null) => {
      steps.push([step, remaining]);
    },
    now: () => clock.now,
  };
  return { deps, requests: backend.requests, waits, steps, clock, fixtures };
}

/**
 * Creates an AniList client on the fake backend, with a clock that starts at 0.
 * @param options - The scenario.
 * @returns The client, the records, and one seed for each series of the fixture catalog.
 */
export function setupAnilist(options: ClientOptions = {}): Bench & {
  client: ReturnType<typeof createAnilist>;
  seeds: Seed[];
} {
  const { deps, ...records } = bench(options);
  const seeds = records.fixtures.catalog.map((panel) => ({
    id: panel.id,
    title: panel.title,
  }));
  return { ...records, client: createAnilist(deps), seeds };
}

/**
 * Creates a Crunchyroll client on the fake backend, with a clock that starts at 0.
 * @param options - The scenario. A `clientId` key, even with a null value, replaces the client id of the fake page.
 * @returns The client and the records.
 */
export function setupCrunchyroll(
  options: ClientOptions & { clientId?: string | null } = {},
): Bench & { client: Crunchyroll } {
  const { deps, ...records } = bench(options);
  const client = createCrunchyroll({
    ...deps,
    clientId: "clientId" in options ? options.clientId : FAKE.clientId,
    deviceId: "device-fake",
  });
  return { ...records, client };
}

/**
 * Reads the GraphQL variables of an AniList request.
 * @param request - A request that the fake backend recorded.
 * @returns The variables: `ids` for a detail request, or one title for each search.
 */
export function variablesOf(request: FakeRequest): Record<string, unknown> {
  const body = JSON.parse(request.body ?? "{}") as {
    variables: Record<string, unknown>;
  };
  return body.variables;
}

/**
 * Tells a title search from a detail request.
 * @param request - An AniList request.
 * @returns True for a title search.
 */
export function isSearch(request: FakeRequest): boolean {
  return !variablesOf(request)["ids"];
}

/**
 * Makes a fetch wrapper that replaces only the first request.
 * @param answer - Builds the replacement answer, for example a 429.
 * @returns The wrapper for `wrapFetch`.
 */
export function answeringFirst(
  answer: () => Response,
): (fetch: Fetch) => Fetch {
  return (fetch) => {
    let first = true;
    return (url, init) => {
      if (!first) return fetch(url, init);
      first = false;
      return Promise.resolve(answer());
    };
  };
}

/**
 * Makes a fetch wrapper that replaces every content request (GET) and lets the sign-in through.
 * @param answer - Builds the replacement answer.
 * @returns The wrapper for `wrapFetch`.
 */
export function answeringReads(
  answer: () => Response,
): (fetch: Fetch) => Fetch {
  return (fetch) => (url, init) =>
    init.method === "GET" ? Promise.resolve(answer()) : fetch(url, init);
}

/**
 * Grows a fixture list by repeating its rows under new ids.
 * @param rows - The rows to repeat in order.
 * @param count - The length of the new list.
 * @param prefix - Row i gets the id `prefix` + i.
 * @returns Independent copies of the rows.
 */
export function repeat<Row extends { id: string }>(
  rows: Row[],
  count: number,
  prefix: string,
): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    ...structuredClone(rows[i % rows.length] as Row),
    id: `${prefix}${String(i)}`,
  }));
}

/**
 * Picks the recorded requests to one endpoint.
 * @param requests - The recorded requests.
 * @param pathEnd - The end of the path, for example "/browse".
 * @returns The query of each matching request, as a plain object.
 */
export function queriesTo(
  requests: FakeRequest[],
  pathEnd: string,
): Record<string, string>[] {
  return requests
    .filter((r) => r.path.endsWith(pathEnd))
    .map((r) => Object.fromEntries(new URLSearchParams(r.query)));
}

// A fake Crunchyroll and AniList behind one fetch function. It runs in Node
// for the unit tests and in Chrome for the harness, so it imports nothing.

export const FAKE = {
  accessToken: "fake-access-token-7f3a",
  accountId: "acct-0000-fake",
  clientId: "fake-web-client",
  origin: "https://www.crunchyroll.com",
  anilistHost: "graphql.anilist.co",
};

const STATUS = {
  ok: 200,
  badRequest: 400,
  unauthorized: 401,
  notFound: 404,
  wrongMethod: 405,
};
const DEFAULT_PAGE_SIZE = 20;
const SEARCH_RESULTS = 5;
const TOKEN_LIFETIME_S = 300;
const HISTORY_PAGES_WHEN_CAPPED = 2;

/** A catalog panel as Crunchyroll sends it. Only the fields that tests change are named. */
interface FixturePanel {
  id: string;
  title: string;
  [field: string]: unknown;
}

/** One play of the watch history as Crunchyroll sends it. */
interface FixturePlay {
  id: string;
  date_played: string;
  [field: string]: unknown;
}

/** An AniList entry, with its recommendations as ids of other entries. */
interface FixtureMedia {
  id: number;
  title: { english: string | null; romaji: string | null };
  recs: { id: number; rating: number }[];
  [field: string]: unknown;
}

/** Everything that the fake services know. Tests change it to shape a scenario. */
export interface Fixtures {
  catalog: FixturePanel[];
  watchlist: Record<string, unknown>[];
  history: FixturePlay[];
  similar: Record<string, string[]>;
  anilist: { media: FixtureMedia[] };
}

/** Failures to simulate. */
export interface BackendOptions {
  /** "down" makes every AniList call fail like a blocked network call. */
  anilist?: "up" | "down";
  loggedIn?: boolean;
  /** "down" refuses every history page. "capped" refuses the pages after the second. */
  history?: "up" | "down" | "capped";
}

/** One request that the code under test made. */
export interface FakeRequest {
  host: string;
  path: string;
  query: string;
  method: string;
  headers: Record<string, string>;
  credentials: string;
  body: string | null;
}

/** The fake fetch and the log of what it received. */
export interface FakeBackend {
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  requests: FakeRequest[];
}

interface World {
  fixtures: Fixtures;
  options: Required<BackendOptions>;
}

const json = (
  body: unknown,
  status = STATUS.ok,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const squash = (text: string | null): string =>
  (text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

const withoutRecs = (media: FixtureMedia): Record<string, unknown> =>
  Object.fromEntries(Object.entries(media).filter(([key]) => key !== "recs"));

/**
 * Answers an AniList GraphQL request the way AniList shapes its answers.
 * @param world - The fixtures. A title search finds entries whose title contains the searched text, newest id first.
 * @param request - A request with `ids` asks for details. Any other request is a batch of title searches.
 * @returns The GraphQL answer with rate-limit headers.
 */
function anilistAnswer(world: World, request: FakeRequest): Response {
  if (world.options.anilist === "down") throw new TypeError("Failed to fetch");
  const { media } = world.fixtures.anilist;
  const byId = new Map(media.map((entry) => [entry.id, entry]));
  const search = (title: string): Record<string, unknown>[] =>
    media
      .filter((entry) =>
        [entry.title.english, entry.title.romaji].some(
          (t) => t && squash(t).includes(squash(title)),
        ),
      )
      .sort((a, b) => b.id - a.id)
      .slice(0, SEARCH_RESULTS)
      .map(withoutRecs);
  const detail = (entry: FixtureMedia): unknown => ({
    ...withoutRecs(entry),
    recommendations: {
      nodes: entry.recs.flatMap((rec) => {
        const target = byId.get(rec.id);
        return target
          ? [{ rating: rec.rating, mediaRecommendation: withoutRecs(target) }]
          : [];
      }),
    },
  });
  const { variables } = JSON.parse(request.body ?? "{}") as {
    variables: Record<string, string> & { ids?: number[] };
  };
  const titles = variables as Record<string, string>;
  const data = variables.ids
    ? {
        Page: {
          media: variables.ids.flatMap((id) => {
            const entry = byId.get(id);
            return entry ? [detail(entry)] : [];
          }),
        },
      }
    : Object.fromEntries(
        Object.entries(titles).map(([name, title]) => [
          `s${name.slice(1)}`,
          { media: search(title) },
        ]),
      );
  return json({ data }, STATUS.ok, {
    "X-RateLimit-Limit": "30",
    "X-RateLimit-Remaining": "29",
  });
}

const offsetSlice = (rows: unknown[], query: URLSearchParams): unknown => {
  const start = Number(query.get("start") ?? 0);
  const count = Number(query.get("n") ?? DEFAULT_PAGE_SIZE);
  return { total: rows.length, data: rows.slice(start, start + count) };
};

const pageSlice = (rows: unknown[], query: URLSearchParams): unknown => {
  const size = Number(query.get("page_size") ?? DEFAULT_PAGE_SIZE);
  const start = (Number(query.get("page") ?? 1) - 1) * size;
  return { total: rows.length, data: rows.slice(start, start + size) };
};

/**
 * Answers a Crunchyroll list request.
 * @param fixtures - The lists. Browsing by "newly_added" returns the catalog in reverse order.
 * @param url - The requested URL.
 * @returns The list page, or a 404 answer for an unknown path.
 */
function contentAnswer(fixtures: Fixtures, url: URL): Response {
  const account = FAKE.accountId;
  const panelById = new Map(fixtures.catalog.map((panel) => [panel.id, panel]));
  const query = url.searchParams;
  const routes: [RegExp, (id: string) => unknown][] = [
    [
      new RegExp(`^/content/v2/discover/${account}/watchlist$`),
      () => offsetSlice(fixtures.watchlist, query),
    ],
    [
      new RegExp(`^/content/v2/${account}/watch-history$`),
      () => pageSlice(fixtures.history, query),
    ],
    [
      /^\/content\/v2\/discover\/browse$/,
      () =>
        offsetSlice(
          query.get("sort_by") === "newly_added"
            ? [...fixtures.catalog].reverse()
            : fixtures.catalog,
          query,
        ),
    ],
    [
      new RegExp(`^/content/v2/discover/${account}/similar_to/([^/]+)$`),
      (id) =>
        offsetSlice(
          (fixtures.similar[id] ?? []).map((similar) => panelById.get(similar)),
          query,
        ),
    ],
  ];
  for (const [pattern, respond] of routes) {
    const match = pattern.exec(url.pathname);
    if (match) return json(respond(match[1] ?? ""));
  }
  return json({ error: "not found" }, STATUS.notFound);
}

/**
 * Answers a Crunchyroll request, and enforces what the real service enforces.
 * @param world - The fixtures and the failures to simulate.
 * @param request - Only the token request can be a POST. Every other request must be a GET with the bearer token.
 * @param url - The requested URL.
 * @returns The answer, with an error status for a request that Crunchyroll would refuse.
 */
function crunchyrollAnswer(
  world: World,
  request: FakeRequest,
  url: URL,
): Response {
  const { fixtures, options } = world;
  if (url.pathname === "/auth/v1/token") {
    if (request.method !== "POST") {
      return json({ error: "method" }, STATUS.wrongMethod);
    }
    const grant = new URLSearchParams(request.body ?? "").get("grant_type");
    return options.loggedIn && grant === "etp_rt_cookie"
      ? json({
          access_token: FAKE.accessToken,
          account_id: FAKE.accountId,
          profile_id: "profile-fake",
          expires_in: TOKEN_LIFETIME_S,
        })
      : json({ error: "invalid_grant" }, STATUS.badRequest);
  }
  if (request.method !== "GET") {
    return json({ error: "method" }, STATUS.wrongMethod);
  }
  if (request.headers["Authorization"] !== `Bearer ${FAKE.accessToken}`) {
    return json({ error: "unauthorized" }, STATUS.unauthorized);
  }
  const historyPage = url.pathname.endsWith("/watch-history")
    ? Number(url.searchParams.get("page"))
    : 0;
  const refused =
    options.history === "down" ||
    (options.history === "capped" && historyPage > HISTORY_PAGES_WHEN_CAPPED);
  if (historyPage && refused) {
    return json(
      { code: "content.get_watch_history.invalid" },
      STATUS.badRequest,
    );
  }
  return contentAnswer(fixtures, url);
}

/**
 * Creates a fetch function that plays Crunchyroll and AniList from fixtures.
 * @param fixtures - Read on every request, so a test can change them between calls.
 * @param options - Failures to simulate. By default both services work and the user is logged in.
 * @returns The fetch function and the log of every request it received.
 */
export function createFakeBackend(
  fixtures: Fixtures,
  options: BackendOptions = {},
): FakeBackend {
  const world: World = {
    fixtures,
    options: { anilist: "up", loggedIn: true, history: "up", ...options },
  };
  const requests: FakeRequest[] = [];
  const fetch = (input: string, init: RequestInit = {}): Promise<Response> =>
    new Promise((resolve) => {
      const url = new URL(input, FAKE.origin);
      const request = {
        host: url.hostname,
        path: url.pathname,
        query: url.search,
        method: init.method ?? "GET",
        headers: { ...(init.headers as Record<string, string> | undefined) },
        credentials: init.credentials ?? "same-origin",
        body: typeof init.body === "string" ? init.body : null,
      };
      requests.push(request);
      resolve(
        url.hostname === FAKE.anilistHost
          ? anilistAnswer(world, request)
          : crunchyrollAnswer(world, request, url),
      );
    });
  return { fetch, requests };
}

/**
 * Creates an in-memory stand-in for `localStorage`.
 * @returns A store that keeps keys in insertion order, like the real one.
 */
export function createFakeStorage(): {
  readonly length: number;
  key: (index: number) => string | null;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

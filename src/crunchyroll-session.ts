import { TOO_MANY_REQUESTS, retryAfterMs, type ClientDeps } from "./http";
import { MS_PER_SECOND } from "./time";

const BACKOFF_FACTOR = 2;

const REQUESTS = {
  spacingMs: 300,
  pageSize: 100,
  retries: 4,
  backoffMs: 2000,
  tokenLifetimeS: 300,
  tokenMarginMs: 30000,
  locale: "en-US",
  errorDetailLength: 200,
  deviceType: "Power Crunch",
};

// Public id of the Crunchyroll web client, used only when the page does not expose its own.
const FALLBACK_CLIENT_ID = "noaihdevm_6iyg0a8l0q";

export class NotLoggedIn extends Error {}
class Refused extends Error {}

/** What the Crunchyroll client needs from the page. */
export interface CrunchyrollDeps extends ClientDeps {
  /** The client id that the Crunchyroll page itself signs in with. An empty value selects the public web client id. */
  clientId: string | null | undefined;
  deviceId: string;
  /** Empty in the browser, where requests are relative to the page. */
  origin?: string;
}

interface Session {
  token: string;
  accountId: string;
  expiresAt: number;
}

export type Link = CrunchyrollDeps & {
  now: () => number;
  origin: string;
  session: Session | undefined;
  turn: Promise<void>;
  nextStart?: number;
  retryAt: number;
};

export interface PageBody<Row> {
  data?: Row[];
  total?: number;
  meta?: { next_page?: string };
}

type Params = Record<string, string | number>;

interface PageRequest<Row> {
  /** The progress text that is shown while the pages load. */
  step: string;
  maxPages: number;
  path: string;
  paramsFor: (page: number, start: number) => Params;
  /** Ends the read early when a page holds a row that the cache already has. */
  reachedKnown?: (data: Row[]) => boolean;
  /** Treats a refused page after the first as the end of the list. */
  keepPartial?: boolean;
}

/**
 * Returns the session of a client that has logged in.
 * @param link - The client state.
 * @returns The current session.
 * @throws {Error} When `login` has not succeeded yet.
 */
export function sessionOf(link: Link): Session {
  if (!link.session) throw new Error("Call login before any read");
  return link.session;
}

/**
 * Trades the session cookie of the page for an access token. This is the only request that is not a GET.
 * It reuses the session and changes no list.
 * @param link - Receives the new session. The token is renewed 30 seconds before it expires.
 * @throws {NotLoggedIn} When Crunchyroll grants no token.
 */
export async function login(link: Link): Promise<void> {
  const response = await link.fetch(`${link.origin}/auth/v1/token`, {
    method: "POST",
    credentials: "include",
    signal: link.signal ?? null,
    headers: {
      Authorization: `Basic ${btoa(`${link.clientId || FALLBACK_CLIENT_ID}:`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "etp_rt_cookie",
      device_id: link.deviceId,
      device_type: REQUESTS.deviceType,
    }).toString(),
  });
  const token = (response.ok ? await response.json() : {}) as {
    access_token?: string;
    account_id?: string;
    expires_in?: number;
  };
  if (!token.access_token || !token.account_id) {
    throw new NotLoggedIn(`token request answered ${String(response.status)}`);
  }
  const lifetimeMs =
    (token.expires_in ?? REQUESTS.tokenLifetimeS) * MS_PER_SECOND;
  link.session = {
    token: token.access_token,
    accountId: token.account_id,
    expiresAt: link.now() + lifetimeMs - REQUESTS.tokenMarginMs,
  };
}

/**
 * Serializes only the start of each GET. A previous response can arrive during
 * the wait and extend the cooldown for the whole client.
 * @param link - The shared queue also lets one request renew the token for all readers.
 */
async function waitForTurn(link: Link): Promise<void> {
  do {
    const pause = link.retryAt - link.now();
    link.retryAt = 0;
    if (pause > 0) await link.sleep(pause);
    const spacing =
      link.nextStart === undefined
        ? REQUESTS.spacingMs
        : Math.max(0, link.nextStart - link.now());
    await link.sleep(spacing);
    if (link.retryAt > link.now()) continue;
    if (link.now() >= sessionOf(link).expiresAt) await login(link);
  } while (link.retryAt > link.now());
  link.nextStart = link.now() + REQUESTS.spacingMs;
}

/**
 * Makes every content request. It always uses GET, so the client cannot change the account.
 * @param link - The client state. An expired token is renewed first.
 * @param path - The path below the Crunchyroll origin.
 * @param params - Query values. The locale is added so that titles match AniList titles.
 * @returns The JSON body of the answer.
 * @throws {Refused} When Crunchyroll answers with an error, or still answers 429 after four waits.
 */
export async function get(
  link: Link,
  path: string,
  params: Params,
): Promise<unknown> {
  const query = new URLSearchParams([
    ...Object.entries(params).map(([name, value]) => [name, String(value)]),
    ["locale", REQUESTS.locale],
  ]);
  const url = `${link.origin}${path}?${query.toString()}`;
  for (let attempt = 0; ; attempt += 1) {
    link.turn = link.turn.then(() => waitForTurn(link));
    await link.turn;
    const response = await link.fetch(url, {
      method: "GET",
      signal: link.signal ?? null,
      headers: { Authorization: `Bearer ${sessionOf(link).token}` },
    });
    link.signal?.throwIfAborted();
    if (response.ok) return (await response.json()) as unknown;
    if (response.status === TOO_MANY_REQUESTS) {
      const wait =
        retryAfterMs(response) ||
        REQUESTS.backoffMs * BACKOFF_FACTOR ** attempt;
      link.retryAt = Math.max(link.retryAt, link.now() + wait);
      if (attempt < REQUESTS.retries) continue;
    }
    const detail = (await response.text().catch(() => "")).slice(
      0,
      REQUESTS.errorDetailLength,
    );
    throw new Refused(
      `Crunchyroll answered ${String(response.status)} for ${path}${detail && `: ${detail}`}`,
    );
  }
}

/**
 * Reads a list page by page until Crunchyroll reports its end.
 * Crunchyroll reports the end of a list in three different ways, so any one of them keeps the loop going.
 * @param link - The client state.
 * @param request - Where to read, how to page, and when to stop early.
 * @returns The rows of all pages that were read.
 */
export async function readPages<Row>(
  link: Link,
  request: PageRequest<Row>,
): Promise<Row[]> {
  const { reachedKnown = () => false, keepPartial = false } = request;
  const rows: Row[] = [];
  let remaining: number | null = null;
  for (let page = 0; page < request.maxPages; page += 1) {
    link.progress(request.step, remaining);
    const body = (await get(
      link,
      request.path,
      request.paramsFor(page, rows.length),
    ).catch((error: unknown) => {
      if (keepPartial && rows.length && error instanceof Refused) {
        return { data: [] };
      }
      throw error;
    })) as PageBody<Row>;
    const data = body.data ?? [];
    rows.push(...data);
    const total = body.total ?? 0;
    const more =
      Boolean(body.meta?.next_page) ||
      total > rows.length ||
      data.length >= REQUESTS.pageSize;
    if (data.length === 0 || !more || reachedKnown(data)) break;
    remaining =
      total > rows.length
        ? Math.ceil((total - rows.length) / REQUESTS.pageSize)
        : null;
  }
  return rows;
}

/**
 * Pages a list by row offset.
 * @param extra - Query values that every page of the list carries.
 * @returns A function that gives the query of the page that starts at a row.
 */
export function byOffset(
  extra: Params,
): (page: number, start: number) => Params {
  return (_page, start) => ({ ...extra, n: REQUESTS.pageSize, start });
}

/**
 * Pages a list by page number. Crunchyroll counts pages from 1.
 * @param page - The page index, from 0.
 * @returns The query of the page.
 */
export function byPage(page: number): Params {
  return { page: page + 1, page_size: REQUESTS.pageSize };
}

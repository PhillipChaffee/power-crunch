import type { Lookup, Media } from "./candidates";
import { normalizeTitle } from "./catalog";
import { TOO_MANY_REQUESTS, retryAfterMs, type ClientDeps } from "./http";
import { DAY_MS, MS_PER_SECOND } from "./time";

const CACHE_DAYS = 30;
// AniList tag ranks and average scores run from 0 to 100.
const ANILIST_SCALE = 100;
const SMALLEST_SPLIT = 2;

const ANILIST = {
  url: "https://graphql.anilist.co",
  spacingMs: 300,
  searchBatch: 10,
  searchResults: 5,
  detailBatch: 25,
  recommendations: 20,
  tagsKept: 12,
  retries: 3,
  minWaitMs: 1000,
  maxWaitMs: 120000,
  fallbackWaitMs: 60000,
  ttlMs: CACHE_DAYS * DAY_MS,
};

const LINK_FIELDS = "id title { romaji english } externalLinks { site url }";
const MEDIA_FIELDS = `${LINK_FIELDS} genres tags { name rank } averageScore popularity`;
const DETAIL_QUERY = `query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${MEDIA_FIELDS}
  recommendations(sort: RATING_DESC, perPage: ${String(ANILIST.recommendations)}) { nodes { rating mediaRecommendation { ${MEDIA_FIELDS} } } } } } }`;

/** A series from the user's lists that AniList is asked about. Only the title leaves the page. */
export interface Seed {
  id: string;
  title: string | undefined;
}

interface RawMedia {
  id: number;
  title?: { romaji?: string | null; english?: string | null } | null;
  externalLinks?: { site: string; url: string }[] | null;
  genres?: string[] | null;
  tags?: { name: string; rank: number }[] | null;
  averageScore?: number | null;
  popularity?: number | null;
  recommendations?: {
    nodes?:
      | { rating?: number | null; mediaRecommendation?: RawMedia | null }[]
      | null;
  } | null;
}

type GraphqlData = Record<
  string,
  { media?: RawMedia[] | null } | null | undefined
>;

type Variables = Record<string, string | undefined> | { ids: number[] };

/**
 * Writes one query that searches several titles in one request.
 * A missing title makes a bare Media(search:) fail the whole request, so each search sits in its own Page.
 * @param count - The number of titles. Title i travels as the variable `t` + i and answers as the field `s` + i.
 * @returns The GraphQL query text.
 */
function searchQuery(count: number): string {
  const indexes = Array.from({ length: count }, (_, i) => String(i));
  const variables = indexes.map((i) => `$t${i}: String`).join(", ");
  const fields = indexes.map(
    (i) =>
      `s${i}: Page(perPage: ${String(ANILIST.searchResults)}) { media(search: $t${i}, type: ANIME) { ${LINK_FIELDS} } }`,
  );
  return `query (${variables}) { ${fields.join(" ")} }`;
}

class RejectedQuery extends Error {}

/**
 * Reads the Crunchyroll series id and slug out of the links of an AniList entry.
 * @param externalLinks - An old-style link carries only a slug. A new-style link carries `/series/{id}/{slug}`.
 * @returns The keys that the link carries, or none when there is no usable Crunchyroll link.
 */
function crunchyrollLink(
  externalLinks: RawMedia["externalLinks"],
): Pick<Media, "crId" | "crSlug"> {
  const url = (externalLinks ?? []).find(
    (link) => link.site === "Crunchyroll",
  )?.url;
  if (!url) return {};
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    const at = parts.indexOf("series");
    if (at < 0) return { crSlug: parts.at(-1) };
    const [crId, crSlug] = parts.slice(at + 1);
    return { crId, crSlug };
  } catch {
    return {};
  }
}

/**
 * Merges the strongest tags and all genres of an entry into one list.
 * @param media - A genre that is also a tag keeps the position of the tag and takes the full strength of the genre.
 * @returns Name and strength pairs, strongest tags first, then genres.
 */
function tagEntries(media: RawMedia): [string, number][] {
  const ranked = [...(media.tags ?? [])]
    .sort((a, b) => b.rank - a.rank)
    .slice(0, ANILIST.tagsKept);
  return [
    ...new Map<string, number>([
      ...ranked.map((tag): [string, number] => [
        tag.name,
        tag.rank / ANILIST_SCALE,
      ]),
      ...(media.genres ?? []).map((name): [string, number] => [name, 1]),
    ]),
  ];
}

/**
 * Keeps the fields of an AniList entry that ranking needs, in a shape that survives the JSON cache.
 * @param media - A missing or zero average score becomes a null quality.
 * @returns The trimmed entry. The English title comes before the romaji title.
 */
function trimMedia(media: RawMedia): Media {
  return {
    id: media.id,
    titles: [media.title?.english, media.title?.romaji].filter(
      (title): title is string => Boolean(title),
    ),
    tags: tagEntries(media),
    quality: media.averageScore ? media.averageScore / ANILIST_SCALE : null,
    popularity: media.popularity ?? 0,
    ...crunchyrollLink(media.externalLinks),
  };
}

/**
 * Trims an entry together with what AniList users recommend with it.
 * @param media - A recommendation whose target AniList removed is dropped. A missing rating counts as 0.
 * @returns The entry and its recommendations in AniList order.
 */
function trimDetail(media: RawMedia): Lookup {
  const recs = (media.recommendations?.nodes ?? []).flatMap((node) =>
    node.mediaRecommendation
      ? [
          {
            rating: node.rating ?? 0,
            media: trimMedia(node.mediaRecommendation),
          },
        ]
      : [],
  );
  return { media: trimMedia(media), recs };
}

/**
 * Tells whether an AniList entry carries the title of a seed.
 * @param seed - A seed with no letters or digits in its title matches nothing.
 * @param media - Each of its titles is compared without case, accents, or punctuation.
 * @returns True when one title is the same.
 */
function sameTitle(seed: Seed, media: Media): boolean {
  const wanted = normalizeTitle(seed.title);
  return (
    wanted !== "" &&
    media.titles.some((title) => normalizeTitle(title) === wanted)
  );
}

// A Crunchyroll link to the seed is stronger evidence than a title, so it is tried on every result first.
const MATCH_RULES = [
  (seed: Seed, media: Media): boolean => media.crId === seed.id,
  sameTitle,
];

/**
 * Chooses the search result that is the seed.
 * @param seed - The series that was searched for.
 * @param results - A search returns look-alike titles, so a result is accepted only by link or by exact title.
 * @returns The accepted result, or null when none is the seed.
 */
function pickMatch(seed: Seed, results: Media[]): Media | null {
  for (const rule of MATCH_RULES) {
    const hit = results.find((media) => rule(seed, media));
    if (hit) return hit;
  }
  return null;
}

/**
 * Reads how long AniList asks the client to wait after a 429 answer.
 * Browsers expose X-RateLimit-Reset to other origins but not Retry-After.
 * @param response - The 429 answer.
 * @param now - Epoch milliseconds, compared with the reset time.
 * @returns Milliseconds, kept between 1 second and 2 minutes. One minute when no header is readable.
 */
function waitMs(response: Response, now: number): number {
  const retryAfter = retryAfterMs(response);
  const untilReset =
    Number(response.headers.get("X-RateLimit-Reset")) * MS_PER_SECOND - now;
  const wait =
    retryAfter || (untilReset > 0 ? untilReset : ANILIST.fallbackWaitMs);
  return Math.min(ANILIST.maxWaitMs, Math.max(ANILIST.minWaitMs, wait));
}

/**
 * Sends one GraphQL query to AniList, with no credentials.
 * @param deps - The page services. Every attempt waits for the request spacing first.
 * @param query - The GraphQL query text.
 * @param variables - The query variables.
 * @returns The `data` of the answer.
 * @throws {RejectedQuery} When AniList answers with an error other than a rate limit.
 * @throws {Error} When the rate limit does not clear after three waits.
 */
async function post(
  deps: ClientDeps,
  query: string,
  variables: Variables,
): Promise<GraphqlData> {
  const { fetch, sleep, progress, now = () => Date.now() } = deps;
  for (let attempt = 0; ; attempt += 1) {
    await sleep(ANILIST.spacingMs);
    const response = await fetch(ANILIST.url, {
      method: "POST",
      credentials: "omit",
      signal: deps.signal ?? null,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    deps.signal?.throwIfAborted();
    if (response.status === TOO_MANY_REQUESTS) {
      if (attempt >= ANILIST.retries) {
        throw new Error("AniList rate limit did not clear");
      }
      const wait = waitMs(response, now());
      progress(
        `Waiting ${String(Math.ceil(wait / MS_PER_SECOND))} s for the AniList rate limit`,
        null,
      );
      await sleep(wait);
      continue;
    }
    const body = (await response.json().catch(() => null)) as {
      data?: GraphqlData | null;
    } | null;
    if (!response.ok || !body?.data) {
      throw new RejectedQuery(`AniList answered ${String(response.status)}`);
    }
    return body.data;
  }
}

/**
 * Runs a batch, and splits it in half when AniList rejects the query as too complex.
 * @param batch - A batch of one item is not split. Its rejection is thrown.
 * @param run - Sends one batch and returns its results in batch order.
 * @returns The results of the batch or of its halves, in batch order.
 */
async function halving<Item, Result>(
  batch: Item[],
  run: (batch: Item[]) => Promise<Result[]>,
): Promise<Result[]> {
  try {
    return await run(batch);
  } catch (error) {
    if (!(error instanceof RejectedQuery) || batch.length < SMALLEST_SPLIT) {
      throw error;
    }
    const middle = batch.length >> 1;
    return [
      ...(await halving(batch.slice(0, middle), run)),
      ...(await halving(batch.slice(middle), run)),
    ];
  }
}

/**
 * Runs the items through `run` in batches, and reports the number of batches that are left.
 * @param deps - Supplies the progress callback.
 * @param items - All items. The last batch can be smaller.
 * @param batch - The batch size and the function that sends one batch.
 * @param batch.size - The largest number of items in one request.
 * @param batch.run - Sends one batch and returns its results in batch order.
 * @returns The results of all batches, in item order.
 */
async function inBatches<Item, Result>(
  deps: ClientDeps,
  items: Item[],
  batch: { size: number; run: (batch: Item[]) => Promise<Result[]> },
): Promise<Result[]> {
  const results: Result[] = [];
  for (let start = 0; start < items.length; start += batch.size) {
    deps.progress(
      "Asking AniList about your series",
      Math.ceil((items.length - start) / batch.size),
    );
    results.push(
      ...(await halving(items.slice(start, start + batch.size), batch.run)),
    );
  }
  return results;
}

/**
 * Creates the AniList client. It sends anime titles and AniList ids, and nothing else.
 * @param deps - The page services. Results are cached for 30 days for each seed, a seed with no match included.
 * @returns `lookup` resolves each seed to its AniList data, or to null when AniList has no entry that is surely the seed. It rejects when AniList cannot be reached.
 */
export function createAnilist(deps: ClientDeps): {
  lookup: (seeds: Seed[]) => Promise<Map<string, Lookup | null>>;
} {
  const { cache } = deps;

  const search = async (
    seeds: Seed[],
  ): Promise<{ seed: Seed; match: Media | null }[]> => {
    const variables = Object.fromEntries(
      seeds.map((seed, i) => [`t${String(i)}`, seed.title]),
    );
    const data = await post(deps, searchQuery(seeds.length), variables);
    return seeds.map((seed, i) => ({
      seed,
      match: pickMatch(
        seed,
        (data[`s${String(i)}`]?.media ?? []).map(trimMedia),
      ),
    }));
  };

  const details = async (ids: number[]): Promise<Lookup[]> => {
    const data = await post(deps, DETAIL_QUERY, { ids });
    return (data["Page"]?.media ?? []).map(trimDetail);
  };

  return {
    async lookup(seeds) {
      const found = new Map<string, Lookup | null>();
      const missing: Seed[] = [];
      for (const seed of seeds) {
        const cached = cache.get(`anilist:${seed.id}`, ANILIST.ttlMs);
        if (cached === undefined) missing.push(seed);
        else found.set(seed.id, cached as Lookup | null);
      }
      const searched = await inBatches(deps, missing, {
        size: ANILIST.searchBatch,
        run: search,
      });
      const ids = [
        ...new Set(searched.flatMap(({ match }) => (match ? [match.id] : []))),
      ];
      const detailed = await inBatches(deps, ids, {
        size: ANILIST.detailBatch,
        run: details,
      });
      const byId = new Map(detailed.map((detail) => [detail.media.id, detail]));
      for (const { seed, match } of searched) {
        const value = (match && byId.get(match.id)) ?? null;
        cache.set(`anilist:${seed.id}`, value);
        found.set(seed.id, value);
      }
      return found;
    },
  };
}

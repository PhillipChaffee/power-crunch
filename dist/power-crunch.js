(() => {
'use strict';
// ---- cache ----
const FAMILY = "powerCrunch:";
const PREFIX = `${FAMILY}4:`;
function createCache(storage, now = () => Date.now()) {
    const read = (key) => {
        try {
            return JSON.parse(storage.getItem(PREFIX + key) ?? "null");
        }
        catch {
            return null;
        }
    };
    const removeKeys = (stale) => {
        for (let i = storage.length - 1; i >= 0; i -= 1) {
            const key = storage.key(i);
            if (key?.startsWith(FAMILY) && stale(key))
                storage.removeItem(key);
        }
    };
    removeKeys((key) => !key.startsWith(PREFIX));
    return {
        get(key, maxAgeMs) {
            const entry = read(key);
            return entry && now() - entry.at < maxAgeMs ? entry.value : undefined;
        },
        writtenAt: (key) => read(key)?.at,
        set(key, value, at = now()) {
            try {
                storage.setItem(PREFIX + key, JSON.stringify({ at, value }));
            }
            catch {
            }
        },
        clear: () => {
            removeKeys(() => true);
        },
    };
}

// ---- catalog ----
const STAR_COUNT = 5;
function normalizeTitle(title) {
    return (title ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
}
function indexCatalog(seriesList) {
    const keyed = (key) => new Map(seriesList.filter((s) => key(s)).map((s) => [key(s), s]));
    return {
        byId: keyed((s) => s.id),
        bySlug: keyed((s) => s.slug),
        byTitle: keyed((s) => normalizeTitle(s.title)),
    };
}

// ---- tags ----
function sum(numbers) {
    return numbers.reduce((total, n) => total + n, 0);
}
function categoryTags(series) {
    return new Map((series?.categories ?? []).map((name) => [name, 1]));
}
function cosine(a, b) {
    const norm = (v) => Math.sqrt(sum([...v.values()].map((x) => x * x)));
    const dot = sum([...a].map(([name, value]) => value * (b.get(name) ?? 0)));
    return dot === 0 ? 0 : dot / (norm(a) * norm(b));
}

// ---- candidates ----
function mapToCatalog(media, catalog) {
    const keyed = (index, key) => key === undefined ? undefined : index.get(key);
    return (keyed(catalog.byId, media.crId) ??
        keyed(catalog.bySlug, media.crSlug) ??
        media.titles
            .map((title) => catalog.byTitle.get(normalizeTitle(title)))
            .find(Boolean));
}
function spread(votes) {
    const total = sum(votes.map(([, weight]) => weight));
    const shares = new Map();
    for (const [crId, weight] of votes) {
        shares.set(crId, (shares.get(crId) ?? 0) + weight / total);
    }
    return shares;
}
function mergeMedia(facts, media) {
    for (const [name, value] of media.tags) {
        facts.tags.set(name, Math.max(facts.tags.get(name) ?? 0, value));
    }
    if (media.quality !== null) {
        facts.quality = Math.max(facts.quality ?? 0, media.quality);
    }
    facts.popularity = Math.max(facts.popularity, media.popularity);
}
function sharesFromAnilist(lookups, catalog) {
    const shares = new Map();
    const facts = new Map();
    const seedTags = new Map();
    const factsFor = (crId) => {
        const known = facts.get(crId);
        if (known)
            return known;
        const created = {
            tags: new Map(),
            quality: null,
            popularity: 0,
        };
        facts.set(crId, created);
        return created;
    };
    for (const [seedId, lookup] of lookups) {
        if (!lookup)
            continue;
        seedTags.set(seedId, new Map(lookup.media.tags));
        const votes = [];
        for (const { rating, media } of lookup.recs) {
            const series = rating > 0 ? mapToCatalog(media, catalog) : undefined;
            if (!series)
                continue;
            mergeMedia(factsFor(series.id), media);
            votes.push([series.id, rating]);
        }
        if (votes.length)
            shares.set(seedId, spread(votes));
    }
    return { shares, facts, seedTags };
}
function sharesFromSimilar(similar, catalog) {
    const shares = new Map();
    for (const [seedId, ids] of similar) {
        const votes = ids
            .filter((id) => catalog.byId.has(id))
            .map((id, rank) => [id, 1 / (rank + 1)]);
        if (votes.length)
            shares.set(seedId, spread(votes));
    }
    return shares;
}
function mergeShares(seedIds, sources, facts = new Map()) {
    const crowds = new Map();
    for (const seedId of seedIds) {
        const answers = sources.flatMap((shares) => {
            const answer = shares.get(seedId);
            return answer ? [answer] : [];
        });
        const merged = new Map();
        for (const [crId, share] of answers.flatMap((answer) => [...answer])) {
            merged.set(crId, (merged.get(crId) ?? 0) + share / answers.length);
        }
        for (const [crId, share] of merged) {
            crowds.set(crId, [...(crowds.get(crId) ?? []), { seedId, share }]);
        }
    }
    return [...crowds].map(([crId, crowd]) => {
        const anilist = facts.get(crId);
        return { crId, crowd, ...(anilist && { anilist }) };
    });
}

// ---- crunchyroll-panels ----
const WANTED_IMAGE_WIDTH = 240;
const DESCRIPTION_LENGTH = 200;
function toCatalogSeries(panel) {
    const meta = panel.series_metadata ?? {};
    const posters = panel.images?.poster_tall?.[0] ?? [];
    const poster = posters.find((image) => image.width >= WANTED_IMAGE_WIDTH) ??
        posters.at(-1);
    return {
        id: panel.id,
        title: panel.title,
        slug: panel.slug_title ?? "",
        description: (panel.description ?? "").slice(0, DESCRIPTION_LENGTH),
        categories: meta.tenant_categories ?? [],
        year: meta.series_launch_year ?? null,
        episodeCount: meta.episode_count ?? 0,
        rating: Number(panel.rating?.average) || null,
        ratingCount: panel.rating?.total ?? 0,
        poster: poster?.source ?? null,
    };
}
function toWatchlistItem(item) {
    const panel = item.panel ?? {};
    const episode = panel.episode_metadata;
    return {
        seriesId: episode?.series_id ?? (panel.type === "series" ? panel.id : undefined),
        title: episode?.series_title ?? panel.title,
        favorite: Boolean(item.is_favorite),
        neverWatched: Boolean(item.never_watched),
        fullyWatched: Boolean(item.fully_watched),
    };
}
function toHistoryRow(item) {
    const episode = item.panel?.episode_metadata ?? {};
    return {
        seriesId: episode.series_id,
        seriesTitle: episode.series_title,
        episodeId: item.id,
        datePlayed: Date.parse(item.date_played) || 0,
    };
}
function hasSeries(row) {
    return Boolean(row.seriesId);
}

// ---- time ----
const MS_PER_SECOND = 1000;
const DAY_MS = 86_400_000;

// ---- http ----
const TOO_MANY_REQUESTS = 429;
function retryAfterMs(response) {
    return Number(response.headers.get("Retry-After")) * MS_PER_SECOND;
}

// ---- crunchyroll-session ----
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
const FALLBACK_CLIENT_ID = "noaihdevm_6iyg0a8l0q";
class NotLoggedIn extends Error {
}
class Refused extends Error {
}
function sessionOf(link) {
    if (!link.session)
        throw new Error("Call login before any read");
    return link.session;
}
async function login(link) {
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
    const token = (response.ok ? await response.json() : {});
    if (!token.access_token || !token.account_id) {
        throw new NotLoggedIn(`token request answered ${String(response.status)}`);
    }
    const lifetimeMs = (token.expires_in ?? REQUESTS.tokenLifetimeS) * MS_PER_SECOND;
    link.session = {
        token: token.access_token,
        accountId: token.account_id,
        expiresAt: link.now() + lifetimeMs - REQUESTS.tokenMarginMs,
    };
}
async function waitForTurn(link) {
    do {
        const pause = link.retryAt - link.now();
        link.retryAt = 0;
        if (pause > 0)
            await link.sleep(pause);
        const spacing = link.nextStart === undefined
            ? REQUESTS.spacingMs
            : Math.max(0, link.nextStart - link.now());
        await link.sleep(spacing);
        if (link.retryAt > link.now())
            continue;
        if (link.now() >= sessionOf(link).expiresAt)
            await login(link);
    } while (link.retryAt > link.now());
    link.nextStart = link.now() + REQUESTS.spacingMs;
}
async function get(link, path, params) {
    const query = new URLSearchParams([
        ...Object.entries(params).map(([name, value]) => [name, String(value)]),
        ["locale", REQUESTS.locale],
    ]);
    const url = `${link.origin}${path}?${query.toString()}`;
    for (let attempt = 0;; attempt += 1) {
        link.turn = link.turn.then(() => waitForTurn(link));
        await link.turn;
        const response = await link.fetch(url, {
            method: "GET",
            signal: link.signal ?? null,
            headers: { Authorization: `Bearer ${sessionOf(link).token}` },
        });
        link.signal?.throwIfAborted();
        if (response.ok)
            return (await response.json());
        if (response.status === TOO_MANY_REQUESTS) {
            const wait = retryAfterMs(response) ||
                REQUESTS.backoffMs * BACKOFF_FACTOR ** attempt;
            link.retryAt = Math.max(link.retryAt, link.now() + wait);
            if (attempt < REQUESTS.retries)
                continue;
        }
        const detail = (await response.text().catch(() => "")).slice(0, REQUESTS.errorDetailLength);
        throw new Refused(`Crunchyroll answered ${String(response.status)} for ${path}${detail && `: ${detail}`}`);
    }
}
async function readPages(link, request) {
    const { reachedKnown = () => false, keepPartial = false } = request;
    const rows = [];
    let remaining = null;
    for (let page = 0; page < request.maxPages; page += 1) {
        link.progress(request.step, remaining);
        const body = (await get(link, request.path, request.paramsFor(page, rows.length)).catch((error) => {
            if (keepPartial && rows.length && error instanceof Refused) {
                return { data: [] };
            }
            throw error;
        }));
        const data = body.data ?? [];
        rows.push(...data);
        const total = body.total ?? 0;
        const more = Boolean(body.meta?.next_page) ||
            total > rows.length ||
            data.length >= REQUESTS.pageSize;
        if (data.length === 0 || !more || reachedKnown(data))
            break;
        remaining =
            total > rows.length
                ? Math.ceil((total - rows.length) / REQUESTS.pageSize)
                : null;
    }
    return rows;
}
function byOffset(extra) {
    return (_page, start) => ({ ...extra, n: REQUESTS.pageSize, start });
}
function byPage(page) {
    return { page: page + 1, page_size: REQUESTS.pageSize };
}

// ---- crunchyroll ----
const TTL_DAYS = { catalogFull: 30, similar: 14, historyFull: 30 };
const LISTS = {
    historyPages: 20,
    listPages: 40,
    similarCount: 20,
    catalogFullTtlMs: TTL_DAYS.catalogFull * DAY_MS,
    catalogCheckTtlMs: DAY_MS,
    similarTtlMs: TTL_DAYS.similar * DAY_MS,
    historyFullTtlMs: TTL_DAYS.historyFull * DAY_MS,
};
const historyKey = (row) => `${row.episodeId}@${String(row.datePlayed)}`;
async function readWatchlist(link) {
    const rows = await readPages(link, {
        step: "Reading your watchlist",
        maxPages: LISTS.listPages,
        path: `/content/v2/discover/${sessionOf(link).accountId}/watchlist`,
        paramsFor: byOffset({}),
    });
    return rows.map(toWatchlistItem).filter(hasSeries);
}
async function readHistory(link) {
    const { cache } = link;
    const cached = cache.get("history", LISTS.historyFullTtlMs);
    const known = new Set((cached ?? []).map(historyKey));
    const pages = await readPages(link, {
        step: cached ? "Reading new watch history" : "Reading your watch history",
        maxPages: LISTS.historyPages,
        path: `/content/v2/${sessionOf(link).accountId}/watch-history`,
        paramsFor: byPage,
        reachedKnown: (data) => data.some((item) => known.has(historyKey(toHistoryRow(item)))),
        keepPartial: true,
    });
    const newestByEpisode = new Map();
    for (const row of [...pages.map(toHistoryRow), ...(cached ?? [])]) {
        if (hasSeries(row) && !newestByEpisode.has(row.episodeId)) {
            newestByEpisode.set(row.episodeId, row);
        }
    }
    const rows = [...newestByEpisode.values()];
    cache.set("history", rows, cached ? cache.writtenAt("history") : undefined);
    return rows;
}
async function readCatalog(link) {
    const { cache } = link;
    const browse = async (step, sortBy, reachedKnown = () => false) => {
        const rows = await readPages(link, {
            step,
            maxPages: LISTS.listPages,
            path: "/content/v2/discover/browse",
            paramsFor: byOffset({ type: "series", ratings: "true", sort_by: sortBy }),
            reachedKnown,
        });
        return rows.filter((panel) => panel.type === "series").map(toCatalogSeries);
    };
    const cached = cache.get("catalog", LISTS.catalogFullTtlMs);
    if (cached && cache.get("catalogChecked", LISTS.catalogCheckTtlMs)) {
        return cached.series;
    }
    let series;
    if (cached) {
        const known = new Map(cached.series.map((entry) => [entry.id, entry]));
        const newest = await browse("Reading new series from the Crunchyroll catalog", "newly_added", (data) => data.some((panel) => known.has(panel.id)));
        for (const entry of newest)
            known.set(entry.id, entry);
        series = [...known.values()];
    }
    else {
        series = await browse("Reading the Crunchyroll catalog", "alphabetical");
    }
    cache.set("catalog", { series }, cached ? cache.writtenAt("catalog") : undefined);
    cache.set("catalogChecked", true);
    return series;
}
async function readSimilar(link, seriesId) {
    const key = `similar:${seriesId}`;
    const cached = link.cache.get(key, LISTS.similarTtlMs);
    if (cached)
        return cached;
    const path = `/content/v2/discover/${sessionOf(link).accountId}/similar_to/${seriesId}`;
    const body = (await get(link, path, {
        n: LISTS.similarCount,
    }));
    const ids = (body.data ?? []).map((panel) => panel.id);
    link.cache.set(key, ids);
    return ids;
}
function createCrunchyroll(deps) {
    const { now = () => Date.now(), origin = "" } = deps;
    const link = {
        ...deps,
        now,
        origin,
        session: undefined,
        turn: Promise.resolve(),
        retryAt: 0,
    };
    return {
        login: () => login(link),
        watchlist: () => readWatchlist(link),
        history: () => readHistory(link),
        catalog: () => readCatalog(link),
        similar: (seriesId) => readSimilar(link, seriesId),
    };
}

// ---- recommend ----
const SCORING = {
    crowd: 0.55,
    taste: 0.3,
    quality: 0.15,
    popularityPenalty: 0.05,
    neutralQuality: 0.5,
    mmrLambda: 0.75,
    mmrPool: 90,
    limit: 30,
    reasonCount: 3,
    profileTagCount: 8,
};
const byDescending = (value) => (a, b) => value(b) - value(a);
const meanOr = (values, whenEmpty) => values.length ? sum(values) / values.length : whenEmpty;
function buildProfile(seen, tagsOf) {
    const profile = new Map();
    for (const s of seen) {
        for (const [name, value] of tagsOf(s.id) ?? []) {
            profile.set(name, (profile.get(name) ?? 0) + s.weight * value);
        }
    }
    return profile;
}
function lensesFor(input) {
    const { sources, seen, seedTags, catalog } = input;
    const facts = (series) => ({
        tags: categoryTags(series),
        quality: series.rating ? series.rating / STAR_COUNT : null,
        popularity: series.ratingCount,
    });
    const anilist = () => ({
        profile: buildProfile(seen, (id) => seedTags.get(id)),
        factsOf: (candidate) => candidate.anilist,
        ratedAmong: (candidateRatings) => candidateRatings,
    });
    const crunchyroll = () => {
        const stars = [...catalog.byId.values()].flatMap((series) => facts(series).quality ?? []);
        return {
            profile: buildProfile(seen, (id) => categoryTags(catalog.byId.get(id))),
            factsOf: (_, series) => facts(series),
            ratedAmong: () => stars,
        };
    };
    return [
        ...(sources.anilist ? [anilist()] : []),
        ...(sources.crunchyroll ? [crunchyroll()] : []),
    ];
}
function midrank(rating, ratings) {
    let below = 0;
    let ties = 0;
    for (const other of ratings) {
        if (other < rating)
            below += 1;
        else if (other === rating)
            ties += 1;
    }
    const last = ratings.length - 1;
    const middleOfTies = meanOr([below, below + ties - 1], 0);
    return last > 0 ? middleOfTies / last : SCORING.neutralQuality;
}
function sourceScorer(lens, known, ranked) {
    const ratings = lens.ratedAmong(known.flatMap((facts) => facts.quality ?? []));
    const scale = (quality) => ranked ? midrank(quality, ratings) : quality;
    const loudest = Math.max(1, ...known.map((facts) => facts.popularity));
    return (facts) => ({
        taste: facts?.tags.size
            ? Math.max(0, cosine(lens.profile, facts.tags))
            : null,
        quality: facts?.quality == null ? null : scale(facts.quality),
        fame: facts ? Math.log1p(facts.popularity) / Math.log1p(loudest) : null,
    });
}
function scoreFresh(input, lenses, pull) {
    const { seen, watched = new Set(), catalog, candidates } = input;
    const seenIds = new Set(seen.map((s) => s.id));
    const fresh = candidates.flatMap((candidate) => {
        const series = catalog.byId.get(candidate.crId);
        const hidden = seenIds.has(candidate.crId) || watched.has(candidate.crId);
        if (!series || hidden)
            return [];
        const facts = lenses.map((lens) => lens.factsOf(candidate, series));
        return [{ candidate, series, facts, raw: sum(candidate.crowd.map(pull)) }];
    });
    const low = Math.min(...fresh.map((item) => item.raw));
    const spread = Math.max(...fresh.map((item) => item.raw)) - low;
    const scorers = lenses.map((lens, i) => sourceScorer(lens, fresh.flatMap((item) => item.facts[i] ?? []), lenses.length > 1));
    return fresh
        .map(({ candidate, series, facts, raw }) => {
        const scores = scorers.map((score, i) => score(facts[i]));
        const mean = (part, whenEmpty) => meanOr(scores.flatMap((score) => score[part] ?? []), whenEmpty);
        const parts = {
            crowd: spread > 0 ? (raw - low) / spread : 1,
            taste: mean("taste", 0),
            quality: mean("quality", SCORING.neutralQuality),
        };
        const blend = SCORING.crowd * parts.crowd +
            SCORING.taste * parts.taste +
            SCORING.quality * parts.quality;
        const score = blend - SCORING.popularityPenalty * mean("fame", 0);
        return { candidate, series, facts, parts, score };
    })
        .sort(byDescending((item) => item.score));
}
function likeness(a, b) {
    return meanOr(a.facts.flatMap((facts, i) => {
        const other = b.facts[i];
        return facts?.tags.size && other?.tags.size
            ? [cosine(facts.tags, other.tags)]
            : [];
    }), 0);
}
function diversify(scored, limit) {
    const pool = scored.slice(0, SCORING.mmrPool);
    const picked = [];
    const marginal = (item) => SCORING.mmrLambda * item.score -
        (1 - SCORING.mmrLambda) *
            Math.max(0, ...picked.map((p) => likeness(item, p)));
    while (picked.length < limit && pool.length) {
        const best = pool.reduce((a, b) => (marginal(b) > marginal(a) ? b : a));
        pool.splice(pool.indexOf(best), 1);
        picked.push(best);
    }
    return picked;
}
function recommend(input) {
    const { seen, limit = SCORING.limit } = input;
    const seenById = new Map(seen.map((s) => [s.id, s]));
    const seedOf = (seedId) => {
        const seed = seenById.get(seedId);
        if (!seed)
            throw new Error(`Seed ${seedId} is not a seen series`);
        return seed;
    };
    const pull = (entry) => seedOf(entry.seedId).weight * entry.share;
    const strongest = (entries, count) => entries
        .filter(([, value]) => value > 0)
        .sort(byDescending(([, value]) => value))
        .slice(0, count)
        .map(([name]) => name);
    const lenses = lensesFor(input);
    const sharedTags = (facts) => {
        const tagged = facts.findIndex((known) => known?.tags.size);
        return [...(facts[tagged]?.tags ?? [])].map(([name, value]) => [
            name,
            value * (lenses[tagged]?.profile.get(name) ?? 0),
        ]);
    };
    const scored = scoreFresh(input, lenses, pull);
    const recommendations = diversify(scored, limit).map(({ candidate, series, facts, parts, score }) => ({
        series,
        score,
        parts,
        reasons: {
            seeds: [...candidate.crowd]
                .sort(byDescending(pull))
                .flatMap(({ seedId }) => {
                const { id, title } = seedOf(seedId);
                return title ? [{ id, title }] : [];
            })
                .slice(0, SCORING.reasonCount),
            tags: strongest(sharedTags(facts), SCORING.reasonCount),
        },
    }));
    const profile = lenses.find((lens) => lens.profile.size)?.profile;
    return {
        recommendations,
        topTags: strongest([...(profile ?? [])], SCORING.profileTagCount),
    };
}

// ---- seen ----
const STATUS_RULES = {
    completedShare: 0.8,
    droppedShare: 0.4,
    droppedAfterDays: 90,
};
const STATUS_WEIGHT = {
    completed: 1,
    watching: 0.5,
    planned: 0.25,
    dropped: -0.5,
};
const FAVORITE_BOOST = 1.5;
const FOCUS = { share: 2, saidAs: "twice" };
const STATUS_TESTS = [
    ["planned", (f) => f.episodesWatched === 0 && f.neverWatched],
    [
        "completed",
        (f) => f.listedFullyWatched || f.share >= STATUS_RULES.completedShare,
    ],
    [
        "dropped",
        (f) => f.share < STATUS_RULES.droppedShare &&
            f.idleDays > STATUS_RULES.droppedAfterDays,
    ],
];
function deriveStatus(facts, episodeCount, now) {
    const episodesWatched = facts.episodes.size;
    const statusFacts = {
        episodesWatched,
        neverWatched: facts.neverWatched,
        listedFullyWatched: facts.listedFullyWatched,
        share: episodeCount !== undefined && episodeCount > 0
            ? episodesWatched / episodeCount
            : NaN,
        idleDays: facts.lastPlayed ? (now - facts.lastPlayed) / DAY_MS : 0,
    };
    return STATUS_TESTS.find(([, test]) => test(statusFacts))?.[0] ?? "watching";
}
function collectFacts(history, watchlist) {
    const facts = new Map();
    const factsFor = (id, title) => {
        const known = facts.get(id);
        if (known)
            return known;
        const created = {
            id,
            title,
            episodes: new Set(),
            lastPlayed: 0,
            favorite: false,
            neverWatched: false,
            listedFullyWatched: false,
        };
        facts.set(id, created);
        return created;
    };
    for (const row of history) {
        const f = factsFor(row.seriesId, row.seriesTitle);
        f.episodes.add(row.episodeId);
        f.lastPlayed = Math.max(f.lastPlayed, row.datePlayed || 0);
    }
    for (const item of watchlist) {
        Object.assign(factsFor(item.seriesId, item.title), {
            favorite: item.favorite,
            neverWatched: item.neverWatched,
            listedFullyWatched: item.fullyWatched,
        });
    }
    return [...facts.values()];
}
function deriveSeen(input) {
    return collectFacts(input.history, input.watchlist).map((f) => {
        const series = input.catalog.byId.get(f.id);
        const status = deriveStatus(f, series?.episodeCount, input.now);
        const base = STATUS_WEIGHT[status];
        return {
            id: f.id,
            title: series?.title ?? f.title,
            status,
            weight: f.favorite && base > 0 ? base * FAVORITE_BOOST : base,
            episodesWatched: f.episodes.size,
            lastPlayed: f.lastPlayed || null,
            favorite: f.favorite,
        };
    });
}
function weightOfOthers(seen, id) {
    return sum(seen.filter((s) => s.id !== id && s.weight > 0).map((s) => s.weight));
}
function focusOn(seen, id) {
    const others = weightOfOthers(seen, id);
    const weight = others > 0 ? FOCUS.share * others : 1;
    return seen.map((s) => (s.id === id ? { ...s, weight } : s));
}
function pickSeeds(seen, limit) {
    return seen
        .filter((s) => s.weight > 0)
        .sort((a, b) => b.weight - a.weight || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
        .slice(0, limit);
}
function countByStatus(seen) {
    const counts = { completed: 0, watching: 0, planned: 0, dropped: 0 };
    for (const s of seen)
        counts[s.status] += 1;
    return counts;
}

// ---- settings ----
const SETTING_KEYS = {
    anilist: "powerCrunchPref:useAnilist",
    crunchyroll: "powerCrunchPref:useCrunchyroll",
    useHistory: "powerCrunchPref:useHistory",
};
const SOURCE_NAMES = ["anilist", "crunchyroll"];
function readSettings(storage) {
    const saved = (setting) => storage.getItem(SETTING_KEYS[setting]);
    return {
        anilist: saved("anilist") !== "no",
        crunchyroll: saved("crunchyroll") !== "no",
        useHistory: saved("useHistory") === "yes",
    };
}
function saveSetting(storage, setting, checked) {
    storage.setItem(SETTING_KEYS[setting], checked ? "yes" : "no");
}
function settingsKey(settings) {
    const lists = settings.useHistory ? "history" : "watchlist";
    const sources = SOURCE_NAMES.filter((name) => settings[name]);
    return `${lists}:${sources.join("+")}`;
}

// ---- shows ----
const STATUS_NAMES = {
    completed: "Completed",
    watching: "Watching",
    planned: "Planned",
    dropped: "Dropped",
};
function listShows(seen, catalog) {
    return seen.flatMap(({ id, title, status, favorite }) => {
        const series = catalog.byId.get(id);
        const poster = series?.poster ?? null;
        const categories = series?.categories ?? [];
        return title ? [{ id, title, status, favorite, poster, categories }] : [];
    });
}
function standingOf(seen, shows, focus) {
    const show = shows.find(({ id }) => id === focus?.id);
    return show
        ? {
            show,
            others: seen.length - 1,
            alone: weightOfOthers(seen, show.id) === 0,
        }
        : null;
}

// ---- anilist ----
const CACHE_DAYS = 30;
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
function searchQuery(count) {
    const indexes = Array.from({ length: count }, (_, i) => String(i));
    const variables = indexes.map((i) => `$t${i}: String`).join(", ");
    const fields = indexes.map((i) => `s${i}: Page(perPage: ${String(ANILIST.searchResults)}) { media(search: $t${i}, type: ANIME) { ${LINK_FIELDS} } }`);
    return `query (${variables}) { ${fields.join(" ")} }`;
}
class RejectedQuery extends Error {
}
function crunchyrollLink(externalLinks) {
    const url = (externalLinks ?? []).find((link) => link.site === "Crunchyroll")?.url;
    if (!url)
        return {};
    try {
        const parts = new URL(url).pathname.split("/").filter(Boolean);
        const at = parts.indexOf("series");
        if (at < 0)
            return { crSlug: parts.at(-1) };
        const [crId, crSlug] = parts.slice(at + 1);
        return { crId, crSlug };
    }
    catch {
        return {};
    }
}
function tagEntries(media) {
    const ranked = [...(media.tags ?? [])]
        .sort((a, b) => b.rank - a.rank)
        .slice(0, ANILIST.tagsKept);
    return [
        ...new Map([
            ...ranked.map((tag) => [
                tag.name,
                tag.rank / ANILIST_SCALE,
            ]),
            ...(media.genres ?? []).map((name) => [name, 1]),
        ]),
    ];
}
function trimMedia(media) {
    return {
        id: media.id,
        titles: [media.title?.english, media.title?.romaji].filter((title) => Boolean(title)),
        tags: tagEntries(media),
        quality: media.averageScore ? media.averageScore / ANILIST_SCALE : null,
        popularity: media.popularity ?? 0,
        ...crunchyrollLink(media.externalLinks),
    };
}
function trimDetail(media) {
    const recs = (media.recommendations?.nodes ?? []).flatMap((node) => node.mediaRecommendation
        ? [
            {
                rating: node.rating ?? 0,
                media: trimMedia(node.mediaRecommendation),
            },
        ]
        : []);
    return { media: trimMedia(media), recs };
}
function sameTitle(seed, media) {
    const wanted = normalizeTitle(seed.title);
    return (wanted !== "" &&
        media.titles.some((title) => normalizeTitle(title) === wanted));
}
const MATCH_RULES = [
    (seed, media) => media.crId === seed.id,
    sameTitle,
];
function pickMatch(seed, results) {
    for (const rule of MATCH_RULES) {
        const hit = results.find((media) => rule(seed, media));
        if (hit)
            return hit;
    }
    return null;
}
function waitMs(response, now) {
    const retryAfter = retryAfterMs(response);
    const untilReset = Number(response.headers.get("X-RateLimit-Reset")) * MS_PER_SECOND - now;
    const wait = retryAfter || (untilReset > 0 ? untilReset : ANILIST.fallbackWaitMs);
    return Math.min(ANILIST.maxWaitMs, Math.max(ANILIST.minWaitMs, wait));
}
async function post(deps, query, variables) {
    const { fetch, sleep, progress, now = () => Date.now() } = deps;
    for (let attempt = 0;; attempt += 1) {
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
            progress(`Waiting ${String(Math.ceil(wait / MS_PER_SECOND))} s for the AniList rate limit`, null);
            await sleep(wait);
            continue;
        }
        const body = (await response.json().catch(() => null));
        if (!response.ok || !body?.data) {
            throw new RejectedQuery(`AniList answered ${String(response.status)}`);
        }
        return body.data;
    }
}
async function halving(batch, run) {
    try {
        return await run(batch);
    }
    catch (error) {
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
async function inBatches(deps, items, batch) {
    const results = [];
    for (let start = 0; start < items.length; start += batch.size) {
        deps.progress("Asking AniList about your series", Math.ceil((items.length - start) / batch.size));
        results.push(...(await halving(items.slice(start, start + batch.size), batch.run)));
    }
    return results;
}
function createAnilist(deps) {
    const { cache } = deps;
    const search = async (seeds) => {
        const variables = Object.fromEntries(seeds.map((seed, i) => [`t${String(i)}`, seed.title]));
        const data = await post(deps, searchQuery(seeds.length), variables);
        return seeds.map((seed, i) => ({
            seed,
            match: pickMatch(seed, (data[`s${String(i)}`]?.media ?? []).map(trimMedia)),
        }));
    };
    const details = async (ids) => {
        const data = await post(deps, DETAIL_QUERY, { ids });
        return (data["Page"]?.media ?? []).map(trimDetail);
    };
    return {
        async lookup(seeds) {
            const found = new Map();
            const missing = [];
            for (const seed of seeds) {
                const cached = cache.get(`anilist:${seed.id}`, ANILIST.ttlMs);
                if (cached === undefined)
                    missing.push(seed);
                else
                    found.set(seed.id, cached);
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

// ---- source-reads ----
const SIMILAR_WORKERS = 3;
const SEED_LIMIT = { anilist: 150, similar: 30 };
const ANILIST_ROUND = 25;
async function similarShares(lists, seeds, progress) {
    const similar = new Map();
    const ids = seeds.slice(0, SEED_LIMIT.similar).map(({ id }) => id);
    const pending = ids.values();
    let remaining = ids.length;
    const step = "Reading similar series from Crunchyroll";
    progress(step, remaining);
    const worker = async () => {
        for (const id of pending) {
            similar.set(id, await lists.crunchyroll.similar(id));
            remaining -= 1;
            if (remaining)
                progress(step, remaining);
        }
    };
    await Promise.all(Array.from({ length: SIMILAR_WORKERS }, worker));
    return sharesFromSimilar(similar, lists.catalog);
}
function anilistRounds(deps, seeds, lookups) {
    const anilist = createAnilist(deps);
    const rounds = [];
    for (let i = 0; i < seeds.length; i += ANILIST_ROUND) {
        rounds.push(seeds.slice(i, i + ANILIST_ROUND));
    }
    const lookUp = async (round) => {
        try {
            for (const [seedId, lookup] of await anilist.lookup(round)) {
                lookups.set(seedId, lookup);
            }
            return true;
        }
        catch (error) {
            if (deps.signal?.aborted)
                throw error;
            return false;
        }
    };
    return { rounds, lookUp };
}
async function readSources(run, lists, onAnswer) {
    const { settings } = run;
    const answers = { lookups: new Map() };
    const report = () => {
        run.deps.signal?.throwIfAborted();
        onAnswer(answers);
    };
    const reading = async (read) => {
        const progress = run.ui.progressLine();
        try {
            await read({ ...run.deps, progress });
        }
        finally {
            progress(null);
        }
    };
    const readAnilist = async (deps) => {
        const anilist = anilistRounds(deps, lists.seeds, answers.lookups);
        const [first = [], ...later] = anilist.rounds;
        answers.reached = await anilist.lookUp(first);
        report();
        for (const round of answers.reached ? later : []) {
            if (!(await anilist.lookUp(round)))
                break;
            report();
        }
    };
    const readSimilar = async ({ progress }) => {
        answers.similar = await similarShares(lists, lists.seeds, progress);
        report();
    };
    await Promise.all([
        settings.anilist && reading(readAnilist),
        settings.crunchyroll && reading(readSimilar),
    ]);
    return answers;
}

// ---- card ----
const STARS = "★★★★★";
const PERCENT = 100;
const percent = (fraction) => Math.round(Math.min(1, Math.max(0, fraction)) * PERCENT);
function posterBox(h, source) {
    return source
        ? h("img", { className: "poster", src: source, alt: "", loading: "lazy" })
        : h("div", { className: "poster" });
}
function stars(h, rating) {
    const lit = h("span", { className: "lit", textContent: STARS });
    lit.style.width = `${String((Math.min(rating, STAR_COUNT) / STAR_COUNT) * PERCENT)}%`;
    return h("p", { className: "rating", title: "Crunchyroll star rating" }, [
        h("span", { className: "stars", textContent: STARS }, [lit]),
        h("span", { className: "rating-value", textContent: rating.toFixed(1) }),
    ]);
}
function reasonLines(h, reasons) {
    const names = reasons.seeds.flatMap(({ id, title }, i) => {
        const name = h("span", { className: "seed", textContent: title });
        name.dataset["id"] = id;
        return [...(i ? [", "] : []), name];
    });
    return [
        ...(names.length ? [["Because you watched ", ...names]] : []),
        ...(reasons.tags.length ? [[`Tags: ${reasons.tags.join(", ")}`]] : []),
    ].map((line) => h("p", { className: "reason" }, line));
}
const counted = (count, noun) => `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
function card(h, recommendation) {
    const { series, score, parts, reasons } = recommendation;
    const fill = h("div", { className: "fill" });
    fill.style.width = `${String(percent(score))}%`;
    const meta = [
        series.year,
        series.episodeCount && counted(series.episodeCount, "episode"),
    ]
        .filter(Boolean)
        .join(" · ");
    const scoreTitle = `Crowd ${String(percent(parts.crowd))}, taste ${String(percent(parts.taste))}, quality ${String(percent(parts.quality))}`;
    return h("article", { className: "card" }, [
        posterBox(h, series.poster),
        h("div", { className: "body" }, [
            h("a", {
                className: "title",
                href: `/series/${encodeURIComponent(series.id)}/${encodeURIComponent(series.slug)}`,
                target: "_blank",
                rel: "noopener",
                title: series.description,
                textContent: series.title,
            }),
            h("p", { className: "meta", textContent: meta }),
            ...(series.rating ? [stars(h, series.rating)] : []),
            h("div", { className: "score", title: scoreTitle }, [
                h("div", { className: "bar" }, [fill]),
                h("span", { textContent: String(percent(score)) }),
            ]),
            ...reasonLines(h, reasons),
        ]),
    ]);
}

// ---- banner ----
const CATEGORY_COUNT = 3;
function swayOf(standing) {
    if (standing.alone)
        return "It is the only show that shapes these picks.";
    const others = standing.others === 1
        ? "your other show"
        : `your other ${String(standing.others)} shows together`;
    return `It counts ${FOCUS.saidAs} as much as ${others}.`;
}
function bannerParts(h, show, standing) {
    const facts = [
        STATUS_NAMES[show.status],
        show.favorite && "Favorite",
        show.categories.slice(0, CATEGORY_COUNT).join(", "),
    ].filter(Boolean);
    return [
        posterBox(h, show.poster),
        h("div", {}, [
            h("p", { className: "more", textContent: `More like ${show.title}` }),
            h("p", { textContent: facts.join(" · ") }),
            ...(standing ? [h("p", { textContent: swayOf(standing) })] : []),
        ]),
    ];
}

// ---- dom ----
function builder(doc) {
    return (tag, props = {}, children = []) => {
        const element = Object.assign(doc.createElement(tag), props);
        element.append(...children);
        return element;
    };
}

// ---- picker ----
const ALL_SHOWS = "All my shows";
const INPUT_ID = "pc-from";
const LIST_ID = "pc-shows";
const ROLE = "role";
const EXPANDED = "aria-expanded";
const MARKED = "aria-activedescendant";
const STEPS = { ArrowDown: 1, ArrowUp: -1 };
const GROUP_NAMES = { favorite: "Favorites", ...STATUS_NAMES };
const GROUP_ORDER = [
    "favorite",
    "watching",
    "completed",
    "planned",
    "dropped",
];
function groupsFor(shows, query) {
    const needle = query.trim().toLowerCase();
    const hits = shows
        .filter((show) => show.title.toLowerCase().includes(needle))
        .sort((a, b) => a.title.localeCompare(b.title));
    return GROUP_ORDER.map((group) => [
        GROUP_NAMES[group],
        hits.filter((show) => (show.favorite ? "favorite" : show.status) === group),
    ]).filter(([, listed]) => listed.length);
}
function listContent(h, groups, option) {
    return [
        option(null),
        ...groups.map(([name, listed]) => {
            const heading = h("div", { className: "heading", textContent: name });
            const group = h("div", {}, [heading, ...listed.map(option)]);
            heading.setAttribute("aria-hidden", "true");
            group.setAttribute(ROLE, "group");
            group.setAttribute("aria-label", name);
            return group;
        }),
        ...(groups.length
            ? []
            : [h("div", { className: "none", textContent: "No show matches." })]),
    ];
}
function pickerParts(h) {
    const input = h("input", {
        id: INPUT_ID,
        type: "text",
        autocomplete: "off",
        disabled: true,
    });
    const list = h("div", { id: LIST_ID, className: "list", hidden: true });
    input.setAttribute(ROLE, "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", LIST_ID);
    input.setAttribute(EXPANDED, "false");
    list.setAttribute(ROLE, "listbox");
    list.addEventListener("mousedown", (event) => {
        event.preventDefault();
    });
    const element = h("span", { className: "picker" }, [
        h("label", {
            className: "label",
            htmlFor: INPUT_ID,
            textContent: "Recommend from",
        }),
        h("span", { className: "combo" }, [input, list]),
    ]);
    return { input, list, element };
}
function showMark(input, entries, marked) {
    input.removeAttribute(MARKED);
    entries.forEach(({ node }, i) => {
        node.setAttribute("aria-selected", String(i === marked));
        if (i !== marked)
            return;
        input.setAttribute(MARKED, node.id);
        node.scrollIntoView({ block: "nearest" });
    });
}
function listenTo(input, actions) {
    input.addEventListener("focus", () => {
        input.select();
        actions.open("");
    });
    input.addEventListener("input", () => {
        actions.open(input.value);
    });
    input.addEventListener("blur", actions.close);
    input.addEventListener("keydown", (event) => {
        const step = STEPS[event.key];
        if (event.key === "Escape") {
            event.stopPropagation();
            actions.close();
            input.blur();
        }
        else if (step) {
            event.preventDefault();
            actions.move(step);
        }
        else if (event.key === "Enter") {
            actions.pickMarked();
        }
    });
}
function createPicker(h, onPick) {
    const { input, list, element } = pickerParts(h);
    let choice = null;
    let shows = [];
    let entries = [];
    let marked = -1;
    const nameOf = (focus) => focus?.title ?? ALL_SHOWS;
    const mark = (index) => {
        marked = index;
        showMark(input, entries, marked);
    };
    const close = () => {
        list.hidden = true;
        input.setAttribute(EXPANDED, "false");
        input.removeAttribute(MARKED);
        input.value = nameOf(choice);
    };
    const pick = (focus) => {
        close();
        input.blur();
        onPick(focus);
    };
    const option = (focus) => {
        const id = `${LIST_ID}-${String(entries.length)}`;
        const node = h("div", { id, textContent: nameOf(focus) });
        node.setAttribute(ROLE, "option");
        node.addEventListener("click", () => {
            pick(focus);
        });
        entries.push({ node, focus });
        return node;
    };
    const open = (query) => {
        entries = [];
        list.replaceChildren(...listContent(h, groupsFor(shows, query), option));
        list.hidden = false;
        input.setAttribute(EXPANDED, "true");
        const firstMatch = entries.length > 1 ? 1 : -1;
        const current = entries.findIndex(({ focus }) => focus?.id === choice?.id);
        mark(query.trim() ? firstMatch : current);
    };
    const move = (step) => {
        mark(Math.max(0, Math.min(marked + step, entries.length - 1)));
    };
    const pickMarked = () => {
        const entry = entries[marked];
        if (entry)
            pick(entry.focus);
    };
    listenTo(input, { open, close, move, pickMarked });
    return {
        element,
        set(next, listed) {
            choice = next;
            shows = listed ?? shows;
            input.disabled = !shows.length;
            close();
        },
    };
}

// ---- styles ----
const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.overlay {
  position: fixed; inset: 0; z-index: 2147483647; overflow-y: auto; padding: 24px clamp(16px, 4vw, 56px) 48px;
  background: #0b0b0d; color: #f1f1f1;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
h1 { margin: 0 auto 0 0; font-size: 22px; font-weight: 700; color: #ff640a; }
button {
  font: inherit; font-weight: 600; color: #f1f1f1; background: #23252b; border: 1px solid #4a4e58;
  border-radius: 4px; padding: 8px 14px; cursor: pointer;
}
button:hover, button:focus-visible { border-color: #ff640a; color: #ff640a; outline: none; }
a { color: #ff9a57; }
.rating { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; font-size: 13px; color: #dadada; }
.stars { position: relative; display: inline-block; color: #3a3a42; letter-spacing: 1px; }
.stars .lit { position: absolute; inset: 0 auto 0 0; overflow: hidden; white-space: nowrap; color: #ffb400; }
.settings {
  display: flex; align-items: center; gap: 10px 22px; flex-wrap: wrap; margin: 0 0 12px; padding: 10px 12px;
  background: #141519; border-radius: 6px;
}
.group, .picker { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.label { color: #a0a0a0; }
.combo { position: relative; }
.combo input {
  font: inherit; color: #f1f1f1; background: #23252b; border: 1px solid #4a4e58; border-radius: 4px;
  padding: 7px 10px; width: 250px;
}
.combo input:focus { border-color: #ff640a; outline: none; }
.combo input:disabled { color: #a0a0a0; }
.list {
  position: absolute; left: 0; top: 100%; z-index: 1; width: 272px; max-height: 300px; overflow-y: auto;
  margin-top: 4px; padding: 4px 0; background: #23252b; border: 1px solid #4a4e58; border-radius: 4px;
  box-shadow: 0 6px 18px #000a;
}
[role=option] { padding: 6px 10px; cursor: pointer; }
[aria-selected=true] { background: #3a3d46; }
.heading { padding: 8px 10px 2px; font-size: 11.5px; letter-spacing: .04em; text-transform: uppercase; color: #a0a0a0; }
.none { padding: 6px 10px; color: #a0a0a0; }
.toggle { display: flex; align-items: center; gap: 6px; color: #a0a0a0; cursor: pointer; }
.status, .progress, .notice, .summary { margin: 0 0 10px; }
.status { color: #ffd166; }
.progress { color: #2abdbb; white-space: pre-line; }
.notice { font-size: 16px; padding: 16px; background: #141519; border-left: 3px solid #ff640a; }
.summary { color: #dadada; }
.banner {
  display: flex; align-items: center; gap: 14px; margin: 0 0 10px; padding: 12px;
  background: #141519; border-left: 3px solid #ff640a; border-radius: 6px;
}
.banner .poster { flex-basis: 56px; width: 56px; height: 84px; }
.banner p { margin: 2px 0 0; color: #a0a0a0; font-size: 12.5px; }
.banner .more { margin: 0; font-size: 18px; font-weight: 700; color: #ffffff; }
.banner button { margin-left: auto; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; margin-top: 20px; }
.card { display: flex; gap: 12px; padding: 12px; background: #141519; border-radius: 6px; min-width: 0; }
.poster { flex: 0 0 96px; width: 96px; height: 144px; object-fit: cover; border-radius: 4px; background: #23252b; }
.body { min-width: 0; flex: 1; }
.title { display: block; font-size: 15px; font-weight: 700; color: #ffffff; text-decoration: none; }
.title:hover, .title:focus-visible { color: #ff640a; }
.meta, .reason { margin: 4px 0 0; color: #a0a0a0; font-size: 12.5px; }
.reason { color: #dadada; }
[role=button] { color: #ff9a57; text-decoration: underline; cursor: pointer; }
[role=button]:focus-visible { outline: 2px solid #ff640a; }
.score { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #a0a0a0; }
.bar { flex: 1; height: 6px; background: #23252b; border-radius: 3px; overflow: hidden; }
.fill { height: 100%; background: #ff640a; }
[hidden] { display: none; }
`;

// ---- ui ----
const HOST_ID = "power-crunch-host";
const CLOSE_EVENT = "power-crunch:close";
const SUMMARY_ORDER = ["completed", "watching", "planned", "dropped"];
const show = (element, text) => {
    Object.assign(element, { textContent: text, hidden: !text });
};
function settingsRow(h, options, picker) {
    const toggle = (setting, text) => {
        const box = h("input", {
            type: "checkbox",
            checked: options.settings[setting],
        });
        box.addEventListener("change", () => {
            options.onToggle(setting, box.checked);
        });
        return h("label", { className: "toggle" }, [box, text]);
    };
    return h("div", { className: "settings" }, [
        picker.element,
        h("span", { className: "group", role: "group", ariaLabel: "Sources" }, [
            h("span", {
                className: "label",
                ariaHidden: "true",
                textContent: "Sources",
            }),
            toggle("anilist", "AniList"),
            toggle("crunchyroll", "Crunchyroll"),
        ]),
        toggle("useHistory", "Use watch history for recommendations"),
    ]);
}
function summaryText(summary) {
    const { counts, topTags } = summary;
    const statusText = SUMMARY_ORDER.filter((status) => counts[status]).map((status) => `${STATUS_NAMES[status]} ${String(counts[status])}`);
    const tagText = topTags.length
        ? `. Your top tags: ${topTags.join(", ")}.`
        : "";
    return `${statusText.join(" · ")}${tagText}`;
}
function createFocusView(h, options) {
    let current = options.focus;
    let known = new Map();
    const select = (next) => {
        if (next?.id !== current?.id)
            options.onFocus(next);
    };
    const picker = createPicker(h, select);
    const banner = h("div", { className: "banner" });
    const back = h("button", {
        type: "button",
        textContent: "Back to all shows",
    });
    back.addEventListener("click", () => {
        select(null);
    });
    const draw = (standing, shows) => {
        picker.set(current, shows);
        banner.hidden = !current;
        banner.replaceChildren(...(current ? [...bannerParts(h, current, standing), back] : []));
    };
    draw(null);
    return {
        picker,
        banner,
        focused: () => current !== null,
        setShows(shows, standing) {
            known = new Map(shows.map((listed) => [listed.id, listed]));
            current = standing?.show ?? null;
            draw(standing, shows);
        },
        armSeeds(grid) {
            for (const seed of grid.querySelectorAll(".seed")) {
                const listed = known.get(seed.dataset["id"]);
                if (!listed)
                    continue;
                seed.setAttribute("role", "button");
                seed.tabIndex = 0;
                seed.onclick = () => {
                    select(listed);
                };
                seed.onkeydown = (event) => {
                    if (event.key !== "Enter" && event.key !== " ")
                        return;
                    event.preventDefault();
                    select(listed);
                };
            }
        },
    };
}
function buildParts(h, settings, banner) {
    const status = h("p", { className: "status", hidden: true });
    const progress = h("p", { className: "progress", hidden: true });
    const notice = h("p", { className: "notice", hidden: true });
    const summary = h("p", { className: "summary", hidden: true });
    const grid = h("div", { className: "grid" });
    const refreshButton = h("button", {
        type: "button",
        textContent: "Refresh data",
    });
    const closeButton = h("button", { type: "button", textContent: "Close" });
    const overlay = h("div", { className: "overlay" }, [
        h("header", {}, [
            h("h1", { textContent: "Power Crunch" }),
            refreshButton,
            closeButton,
        ]),
        settings,
        status,
        progress,
        notice,
        banner,
        summary,
        grid,
    ]);
    return {
        status,
        progress,
        notice,
        summary,
        grid,
        overlay,
        refreshButton,
        closeButton,
    };
}
function createHost(page, h, overlay) {
    const host = h("div", { id: HOST_ID });
    const shadow = host.attachShadow({ mode: "open" });
    const sheet = new page.CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
    shadow.append(overlay);
    return host;
}
function createProgress(draw) {
    const lines = [];
    const redraw = () => {
        draw(lines.flatMap(({ text }) => text ?? []).join("\n"));
    };
    return {
        progressLine() {
            const line = {};
            lines.push(line);
            return (step, remaining) => {
                const count = remaining == null ? "" : ` ${counted(remaining, "request")} left`;
                line.text = step && `${step}…${count}`;
                redraw();
            };
        },
        clearProgress() {
            lines.length = 0;
            redraw();
        },
    };
}
function createOverlay(page, options) {
    const doc = page.document;
    const h = builder(doc);
    const focus = createFocusView(h, options);
    const settings = settingsRow(h, options, focus.picker);
    const parts = buildParts(h, settings, focus.banner);
    const host = createHost(page, h, parts.overlay);
    const onKey = (event) => {
        if (event.key === "Escape")
            close();
    };
    const close = () => {
        doc.removeEventListener("keydown", onKey);
        host.remove();
        options.onClose();
    };
    parts.refreshButton.addEventListener("click", options.onRefresh);
    parts.closeButton.addEventListener("click", close);
    host.addEventListener(CLOSE_EVENT, close);
    doc.addEventListener("keydown", onKey);
    doc.body.append(host);
    return {
        close,
        ...createProgress((text) => {
            show(parts.progress, text);
        }),
        setStatus(text) {
            show(parts.status, text);
        },
        setSummary(summary) {
            show(parts.summary, focus.focused() ? null : summaryText(summary));
        },
        setRecommendations(recommendations) {
            parts.grid.replaceChildren(...recommendations.map((recommendation) => card(h, recommendation)));
            focus.armSeeds(parts.grid);
        },
        setShows(shows, standing) {
            focus.setShows(shows, standing);
            focus.armSeeds(parts.grid);
        },
        showNotice(text, link) {
            show(parts.notice, text);
            if (link) {
                parts.notice.append(" ", h("a", { href: link.href, textContent: link.label }));
            }
        },
    };
}

// ---- main ----
const CRUNCHYROLL_HOST = /(^|\.)crunchyroll\.com$/;
const LAST_RESULT_DAYS = 30;
const LAST_RESULT_TTL_MS = LAST_RESULT_DAYS * DAY_MS;
const NO_SHARES = new Map();
const messageOf = (error) => error instanceof Error ? error.message : String(error);
const NOTICES = {
    wrongSite: "Power Crunch reads your Crunchyroll lists, so it only runs on crunchyroll.com.",
    loggedOut: "Crunchyroll did not accept your session. Log in to Crunchyroll, then click the bookmark again.",
    noSource: "Turn on AniList, Crunchyroll, or both to get recommendations.",
    empty: "Your watchlist is empty, so there is nothing to base recommendations on yet.",
    historyFailed: (error) => `Watch history was not readable, so watched series are not hidden. ${messageOf(error)}`,
    noPicks: "No recommendations were found for your lists.",
    anilistDown: "This page could not reach AniList, so there are no recommendations. Turn on Crunchyroll to get recommendations without AniList.",
    crunchyrollOnly: "This page could not reach AniList, so the picks come from Crunchyroll only.",
    failed: (error) => `Power Crunch stopped: ${messageOf(error)}`,
};
class Closed extends Error {
}
const shower = (ui) => (result) => {
    ui.setStatus(result.anilistDown ? NOTICES.crunchyrollOnly : null);
    ui.setSummary(result);
    ui.setRecommendations(result.recommendations);
};
function showLast(show, cache, settings) {
    const lastKey = `lastResult:${settingsKey(settings)}`;
    const last = cache.get(lastKey, LAST_RESULT_TTL_MS);
    if (last)
        show(last);
    return (result) => {
        show(result);
        cache.set(lastKey, result);
    };
}
async function rank(run, lists) {
    const { ui, settings } = run;
    const { seen, watched, catalog } = lists;
    const counts = countByStatus(seen);
    const seeds = pickSeeds(seen, SEED_LIMIT.anilist);
    const seedIds = seeds.map(({ id }) => id);
    let shown = 0;
    const show = ({ lookups, reached, similar }) => {
        if (!reached && !similar)
            return;
        const { shares, facts, seedTags } = sharesFromAnilist(lookups, catalog);
        const { recommendations, topTags } = recommend({
            seen,
            watched,
            catalog,
            seedTags,
            sources: { anilist: Boolean(reached), crunchyroll: Boolean(similar) },
            candidates: mergeShares(seedIds, [shares, similar ?? NO_SHARES], facts),
        });
        const anilistDown = reached === false;
        run.publish({ anilistDown, counts, topTags, recommendations });
        shown = recommendations.length;
    };
    const { reached } = await readSources(run, { ...lists, seeds }, show);
    if (reached === false && !settings.crunchyroll) {
        ui.setSummary({ counts, topTags: [] });
        ui.setRecommendations([]);
        ui.showNotice(NOTICES.anilistDown);
    }
    else if (!shown) {
        ui.showNotice(NOTICES.noPicks);
    }
}
async function load(run) {
    const { win, ui, deps, settings } = run;
    const progress = ui.progressLine();
    const crunchyroll = createCrunchyroll({
        ...deps,
        progress,
        clientId: win.__APP_CONFIG__?.cxApiParams?.accountAuthClientId,
        deviceId: /(?:^|; )device_id=([^;]+)/.exec(win.document.cookie)?.[1] ??
            win.crypto.randomUUID(),
    });
    progress("Signing in with your Crunchyroll session");
    await crunchyroll.login();
    const [watchlist, history, series] = await Promise.all([
        crunchyroll.watchlist(),
        crunchyroll.history().catch((error) => {
            if (deps.signal?.aborted)
                throw error;
            ui.showNotice(NOTICES.historyFailed(error));
            return [];
        }),
        crunchyroll.catalog(),
    ]);
    progress(null);
    const watched = new Set(history.map((row) => row.seriesId));
    const catalog = indexCatalog(series);
    const listed = deriveSeen({
        history: settings.useHistory ? history : [],
        watchlist,
        catalog,
        now: Date.now(),
    });
    const shows = listShows(listed, catalog);
    const standing = standingOf(listed, shows, run.focus);
    if (!standing)
        run.unfocus();
    ui.setShows(shows, standing);
    if (!listed.length) {
        ui.showNotice(NOTICES.empty);
        return;
    }
    const seen = standing ? focusOn(listed, standing.show.id) : listed;
    await rank(run, { crunchyroll, seen, watched, catalog });
}
function sleeper(win, signal) {
    return (ms) => new Promise((resolve, reject) => {
        win.setTimeout(() => {
            if (signal.aborted)
                reject(new Closed());
            else
                resolve();
        }, ms);
    });
}
function launch(run, cache, controller) {
    const { win, ui, settings } = run;
    const show = shower(ui);
    const publish = run.focus ? show : showLast(show, cache, settings);
    const { signal } = controller;
    const deps = {
        fetch: win.fetch.bind(win),
        signal,
        sleep: sleeper(win, signal),
        cache,
    };
    void load({ ...run, deps, publish })
        .catch((error) => {
        if (signal.aborted)
            return;
        controller.abort(new Closed());
        ui.showNotice(error instanceof NotLoggedIn
            ? NOTICES.loggedOut
            : NOTICES.failed(error));
    })
        .finally(ui.clearProgress);
}
function start(win, selected = null) {
    const open = win.document.getElementById(HOST_ID);
    if (open) {
        open.dispatchEvent(new win.Event(CLOSE_EVENT));
        return;
    }
    const controller = CRUNCHYROLL_HOST.test(win.location.hostname)
        ? new AbortController()
        : null;
    const cache = createCache(win.localStorage);
    let focus = selected;
    const restart = () => {
        ui.close();
        start(win, focus);
    };
    const settings = readSettings(win.localStorage);
    const ui = createOverlay(win, {
        settings,
        focus,
        onFocus: (next) => {
            focus = next;
            restart();
        },
        onToggle: (setting, checked) => {
            saveSetting(win.localStorage, setting, checked);
            restart();
        },
        onClose: () => {
            controller?.abort(new Closed());
        },
        onRefresh: () => {
            cache.clear();
            restart();
        },
    });
    if (!controller) {
        ui.showNotice(NOTICES.wrongSite, {
            href: "https://www.crunchyroll.com/",
            label: "Open Crunchyroll",
        });
    }
    else if (settings.anilist || settings.crunchyroll) {
        const unfocus = () => {
            focus = null;
        };
        launch({ win, ui, settings, focus, unfocus }, cache, controller);
    }
    else {
        ui.showNotice(NOTICES.noSource);
    }
}

// ---- index ----
start(window);
})();

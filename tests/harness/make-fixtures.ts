// Writes the invented series, lists, and AniList entries that the unit tests
// and the browser harness share. Run with `node tests/harness/make-fixtures.ts`
// after a change here, and commit the JSON files that it writes.
import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";

// The numbers that shape the invented data. Tests assert values that follow
// from them, so a change here changes expected values in the tests.
const SHAPE = {
  groupSize: 8,
  longEvery: 2,
  idDigits: 2,
  episodes: { short: 12, long: 24 },
  posters: [
    { width: 60, height: 90 },
    { width: 240, height: 360 },
  ],
  firstYear: 2008,
  yearSpan: 17,
  rating: { base: 4, step: 7, steps: 10 },
  ratingCount: { base: 800, step: 913 },
  durationMs: 1_440_000,
  dayMs: 86_400_000,
  playhead: 1400,
  mediaId: {
    base: 1000,
    firstSequel: 2000,
    secondSequel: 2001,
    unlisted: 9000,
  },
  romajiOnly: { every: 7, at: 3 },
  tagRank: { top: 90, step: 15 },
  score: { base: 62, step: 11, span: 30 },
  popularity: { base: 5000, step: 3100 },
  recRating: { top: 100, step: 10, nextGroup: 15 },
};

interface Group {
  categories: string[];
  genres: string[];
  tags: string[];
  titles: string[];
}

// Six groups of eight invented series. The series of a group share
// categories, genres, and tags, so that they recommend each other.
const GROUPS = JSON.parse(
  readFileSync(new URL("series-groups.json", import.meta.url), "utf8"),
) as Group[];

interface Series {
  index: number;
  g: number;
  k: number;
  group: Group;
  title: string;
  id: string;
  slug: string;
  episodes: number;
}

const slugOf = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const series: Series[] = GROUPS.flatMap((group, g) =>
  group.titles.map((title, k) => {
    const index = g * SHAPE.groupSize + k;
    return {
      index,
      g,
      k,
      group,
      title,
      id: `GFAKE${String(index).padStart(SHAPE.idDigits, "0")}XQ`,
      slug: slugOf(title),
      episodes:
        k % SHAPE.longEvery ? SHAPE.episodes.short : SHAPE.episodes.long,
    };
  }),
);

/**
 * Finds a series by its title.
 * @param title - A title from `series-groups.json`.
 * @returns The series.
 * @throws {Error} When no series has the title.
 */
function named(title: string): Series {
  const found = series.find((s) => s.title === title);
  if (!found) throw new Error(`No series is named ${title}`);
  return found;
}

/**
 * Finds the series at the same position in the next group. The last group is followed by the first.
 * @param s - The series to start from.
 * @returns The series, which shares no category with `s`.
 */
function inNextGroup(s: Series): Series {
  const index = ((s.g + 1) % GROUPS.length) * SHAPE.groupSize + s.k;
  return series[index] ?? s;
}

const others = (s: Series): Series[] =>
  series.filter((o) => o.g === s.g && o !== s);
const catalog = series.map((s) => ({
  id: s.id,
  type: "series",
  title: s.title,
  slug_title: s.slug,
  description: `${s.title} is a made-up ${s.group.categories.join(", ").toLowerCase()} series for the Power Crunch test harness.`,
  images: {
    poster_tall: [
      SHAPE.posters.map((size) => ({
        ...size,
        source: `/poster/${String(s.index)}.svg`,
      })),
    ],
  },
  series_metadata: {
    episode_count: s.episodes,
    series_launch_year: SHAPE.firstYear + (s.index % SHAPE.yearSpan),
    tenant_categories: s.group.categories,
  },
  rating: {
    average: (
      SHAPE.rating.base +
      ((s.index * SHAPE.rating.step) % SHAPE.rating.steps) / SHAPE.rating.steps
    ).toFixed(1),
    total: SHAPE.ratingCount.base + s.index * SHAPE.ratingCount.step,
  },
}));

// The history: completed, half-watched, and dropped series across the groups.
const WATCHED = [
  { s: named("Iron Tide"), episodes: 24, lastPlayed: "2025-09-01" },
  {
    s: named("Blade of the Ninth Sun"),
    episodes: 12,
    lastPlayed: "2025-08-01",
  },
  { s: named("Stormbreak Academy"), episodes: 24, lastPlayed: "2025-07-01" },
  { s: named("Tea Break Committee"), episodes: 24, lastPlayed: "2025-06-01" },
  { s: named("Lazy Sunday Bakery"), episodes: 6, lastPlayed: "2025-10-01" },
  { s: named("Letters to Hoshino"), episodes: 2, lastPlayed: "2025-01-15" },
  { s: named("Moss and Ember"), episodes: 12, lastPlayed: "2025-10-20" },
];

const episodePanel = (s: Series, number: number): Record<string, unknown> => ({
  id: `${s.id}-E${String(number)}`,
  type: "episode",
  title: `Episode ${String(number)}`,
  episode_metadata: {
    series_id: s.id,
    series_title: s.title,
    season_id: `${s.id}-S1`,
    episode_number: number,
    duration_ms: SHAPE.durationMs,
  },
});

const history = WATCHED.flatMap(({ s, episodes, lastPlayed }) =>
  Array.from({ length: episodes }, (_, i) => ({
    id: `${s.id}-E${String(i + 1)}`,
    parent_id: s.id,
    parent_type: "series",
    date_played: new Date(
      Date.parse(lastPlayed) - (episodes - 1 - i) * SHAPE.dayMs,
    ).toISOString(),
    playhead: SHAPE.playhead,
    fully_watched: true,
    panel: episodePanel(s, i + 1),
  })),
).sort((a, b) => b.date_played.localeCompare(a.date_played));

// Each entry is the next episode of a series, as the Crunchyroll watchlist lists it.
const LISTED = [
  {
    title: "Iron Tide",
    episode: 24,
    flags: { is_favorite: true, fully_watched: true, playhead: SHAPE.playhead },
  },
  { title: "Lazy Sunday Bakery", episode: 7, flags: {} },
  { title: "Orbital Decay", episode: 1, flags: { never_watched: true } },
  { title: "Ashen Vanguard", episode: 1, flags: { never_watched: true } },
];
const watchlist = LISTED.map(({ title, episode, flags }) => ({
  panel: episodePanel(named(title), episode),
  new: false,
  is_favorite: false,
  fully_watched: false,
  never_watched: false,
  playhead: 0,
  ...flags,
}));

const similar = Object.fromEntries(
  series.map((s) => [s.id, others(s).map((o) => o.id)]),
);

// AniList links to Crunchyroll in a new style, in an old style, or not at all.
const LINK_STYLES = [
  (s: Series) => [
    {
      site: "Crunchyroll",
      url: `https://www.crunchyroll.com/series/${s.id}/${s.slug}`,
    },
  ],
  (s: Series) => [
    { site: "Crunchyroll", url: `http://www.crunchyroll.com/${s.slug}` },
  ],
  () => [{ site: "Official Site", url: "https://example.com/" }],
];
const mediaIdOf = (s: Series): number => SHAPE.mediaId.base + s.index;

/**
 * Invents the AniList entry of a series.
 * @param s - Entries in the same group recommend each other, and each entry also recommends one entry of the next group.
 * @returns The entry, with its recommendations as ids.
 */
function mediaFor(s: Series): {
  id: number;
  title: { romaji: string; english: string | null };
  externalLinks: { site: string; url: string }[];
  recs: { id: number; rating: number }[];
  [field: string]: unknown;
} {
  const linkStyle = LINK_STYLES[s.index % LINK_STYLES.length];
  return {
    id: mediaIdOf(s),
    title:
      s.index % SHAPE.romajiOnly.every === SHAPE.romajiOnly.at
        ? { romaji: s.title, english: null }
        : { romaji: `${s.title} (romaji)`, english: s.title },
    genres: s.group.genres,
    tags: s.group.tags.map((name, i) => ({
      name,
      rank: SHAPE.tagRank.top - i * SHAPE.tagRank.step - s.k,
    })),
    averageScore:
      SHAPE.score.base + ((s.index * SHAPE.score.step) % SHAPE.score.span),
    popularity: SHAPE.popularity.base + s.index * SHAPE.popularity.step,
    externalLinks: linkStyle ? linkStyle(s) : [],
    recs: [
      ...others(s).map((o, i) => ({
        id: mediaIdOf(o),
        rating: SHAPE.recRating.top - i * SHAPE.recRating.step,
      })),
      { id: mediaIdOf(inNextGroup(s)), rating: SHAPE.recRating.nextGroup },
    ],
  };
}
const media = series.map(mediaFor);

const sequelOf = (s: Series, id: number): ReturnType<typeof mediaFor> => ({
  ...mediaFor(s),
  id,
  title: { romaji: `${s.title} 2nd Season`, english: `${s.title} Season 2` },
  externalLinks: LINK_STYLES[0]?.(s) ?? [],
});
media.push(
  sequelOf(named("Blade of the Ninth Sun"), SHAPE.mediaId.firstSequel),
  sequelOf(named("Crimson Meridian"), SHAPE.mediaId.secondSequel),
);
// A hugely popular entry that Crunchyroll does not stream must never be recommended.
media.push({
  id: SHAPE.mediaId.unlisted,
  title: {
    romaji: "Kono Sakuhin wa Haishin Sareteimasen",
    english: "Not Streaming Here",
  },
  genres: ["Action"],
  tags: [{ name: "Super Power", rank: 95 }],
  averageScore: 99,
  popularity: 900000,
  externalLinks: [],
  recs: [],
});
// Iron Tide also recommends the entry that is not streamed, a sequel, and a
// series that its users voted against.
media[named("Iron Tide").index]?.recs.push(
  { id: SHAPE.mediaId.unlisted, rating: 500 },
  { id: SHAPE.mediaId.secondSequel, rating: 60 },
  { id: mediaIdOf(named("Final Chorus")), rating: -5 },
);

const write = async (name: string, data: unknown): Promise<void> => {
  const file = new URL(`fixtures/${name}.json`, import.meta.url);
  writeFileSync(file, await format(JSON.stringify(data), { parser: "json" }));
};
await write("crunchyroll", { catalog, watchlist, history, similar });
await write("anilist", { media });

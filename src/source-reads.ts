import { createAnilist } from "./anilist";
import { sharesFromSimilar, type Lookup, type Shares } from "./candidates";
import type { Catalog } from "./catalog";
import type { Crunchyroll } from "./crunchyroll";
import type { ClientDeps } from "./http";
import type { SeenSeries } from "./seen";
import type { Settings } from "./settings";

const SIMILAR_WORKERS = 3;
/** The number of seeds that each source is asked about. A similar list costs one request for each seed. */
export const SEED_LIMIT = { anilist: 150, similar: 30 };
// Publish a first round before asking AniList about lower-priority seeds.
const ANILIST_ROUND = 30;

/** What the sources have answered so far in one run. */
export interface Answers {
  /** The AniList data of each seed that was looked up, or null for a seed that AniList does not know. */
  lookups: Map<string, Lookup | null>;
  /** Tells whether the first round reached AniList. It is undefined while that round is pending, and when AniList is off. */
  reached?: boolean;
  /** The shares that the similar lists give. They are undefined while the lists are read, and when Crunchyroll is off. */
  similar?: Shares;
}

/**
 * Reads the "similar series" lists of the top seeds. This read sends nothing outside Crunchyroll.
 * @param lists - Supplies the Crunchyroll client and the catalog.
 * @param lists.crunchyroll - Reads one similar list.
 * @param lists.catalog - Similar series outside the catalog are dropped.
 * @param seeds - Ordered seeds. Only the first 30 are used, one request for each.
 * @param progress - Receives the number of lists that are left to read.
 * @returns The shares that the lists give.
 */
async function similarShares(
  lists: { crunchyroll: Crunchyroll; catalog: Catalog },
  seeds: SeenSeries[],
  progress: ClientDeps["progress"],
): Promise<Shares> {
  const similar = new Map<string, string[]>();
  const ids = seeds.slice(0, SEED_LIMIT.similar).map(({ id }) => id);
  const pending = ids.values();
  let remaining = ids.length;
  const step = "Reading similar series from Crunchyroll";
  progress(step, remaining);
  const worker = async (): Promise<void> => {
    for (const id of pending) {
      similar.set(id, await lists.crunchyroll.similar(id));
      remaining -= 1;
      if (remaining) progress(step, remaining);
    }
  };
  await Promise.all(Array.from({ length: SIMILAR_WORKERS }, worker));
  return sharesFromSimilar(similar, lists.catalog);
}

/**
 * Prepares the AniList lookups in rounds of 30 seeds, so that a list can be shown before the lower-priority seeds are looked up.
 * @param deps - The page services of the run.
 * @param seeds - Ordered seeds.
 * @param lookups - Receives the lookups of each round.
 * @returns The rounds, and `lookUp`, which adds one round to `lookups` and tells whether AniList could be reached. It rejects when the dashboard closed.
 */
function anilistRounds(
  deps: ClientDeps,
  seeds: SeenSeries[],
  lookups: Answers["lookups"],
): {
  rounds: SeenSeries[][];
  lookUp: (round: SeenSeries[]) => Promise<boolean>;
} {
  const anilist = createAnilist(deps);
  const rounds: SeenSeries[][] = [];
  for (let i = 0; i < seeds.length; i += ANILIST_ROUND) {
    rounds.push(seeds.slice(i, i + ANILIST_ROUND));
  }
  const lookUp = async (round: SeenSeries[]): Promise<boolean> => {
    try {
      for (const [seedId, lookup] of await anilist.lookup(round)) {
        lookups.set(seedId, lookup);
      }
      return true;
    } catch (error) {
      if (deps.signal?.aborted) throw error;
      return false;
    }
  };
  return { rounds, lookUp };
}

/**
 * Reads the sources that are on, both at the same time, and reports each answer when it arrives. The picks can then show before the slower source is done.
 * A first round that cannot reach AniList ends the lookups. A later round that fails keeps the lookups of the earlier rounds.
 * @param run - The page services of the run, and the sources that are on.
 * @param run.deps - The page services.
 * @param run.settings - Tells which sources are on.
 * @param lists - What the sources are asked about.
 * @param lists.crunchyroll - Reads the similar lists.
 * @param lists.catalog - Similar series outside the catalog are dropped.
 * @param lists.seeds - Ordered seeds.
 * @param onAnswer - Runs with all answers so far: after the similar lists are read, and after each AniList round. A first round that failed is an answer too. It does not run after the dashboard closed or the run failed.
 * @returns The answers when every source is done. It rejects when the dashboard closed.
 */
export async function readSources(
  run: {
    deps: ClientDeps;
    settings: Pick<Settings, "anilist" | "crunchyroll">;
  },
  lists: { crunchyroll: Crunchyroll; catalog: Catalog; seeds: SeenSeries[] },
  onAnswer: (answers: Answers) => void,
): Promise<Answers> {
  const { deps, settings } = run;
  const answers: Answers = { lookups: new Map() };
  const report = (): void => {
    deps.signal?.throwIfAborted();
    onAnswer(answers);
  };
  const readAnilist = async (): Promise<void> => {
    const anilist = anilistRounds(deps, lists.seeds, answers.lookups);
    const [first = [], ...later] = anilist.rounds;
    answers.reached = await anilist.lookUp(first);
    report();
    for (const round of answers.reached ? later : []) {
      if (!(await anilist.lookUp(round))) break;
      report();
    }
  };
  const readSimilar = async (): Promise<void> => {
    answers.similar = await similarShares(lists, lists.seeds, deps.progress);
    report();
  };
  await Promise.all([
    settings.anilist && readAnilist(),
    settings.crunchyroll && readSimilar(),
  ]);
  return answers;
}

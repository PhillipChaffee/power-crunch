import { createAnilist } from "./anilist";
import { sharesFromSimilar, type Lookup, type Shares } from "./candidates";
import type { Catalog } from "./catalog";
import type { Crunchyroll } from "./crunchyroll";
import type { ClientDeps } from "./http";
import type { SeenSeries } from "./seen";

const SIMILAR_WORKERS = 3;
/** The number of seeds that each source is asked about. A similar list costs one request for each seed. */
export const SEED_LIMIT = { anilist: 150, similar: 30 };
// Publish a first round before asking AniList about lower-priority seeds.
const ANILIST_ROUND = 30;

/**
 * Reads the "similar series" lists of the top seeds. This read sends nothing outside Crunchyroll.
 * @param lists - Supplies the Crunchyroll client and the catalog.
 * @param lists.crunchyroll - Reads one similar list.
 * @param lists.catalog - Similar series outside the catalog are dropped.
 * @param seeds - Ordered seeds. Only the first 30 are used, one request for each.
 * @param progress - Receives the number of lists that are left to read.
 * @returns The shares that the lists give.
 */
export async function similarShares(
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
 * Prepares the AniList lookups in rounds of 30 seeds, so that a first list can be shown before the lower-priority seeds are looked up.
 * @param deps - The page services of the run.
 * @param seeds - Ordered seeds.
 * @returns The rounds, and `lookUp`, which adds one round to `lookups` and tells whether AniList could be reached. It rejects when the dashboard closed.
 */
export function anilistRounds(
  deps: ClientDeps,
  seeds: SeenSeries[],
): {
  rounds: SeenSeries[][];
  lookups: Map<string, Lookup | null>;
  lookUp: (round: SeenSeries[]) => Promise<boolean>;
} {
  const anilist = createAnilist(deps);
  const rounds: SeenSeries[][] = [];
  for (let i = 0; i < seeds.length; i += ANILIST_ROUND) {
    rounds.push(seeds.slice(i, i + ANILIST_ROUND));
  }
  const lookups = new Map<string, Lookup | null>();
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
  return { rounds, lookups, lookUp };
}

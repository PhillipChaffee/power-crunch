import { readFileSync } from "node:fs";
import type { Fixtures } from "./fake-backend";

const read = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      new URL(`../harness/fixtures/${name}.json`, import.meta.url),
      "utf8",
    ),
  );

/**
 * Loads the invented series, lists, and AniList entries that the browser harness also uses.
 * @returns A fresh copy on every call, so a test can change it freely.
 */
export function loadFixtures(): Fixtures {
  return {
    ...(read("crunchyroll") as Omit<Fixtures, "anilist">),
    anilist: read("anilist") as Fixtures["anilist"],
  };
}

/**
 * Creates a sleep that returns at once and records what it was asked to wait.
 * @returns The sleep function and the list of requested waits in milliseconds.
 */
export function recordingSleep(): {
  sleep: (ms: number) => Promise<void>;
  waits: number[];
} {
  const waits: number[] = [];
  const sleep = (ms: number): Promise<void> => {
    waits.push(ms);
    return Promise.resolve();
  };
  return { sleep, waits };
}

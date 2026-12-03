import type { CatalogSeries } from "./catalog";

/** Tag or genre name to its strength, from 0 to 1. */
export type Tags = Map<string, number>;

/**
 * Adds numbers.
 * @param numbers - An empty list adds up to 0.
 * @returns The total.
 */
export function sum(numbers: number[]): number {
  return numbers.reduce((total, n) => total + n, 0);
}

/**
 * Reads the Crunchyroll categories of a series as tags of full strength.
 * @param series - A series that is missing from the catalog has no tags.
 * @returns One tag for each category.
 */
export function categoryTags(series: CatalogSeries | undefined): Tags {
  return new Map((series?.categories ?? []).map((name) => [name, 1]));
}

/**
 * Measures how alike two tag sets are.
 * @param a - A profile can hold negative values, so the result can be negative.
 * @param b - The tag set that `a` is compared with.
 * @returns The cosine of the angle between the two, or 0 when they share no tag.
 */
export function cosine(a: Tags, b: Tags): number {
  const norm = (v: Tags): number =>
    Math.sqrt(sum([...v.values()].map((x) => x * x)));
  const dot = sum([...a].map(([name, value]) => value * (b.get(name) ?? 0)));
  return dot === 0 ? 0 : dot / (norm(a) * norm(b));
}

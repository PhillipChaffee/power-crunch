const FAMILY = "powerCrunch:";
// Raise the version when the shape of a cached value changes, so old entries are dropped and not misread.
const PREFIX = `${FAMILY}2:`;

/** The part of `localStorage` that the cache needs. */
export interface KeyValueStore {
  readonly length: number;
  key: (index: number) => string | null;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

/** A store of JSON values that expire by age. */
export interface Cache {
  /** Returns `undefined` for a missing, unreadable, or expired entry. A stored `null` is a value. */
  get: (key: string, maxAgeMs: number) => unknown;
  writtenAt: (key: string) => number | undefined;
  /** Pass `at` to keep the age of an entry that is only extended, not read again in full. */
  set: (key: string, value: unknown, at?: number) => void;
  clear: () => void;
}

interface Entry {
  at: number;
  value: unknown;
}

/**
 * Wraps a key-value store as a cache and drops the entries that an older version wrote.
 * A store that is full, disabled, or holds broken JSON never makes a call throw.
 * @param storage - Shared with the page, so only keys in the Power Crunch family are touched.
 * @param now - Clock in milliseconds, replaced in tests.
 * @returns The cache over `storage`.
 */
export function createCache(
  storage: KeyValueStore,
  now: () => number = () => Date.now(),
): Cache {
  const read = (key: string): Entry | null => {
    try {
      return JSON.parse(
        storage.getItem(PREFIX + key) ?? "null",
      ) as Entry | null;
    } catch {
      return null;
    }
  };
  const removeKeys = (stale: (key: string) => boolean): void => {
    for (let i = storage.length - 1; i >= 0; i -= 1) {
      const key = storage.key(i);
      if (key?.startsWith(FAMILY) && stale(key)) storage.removeItem(key);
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
      } catch {
        // A full or disabled localStorage only costs a slower next run.
      }
    },
    clear: () => {
      removeKeys(() => true);
    },
  };
}

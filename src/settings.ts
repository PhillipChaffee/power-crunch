import type { KeyValueStore } from "./cache";
import type { Sources } from "./recommend";

/** The choices that the user makes with the checkboxes of the settings row. Each choice is saved. */
export interface Settings extends Sources {
  useHistory: boolean;
}

const SETTING_KEYS: Record<keyof Settings, string> = {
  anilist: "powerCrunchPref:useAnilist",
  crunchyroll: "powerCrunchPref:useCrunchyroll",
  useHistory: "powerCrunchPref:useHistory",
};
const SOURCE_NAMES = ["anilist", "crunchyroll"] as const;

/**
 * Reads the saved settings.
 * @param storage - Holds "yes" or "no" for each setting that the user changed.
 * @returns Both sources are on unless the user turned them off. The watch history is off unless the user turned it on.
 */
export function readSettings(storage: KeyValueStore): Settings {
  const saved = (setting: keyof Settings): string | null =>
    storage.getItem(SETTING_KEYS[setting]);
  return {
    anilist: saved("anilist") !== "no",
    crunchyroll: saved("crunchyroll") !== "no",
    useHistory: saved("useHistory") === "yes",
  };
}

/**
 * Saves one setting for the next time that the dashboard opens.
 * @param storage - The store that `readSettings` reads.
 * @param setting - The checkbox that changed.
 * @param checked - The new state of the checkbox.
 */
export function saveSetting(
  storage: KeyValueStore,
  setting: keyof Settings,
  checked: boolean,
): void {
  storage.setItem(SETTING_KEYS[setting], checked ? "yes" : "no");
}

/**
 * Names a combination of settings, so that each combination can keep its own last result.
 * @param settings - The settings of a run.
 * @returns For example "history:anilist+crunchyroll" or "watchlist:crunchyroll".
 */
export function settingsKey(settings: Settings): string {
  const lists = settings.useHistory ? "history" : "watchlist";
  const sources = SOURCE_NAMES.filter((name) => settings[name]);
  return `${lists}:${sources.join("+")}`;
}

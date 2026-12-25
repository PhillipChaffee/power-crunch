// What the harness needs to test the names on a card: titles as long as real ones, and a reading of how Chrome lays the names out.

/** Seen series of the fixtures, each with a title of 60 to 80 characters. A real title of that length wraps in the text column of a card. */
export const LONG_TITLES: Record<string, string> = {
  "Iron Tide":
    "Iron Tide and the Admiral Who Charted Every Storm on the Northern Sea",
  "Blade of the Ninth Sun":
    "Blade of the Ninth Sun and the Swordsmith Who Refused to Forge It Twice",
  "Stormbreak Academy":
    "Stormbreak Academy for Lightning Mages Who Keep Failing Their Exams",
  "Tea Break Committee":
    "Tea Break Committee of the School That Has No Other Clubs Left to Join",
  "Lazy Sunday Bakery":
    "Lazy Sunday Bakery: Warm Bread, Slow Mornings, and No Customers at All",
};

/**
 * Gives some series of a fixture file their long titles.
 * @param fixtures - The text of a fixture file. Every mention of a title changes, so that Crunchyroll and AniList still agree on it.
 * @returns The text with the long titles.
 */
export function withLongTitles(fixtures: string): string {
  return Object.entries(LONG_TITLES).reduce(
    (text, [title, long]) => text.replaceAll(title, long),
    fixtures,
  );
}

/** How Chrome laid out the "Because you watched" line of a card. */
export interface NameLayout {
  /** Each name with its number of line boxes. A name that wraps as text has more than one. */
  names: { text: string | null; lines: number }[];
  /** The number of commas that sit at the start of a line, away from the name that they follow. */
  commasAtLineStart: number;
}

/**
 * Reads how the names of a card are laid out.
 * @param card - The card element. A card with no "Because you watched" line has no names.
 * @returns The line boxes of each name, and the number of commas that start a line.
 */
export function nameLayout(card: HTMLElement): NameLayout {
  const names = [...card.querySelectorAll(".seed")];
  const line = names[0]?.parentElement;
  const range = document.createRange();
  const startsLine = (comma: Node): boolean => {
    range.setStart(comma, 0);
    range.setEnd(comma, 1);
    const left = line?.getBoundingClientRect().left ?? 0;
    return Math.round(range.getBoundingClientRect().left - left) === 0;
  };
  return {
    names: names.map((name) => ({
      text: name.textContent,
      lines: name.getClientRects().length,
    })),
    commasAtLineStart: [...(line?.childNodes ?? [])]
      .filter((node) => node.nodeValue?.startsWith(","))
      .filter(startsLine).length,
  };
}

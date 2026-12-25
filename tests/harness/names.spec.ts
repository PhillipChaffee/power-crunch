import { expect, test } from "vitest";
import { LONG_TITLES } from "./names";
import { useHarness } from "./visit";

const visit = useHarness();

test("long-names: a long name wraps as text, and each comma stays with its name", async () => {
  const report = await visit("long-names", "?history=up&titles=long");
  const long = Object.values(LONG_TITLES);
  const longNames = report.cards
    .flatMap((card) => card.names)
    .filter((name) => long.includes(name.text ?? ""));

  expect(longNames.length).toBeGreaterThanOrEqual(10);
  expect
    .soft(Math.min(...longNames.map((name) => name.lines)))
    .toBeGreaterThan(1);
  expect
    .soft(report.cards.filter((card) => card.commasAtLineStart).length)
    .toBe(0);
  expect(report.cards[0]?.reasons[0]).toBe(
    `Because you watched ${long.slice(0, 3).join(", ")}`,
  );
});

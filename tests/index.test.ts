import { expect, test, vi } from "vitest";
import { createPage, dashboard } from "./support/page";

test("loading the entry module runs the bookmark on the page window", async () => {
  const page = createPage({ hostname: "example.com" });
  vi.stubGlobal("window", page);
  await import("../src/index");
  vi.unstubAllGlobals();

  expect(dashboard(page).text(".notice")).toMatch(
    /only runs on crunchyroll\.com/,
  );
});

// The browser harness: `npm run test:harness` drives the built bookmarklet in
// headless Chrome against a fake Crunchyroll. It stays outside the coverage
// gate in vitest.config.ts, because it needs a local Chrome.
import { defineConfig } from "vitest/config";

const CHROME_SCENARIO_TIMEOUT_MS = 120_000;

export default defineConfig({
  test: {
    include: ["tests/harness/**/*.spec.ts"],
    testTimeout: CHROME_SCENARIO_TIMEOUT_MS,
    hookTimeout: CHROME_SCENARIO_TIMEOUT_MS,
  },
});

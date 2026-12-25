// What every spec file of the browser harness needs: a server, a Chrome, and one way to load a scenario.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import { CHROME, OUT, drive, startServer, type Visit } from "./browser";
import type { Report } from "./page";

/**
 * Starts the fake Crunchyroll for the tests of one spec file, and stops it after them.
 * @returns A function that loads one scenario in Chrome. It saves the report and the screenshot under the given name, and fails when the page reported an error.
 */
export function useHarness(): (
  name: string,
  query: string,
  host?: Visit["host"],
) => Promise<Report> {
  let server: Server;
  let port: number;
  beforeAll(async () => {
    if (!existsSync(CHROME)) {
      throw new Error(
        `Chrome was not found at ${CHROME}. Set CHROME_PATH to your Chrome binary.`,
      );
    }
    mkdirSync(OUT, { recursive: true });
    ({ server, port } = await startServer());
  });
  afterAll(() => {
    server.close();
  });
  return async (name, query, host = "crunchyroll") => {
    const report = await drive(port, { name, host, query });
    writeFileSync(join(OUT, `${name}.json`), JSON.stringify(report, null, 1));
    expect(report.error).toBeUndefined();
    expect(existsSync(join(OUT, `${name}.png`))).toBe(true);
    return report;
  };
}

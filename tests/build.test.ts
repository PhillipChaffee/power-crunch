import { readdirSync, readFileSync } from "node:fs";
import { Script, runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { renderArtifacts } from "../scripts/build";
import { createPage, dashboard } from "./support/page";

const read = (path: string): string =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const count = (text: string, pattern: RegExp): number =>
  (text.match(pattern) ?? []).length;
const built = read("dist/power-crunch.js");
const bookmarklet = read("dist/bookmarklet.txt");
const SCHEME = "javascript:";
// The only modules that may send a request, with the number of request sites in each.
const REQUEST_SITES: Record<string, { post: number; fetch: number }> = {
  "crunchyroll-session.ts": { post: 1, fetch: 2 },
  "anilist.ts": { post: 1, fetch: 1 },
};

test("dist/ is up to date with the sources", () => {
  for (const [path, content] of Object.entries(renderArtifacts())) {
    expect(read(path) === content, `${path} is stale. Run npm run build.`).toBe(
      true,
    );
  }
});

test("the built script cannot write to Crunchyroll", () => {
  // No write method may appear anywhere.
  expect(count(built, /\b(DELETE|PATCH|PUT)\b/gi)).toBe(0);
  expect(built.match(/method:\s*[^,\n}]+/g)?.sort()).toStrictEqual([
    'method: "GET"',
    'method: "POST"',
    'method: "POST"',
  ]);
  // One POST for the Crunchyroll token and one for AniList.
  expect(count(built, /POST/g)).toBe(2);
  expect(read("src/crunchyroll-session.ts")).toMatch(
    /\/auth\/v1\/token`, \{\s*method: "POST"/,
  );

  const sources = readdirSync(new URL("../src", import.meta.url));
  expect(sources.length).toBeGreaterThan(10);
  const sites = Object.fromEntries(
    sources.map((name) => {
      const source = read(`src/${name}`);
      return [
        name,
        { post: count(source, /POST/g), fetch: count(source, /fetch\(/g) },
      ];
    }),
  );
  const silent = Object.fromEntries(
    sources.map((name) => [name, { post: 0, fetch: 0 }]),
  );
  expect(sites).toStrictEqual({ ...silent, ...REQUEST_SITES });
});

test("the bookmarklet is self-contained and parses as a script", () => {
  expect(bookmarklet.startsWith(SCHEME)).toBe(true);
  const code = decodeURIComponent(bookmarklet.slice(SCHEME.length));
  expect(() => new Script(code)).not.toThrow();
  expect(() => new Script(built)).not.toThrow();
  expect(count(code, /^\s*(import|export)\s/gm)).toBe(0);
  expect(
    count(
      code,
      /createElement\(\s*['"](script|style|iframe)|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/g,
    ),
  ).toBe(0);

  const hosts = new Set(
    (code.match(/https?:\/\/[^/'"`\s]+/g) ?? []).map(
      (url) => new URL(url).hostname,
    ),
  );
  expect([...hosts].sort()).toStrictEqual([
    "graphql.anilist.co",
    "www.crunchyroll.com",
  ]);
});

test("the bookmarklet runs as one script and opens the dashboard", () => {
  const page = createPage({ hostname: "example.com" });
  const code = decodeURIComponent(bookmarklet.slice(SCHEME.length));
  runInNewContext(code, { window: page });
  expect(dashboard(page).text(".notice")).toMatch(
    /only runs on crunchyroll\.com/,
  );
  expect(dashboard(page).all("button")).toHaveLength(2);
});

test("the bookmarklet fits the smallest common bookmark size limit", () => {
  expect(Buffer.byteLength(bookmarklet)).toBeLessThan(65536);
});

test("the install page carries the same bookmarklet", () => {
  const page = read("dist/install.html");
  expect(page).toContain(`href="${bookmarklet.replace(/&/g, "&amp;")}"`);
  expect(count(page, /<script[^>]+src=/g)).toBe(0);
});

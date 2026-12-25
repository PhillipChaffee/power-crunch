// Serves the repository to headless Chrome as a fake www.crunchyroll.com, and
// reads back the report that tests/harness/page.ts writes into the page.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import ts from "typescript";
import type { Report } from "./page.js";

const DEFAULT_CHROME =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
/** The Chrome binary. Set CHROME_PATH to use a browser in another place. */
export const CHROME = process.env["CHROME_PATH"] ?? DEFAULT_CHROME;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const OUT = join(ROOT, "tests/harness/out");
const HOSTS = { crunchyroll: "www.crunchyroll.com", local: "127.0.0.1" };
const PAGE = "/tests/harness/index.html";
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".txt": "text/plain",
};
const STATUS = { ok: 200, notFound: 404 };
const HUE = { step: 47, turn: 360 };
const CHROME_LIMITS = { outputBytes: 67_108_864, timeoutMs: 90_000 };
const DOM_PREVIEW_LENGTH = 2000;

/** One page load to drive. */
export interface Visit {
  /** Names the screenshot and the report file in `OUT`. */
  name: string;
  host: keyof typeof HOSTS;
  /** The query string that selects the scenario, with its leading "?". */
  query: string;
}

const poster = (
  n: number,
): string => `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="360">
<rect width="240" height="360" fill="hsl(${String((n * HUE.step) % HUE.turn)} 55% 35%)"/>
<text x="120" y="190" font-size="64" font-family="sans-serif" fill="#fff" text-anchor="middle">${String(n)}</text></svg>`;

/**
 * Finds the content for a URL path.
 * @param pathname - A poster path gets a generated image. A `.js` path with no file gets the compiled `.ts` file of the same name, so that Chrome can load the TypeScript page.
 * @returns The content type and the body, or null when the path is outside the repository or has no servable file.
 */
function contentFor(
  pathname: string,
): { type: string; body: string | Buffer } | null {
  const posterNumber = /^\/poster\/(\d+)\.svg$/.exec(pathname)?.[1];
  if (posterNumber !== undefined) {
    return { type: "image/svg+xml", body: poster(Number(posterNumber)) };
  }
  const file = join(ROOT, normalize(pathname));
  const type = TYPES[extname(file)];
  if (!file.startsWith(ROOT) || type === undefined) return null;
  if (existsSync(file)) return { type, body: readFileSync(file) };
  const source = file.replace(/\.js$/, ".ts");
  if (source === file || !existsSync(source)) return null;
  const compiled = ts.transpileModule(readFileSync(source, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: true,
    },
  });
  return { type, body: compiled.outputText };
}

/**
 * Starts the local server that plays the Crunchyroll origin.
 * @returns The server and the port that it listens on.
 */
export async function startServer(): Promise<{ server: Server; port: number }> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const content = contentFor(pathname);
    if (content) {
      response
        .writeHead(STATUS.ok, { "Content-Type": content.type })
        .end(content.body);
    } else {
      response.writeHead(STATUS.notFound).end("not found");
    }
  }).listen(0, HOSTS.local);
  await new Promise((ready) => server.once("listening", ready));
  return { server, port: (server.address() as AddressInfo).port };
}

/**
 * Loads one scenario in headless Chrome and returns what the page reported.
 * Chrome resolves www.crunchyroll.com to the local server and runs the page on virtual time.
 * @param port - The port of the local server.
 * @param visit - The scenario to load. Its screenshot is saved as `OUT/{name}.png`.
 * @returns The report of the page.
 * @throws {Error} When the page never finishes.
 */
export async function drive(port: number, visit: Visit): Promise<Report> {
  const profile = mkdtempSync(join(tmpdir(), "power-crunch-chrome-"));
  try {
    const { stdout } = await promisify(execFile)(
      CHROME,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--hide-scrollbars",
        `--user-data-dir=${profile}`,
        `--host-resolver-rules=MAP ${HOSTS.crunchyroll} ${HOSTS.local}`,
        "--window-size=1280,1500",
        "--virtual-time-budget=600000",
        `--screenshot=${join(OUT, `${visit.name}.png`)}`,
        "--dump-dom",
        `http://${HOSTS[visit.host]}:${String(port)}${PAGE}${visit.query}`,
      ],
      {
        maxBuffer: CHROME_LIMITS.outputBytes,
        timeout: CHROME_LIMITS.timeoutMs,
      },
    );
    const match =
      /<pre id="harness-report"[^>]*data-done="true"[^>]*>([\s\S]*?)<\/pre>/.exec(
        stdout,
      );
    if (!match?.[1]) {
      throw new Error(
        `${visit.name}: the page never finished. DOM was:\n${stdout.slice(0, DOM_PREVIEW_LENGTH)}`,
      );
    }
    const unescaped = match[1]
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
    return JSON.parse(unescaped) as Report;
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

# Power Crunch

Power Crunch is a browser bookmark for `crunchyroll.com`. It reads your watchlist and your watch history, then recommends other Crunchyroll series. It never changes anything on your Crunchyroll account.

![The Power Crunch dashboard with recommendation cards](docs/screenshot.png)

The screenshot shows invented series from the test data.

## Install

1. Open [dist/bookmarklet.txt](dist/bookmarklet.txt) and copy all of its text.
2. Create a new bookmark in your browser.
3. Paste the text as the URL of the bookmark.

There is a second way. Download [dist/install.html](dist/install.html) and open it in your browser. Then drag the orange "Power Crunch" link to your bookmarks bar.

## Use

1. Open `www.crunchyroll.com` and log in.
2. Click the bookmark. A dashboard opens on top of the page.
3. To close the dashboard, click the bookmark again, press Escape, or press "Close".

The dashboard has two controls.

The checkbox is "Use watch history for recommendations". If it is off, only your watchlist shapes the picks. If it is on, the series that you watched also shape the picks. In both cases, the tool hides the series that you already watched.

The "Refresh data" button discards the cache and reads everything again.

After sign-in, Power Crunch reads the watchlist, history, and catalog together. It reads each list one page at a time. Up to three Crunchyroll reads can overlap, with at least 300 ms between starts. If Crunchyroll asks it to slow down, all queued reads wait. The same limits apply when Power Crunch looks up similar series.

The first run takes the longest. [AniList limits requests and short bursts](https://anilist.gitbook.io/anilist-apiv2-docs/docs/guide/rate-limiting), so Power Crunch sends one batch at a time and updates the picks after each round of up to 30 series. Later runs use the cache.

## What it reads and sends

- **Crunchyroll.** The tool reads your watchlist, your watch history, and the series catalog. Each of these requests is a `GET`. One sign-in request reuses your session to get an access token. It changes no list.
- **AniList.** AniList is a public anime database. The tool sends it the titles of up to 150 series from your lists, then AniList ids. It sends no account id, no token, and no cookie.
- **Code.** All of the code is inside the bookmark. The bookmark loads no remote script.

If the page blocks calls to AniList, the tool uses Crunchyroll data only. Then it sends nothing outside Crunchyroll.

The tool keeps a cache in the `localStorage` of `crunchyroll.com` in your browser. The cache refreshes as follows:

| Data                         | Refresh                                                    |
| ---------------------------- | ---------------------------------------------------------- |
| Watchlist                    | Read on each run                                           |
| Watch history                | New plays on each run, and a full read each 30 days        |
| Catalog                      | New series one time each day, and a full read each 30 days |
| AniList results              | 30 days for each series                                    |
| Last list of recommendations | Kept 30 days. The dashboard shows it at once.              |

## Develop

You need Node.js 22.18 or later.

| Command                | Purpose                                                              |
| ---------------------- | -------------------------------------------------------------------- |
| `npm install`          | Installs the development tools. The bookmark itself has no packages. |
| `npm test`             | Runs the unit tests. Coverage below 95% fails the run.               |
| `npm run build`        | Writes the three files in `dist/` from `src/`                        |
| `npm run test:harness` | Builds, then drives a fake Crunchyroll page in headless Chrome       |
| `./run-gates.sh`       | Runs every check that CI runs                                        |

The `dist/` folder is committed, because people install from it. After you change `src/`, run `npm run build`. If `dist/` is stale, `npm test` fails.

The browser test needs Google Chrome. If Chrome is not in the default macOS location, set `CHROME_PATH` to the Chrome binary. The browser test saves screenshots to `tests/harness/out/`.

The checks follow the [full-lint](https://github.com/PhillipChaffee/full-lint) TypeScript standard. `./run-gates.sh` also needs these tools on your `PATH`: `typos`, `markdownlint-cli2`, `lychee`, `gitleaks`, `jscpd`, `osv-scanner`, `shellcheck`, `shfmt`, `yamllint`, `actionlint`, and GNU `grep`.

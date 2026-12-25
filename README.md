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

The settings row under the title has three controls, from left to right: the "Recommend from" list, the "Sources" checkboxes, and the history checkbox. The tool saves the state of each checkbox. It does not save the show that you select.

### Picks like one show

At first, all the shows on your lists shape the picks. To get picks that are like one show, select that show:

- Click the "Recommend from" box. A list opens with "All my shows" and then your shows in the groups Favorites, Watching, Completed, Planned, and Dropped. Type a part of a title to make the list shorter. Then click a show, or move with the arrow keys and press Enter. Escape closes the list and changes nothing.
- As a second way, click the name of a show in the "Because you watched" line of a pick.

A banner then takes the place of the summary line. It shows the poster of the show, "More like" with the title, and how much the show counts. The selected show counts twice as much as all your other shows together. The other shows still have a say, so the picks do not come from one show only. A show that you dropped, or that you plan to watch, can also be the selected show.

To return to all your shows, press "Back to all shows" on the banner, or select "All my shows" in the list.

The selected show stays if you change a checkbox or press "Refresh data". The tool forgets the selected show when the dashboard closes, so the dashboard always opens with all your shows.

### Sources and history

The "Sources" checkboxes are "AniList" and "Crunchyroll". They select the data that the picks come from. Both are on until you change them. In every state, each pick is a series that is on Crunchyroll.

| AniList | Crunchyroll | Result                                                                                                                    |
| ------- | ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| On      | On          | The tool reads both sources and combines them                                                                             |
| On      | Off         | The tool uses AniList user recommendations, tags, scores, and popularity only                                             |
| Off     | On          | The tool uses Crunchyroll "similar series" lists, categories, and star ratings only. It sends nothing outside Crunchyroll |
| Off     | Off         | The dashboard asks you to turn on a source. The tool sends no request                                                     |

The tool asks AniList about up to 150 series from your lists. It asks Crunchyroll for the similar series of the first 30, because each list costs one request.

The checkbox "Use watch history for recommendations" selects the lists that shape the picks. If it is off, only your watchlist shapes the picks. If it is on, the series that you watched also shape the picks. In both cases, the tool hides the series that you already watched.

The "Refresh data" button discards the cache and reads everything again.

After sign-in, Power Crunch reads the watchlist, history, and catalog together. It reads each list one page at a time. Up to three Crunchyroll reads can overlap, with at least 300 ms between starts. If Crunchyroll asks it to slow down, all queued reads wait. The same limits apply when Power Crunch looks up similar series.

The first run takes the longest. [AniList limits requests and short bursts](https://anilist.gitbook.io/anilist-apiv2-docs/docs/guide/rate-limiting), so Power Crunch sends one batch at a time and updates the picks after each round of up to 25 series. AniList allows 30 lookups a minute, and each series is one lookup. When the cache is empty, the picks therefore grow round by round for several minutes. A progress line says when the tool waits for AniList. When both sources are on, the first picks appear as soon as one source has answered. Those picks come from that source only. The dashboard shows the list again when the other source answers. Later runs use the cache.

## What it reads and sends

- **Crunchyroll.** The tool reads your watchlist, your watch history, and the series catalog. If the Crunchyroll source is on, it also reads the "similar series" lists of up to 30 series from your lists. Each of these requests is a `GET`. One sign-in request reuses your session to get an access token. It changes no list.
- **AniList.** AniList is a public anime database. If the AniList source is on, the tool sends it the titles of up to 150 series from your lists, then AniList ids. It sends no account id, no token, and no cookie. If the AniList source is off, the tool sends nothing to AniList.
- **Code.** All of the code is inside the bookmark. The bookmark loads no remote script and has no packages. The searchable list is written in this repository.

The page can block calls to AniList. If the Crunchyroll source is on, the tool then uses Crunchyroll data only, and a line on the dashboard says so. If AniList is the only source, the dashboard shows a notice and no picks.

The tool keeps a cache in the `localStorage` of `crunchyroll.com` in your browser. The cache refreshes as follows:

| Data                         | Refresh                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| Watchlist                    | Read on each run                                                                               |
| Watch history                | New plays on each run, and a full read each 30 days                                            |
| Catalog                      | New series one time each day, and a full read each 30 days                                     |
| AniList results              | 30 days for each series                                                                        |
| Similar series lists         | 14 days for each series                                                                        |
| Last list of recommendations | One list for each combination of the checkboxes, kept 30 days. The dashboard shows it at once. |

The tool keeps no last list for a selected show. After you select a show, the tool signs in and reads your lists again. It takes all other data from the cache, so the picks appear after a short wait.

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

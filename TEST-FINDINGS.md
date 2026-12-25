# Test findings for `phillip/keen-meitner-wyipif`

These findings come from a run on the real Crunchyroll. There are two defects to fix. The owner asked that you fix them on this branch.

## Context

A second Claude Code session on the owner's Mac tested commit `7830760`.

- `npm test` (173 tests), `tsc`, and `npm run test:harness` (23 scenarios) passed.
- The dashboard then ran on the real `www.crunchyroll.com` with the owner's real lists. In Firefox the tester had screenshots only. In a Chromium browser pane the tester had full clicks.
- The lists hold 227 shows with history off and 234 shows with history on.

## Defect 1: the "Because you watched" line renders badly

This defect is new on this branch. It shows in both browsers. It is the owner's main complaint.

The owner's words: the "because you watched" lists "render terribly compared to the old version, there's a ton of white space".

### What shows

- Each show name that wraps onto two or more lines is drawn as its own centered block.
- The comma that follows the name sits alone on the next line.
- Short names stay inline.
- Cards become much taller, with ragged centered text and blank space.

The old version showed one left-aligned paragraph that flowed, for example "Because you watched THE NEW GATE, Shangri-La Frontier, Overgeared".

### Measurements

- In the pane, 51 of 80 names wrapped, on 28 of 30 cards.
- Real titles are long. Two examples are "The Magical Revolution of the Reincarnated Princess and the Genius Young Lady" and "Trapped in a Dating Sim: The World of Otome Games is Tough for Mobs".
- The text column of a card is about 150 px wide.

### Cause

`reasonLines` in `src/card.ts` now makes each name a `<button class="seed">`. On `main`, `src/ui.ts` wrote plain text:

```ts
`Because you watched ${reasons.seeds.join(", ")}`;
```

A button is an inline-block box with `text-align: center`, so it cannot break across lines as text does. The `.seed` rule in `src/styles.ts` resets the font, color, border, and padding, but not the box type.

A change to the CSS only is not enough. In Chromium, `display: inline` on a `<button>` still computes to `inline-block` (measured). `text-align: left` removes the centering, but the lone commas and the block shape stay.

### What a fix of the line looks like

- The names flow as inline text inside one left-aligned paragraph, as on `main`. Each comma is directly after its name.
- Each name stays clickable and reachable by keyboard.
- A name stays plain text until the lists are loaded, and when its show is not on the lists of the run.

The browser harness did not catch this defect, because the fixture titles are short. Add at least one card whose seed titles are 60 to 80 characters long. Assert the layout, for example that a wrapped name has more than one line box (`getClientRects().length > 1`), or that no comma starts a line.

Remember the size limit of the bookmark. About 3,500 bytes were left.

## Defect 2: an empty dashboard under a wrong message during an AniList wait

### What was observed

- On three separate runs, AniList answered 429 after every three or four requests.
- A direct probe during a wait returned `x-ratelimit-limit: 30`, `x-ratelimit-remaining: 0`, and a reset about 57 seconds ahead.
- The tool then showed "Waiting 57 s for the AniList rate limit…" and repeated this cycle. A first run with an empty cache therefore takes several minutes.

### Inference, not measured

The burst limiter of AniList trips on `ANILIST.spacingMs: 300` in `src/anilist.ts`. The limit of 30 each minute alone allows 30 requests before a 429. This spacing is the same on `main`. The cache version change from 2 to 4 on this branch makes every user pay this cost one time after the update.

### New effect on this branch

With both sources on, `rank` in `src/main.ts` waits for the first AniList round and the similar lists together (`Promise.all`, near line 145). For a checkbox combination that has no saved "last result", the grid stayed empty until the exact second of the AniList reset. One measured case took about 22 seconds. The wait can be as long as three waits of about 57 seconds. The Crunchyroll data was ready the whole time.

### Wrong message during the wait

The progress line said "Reading similar series from Crunchyroll… 1 requests left". The progress text of the similar reads replaced the AniList wait text and then went stale. The line changed to "Asking AniList about your series…" only when the wait ended.

### What a fix of the wait looks like

The progress line names the thing that the run really waits for.

Two more changes are possible. Decide with the owner if they alter a Decided rule in `docs/design/sources-and-focus.md`.

- Show the Crunchyroll picks first when Crunchyroll is ready and AniList is waiting.
- Space the AniList requests so that the burst limit does not trip.

## Small text faults

Both are older than this branch.

- "1 requests left"
- "1 episodes", seen on a real card as "2019 · 1 episodes"

## What passed on real data

You do not need to test these again.

- The show list holds 227 shows plus "All my shows". The groups are Favorites 3, Watching 48, Completed 123, and Planned 53. Each group is in alphabetical order, with no duplicates.
- Type-to-filter, "No show matches.", the arrow keys, Enter, and Escape all work. Escape closes the list only.
- Focus works from the list by keyboard, from the list by mouse, and from a name on a card.
- The banner shows "More like {title}", the status, "Favorite", the categories, and "It counts twice as much as your other 226 shows together."
- With Frieren selected, 7 of the top 10 picks and 10 of the 30 picks named it. Frieren was not a pick itself.
- "Back to all shows" works.
- All four source states work. AniList only sent no `similar_to` request. Crunchyroll only sent no AniList request and showed picks in about 4 seconds. Both off showed the notice, turned the picker off, and sent zero requests.
- The history checkbox changes the counts: 125, 49, and 53 when off, and 133, 53, and 48 when on. The Firefox run showed the same counts with history on.
- The selected show stays through a checkbox change and through "Refresh data". It is gone after Close and reopen.
- The three checkboxes are saved. Each combination has its own last result, which shows within 300 ms of reopening.
- "Refresh data" clears the cache and makes one fetch call for each read. A wrapper on `fetch` counted 19 catalog pages and 28 similar lists. Picks returned about 19 seconds after the click with AniList off.
- The dashboard closes by the button, by Escape, and by a second run of the bookmark.
- Crunchyroll answered 400 for watch-history page 11. The tool kept the 10 pages, as designed.

## Not covered

- Clicks inside Firefox itself. That browser was view only for the tester.
- The Dropped group. The real lists showed none.
- The notices for an unreachable AniList.

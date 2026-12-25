# Recommendation sources and focus on one show

This document records the decisions for two changes to the ranking in Power Crunch. It was written on 2026-12-25. Both changes are built on the branch `phillip/keen-meitner-wyipif`. They are not merged, and they have not run against the real Crunchyroll.

Each rule has one of two labels.

- **Decided** means that the owner agreed to the rule.
- **Default** means that the rule fills a gap that nobody discussed. A default stands until someone objects.

The section "The controls on the dashboard" records the choices for the controls.

## The two changes

| Change            | What the user sees                                      | What changes in the ranking                                                            |
| ----------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Source checkboxes | Two checkboxes, AniList and Crunchyroll                 | Which source supplies shares, tags, quality, and popularity, and how two sources merge |
| Focus on one show | A control that selects one series from the user's lists | The weight of the selected series. Every other series keeps its weight                 |

Both changes reuse the pipeline in `src/main.ts`, `src/candidates.ts`, and `src/recommend.ts`.

## What does not change

These parts were discussed and are out of scope. All are **Decided**.

- The score stays `0.55 × crowd + 0.30 × taste + 0.15 × quality − 0.05 × fame`.
- The diversity pass in `diversify` stays as it is.
- A series is scored only when a seed recommends it. There is no scoring of the whole catalog and no second hop.
- The catalog filter stays on for every source setting. A series that is not on Crunchyroll cannot be a pick.
- Series on the watchlist or in the watch history stay hidden from the picks.
- The catalog read keeps its cap of 4,000 series. The `en-US` catalog held 1,890 series when it was counted on 2026-12-25, so the cap drops nothing.

## Source checkboxes

### The four states

| AniList | Crunchyroll | Behavior                                                                                         | Label   |
| ------- | ----------- | ------------------------------------------------------------------------------------------------ | ------- |
| On      | Off         | Shares, tags, quality, and popularity come from AniList only                                     | Decided |
| Off     | On          | They come from Crunchyroll only. Nothing is sent outside Crunchyroll                             | Decided |
| On      | On          | Both sources run, and the merge rules below combine them                                         | Decided |
| Off     | Off         | No source can run. The dashboard shows a notice that asks the user to choose at least one source | Decided |

**AniList only is strict.** Today the AniList path uses Crunchyroll stars when AniList has no score, and Crunchyroll categories when AniList has no tags for a seen series. Both fallbacks go away in this state. A candidate with no AniList score gets a quality of 0.5.

One result of the strict rule is that a dropped series has no effect in this state. A dropped series is never a seed, so AniList is never asked for its tags.

**Crunchyroll only** is the path that runs today when AniList cannot be reached (`fromSimilar` in `src/main.ts`). The user can now choose it.

### Seeds for each source

Both rules are **Decided**. They keep the limits that the code has today.

- AniList is asked about the 150 seeds with the largest weights, in rounds of 25. The section "The AniList rate limit" gives the reason for 25.
- Crunchyroll is asked for the "similar series" of the first 30 seeds, because each seed costs one request.

When both sources are on, seeds 31 to 150 have AniList data only.

### Share rule for each source

A share is the fraction of the votes of one seed that point at one candidate.

- **Decided.** Each source computes its shares after the catalog filter, so the shares of one seed add up to 1 in both sources. Today the AniList path divides by a total that includes series outside the catalog (`candidatesFromAnilist` in `src/candidates.ts`), so its shares add up to less than 1.
- AniList keeps its rule, `rating / total of the positive ratings`.
- Crunchyroll keeps its rule, `1 / (rank + 1)`, divided by the total over the list.

### Merge rules when both sources are on

All four rules are **Decided**. The general rule is to put each value on a common scale inside its own source, and then to average over the sources that have a value. A missing value is not a zero.

| Value      | Rule                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shares     | For each seed, add the share that each source gives a candidate, and divide by the number of sources that answered for that seed                          |
| Taste      | Build one profile from AniList tags and one from Crunchyroll categories. Compute one cosine for each. Average the cosines that the candidate has tags for |
| Quality    | Turn the rating from each source into a rank from 0 to 1 inside that source. Average the ranks that exist. Use 0.5 when no rating exists                  |
| Popularity | Compute `log(1 + popularity) / log(1 + largest popularity)` inside each source. Average the values that exist                                             |

Details for each rule follow.

**Shares.** A source answered for a seed when it returned at least one series from the catalog for that seed. This definition is a **Default**.

- If both sources answered and only one lists a candidate, the candidate gets half of that share. The other source gave it no votes, and that is a real zero.
- If only one source answered, its shares count in full. Seeds 31 to 150 are in this case.
- The merged shares of one seed still add up to 1, so `scoreFresh` in `src/recommend.ts` needs no change.

**Taste.** The two sources use different tag names, and `cosine` in `src/tags.ts` matches names exactly. The two sets of tags are never added into one vector, because a candidate that has only one kind of tag could then never score well.

- The AniList profile is the sum of `weight × AniList tags` over the seen series that AniList matched.
- The Crunchyroll profile is the sum of `weight × categories` over the seen series that are in the catalog.
- Each cosine has a floor of 0, as it has today.

**Quality.** The two ratings are both from 0 to 1 on paper, but they are not spread the same way.

- The AniList rank is taken among the candidates of the run that have an AniList score.
- The Crunchyroll rank is taken among all catalog series that have a star rating.
- In a state with one source, quality keeps the scale that it has today, which is `score / 100` or `stars / 5`. This point is a **Default**.

**Popularity.** AniList counts the users that list a series. Crunchyroll counts ratings. The existing log formula already puts one source on a scale from 0 to 1, so the formula runs one time for each source.

**Which values a candidate has.** These points are **Default**.

- When Crunchyroll is on, every candidate has Crunchyroll values, because every candidate is in the catalog. The values are its categories, its stars, and its rating count.
- A candidate has AniList values only when AniList returned it as a recommendation.
- The rank for quality is a midrank. A rating that ties with others gets the middle of the tied positions, so the mean rank is 0.5, the same value that a missing rating gets.
- The tags in the reason line of a card and the top tags in the summary come from AniList when the candidate or the profile has AniList tags. Otherwise they come from Crunchyroll categories.
- The diversity pass compares two candidates in each kind of tag that both have, and averages the results.

### When AniList cannot be reached

Both rules are **Decided**. They replace the silent fallback that the code has today.

- If Crunchyroll is also on, the run continues with Crunchyroll data and the dashboard says so.
- If only AniList is on, the dashboard shows a notice and no picks.

If a later AniList round fails, the picks from the earlier rounds stay, as they do today.

## Focus on one show

### The rule

The user selects one series from their lists. That series gets a new weight, and every other series keeps the weight from `STATUS_WEIGHT` in `src/seen.ts`. All parts of this rule are **Decided**.

```text
S              = sum of the positive weights of every other series on the lists
selectedWeight = S > 0 ? k × S : 1
k              = 2
```

- `k` says how many times more the selected series counts than all other series together. With `k = 2`, the selected series holds two thirds of the total weight, whatever the size of the list.
- `S` leaves out the selected series and every series with a negative weight, so `S` cannot be negative.
- When `S` is 0, the selected series is the only series with a say, and any positive weight has the same effect. The rule uses 1.
- The new weight replaces the normal weight of the series. A planned series or a dropped series can therefore be the focus.
- `k` is one constant. Change it in one place.

### How the rule fits the pipeline

- **Decided.** The new weight is set before `pickSeeds` runs. The selected series then has the largest weight, so it is seed 1. Seed 1 is inside the limit of 150 for AniList and the limit of 30 for Crunchyroll.
- **Decided.** The taste profile needs no rule of its own. The profile is a sum of `weight × tags`, so it leans toward the selected series.
- **Decided.** The selected series and every other series on the lists stay hidden from the picks.
- **Decided.** The selection is not saved. Each time the dashboard opens, it starts with all series.
- **Default.** The dashboard does not keep a "last result" for a focused run.

The rule uses list weights only, so it works the same way in every source state.

### Why this rule

The owner rejected the simpler rule that gives the selected series a weight of 1 and every other series a weight of 0. The other series, and how much the user liked them, must still shape the picks.

Other rules were tested and dropped.

| Rule                                         | Why it was dropped                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Multiply the normal weight of the series     | The multiplier that works depends on the series and on the list. A dropped series is pushed away, not toward       |
| A multiple of the largest weight on the list | The effect fades as the list grows. `10 × largest` held 61%, 45%, and 40% of the weight on lists of 10, 19, and 28 |
| `S` as the sum of all weights                | A negative `S` gives a negative weight, which pushes the picks away from the selected series                       |
| `k` of 9 or more                             | The result is close to the rejected rule, where the other series have no say                                       |

### Evidence

A test in an earlier session ran the real `recommend` function on live AniList data. The lists were simulated, and the catalog was approximated. The rule has not been run on a real list.

The table shows how many of the top 10 picks were direct recommendations of the selected series, on lists of 10, 19, and 28 series.

| Rule        | Frieren   | K-ON!    | ODDTAXI (7 exist) |
| ----------- | --------- | -------- | ----------------- |
| Today       | 2, 0, 0   | 0, 0, 0  | 0, 0, 0           |
| `k = 2`     | 8, 9, 9   | 8, 8, 9  | 6, 7, 6           |
| `k = 4`     | 10, 10, 9 | 9, 9, 9  | 7, 7, 7           |
| Others at 0 | 10, 10, 9 | 9, 9, 10 | 7, 7, 7           |

Scaling every weight by 10 and by 0.01 returned the same 30 picks in the same order, so a small `S` does no harm.

## The controls on the dashboard

The owner chose each control from drawn options. All four choices are **Decided**.

| Question                               | Choice                                                                                                                                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where the source checkboxes go         | One settings row under the header. The row holds the show picker, the two source checkboxes, and the history checkbox. The header keeps the title and the two buttons |
| How the user selects a series          | A searchable list in the settings row, and the series names in the reason line of each card                                                                           |
| What a focused run shows               | A banner in place of the summary line, with the poster, "More like {title}", and a "Back to all shows" button                                                         |
| What happens when both sources are off | A notice. Both checkboxes can be empty                                                                                                                                |

Details that follow from the choices:

- The line that names the engine goes away, because the checkboxes show the sources. A line appears only when AniList is on and cannot be reached.
- The searchable list opens with every series, grouped as Favorites, Watching, Completed, Planned, and Dropped. Typing narrows the list to the titles that contain the text. The first entry is "All my shows".
- **Default.** The searchable list is written in this repository and uses no library. The bookmark has no runtime packages, loads no remote script, and is built without a bundler, and the README says so.
- **Default.** Both source checkboxes are on the first time the dashboard opens. Each setting is saved, as the history setting is.

## Choices made in the build

The build met gaps that the rules above did not settle. Each choice below is a **Default**.

| Area                | Choice                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selected show       | It stays selected through a checkbox change and through "Refresh data" while the dashboard is open. It is gone after "Close" and after a new click on the bookmark   |
| Selected show       | If the lists of a run do not hold the selected show, the run uses all shows and forgets the selection. This happens when the history checkbox changes the lists      |
| Selected show       | A change of the selected show restarts the run from the cache. In the browser test the first picks appear about 650 ms after the click, with no network time counted |
| Banner              | The second line shows the status, "Favorite" for a favorite, and up to three Crunchyroll categories. The third line appears when the lists are loaded                |
| Searchable list     | A favorite is listed under Favorites only. Titles inside a group are in alphabetical order. The Escape key closes the list and not the dashboard                     |
| Names on a card     | A name is plain text until the lists are loaded, and when its show is not on the lists of the run                                                                    |
| Saved settings      | Each source has its own saved setting. Each combination of the three checkboxes keeps its own "last result"                                                          |
| Cache               | The cache version went from 2 to 4, because the "last result" changed shape two times. Older entries are dropped, so the first run after an update is slower         |
| AniList unreachable | With both sources on, one line says that the picks come from Crunchyroll only. With AniList only, the picks are cleared and a notice suggests Crunchyroll            |
| Rank for quality    | The rank is the middle of the tied positions divided by the count minus 1. A rating that is alone ranks 0.5                                                          |
| Notices             | On a site that is not Crunchyroll, the wrong-site notice wins over the no-source notice                                                                              |

## The AniList rate limit

These facts were measured against the live AniList API on 2026-12-25, after a test on the real Crunchyroll showed long waits.

- AniList allows 30 units each minute. The header `x-ratelimit-limit` says so.
- A search for one title costs one unit. One request that searches 10 titles costs 10 units.
- One detail request for 25 series costs one unit.
- The time between requests is not the cause of the waits.

What follows from the facts. Each point is a **Default**.

- A round holds 25 seeds, so the first round costs 26 units and needs no wait when the minute is fresh. A round of 30 seeds cost 32 units and always ended in a wait.
- A first run with an empty cache needs about 156 units for 150 seeds. It takes about 5 to 6 minutes, and the picks grow round by round. Later runs use the cache.
- With both sources on, the list shows as soon as one source has answered, ranked with the sources that have answered so far. It shows again when the other source answers and after each later AniList round.
- Each source has its own progress line, which goes away when the source is done.

## How the two changes fit together

- The two changes share code for a control in the header, for the restart of the run, and for the key of the "last result" cache.
- The `Mode` type in `src/ui.ts` names the engine today. It becomes the set of sources that are on. The focus needs a different name.
- When both sources are on, a focused series with few AniList recommendations also gets up to 20 series from Crunchyroll. This benefit is expected and not measured.

## Order of the work

The plan was two pull requests. The work was built as one series of commits on one branch, in the order below. The source checkboxes come first, because the focus control builds on the same settings row and restart code.

1. Change `src/candidates.ts` and `src/recommend.ts`. Make the share rule the same in both sources, add the merge, and add the taste, quality, and popularity rules for each source.
2. Change `src/main.ts`, `src/ui.ts`, and `README.md`. Add the two checkboxes, the saved settings, the text for each state, and the section "What it reads and sends".
3. Add the focus weight to `src/seen.ts` as a pure function.
4. Change `src/main.ts` and `src/ui.ts`. Add the control that selects a series and the way back to all series.

Each step includes unit tests, a browser scenario where the dashboard changes, and a rebuilt `dist/`.

## What is still open

### The size of the bookmark

- `tests/build.test.ts` fails when the bookmark is 65,536 bytes or more. The bookmark is 63,464 bytes with both changes and the fixes from the first real test, so about 2,000 bytes are left.
- The focus change did not fit at first. `scripts/build.ts` now removes every space and line break that the parser does not need, and fails the build if the packed script does not parse to the same tokens and the same tree as the readable script.
- The next feature will reach the limit again. One measured option is left: a different percent-encoding of the bookmark saves about 6,000 bytes.
- The limit is one more reason that the searchable list uses no library.

### Facts that are not measured

- How Crunchyroll spells its category names. The Crunchyroll taste score does not depend on AniList names, so this fact matters less than it did before the rule of two profiles.
- How Crunchyroll star ratings are spread. The rank rule is built to cope with a narrow spread.
- How the focus rule behaves on a real list and the real catalog.

### Refinements that were offered and not chosen

- Count each dropped series in `S` by its size, so that many dropped series cannot outweigh the selected series in the taste score.
- Show a series that is on the watchlist in a focused run, with a badge, instead of hiding it.
- Change the diversity pass for a focused run. A test on invented data showed that the pass lowers the mean taste of the 30 picks.
- Ask AniList for 25 recommendations for each seed. The code asks for 20.

### Cases to handle in the build

- AniList cannot match the selected series. The focus then changes the taste profile only, unless Crunchyroll is on.
- Each AniList round shows the list again. A focused run must keep its weights through every round.

# Reference Level Prep

Prepares one reference level for Unica, after its method records exist (`docs/reference-methods.md`). Code: `src/lib/reference-level-prep/`. Every real file is private: outside every git checkout, folders `0700`, files `0600`. Never copy a real record, ladder or report into this repository; the tests use an invented level (`demo:Z`, Unica level 9).

## Commands

```bash
npm run reference:prep -- build-reports --records <final> --methods <folder> --out <folder> --source <key> --level <L> --unica-level <n> [--review-topics 1,2] [--ladders <file>]
npm run reference:prep -- validate      --records <final> --methods <folder> --out <folder> --source <key> --level <L> --unica-level <n> [--ladders <file>] [--reviewed <file>]
npm run reference:prep -- check-private --out <folder> --source <key> [--methods <folder>] [--ladders <file>] [--base origin/main]
```

Each command checks every path before it reads or writes: no path in the checkout (also through a link or in another letter case), none in another git checkout, no symlink on the way, and `--out` not inside `--records` or `--methods`. `build-reports` writes nothing when the ladder file breaks a rule. Each command exits with 1 and a `problem:` line when it stops.

## Files in `--out`

| File | What it holds | Made by |
| --- | --- | --- |
| `topic-map.json/.md` | 20 topics: code `<unica level>-<n>`, working title, Unica pages `(n-1)×20+1` to `n×20`, 10 sheets, standard time, reference sheets, verified photographed pages, pages with no verified photo, gaps, method digest | `build-reports` |
| `ladders.json` | 400 basis lines (20 topics × 10 sheets × fronts and backs) | a person |
| `ladders.md` | the page of the ladder | `build-reports` |
| `missing-pages.json/.md` | every step with no method, every missing opener (sheet 1a), every front and back with no verified photo, each with `neededToFill` | `build-reports` |
| `shape-map.json/.md` | every question of the verified pages in one form, against the real B2 shapes | `build-reports` |

`validate` builds each report again from the records of now and stops when a stored file differs: run `build-reports` again after a record changes.

## Topic map

- The method record of each topic must be current (`checkAgainstRecords`). The contents chart must list topics 1 to 20.
- Reference sheets come from the contents chart. With no printed range, each topic is ten sheets in order, and every photographed page of the topic must be inside them.
- Photographed: pages with a photo and facts (not `machine_read`). Not verified: `machine_read` pages, and pages in the range that the title places in no topic.

## Ladder rules

Each line has `topic`, `code`, `sheet` (1 to 10), `side` (`a`, `b`), `unicaPage` = `(topic-1)×20 + (sheet-1)×2 + 1` (front) or `+ 2` (back), `role` (`example`, `practice`, `word`), `step`, `kind` (`observed`, `interpolated`, `own`), `cites`, `sameTopicOnly`, and `reason`.

- One line for each side of each sheet of each topic, 400 in all.
- Sheet 1a is the example. Sheet 10 is a word sheet, and sheet 9 may be one (both sides or neither). No earlier sheet is a word sheet. Every line has `sameTopicOnly: true`: a word sheet uses only the skills of its own topic.
- A citation is a verified photographed page of the same topic. `observed` and `interpolated` lines cite at least one. Every line has a reason; an `own` line says why Unica chose it.
- A back side with no photo is `own`, with `hasExample: false`, `dropsScaffold: true` and `reviewPosition: "top_of_page"`: review of the same topic goes at the top of the second page, never at the end, and the side never gets easier than its front.
- `--reviewed` names a ladder that the founders reviewed in the pilot form (`topics[].basis_lines[]`). The lines of those topics must stay as reviewed.

## Missing pages and methods

Every gap of every method record is listed with plain words, the hints, and highlights (carrying, borrowing, remainder, long division, linked pair, chain, word problem, missing number). Steps of `--review-topics` say that the founders may skip them as prior-level review. `validate` stops on a dropped gap, a missed opener, a missing front or back, or an empty action.

## Shape map

For each question, code prints it in the row format of each B2 shape that could hold it and asks that shape to read it back (`solveAgain`). A shape prints the question only when it reads it back with the same answer. Word problems use the story solver. A result is `mapped`, `capability_gap` (a shape of the kind exists but refuses the numbers or the layout) or `missing_shape` (no shape of the kind, such as a linked pair). Scaffolds and worked examples that no B2 face prints are listed apart. Every question is in one form: `mappedItems + missingItems = totalItems`. The code does not change `src/lib/workbook-v2/`.

## Leak check

`check-private` checks the modes of the private folder, then looks for its text in the added lines of the checkout against `--base` and in each untracked file: the source name, the folder path, each page ref, the titles, each teaching step and reason of the ladder, and each method sentence.

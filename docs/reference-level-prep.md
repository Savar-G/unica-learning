# Reference Level Prep

Prepares one reference level for Unica, after its method records exist (`docs/reference-methods.md`). Code: `src/lib/reference-level-prep/`. The tests use an invented level (`demo:Z`, Unica level 9).

## What is private and what git may track

- **Always private:** the page records (`--records`), the method records (`--methods`) and the reviewed pilot ladder (`--reviewed`). They hold printed text and worked examples of the reference pages. They stay outside every git checkout, folders `0700`, files `0600`. Never copy them, or text from them, into this repository.
- **May be tracked:** the reports folder (`--out`) and the ladder file (`--ladders`). They hold only Unica's own words: topic codes and working titles, page and sheet codes, plain step descriptions, Unica's ladder lines, and counts. Keep them private (same rules as above), or put them in the folder `docs/workbook-v2-levels/level-<n>/` of the Unica level n (for example `docs/workbook-v2-levels/level-3/`, with a `README.md` that says what is tracked and what stays private).
- **Ladder text:** write each step and reason in words. Never copy a printed item, a worked-example number or equation, or a printed number chain into a ladder, also not as "such as" examples: `check-private` stops on them in a tracked folder.

## Commands

```bash
npm run reference:prep -- build-reports --records <final> --methods <folder> --out <folder> --source <key> --level <L> --unica-level <n> [--review-topics 1,2] [--ladders <file>]
npm run reference:prep -- validate      --records <final> --methods <folder> --out <folder> --source <key> --level <L> --unica-level <n> [--review-topics 1,2] [--ladders <file>] [--reviewed <file>] [--reviewed-topics 6,11]
npm run reference:prep -- check-private --out <folder> --source <key> [--records <folder>] [--methods <folder>] [--ladders <file>] [--base origin/main]
```

Each command checks every path before it reads or writes. `--records`, `--methods` and `--reviewed`: no path in the checkout (also through a link or in another letter case), none in another git checkout, and no symlink on the way. `--out` and `--ladders`: no symlink on the way (also at `docs/workbook-v2-levels` or above it), and either private by the same rules or in this checkout: `--out` is exactly `docs/workbook-v2-levels/level-<n>` (n is `--unica-level`; for `check-private`, the `unicaLevel` of its topic map), and `--ladders` is a file inside that folder (never in a git checkout nested in it). `--out` is never `--records`, `--methods` or `--ladders`, or inside one. `build-reports` checks every destination and input collision before staging files atomically with `O_CREAT | O_EXCL | O_NOFOLLOW` and refuses before the first write on any error. It holds the checked folder open and checks that the folder is still the same folder (device and inode, no symlink) before and after each write and each rename. A private `--out` gets folder mode `0700` and file mode `0600`; a tracked `--out` gets ordinary modes (`0644`). Duplicate singleton flags and invalid commands with `--help` are refused. Each command exits with 1 and a `problem:` line when it stops.

## Files in `--out`

| File | What it holds | Made by |
| --- | --- | --- |
| `topic-map.json/.md` | 20 topics: code `<unica level>-<n>`, working title, Unica pages `(n-1)×20+1` to `n×20`, 10 sheets, standard time, reference sheets, verified photographed pages, pages with no verified photo, gaps, method digest | `build-reports` |
| `ladders.json` | 400 basis lines (20 topics × 10 sheets × fronts and backs) | a person |
| `ladders.md` | the page of the ladder | `build-reports` |
| `worked-examples.json` (optional) | approved Unica example IDs, topic and step keys, approval dates, and any confirmed prior-review skips | a person |
| `missing-pages.json/.md` | every step with no method, every missing opener (sheet 1a), every front and back with no verified photo, each with `neededToFill` | `build-reports` |
| `shape-map.json/.md` | every source item of the verified pages (including non-arithmetic items) checked against the real B2 shapes and faces | `build-reports` |

`validate` requires a valid JSON object for every report, checks `--review-topics` independently of `missing-pages.json`, rebuilds every report from the records of now, and stops when any stored JSON or Markdown differs.

## Topic map

- The method record of each topic must be current (`checkAgainstRecords`). The contents chart must list topics 1 to 20.
- Reference sheets come from the contents chart. With no printed range, each topic is ten sheets in order, and every photographed page of the topic must be inside them.
- Photographed: pages with a photo and facts (not `machine_read`). Not verified: `machine_read` pages, and pages in the range that the title places in no topic.

## Ladder rules

Each line has `topic`, `code`, `sheet` (1 to 10), `side` (`a`, `b`), `unicaPage` = `(topic-1)×20 + (sheet-1)×2 + 1` (front) or `+ 2` (back), `role` (`example`, `practice`, `word`), `step`, `kind` (`observed`, `interpolated`, `own`), `cites`, `sameTopicOnly`, and `reason`.

- One line for each side of each sheet of each topic, 400 in all.
- Sheet 1a is the example. Sheet 10 is a word sheet, and sheet 9 may be one (both sides or neither). No earlier sheet is a word sheet. Reserved word sides have `kind: "own"` (and may still cite a photographed word page). Every line has `sameTopicOnly: true`: a word sheet uses only the skills of its own topic.
- A citation is a verified photographed page of the same topic. `observed` and `interpolated` lines cite at least one. Every line has a reason; an `own` line says why Unica chose it.
- A back side with no photo is `own`, with `hasExample: false`, `dropsScaffold: true` and `reviewPosition: "top_of_page"`: review of the same topic goes at the top of the second page, never at the end, and the side never gets easier than its front. Instructions are checked for contradictions against these rules.
- `--reviewed` names a ladder that the founders reviewed in the pilot form (`topics[].basis_lines[]`). Empty topic lists, duplicate topics, duplicate sides, and incomplete topics are refused; `--reviewed-topics` verifies that every expected pilot topic is present.

## Missing pages and methods

Every gap of every method record is listed with plain words, the hints, and highlights (carrying, borrowing, remainder, long division, linked pair, chain, word problem, missing number). Steps of `--review-topics` say that Cedric may skip them as prior-level review. When a validated ladder is present, missing-page actions cite the actual ladder kind.

A photographed worked method closes the step in the method records. An approved Unica example closes it in the report. Add its review card ID, topic number, method step ID and approval date to `worked-examples.json`, then rebuild. The report moves matching `no_method` entries into `filled`. Keep pending examples and review materials in the private review files.

When Cedric confirms skipping earlier practice, record the confirmation date as `priorReviewSkip.confirmedOn` and the covered topic and step pairs under `priorReviewSkip.steps` in the same file. Rebuild after recording or removing a skip. The generated report lists those requests under `skipped`. The curriculum page uses the live confirmation and reopens the requests if it is withdrawn.

Standalone review pages can import `verticalExampleCss`, `renderColumnExample` and `renderDivisionExample` from `src/lib/reference-level-prep/vertical-example.ts`. Include the CSS once per page. The renderer uses one digit per place-value column and counts carry and borrow marks from the ones column at zero.

## Shape map

Every source item (including non-arithmetic items with `expr: null`) is counted. For each arithmetic/chain/missing item, code prints it in the row format of candidate B2 shapes, calls `solveAgain`, and compares the real `shape.face(question)` against the source layout, per-item response fields, and work-line requirements (catching mental-steps bracket division vs written `workLines > 0` and vertical `sequence` vs horizontal chains). Word problems are verified through `storyItem`, `storyShape.face`, `storyShape.answer`, unit checks, and response-area counts. Every source item is accounted for: `mappedItems + missingItems = totalItems`. The code does not change `src/lib/workbook-v2/`.

## Leak check

`check-private` checks the modes of `--records`, `--methods` and a private `--out`, stops on any unreadable supplied input (reports, ladders, methods, or records), scans added paths, added diff lines (each with its file path, also a quoted one), and untracked paths/files (refusing untracked symlinks without following them), distinguishes confirmed leaks from heuristic matches, and emits only redacted category/fingerprint diagnostics with no raw private text. A renamed file counts as new (all its lines are scanned). A changed binary file is read in full, from the git index and the working tree.

The private markers come from the page records (section instructions, printed items, item text, worked-example steps, captions and text, scaffold text, templates and number strips) and the method records (summary sentences):

- **Sentences** of 16 characters or more match anywhere. Shorter worked-example captions of three words or more match as whole words.
- **Printed math** of any length matches as a normalised expression: `a × b`, `a ÷ b`, `a + b + c`, a bracket division `b) a`, a missing-number equation with its box, the solved form of an item (its boxes filled with its answers), and a whole printed number chain or strip. Spacing and sign forms (`x`, `*`, `/`, spaced `-`) do not matter. A lone number, a range such as `1-20` and a form id such as `2x1` are never expressions.
- **Coverage:** the given `--records` must hold every photographed and unverified page of the topic map, and `--methods` the method record of every topic, all of the topic map's source and level. `--source` must be the topic map's source.

When `--out` is tracked, `check-private` requires both `--records` and `--methods`, and checks in two parts:

- **The tracked folder:** it reads every file of `--out` in full: the working tree, and every blob of the git index and of HEAD under it (so a clean working tree cannot hide a staged or committed file, and the check stays true after the merge). It stops on any raw text or printed math of the page and method records, or a private folder path. Titles, page refs and the text of a tracked ladder are allowed there by design; the text of a private ladder is not. A symlink in the folder or in the index is refused. A file whose name holds private text is named only by a fingerprint.
- **The rest of the checkout:** the added lines outside `--out` must hold none of the private markers of before: titles, page refs, the source key, ladder text, and raw page and method text. Printed math there is a heuristic match (generator code and its tests use small facts of their own), and a confirmed leak when the same file also names a page or method record that prints it.

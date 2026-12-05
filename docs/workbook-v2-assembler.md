# Workbook v2 assembler

The assembler (`src/lib/workbook-v2/assemble/`) turns a child's history into the request of the next book. It is pure and has no level branch (`scripts/engine-guard.mjs`). The engine overview is in [workbook-v2-engine.md](workbook-v2-engine.md).

| Module | Gives |
| -- | -- |
| `position.ts` | `position(state, issued, receipts, results, snapshot)`: the queue (repeats first, then new sheets in level order), computed and never stored |
| `plan-book.ts` | `nextBookSheets`, `planNextBook`: the first sheets of the queue at a pace, as a request that `planBook` reads |
| `level-config.ts` | `LevelConfig` (`pagesPerDay`, `minutesPerPage`, `masteryPercent`, `days`), `readLevelConfig`, `WORKBOOK_1_PACES` |
| `pace-choice.ts` | `choosePace`, `applyPaceChoice`, `PACE_RANGES`: the pace of the next book from the parent's choice and the 25-minute rule |
| `workbook-plan.ts` | `planWorkbook(input)`: `planNextBook` at a config's pace, plus the day and printed pages of each sheet and the cover facts |

## Level config (UNI-245)

A level config is data. The assembler reads its fields and never asks which level it is for. `WORKBOOK_1_PACES` holds the Workbook 1 numbers confirmed in UNI-167 (2026-11-26), keyed by the snapshot's `level.name`. The caller (outside the engine) picks the record of a child's level.

| Levels | Pages a day | Minutes a page | Mastery | 10-day book |
| -- | -- | -- | -- | -- |
| 1 to 6 | 9 | 2 | 90% | 46 sheets, 96 pages |
| 7 to 9 | 7 | 3 | 80% | 36 sheets, 76 pages |
| 10 | 5 | 4 | 80% | 26 sheets, 56 pages |
| 11, 12, Calc 1 and Calc 2 | 5 | 6 | 80% | 26 sheets, 56 pages |

Level 1 shares the pace of Levels 2 to 6, and Calc 1 and Calc 2 share the pace, starting range (4 to 6 pages a day, `PACE_RANGES`) and mastery line of Levels 11 and 12 (Savar, 2026-12-03). Their records name them by their snapshot `level.name`, `"Calc 1"` and `"Calc 2"`, like any other level, so the engine never branches on them. `days` defaults to 10 (Monday to Friday, two weeks). `LevelConfig` extends the `ResultConfig` of `results/sheet-results.ts`, so one config also gives the mastery line to `sheetResult`.

## Pace of the next book (UNI-225)

From Workbook 2, `planWorkbook` takes an optional `paceChoice: { choice, range }` and moves the `levelConfig` pace (pages a day of the child's last book) before it plans. `applyPaceChoice` gives the new config and a `PaceResult` (`from`, `pagesPerDay`, `minutesPerDay`, `outcome`), and the plan carries it as `pace`. The caller needs the new pace before it makes the QR texts, so it calls `applyPaceChoice` first.

* Workbook 1 starts at the midpoint of its level's range, rounded down. **More** and **fewer** change the previous target by two pages, including 9 to 11 or 7. Fewer keeps the current pace if subtracting two would leave fewer than two pages a day.
* **Keep** reduces the target in steps of two while the estimated day takes at least 25 minutes and another step would leave at least two pages.
* The minutes a page are the level's estimate (`WORKBOOK_1_PACES`). The child's own time logs do not feed them yet.

The parent's choice is saved on `children.next_pace_choice` with the book it is for, `next_pace_book`. The saved-choice helper returns it only when that number is the book being planned (`savedChoiceFor` in `src/lib/child-pace.ts`), so a book that was planned before the choice, and every book after the one it names, are untouched. The dashboard card (`src/components/pace-choice-card.tsx`, Workbooks tab) names the book after the child's newest planned or issued v2 book, and the save route (`/api/account/children/<id>/pace`, behind `PACE_CHOICE_ENABLED`) refuses a choice for a book that was planned since the page opened (409).

## Book size

After day *d*, the schedule calls for `floor(d × pagesPerDay / 2)` whole two-page sheets. At 11 pages a day, the first two days have 10 and 12 pages. Ten days call for 55 sheets. Saddle stitching needs an even count, so the last day takes one extra sheet from the queue (112 interior pages and four cover pages). If the extra sheet is unavailable the planner returns a problem. A child who starts late in a level has fewer sheets left than a full book: a book that takes the last sheet of the level may end on a short last day (at 8 pages a day, 30 sheets are 7 days of 4 and a last day of 2). Every other book keeps whole days.

Read `planWorkbook(...).books` in order. The top-level request, sheets and cover facts refer to the first book for compatibility. Up to 58 sheets, including exactly 120 pages with covers, make one book. For 60–116 sheets after padding, the first book takes twice the floor of one quarter of the sheet count. The second takes the rest. Each gets four cover pages, a distinct book ID and its own consecutive slice of QR texts. A split can fall inside a practice day. Covers show the original schedule days and restart interior page numbering. Sheet day numbers restart at one for publishing. Pass the explicit daily target and each book's `volume` to the publisher so checks and replay can reconstruct the schedule. Requests above two books' capacity fail.

The publisher allocates each physical book separately with a unique child/workbook number and its own request key. The current route publishes a fixture. Live family planning still needs to read the saved choice, coordinate both allocations and retries, and group the pair as one pace decision. The SQL schema accepts 1–20 pages/day and the publisher accepts 2–20. Larger targets need a schema and publisher change. Per-book item limits still apply. The branch includes the child pace migration and generated types. Confirm the deployed migration and approval of the dashboard wording before enabling the switch.

## Cover facts

`planWorkbook` returns `coverFacts`: `coverPages`, `interiorPages`, `totalPages`, `pagesPerDay`, `minutesPerPage` and one entry for each day that has sheets. A day entry has `sheetIds`, `sheets`, `topics` (each topic one time, in the order the day meets them, with no limit), `repeatCount` (attempt 2 or later), and `startPage` and `endPage`.

`startPage` and `endPage` are places in the booklet: interior page 1 is the front of the first sheet, the first page after the inside front cover. They are not the page numbers printed on the sheets. The printed number of a sheet is its bank page, given in `sheets[i].pages` in the same form as `IssuedSheet.pages`.

Workbook 1 is the same for every child who starts at the same sheet: the sheets, attempts, day starts and cover facts are equal. Only the child id, and so the question numbers and the QR texts, differ.

The nudges to Maya and the team notices of the position come with the plan for the caller to send. Nothing of them is printed.

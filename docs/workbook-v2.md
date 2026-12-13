# Workbook v2: printing a book with its cover

A v2 book is stored as its interior PDF only (the pages a child works on, approved by its SHA-256). Its 4 cover pages
are made when they are needed, from the book's saved input, and never change the interior (UNI-252).

## How a founder prints a v2 book

1. Open the book in the admin area: Admin, the child, then the workbook (`/admin/workbooks/<id>`).
2. Approve it for print if it is still a draft ("Approve for print").
3. In "Print and ship", step 2 "Print", there are three links for a v2 book:
   - **Download PDF for print**: the interior alone, as approved.
   - **Cover PDF**: the 4 cover pages. Check the child's name, the level, the book number, the bullets and the plan of
     the days.
   - **Print PDF with cover**: one PDF for the print partner, in reading order: the front cover, the plan page, every
     interior page unchanged, then the inside back and the back. Its page count is a multiple of 4.
4. Send the print PDF to the print partner, then "Mark printed".

The cover and the print PDF are refused (with the reason on the page) when the saved input is not the one the book was made from, when the cover fonts cannot print a letter of the
child's name or of another text ("The cover font cannot print some letters of this name: ..."), or when a text of the
cover does not fit its box. The print PDF is also refused when the stored interior PDF is not the approved file (its
SHA-256 differs); the cover PDF alone does not read the interior. Nothing is written in any of these cases.

## What the cover holds

- Page 1, the front cover (FigJam "UNI-178 · 10 Final cover", frame "C5-final"): the level, the book number, the
  level title, and a white box with "Made from <name>'s placement test" (Book 1) or "Made from <name>'s last workbook"
  (later books), one plain sentence, and up to 5 bullets: the distinct topics of the book in book order. The name is
  printed as its first word only ("Ava" for a stored "Ava Rose"), because the first name field can hold a full name and
  a workbook prints no last names; the label wraps inside the box.
- Page 2, the inside front (frame "Plan-final", section 09): one row a day with the day's topics (code and title) and
  the page numbers printed on its pages ("1–12", or "41–48, 13–14" for a day with a repeat), then "How each day works"
  and the note on Maya.
- Pages 3 and 4, the inside back and the back: white, unless the plan needs them (below).

Every day keeps its row. When the plan does not fit the inside front as approved, the cover takes the first of these
that fits (`planLayout` in `render/cover.ts`): rows with less room above and below; a day of several topics shows their
codes and its first title ("3-1 · Number facts, 3-2, 3-3"); "How each day works" and the note move to the inside back;
for the longest books (up to a sheet a day) the table goes on to the inside back, and the back, under
"<n>-day workbook plan, continued".

No v2 snapshot or level holds a level title yet. The line under the book number takes `LEVEL_TITLES` in
`cover-model.ts` (Level 3: "Multiplication and division", from the approved cover), and prints the level as the
dashboard names it ("Level 4") for a level with no title there.

## For engineers

- The words: `src/lib/workbook-v2-cover/cover-model.ts`. The cover facts come from `coverFactsOf` over the saved input
  (`workbooks.input_path`), planned again with `planBook` and checked against the book row's snapshot and input hash.
- The drawing: `src/lib/workbook-v2/render/cover.ts` and the `cover.typ` drawing file beside `page.typ`, with the
  type tokens' roles and the cover fonts (`COVER_FONTS`: the book's Geist files and Geist Light). A book is drawn with
  `PINS.fonts` alone, so the cover never changes a book's bytes, its record or its replay.
- The merge: `src/lib/workbook-v2-cover/print-pdf.ts` (pdf-lib). The route: `GET /api/admin/workbooks/[id]/cover`
  (`?print=1` for the whole book), admins only.

## The level test booklet (UNI-254)

When a child has a mastered result on every sheet from their start sheet to the last sheet of the level, the next
delivery holds two books: the review of their struggle list, and the level test as its own small booklet. A sheet that
only counts as passed until its marks arrive does not count, so the test waits for its marks.

- **The trigger** (UNI-328): `testBookletDue` in `src/lib/workbook-v2/assemble/test-booklet.ts` reads the child's
  `position`: an empty queue, nothing assumed passed. The position starts at the child's start sheet, so the sheets before
  it, never issued, are never needed: a child who starts at topic 12 takes the test once topics 12 to 20 are mastered. A
  sheet with a missing scan waits (it repeats one time, or counts as passed until its marks arrive), and a mark that
  arrives late and fails reopens its sheet, even after the last day.
- **The review**: each sheet of the struggle list printed again as a repeat (its next attempt, so new numbers), in level
  order, at the level's pace with an explicit day plan, before the booklet in the same delivery. An odd number of review
  sheets adds one practice-only sheet.
- **The practice-only sheet** (UNI-328): a book that ends its level with an odd number of sheets (the repeats left at the
  end of the level, in `planNextBook`, or an odd struggle review, in `planLevelEnd`) adds one sheet so that the book stays
  even: the mastered sheet nearest the end of the level that the book does not hold, at its next attempt (new numbers),
  as the last sheet of the book (`withPractice` in `plan-book.ts`, from `position(...).practice`). Its queue reason is
  `practice` (saved in `workbook_sheets.queue_reason`) and its book request sheet has `practice: true`. Its result, marked,
  failed or never scanned, never changes the position, and its pages are left out of the scan coverage of its book on
  both sides (`position` and `childHistory`), so scanning only the practice sheet never makes the repeat count as passed.
  A book with one ends its level, so it may end on a short last day; the level check leaves it out of the order of
  repeats and new sheets, and the struggle list never counts its fails.
- **The booklet**: `testBookletSnapshot` in `test-booklet-snapshot.ts` makes a snapshot of its own from the level's
  (UNI-168 decision 2A: code takes the hardest approved rows of each topic, no new content). Each topic has an item group
  on a side of its own: the hardest side of the topic with no worked example, cut to its last `itemsPerTopic` questions.
  Two topics share a sheet; when the pages are more than the topics, the last topics take a whole sheet. The booklet is
  one day, so its first page has the start and finish time, and no page has a score box or a time limit. Its sheets have
  their own ids, so the same `buildBook` gives it new numbers, its own page ids and its own QR texts, and the three checks
  of each book (source, layout, level) judge it as a whole book. A retest is attempt 2 of the same booklet sheets.
- **The numbers** live in the level config (`readTestBooklet` in `level-config.ts`): `testBookletPages` (20 interior
  pages by default, a multiple of 4 up to one sitting of 20), `testItemsPerTopic` (5) and `testPassPercent` (the level's
  `masteryPercent` by default: 90% at Levels 1 to 6, 80% from Level 7, D-392).
- **Both books**: `planLevelEnd` gives the request, the checks and, for the booklet, its item groups and pass mark. The
  booklet's cover words are `testBookletCoverModel` in `src/lib/workbook-v2-cover/cover-model.ts`.
- **Not built yet**: storing and publishing the booklet through the v2 book job (its allocation, rows and QR tokens), and
  the table that keeps a level test result (below).

## The level test result (UNI-255)

- **The mark** (`markLevelTest` in `src/lib/workbook-v2/assemble/level-test-result.ts`, pure): a blank first try counts
  as wrong; a question with no mark is unmarked, a scan or marking gap. Under 80% of the questions marked, the test is
  `unknown`: no move, no practice, a notice for the team. Else it passes when the right first tries are at least the pass
  mark of the marked ones (`readTestMarking`: `testPassPercent`, the level's `masteryPercent` by default, D-392).
- **Missed topics** (a fail only): a topic studied in the workbook (it has a sheet at or after the start sheet,
  `studiedTopicIds`) is missed under `testStudiedTopicPercent` right (80%: 2 or more wrong of 5); a topic below the start
  sheet under `testBelowStartTopicPercent` (60%: 3 or more wrong of 5). An unmarked question is never a mistake.
- **The practice** (`levelTestPracticeEntries` and `planLevelTestPractice` in `level-test-practice.ts`, pure): a studied
  missed topic practises its struggle sheets again as repeats, or its last `testPracticeSheetsPerTopic` sheets when none
  struggled; a missed topic below the start sheet its last `testPracticeSheetsPerTopic` sheets (2 by default: D-392 says
  2 to 3, and 2 keeps every topic's share even and all 20 topics in one book). Each sheet is at its next attempt, repeats
  first, in level order; an odd book adds one practice-only sheet. A fail that misses no topic has no practice and a team
  notice: its retest is due at once.
- **The retest** (`practiceProgress`, `levelTestRetestDue` and `planLevelRetest`): once every practice sheet has a
  mastered result at or after its practice attempt, and every sheet from the start sheet still has one, the booklet is
  planned again at its next attempt (new numbers), alone, with a team notice.
- **Applying it** (`recordLevelTest` in `src/lib/workbook-v2-results/level-test.ts`): reads the start sheet and history
  from the BookStore and the time taken from the booklet's time log (`readTimeLogCapture`, 1 to 240 minutes; an unreadable
  time is kept as null with a notice). A pass keeps the result, then writes `child_bank_state`: the level `passed`, then the
  next level (chosen by the caller from the ladder) at its first sheet, `not-due`, with the same pages request; after the
  last level, a team notice and no new row. A fail writes the level `failed`, then keeps the result with its practice. An
  unknown keeps the result and changes nothing. The result is kept in a `LevelTestStore`, which has a memory adapter only
  until the booklet is stored and published.

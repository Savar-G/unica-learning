# Workbook generator v2

Workbook generator v2 is under development. It will make workbooks from an approved question bank. Code will select the questions, fill in the numbers and the theme, and put them into fixed page templates. No AI will run when a book is made.

## Status

- v2 is being built. v1 still makes the books.
- The switch to v2 is not done. After the switch, v2 will make every new workbook, and the v1 generator and its tests will be removed (architecture spec 10.6). Existing v1 books must still scan. v2 imports no v1 generator code.
- For v1 books, read [rendering](workbook-rendering.md), [rounds](workbook-rounds.md) and [the fast loop](workbook-fast-loop.md).

## Stored books and readers

Schedule and admin readers share the stored revision, page and rendering types. The answer view reads the published book and its question packages. The Book 1 report takes a plan from the current planner through a separate preview adapter. Repository guard checks keep the readers and their fixtures independent of the v1 generator modules. Scan, crop and parent-answer tests use frozen synthetic books captured at `69054bd6`.

## Level names families see

Use the level number from the workbook when naming a v2 level, for example `Level 5`.

Previously printed v1 workbooks keep their original U-level labels in history. The parent dashboard and Workbooks tab read `workbooks.generator` and `workbooks.levels` for each shipped book. The number alone cannot tell which label to use.

The practice-page footer uses the level from the v2 snapshot. The cover plan carries the snapshot level name for physical printing (UNI-262). With `WORKBOOK_EMAIL_LEVEL=on`, ready and dispatch notices show the saved v2 book’s level. The switch defaults off. The regular run and plan tools are admin-only. UNI-260 owns the v2 run and book job, and UNI-263 owns the rest of the parent workbook views and schedule. The cutover email, inside-cover note and dashboard notice depend on identifying the first updated book and approval of the final copy (UNI-169, UNI-265).

## Fraction answers

Use **simplifying** for the skill in Levels 4 and 5. From Level 4 up, mark an equivalent fraction right with a **reduce it** note if it is unreduced or if it is improper when a mixed number was expected. It counts toward mastery. A wrong value is wrong. For an item that teaches converting a mixed number to an improper fraction, the answer must be improper.

## Where the documents are

- The product spec and the architecture spec are in Linear (parent issue UNI-130). They are the source of truth.
- The architecture spec describes the engine modules, the checks and the build plan. The [engine document](workbook-v2-engine.md) says how to run the engine, what each module does and which rules it keeps.
- The [sheet review](workbook-v2-sheet-review.md) page is where every sheet of a level is reviewed, commented on and approved before the freeze.
- The seven decisions below are in `docs/adr/`. Read them before you change the engine.

## Algebra answers

Accept correct terms, factors and variable assignments in any order. Apply the Level 4 and up **reduce it** rule to fractions within an answer. An equivalent value earns credit with that note if its fraction is unreduced or is in a different mixed or improper form than the answer key expects. If converting to a named form is the skill, require that form.

Require finished expressions and factorizations. If like terms remain uncollected or factoring remains unfinished, mark the result wrong and identify the missing step. When an answer box prints `x =`, both `5` and `x = 5` earn credit for the same correct value.

## Decisions

| ADR | Decision |
| --- | --- |
| [0001](adr/0001-bank-content-in-the-database.md) | Bank content lives in the database |
| [0002](adr/0002-no-ai-when-a-book-is-made.md) | No AI when a book is made |
| [0003](adr/0003-mastery-per-sheet.md) | Mastery is judged per sheet |
| [0004](adr/0004-a-book-is-a-pure-function.md) | A book is a pure function, and every book can be replayed |
| [0005](adr/0005-geometry-is-fixed-data-drawn-by-typst.md) | Geometry is fixed data, and Typst draws it |
| [0006](adr/0006-only-the-contract-module-is-shared.md) | The generator and the scan code share only the contract module |
| [0007](adr/0007-position-is-computed.md) | Position is computed, never stored |

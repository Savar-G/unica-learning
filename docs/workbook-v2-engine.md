# Workbook engine v2

The v2 engine turns a bank snapshot file into a book: page models, answers, a PDF, page images and the position of each rectangle. It is in `src/lib/workbook-v2/`, apart from the v1 generator. The app publishes its books only through the book job of test families (see "Publishing"). It holds nineteen shapes: fifteen whole-number shapes (addition, subtraction and multiplication in columns, the facts of +, -, × and ÷, repeated addition, skip counting, a missing factor, a missing addend, division with a remainder, long division, place value and a bar model of equal groups), four fraction shapes (see "Fractions"), word problems (see "Word problems"), eighteen page templates and invented sheets of all of them. It also freezes a draft of a level into a snapshot.

## Use it

```sh
npm run typst:install    # once for each computer
npm run workbook:v2 -- --snapshot src/lib/workbook-v2/fixtures/snapshot.json --book src/lib/workbook-v2/fixtures/book.json --out /tmp/example-book
npm run workbook:v2:check -- --snapshot src/lib/workbook-v2/fixtures/snapshot.json    # every sheet and row of a level
npm run workbook:v2:freeze -- --draft src/lib/workbook-v2/fixtures/draft-invented-topic.json --out /tmp/frozen.json
```

Run them from the repository root. No command uses the network, apart from the install. The output folder of a book must be new or empty. It gets `book.pdf`, `page-1.png` and up (150 pixels an inch), `pages.json` (page models), `positions.json` (what Typst reports), `answers.json` and `record.json` (the engine, snapshot and input, the version of Typst, and the SHA-256 of its program on this computer, of the drawing file and of each font). A book that fails writes nothing and lists each problem with its place.

The command writes the whole book into a hidden folder beside the output folder and renames it in one step. The system refuses that step when the output folder holds something: of two processes one wins and the other stops. An error removes the hidden folder; a process that is killed can leave one (`.workbook-v2-*`), which is safe to delete.

`snapshot-4-digits.json` and `book-4-digits.json` in the same folder are a sheet of the wide template. `snapshot-add-sub.json` and `book-add-sub.json` are a sheet of `add.column` and one of `sub.column`, each with a side of both column templates. `snapshot-facts.json` and `book-facts.json` are five sheets of facts, equations with a blank inside and sequences. `snapshot-division.json` and `book-division.json` are seven sheets of divisions, in lines and in brackets. `snapshot-place-value.json` and `book-place-value.json` are two sheets of place value, one of each template of fields. `draft-invented-topic.json` is the draft of an invented topic (3-20) with notes: the sheet of stacks, a sheet of bar models and a sheet of word problems (pages 385 and 386), with its questions, scenarios and two region packs. `snapshot-invented-topic.json` is what it freezes to, and a test keeps the two the same. In `book-invented-topic.json` the first and the third sheet start a day, so their front pages have the time log.

The snapshot file holds the content of one level. The book file holds the book id, the child id, and for each sheet the attempt, the text of the two QR codes and, if the sheet is the first of a day, `"startsDay": true` (any other value than true or false is refused; no value is false). For a snapshot with word problems it may also hold `region` (a region pack, such as `"US"`; the default region of the snapshot when it is left out) and `scenario` (an interest, such as `"space"`; `"default"` when it is left out). An unknown one stops the book, and so does either one for a snapshot with no word problems. It may also hold `history`: what the child met in earlier books (see "Repeat books"). A book with no history is the same as before histories were known. The caller makes all of these; the engine makes none. Both must be plain JSON data: the build reads a copy, and the hashes cover exactly that copy. An inherited, hidden or computed value is refused. A level name is a number, and a page number and the next one must be exact whole numbers.

## Modules

| Module | Interface | Place |
|---|---|---|
| Contract | types, paper and print rules; imports nothing | `contract.ts` |
| Bank | `validateSnapshot(raw)`: the checked snapshot and its hash, or every problem | `bank/` |
| Shapes | one file for each shape family; the interface is in `shape.ts`. `story.ts` is the row of word problems, which is not in `SHAPES` | `shapes/` |
| Themes | `readStoryBank` reads the questions, scenarios and region packs of a snapshot; `fill(question, params, scenario, regionPack, phrasingIndex)` gives the tokens and the unit; `choosePhrasing`; `solve`; `bindStory` and `bindSheet` bind a row to the region and theme of a book | `themes/` |
| Layout | `buildPages(sheets)`; templates are fixed rectangles in points | `layout/` |
| Checks | before the drawing: `checkPrintedAnswers(pages, items, shapes)`, `checkPage(page, items)`; after it: `checkDrawing(pages, items, drawn)`, which is `checkRendering`, `checkPositions`, `placeTexts`, `checkFit`, `checkPlaces`, `checkImages` and `checkPdf` | `checks/` |
| Renderer | the interface to a typesetter: `render(pages)`, and `images(pages)` and `report(pages)` for a part of it | `renderer.ts` |
| Render | the only module that calls Typst; fonts, pins, install | `render/` |
| Results | `sheetResult(items, marks, { masteryPercent })`: the result of one attempt of a sheet | `results/` |
| Assemble | `position(state, issued, receipts, results, snapshot)`: the queue of a child, never stored; `planNextBook(input)`: the request of the next book; `historyFromBooks(books)` | `assemble/` |
| Build | `buildBook(input, renderer)`: the book with its notices, or a list of problems; `planBook(input)`: the pages and items of the book before the drawing, as `{ ok: true, ... }`, or `{ ok: false, problems }`; `checkBank(snapshot, renderer)`: the problems of a level, with sheet, side and row; `freezeBank(draft, renderer)`: the snapshot of a draft with its capacity, or every problem | `build/` |

## Rules

- **Pure boundary:** everything outside `render/` and `testing/` is pure and cannot import `render/`. `buildBook` gets a `Renderer`. Behind it, `render/` may read files and start Typst, with no clock, random source, network or setting of the computer. `npm run check:guard` enforces this, the import list and the rule of no level branches (`scripts/engine-guard.mjs`, which says what it does not see). A drawing file may use `json("pages.json")`, `str(sys.version)` and `"report" in sys.inputs`, and no other file, clock or fact of the computer. The checks read page images with `inflateSync` of `node:zlib` and with `jsqr`. Both turn bytes into a value and touch nothing else, so the guard lists them for the pure part.
- **Seed:** the child, the sheet id and the attempt decide the numbers, and the history of the book when it has one. See "Repeats" for the questions of a sheet and "Repeat books" for the history.
- **Order on a side:** the difficulty decides it, from easy to hard, so the questions of two rows may mix. A row in order (see "Rows in order") is not sorted and mixes with no row. Questions of equal difficulty keep the row order of the bank. Each item records its row (`rowId`). Scores compare only inside one shape, so rows of two shapes never mix.
- **Places:** a side has no more questions than the places of its template on that side.
- **Answers:** a shape computes each answer from the parameters of the question. The second computation (`solveAgain`) gets only the printed rows, which the build takes from the rectangles of the page model, from top to bottom and from left to right. An answer area beside or inside its question is a blank of the row (`□`, a character that no page prints). Each answer must first have a good form: parts with names that marking knows, each one time, of the kind of the shape, with a value in the form of the kind (`checks/answer-form.ts`). The second computation must read the same question and compute the same answer, with the same parts in the same order, and the last worked step must be it and draw nothing. If not, the build stops.
- **Worked steps:** see "Steps" below.
- **Geometry:** every position is in the page model. `page.typ` only draws it. The build compares the rectangles and the text that Typst reports with the model.
- **Proof of each page:** see "Fit and ink" below.
- **Typst and fonts:** pinned by version and SHA-256 in `render/pins.ts`. The fonts and the drawing file are read once and each drawing uses that copy in a private folder; the program is checked again before each drawing. `typst:install` puts the official program in `~/.cache/unica-learning/typst/`. Computer fonts and Typst's own fonts are off. Any Typst warning stops the build. Typst prints an empty box, with no warning, for a character that a font does not hold, so `validateSnapshot` refuses those characters in the bank and `checkPage` refuses them in every text that a page prints (`isPrintable`).
- **A change that can change a page or an output file** (Typst, a font, `page.typ`, a template, a shape, or the fields of `answers.json`) also changes `ENGINE_VERSION`. Each `BookItem` in `answers.json` carries `shapeVersion` from its shape; `solveAgain` and layout do not read it.

## Fit and ink

No check repairs a page: a text is never clipped, made smaller or wrapped to fit. A book that fails one stops with the list of problems, each with its page and place. The checks of the drawing know no part and no template; they read the model, the paper and the print rules. Only the place value check knows faces: the stack and the bracket.

| Layer | What it proves | When |
|---|---|---|
| 1. Measure (`checks/fit.ts`) | Typst measures each text with all the room it wants, and says where it drew it. The width, and the ink above and below its line, fit the rectangle of the text. Its size and weight are those of the model, it is on one line, as wide as it wants, and at the left, in the middle or at the right of its place. | every drawing |
| 2. Own slot (`inkOutside` in `checks/blank.ts`) | A question that is drawn alone on an empty page has all ink of its model, in its colours, on an image of the right size, and no ink outside its slot. | the bank check |
| 3. Blank zones (`strayInk` in `checks/blank.ts`) | A page has no ink but that of its model. | every page of every book, and the full pages of the bank check |

**Flow text** is an ink of its own kind (`flow` in `contract.ts`): words and math in a rectangle, from its top left corner. A word is split after each of its hyphens and nowhere else; math is one piece, so a negative number and a fraction such as ½ must be math. Typst wraps the pieces, and layer 1 checks each piece: its width, its line and its place inside the rectangle. The first piece starts at the corner of the rectangle. The next one starts where the one before it ends, after one space of the font when a token begins, or on the next line at the left, exactly the leading of the model below. The problem names the token. The text of a word problem is a flow (see "Word problems").

**Place value** (`checks/place-value.ts`), where Typst reports the digits: those of a stack stand in the columns of its question, counted from its right end. Those inside a bracket stand in the first columns of the answer area above, from its left end, so that a digit can stand over each one; the number outside and the sign stand left of them, in their own order. A digit may be 2% of a column from the middle. `checkPage` says the same of the model before the drawing ("Faces and templates").

**Page images** are read one time (`checks/images.ts`). The QR code must fill its box and read as the text of its own page, and there must be no second code. Every text must have ink in its rectangle and the sides of an outline must have no gap in their middle half, with pixels below 72; each whole pixel of a fill must be 0. Ink is a pixel with a part of its colour below 245. Every pixel must be a grey, and an area of 3 by 3 pixels of one grey must be within 2 of black or white. Each place with ink that the model does not have is named, and an image of several wrong places gives a problem for each of them. A pixel belongs to the first place that holds its middle (answer areas first), so a mark on an edge can be named in two places.

**Edges in pixels** (150 an inch, so 1 point is 2.08 pixels). Typst gives a pixel at the edge of ink a part of its colour, so:

- The print of the model covers each pixel that it touches: a fill, the rectangle of a text, and a band for each side of a border (0.75 points is 1.56 pixels, which touches 2 or 3 pixels).
- A zone is the pixels that are in it with all of their area. A zone holds its own print and no other, whatever else the model says: an answer area its border, a QR box its squares, and a reach, a work area, the spine zone (90 points) and the margins (36 points) nothing. A reach also holds the border of its answer area, which is in it.
- The rest of a page may hold ink only where the model prints.

A square of 1 point is found at each place of a zone, also in the grey of 244 and beside a border, because it always covers a whole pixel past the edge. A square that touches the border itself is seen only in the part that is past the border.

**The PDF** goes to the printer, and Typst makes it in a run of its own. `checks/pdf-file.ts` reads it back with no other program, and refuses everything that a book does not have: another drawing command (a picture, a clip, a curve, see-through ink), a turn or a scale, a colour, a note, a page box or a start action. `checks/pdf.ts` then compares each page with the model: the count and the size of the pages, white paper, and the fills, outlines and texts in their order, with place, size, weight and width, all in black. A letter may stand from the one before it only as far as the fonts kern a pair (-30 to 160 thousandths of the size, measured over all pairs that may be printed), so a letter that is moved and moved back is refused. Typst hangs no punctuation over the edge of a text (`overhang: false`), so the report and the PDF have one place for it.

**What a book does not prove:**

- The PNG files and the PDF come from two runs of Typst with the same program, drawing file, fonts and pages; only the run that reports has one more input. No check compares the two drawings with each other. A different digit inside its own rectangle in the image alone is not seen. In the PDF it is.
- In the images: a stray mark inside the rectangle of a text, a missing middle letter, a grey from 3 to 71 in lines that are less than 3 pixels wide, and an area lighter than 245 that is less than 3 pixels wide. The PDF check sees all of them.
- In the PDF: the shapes of the letters in its fonts, that each letter name in it is the letter that is drawn, and a letter that is moved inside the bound of the kerning. What a printer makes of it is for the physical run (UNI-145).

**The bank check** (`build/check-bank.ts`, which the freeze runs) reads a snapshot and lists its problems with sheet, side and row:

- 200 seeds make each sheet, with every check that needs no drawing. The first seed that fails is named, and the rows that fail alone.
- **Every text that the limits of a row admit is measured in its place**, at each place of both sides of its template (`build/row-texts.ts`), and not only what the seeds print. The widest question of a shape has the most digits and not the widest digits: "20" is wider than "10".
  - A shape with a list: the texts of every question of the list. A question that does not fit the template is a problem. Limits that a row in order never reaches count too, because the limits admit them.
  - A shape with no list: the texts of the widest question of each form, with every digit 0 to 9 in the place of its digits, and with as many digits as the longest number of that question, plus 0.021 of the size between two digits (the most that the fonts add). A stack fills all of its digit places in both lines; a bracket prints as many digits as its widest question. This is at least as wide as each question of the limits, as long as the shape gives each form and no question needs more than the widest one of its form; the shape harness checks both with its seeds.
  - Each text that the seeds print, with the heading, the instruction and the footer. A text that does not fit names every row that prints it.
- A shape that gives no form, or a row for which nothing is drawn, is a problem (also in `validateSnapshot` and in the shape harness).
- A row of figures has its questions of 5 sampled seeds drawn as its widest ones are (see "Drawn figures").
- Any sheet can start a day, so the front page of each sheet is made and drawn with the time log.
- The widest question of each form of each row is drawn at every place of its template on both sides, with every check of a book, and one time alone (layer 2). Questions that two rows share are drawn alone one time.
- A drawing that Typst cannot make is made again row by row, question by question or text by text, and a shape that throws names its sheet, side and row. When the parts can only not be drawn together, the problem names all of their rows.
- A row of word problems is checked combination by combination: see "Word problems". Its seeds run for each region pack and each interest.

| Level | Time on a laptop |
|---|---|
| A sheet of columns (4 rows) | 0.6 s |
| Five sheets of facts and sequences (17 rows; one sequence of ten terms has many forms) | 13 s |
| Seven sheets of divisions, in lines and in brackets (28 rows) | 3 s |
| 200 sheets, made by repeating the nine example sheets (822 rows, 807,200 questions, 10,268 full pages) | 4 minutes, 400 MB of memory |

The check of 200 different sheets draws more questions alone: about 3 ms for each, and up to 160 for a sheet of facts. A level can take some minutes more.

120 pages build in about 3.5 seconds with all checks: 2 for Typst and 1.5 for the checks of the drawing. The texts of a drawing are matched with the model one time for all its checks (`checks/texts.ts`). A question that is drawn alone needs only its image, and a text that is only measured needs only the report (`Renderer.images` and `Renderer.report`).

## Answer parts

An answer is a list of `AnswerPart` in reading order, each with a name, a kind and a value (`contract.ts`). A part of the kind `quantity` also has a `unit`: the printable text that stands below its answer area, such as `muffins`. Its value is a whole number, and its last step says both: `24 muffins` (`answerLine`). A part of another kind has no unit, so those answers are as before. Each part has one answer area with one reach, and these rectangles carry the name of the part (`Region.part`). A question with one area calls its part `answer`, and the ids of its rectangles are as before (`answer-3`, `reach-3`). Other parts are in the id: `answer-3-blank-2`. A sequence names its parts `blank-1`, `blank-2` and so on. A division with a remainder has the parts `quotient` and `remainder`, and a division that asks for the quotient only has `answer`. Place value has a part for each place of its number, from the highest one: `thousands`, `hundreds`, `tens` and `ones`, each of the kind `digit` (one digit, 0 to 9; `10` and `00` are refused). Its last step is the digits, such as `4, 3, 0, 7`.

`checkPage` stops a part with no area or two, an area of no part, two areas that overlap, an area in the reach of another part, areas that a reader meets in another order than the parts, and a face whose blanks are not the parts. Each rectangle of a question belongs to a question of its page, the others belong to none, and the whole id of each one must be the page, its role, the number of the question and the part. Each answer area has exactly one outline, which is its rectangle; the image check looks for it. `checkPrintedAnswers` stops an answer with a bad form, and a value, a name or a kind in the wrong part. The last worked step is the value of each part, such as `20, 30`, or `9 R1` for a quotient and a remainder (`answerLine`).

Whether a division prints one area or two is the `remainder` limit of its row, and never its numbers: a row that can leave something prints both areas for each question, and the remainder 0 is the answer "0". So a page does not say which questions leave nothing. The instruction of such a side must say what to write then ("Write 0 after R when nothing is left."); it is content of the bank and nothing checks it. Marking: see below.

**Marking** (`answer-kinds.ts`, the one registry; `scan-marking-v2.ts` binds the rows of a page). Each kind reads its number with `exactNumber(text, true)` of the contract, the same reader as v1: groups (`1,000`, `1 000`) and leading zeros (`073`) read as the number, and a decimal (`12.0`), a sign or a number past the safe integer limit stays unread (pending, for our team). A `digit` must then be 0 to 9 (`07` is 7, `10` stays unread). A `quantity` reads with `exactAmount(text, unit)`: the number with its printed unit in any case, one space or none before it, or with no unit; any other word stays unread. A remainder area also takes the R of the page (`1`, `R1`, `R 1`, `r1`, `r 1`); a quotient area takes a number only, so `4 R1` in one area stays unread. `itemResult` marks the item from its parts: any unsure part makes it pending, then any wrong part wrong, all right right, all blank blank, and right beside blank pending. The one exception: a remainder 0 with a blank area takes the mark of its quotient (right, wrong, blank or pending). The region itself stays blank. An area read blank with no text and no issue is blank, as in v1. A page binds only when each part has exactly one printed area of its name and a reader meets the areas in the order of the parts (`isBefore`), so swapped quotient and remainder areas get no score.

**Fractions** (UNI-274, part 1). The kind `fraction` holds a value in its simplest form: a whole number, a proper fraction or a mixed number, each in lowest terms (`3`, `3/4`, `2 1/3`). The kind `improper-fraction` holds a fraction in lowest terms with its top more than its bottom (`11/4`), for a question that teaches that form. Both read with `writtenFraction` of the contract: a slash, the fraction slash of print or the division slash is the bar, spaces around it do not count, and a sign, a decimal point, a leading zero or a bottom of 0 stays unread. A written value that equals the key is right; a fraction answer in another form is right with a note (decision of 2026-11-29): `reduce` (not in lowest terms), `mixed` (an improper fraction where a mixed number was expected) or `whole` (a fraction where a whole number was expected). `matchAnswer` returns the note; the scan and the parent view do not show it yet. An improper-fraction answer must be a fraction: a mixed or a whole number of the same value is wrong, and an unreduced one is right with `reduce`. Migrations `20261202043006_workbook_v2_fraction_answers` (adds the wider check NOT VALID) and `20261202043007_workbook_v2_fraction_answers_validate` (validates it) widen the check on `workbook_item_answers.answer_kind`.

Deploy fraction-aware scan marking before issuing a fraction page. Once a page contains either fraction kind, keep the widened database check and use a fraction-aware reader for rollback. An older reader skips automatic marking for the whole page, including its whole-number questions. Stopping new writes leaves issued pages affected, and the old check cannot validate while fraction rows exist.

**Signed numbers** (UNI-275, part 1). The kind `signed-number` holds a whole number that may be below 0, stored with a hyphen-minus and no plus sign (`-7`, `0`, `7`). A child may write the minus sign as `-`, `−` or `–`, with a space after it, and one pair of brackets around the number (`(−7)`); a plus sign on a number of 0 or more counts (`+7` is `7`). A decimal point, a fraction or any other word stays unread. The other sign is wrong. Parent answer keys print the minus sign of print (`−7`). Migrations `20261202154700_workbook_v2_signed_number_answers` and `20261202154701_workbook_v2_signed_number_answers_validate` widen the same check again; they run after the decimal migrations.

**Algebra.** A `simplified-expression` box compares coefficients and powers by monomial. Term order and factor order can vary. For example, `3yx/4 - 2` and `-2 + 3/4xy` match. An unreduced coefficient earns a reduce note. Repeated like terms or an incomplete common factor are wrong. A `solution-pair` box accepts `(3, -2)`, `x=3, y=-2` and `y=-2, x=3`. The single box after `x =` accepts a signed integer with or without its label.

The first algebra shapes cover `alg.substitute` for linear expression values, `eq.linear` for two-step equations, `sys2.solve` for paired sum and difference equations, and `alg.polynomial` for collecting terms, products and common factors. The equation readers substitute the proposed integer solutions into the question. The polynomial harness checks the generated identities at three distinct inputs, which determine a polynomial of degree at most two.

## Fractions

`frac.to-mixed` (an improper fraction to a mixed or a whole number), `frac.to-improper` (a mixed number to an improper fraction), `frac.reduce` (to lowest terms, one common prime a step, the smallest first) and `frac.reduce-once` (by the greatest common factor at once) are small spaces. Their arithmetic is `shapes/fraction.ts`; their second computation reads the printed expression with its own exact arithmetic of whole numbers of any size (`shapes/fraction-read.ts`), and their registrations with a third one (`testing/fraction-facts.ts`, a shunting yard). Their steps are worked `fractions`: each step before the answer draws nothing and is one chain of expressions with ` = ` between them, all of one exact value, and some step ends in the answer.

For now a fraction prints inline, as one text before "=" and one answer area, on the stand-in template `expressions-1x10` (an area for 9 characters, such as `12 11/12`). Part 2 of UNI-274 draws it stacked with the notation drawer (#1334) and lays the page out by the layout rules of 2026-11-30. It keeps the printed row of a question the inline text, and the second computations read `⁄` and `−` too, so the shapes, their answers and steps and the registrations stay as they are.

## Faces and templates

A face is what a question looks like. The layout knows no math in it.

| Face | What it is | Answer areas |
|---|---|---|
| `column` | a stack of two numbers | one, directly below, with a work area |
| `equation` | tokens on one line: texts and blanks | in the line, with no work area |
| `sequence` | terms and blanks, one below the other | in the ladder of terms, with no work area |
| `bracket` | a number inside a bracket and one outside it (`6)438`), with tokens above | the first one over the number inside, so that a digit can stand over each digit; the next one after a printed text in the same line |
| `fields` | a prompt, and below it a row for each blank: a label, then its area | one in each row, after its label, with no work area |
| `figure` | a drawn figure (`FigureData`; now only `bar-model`: parts and the label of the total), and below it a prompt | one, in the line below the figure, after the prompt, with no work area |
| `story` | a word problem: flow text of words and math, and the unit of the answer | one, below the text at the right, with the unit below its reach and a work area on the left |

The sign of a bracket is a printed text, so the rows of a question are `□R□` and `6)438`: the two numbers never run together. A bracket says how many lines of work it needs (`workLines`): `checkPage` wants a work area directly below it, under the sign and the whole area of the quotient, with `PRINT_RULES.workLine` (18 points) for each line, and none when it is worked in the head. The work area of a stack has at least `PRINT_RULES.stackWork`.

What a question must print is one rule (`checks/face-print.ts`, used by `checkPage`): each text and each line of its face at its exact place and in its size, and nothing more. The places follow from the answer areas of the question and `PRINT_RULES`, never from a template: the line of a stack, the bar and the sign of a bracket, the R, the line above a sequence or a question of fields that stands below another one, the prompt of fields directly above the reach of its first area, and each label in the line of its area, from the left end of the question to the reach. A face of fields must have a prompt and labels that are not empty, and its blanks are the answer parts in order. The rows of fields read as `4307`, `thousands□`, `hundreds□` and so on. The image check then looks for all of them on the paper.

The frame of a page has one rule too (`checks/frame-print.ts`, used by `checkPage`): the two lines of each scan mark at its corner, the heading, the instruction, the footer, and the number of each question, each in its rectangle with the size, the weight and the end of `PRINT_RULES.frame` and `PRINT_RULES.label`, and nothing more. The number stands at the left end of its slot, on the line that its question starts on. The footer stands between the QR code and the other scan mark.

A place of a token template has fixed cells. A cell holds a text, an answer area, or either of them. A place can have more than one form, and the layout takes the form with an area for each blank; a question with fewer tokens takes the first or the last cells of it. No rectangle moves with the text.

| Template | Questions a side | Form |
|---|---|---|
| `facts-2x10` | 20 | five tokens with the blank at the end, two columns of answer areas |
| `sums-1x10` | 10 | up to nine numbers with the blank at the end, one column |
| `blanks-1x10` | 10 | a blank in the place of the first or second number, all areas in one column |
| `sequences-2x2` | 4 | up to five terms, two columns |
| `sequences-2x1` | 2 | up to ten terms, two columns |
| `remainders-1x10` | 10 | seven tokens with two blanks (`37 ÷ 4 = □ R □`), two columns |
| `brackets-2x6`, `-2x4`, `-2x3` | 12, 8, 6 | brackets with one area and room for no, three or six lines of work, two columns |
| `brackets-1x4`, `-1x3` | 4, 3 | brackets with two areas and room for three or six lines of work, two columns |
| `places-2x2`, `-2x3` | 4, 6 | fields with up to four or two rows, the areas at the right end of two columns |
| `figures-1x4` | 4 | a bar model of 2 to 6 bars in a frame of 288 points, one answer column at the right end |
| `stories-1x3` | 3 | a word problem in each row: the text across the place, the work area below it, one answer column with the unit below each box |

- A row is an answer area of the smallest size with its reach: 61.2 points. Ten rows fit between the instruction and the QR code; eleven or twelve do not.
- A sequence goes down the page. On one line, five blanks need 600 points and there are 486; on a grid of lines the blanks stand in four columns, and a side may have two. Down the page each blank has its own area and reach, and all blanks of a side are in two columns.
- A side has two answer columns, so a bracket with a remainder stands alone in its row. An area with its reach and the number below it are 92 points high; the rest of the row is the work area.
- A number of a fact has a cell of 36.94 points, which any three digits fit, and a sign one of 12.06. They stand up to 2 points before the reach of the area (`PRINT_RULES.equationGap`).
- Questions run down a column, so that a table in order reads down. Stacks, brackets and fields run across.
- A question of fields has a prompt of up to 4 characters at 22 points and labels of up to 9 characters at 16 points, right of the label of the question and left of the reach. A row is an area with its reach (61.2 points): 4 rows fit in a place of `places-2x2` and 2 in one of `places-2x3`. A question with fewer rows takes the first ones. Only the templates of fields take fields, and they take nothing else. Both prompt and labels are measured by the fit check (`checks/fit.ts`) and `checkBank`.

### Level 3 layouts, example sheets and the answer-box test (UNI-249)

`LEVEL_3_LAYOUTS` in `layout/templates.ts` lists the layouts of Level 3: the fact grid, column arithmetic, chains, missing numbers, division in a line and in a bracket, bar figures and word problems, and an example sheet of each that opens a topic. `TEMPLATES` holds every template a snapshot may name; `LAYOUTS` holds one template for each way of laying out questions, and the shape harness tries only those. Every template is frozen with all its parts (`layout/copies.ts`), and a snapshot read with a supplied library gets a frozen copy of it, so nothing can change a template after it is made. Each page holds its own copy of every rectangle that it takes from its template, so a change to a page cannot also change the template that the `page-template` check judges it by.

- **Example sheets** (`example-columns-2x3`, `-columns-wide-2x3`, `-facts-2x7`, `-sums-1x7`, `-blanks-1x7`, `-sequences-2x1`, `-remainders-1x7`, `-brackets-2x3`, `-brackets-1x3`, `-figures-1x3`): the panel of the worked example (`PRINT_RULES.example`, 140 points high, across the live width) stands at the top of each side, and the places of the base template that start below it stay in their rectangles. So `example-columns-2x3` holds 6 stacks, as product spec 16.3 asks. The panel is a region with the role `example` that belongs to no question and is never marked. For now it prints its border and the label "Solution"; the worked steps inside it come with UNI-250, and its look with the page design (UNI-252). The id of an example sheet starts with `example-` (`isExampleTemplate`), and `checkPage` knows an example page from that id alone: such a page has exactly one panel and any other page none. The panel must be `PRINT_RULES.example.h` high across the live width with its border inside it, below the instruction and at least the frame gap above every question, and print only its border and its label at the size, weight, alignment and place of `PRINT_RULES.example`. A short side of an example sheet lays out its questions as its template does, in the rows below the panel: two facts on `example-facts-2x7` stand in both columns. The page rules find the template family with `templateFamily` (no `example-` prefix, no `-open` suffix and no grid size), so the fact width check covers `facts-2x10`, `example-facts-2x7` and their open variants. With two facts or more, the facts must reach both outer quarters of the live width. The page rules read no template: the level check proves that each page prints the template that the plan gives its side, and that each question's slot, answer areas and reaches are the rectangles of its place on that template (`page-template`), so a fact in the wrong column, out of reading order or with the answer box of another template stops the book. On an open page an answer area counts as used, though it prints nothing.
- **No answer boxes:** each Level 3 layout and example sheet has a variant `<id>-open` with the same rectangles, reaches and contract, whose answer areas print nothing. It exists for the answer-box test (UNI-145, product spec 8.4); when that test decides, the other variant goes. The page rules and the image check know an open page from its template id (`isOpenTemplate`), never from the template.
- **The template test** (`layout/templates.test.ts`, architecture spec 11.1): every template of `TEMPLATES`, both sides, every place holding the widest question of the registered shapes that it takes. Typst draws them all, and every page check must pass: positions, fit, page rules, PDF, and the ink of layer 3 on full pages. It runs `checkLayout` with `wholeBook: false`, so the book-level page count (at most 120 pages, in sheets of 4) is not checked here. It draws no question alone, so layer 2 stays with the bank check. It also proves that each back page is its front moved by the spine zone, with the QR code in the outer bottom corner.
- `needsOf` says how large a question is, and `holds` how large a place is. `placeProblem` compares them for one place and looks for a form: the layout asks it for each question at the place where it is drawn. `fitProblem` asks it for all places of both sides; the bank check and the harness use it for the widest question of each form of a row (`formsOf`). A shape whose blanks can stand in more than one place gives the forms.
- The child must be able to tell the rule of a sequence, so the instruction of a side with sequences says that the step stays the same ("The step stays the same. Write the missing numbers."). It is content of the bank: nothing checks it.

## Drawn figures

`figure.bar` asks for the total of equal groups. Its face has a part for each group (`parts`, each the size of a group), `totalLabel` "?", the prompt "Total =" and one blank. The layout knows no math in it: in `figures-1x4` the bars share the width of a fixed frame (`PRINT_RULES.figure`, 288 points), each an outline with its part in the middle, 4 points from its border. Below them stands the bracket of the total: a tick at each end and a line between, all fills. In the line of the answer area stand the label of the total, under the middle of the frame, and the prompt, at the right, up to the reach. The bars are in a line of their own, so that no part is read in the line of the area.

`checkPage` wants each outline, part, line, label and prompt at the place that the area and `PRINT_RULES.figure` give (`checks/face-print.ts`), so a bar that is wider than the others, or a part in another bar, stops the page. A text may stand inside an outline, but not on its border. A part, the label and the prompt must not be empty. The number of the question stands beside the bars. Only `figures-1x4` takes figures, and it takes nothing else.

The limits of `figure.bar` are `groups` (2 to 6), `size` (2 to 99) and `product` (4 to 594). There are 490 questions at most: `count` sums one range of sizes for each count of bars, and `pick` gives a place in the list by count of bars, then by size. More bars are harder, then a larger size (which is also a larger total at one count of bars): 3 bars of 99 are easier than 4 bars of 2. Each count of bars is a form, fitted with its largest size; `worstCase` is the most bars with their largest size. `needsOf` asks only for the bars, so that the question with the most bars is the largest one; the page rules check the width of the answer area. The steps say the sum (`15 + 15 + 15 + 15 = 60`), then the product (`4 × 15 = 60`), then the answer, in `lines`.

### What drawn figures need that plain items do not

- **Rows read apart:** the second computation reads the rows of a question. The parts of a bar model stand side by side, so joined with nothing two bars of 15 would read as 1515. For a figure `questionRows` puts `" | "` between the texts of a row: `15 | 15 | 15 | 15` and `? | Total = | □`. The other faces read as before. `solveAgain` of `figure.bar` parses the parts and adds them one by one; the first computation multiplies.
- **A layout from data, inside fixed bounds:** the number of bars decides the width of each one, so the rectangles of a figure come from its data. The frame, the bar height and the lines are fixed, and `holds` gives the most bars that a place has. The page rules derive every rectangle again from the area and the print rules, never from the template.
- **Sampled seeds at the freeze:** the widest question of each form fits, but a figure has more than its widest numbers: other counts of bars give other widths. So the bank check also draws the questions of `FIGURE_SAMPLE_SEEDS` (5) seeds of each figure row (the option `figureSamples` changes the number, for tests), each one time, at every place of both sides, with all checks of a book, and alone (`checked.samples` counts them). `rowTexts` measures every digit 0 to 9 at the largest count of digits in the bar of each count of bars.
- **Vector primitives:** a figure prints only outlines, fills and texts, which the PDF check and the image check already read back. Rectangles and straight lines are enough for bars, brackets, arrays and number lines. A curve (a circle, an arc, a clock face) needs a new kind of ink, a drawer in `page.typ`, a reader in `checks/pdf-file.ts` (which now refuses curves) and a check of its pixels: a later ticket.

## The time log

A sheet that starts a day (`startsDay` in the book) has the time log on its front page: a capture with the id `<page id>/time-log`, the kind `time-log` and the fields `start` and `finish`, in reading order (`captures` in the page model, beside `regions`). A capture is what a child writes that is not an answer: it is never scored, it is not in `answers.json` and it is no answer column. The region with the role `capture` and the same id prints it: the label "Start" and an outlined box of 72 by 26 points, then "Finish" and its box (`PRINT_RULES.timeLog`). It stands in the band between the questions and the footer (from 700 to 736 points), from the left end of the footer, apart from the QR code and outside the spine zone; a test proves that it touches no rectangle of the front of any template. A back page has none.

`checkPage` wants the band, the boxes, their clear space (5 points) and the labels where the live part of the page and the print rules put them, with no other ink in the clear space of a box, and at most one time log a page. The image check treats each box and its clear space as a zone that holds only the border of the box. A page with no time log is as before: its captures are `[]`, and its PDF and images are the same bytes. Marking reads the two times with the shared rules in [Scan marking](scan-marking.md#time-log-rules-uni-246) (B6).

## The freeze

`freezeBank(draft, renderer, options)` (`build/freeze-bank.ts`) turns a draft of a level into a snapshot. A draft is a snapshot in which the level, a topic, a sheet, a side, a row, a question, a scenario and a region pack may also hold `basis`: a note about a source. The freeze copies the content only: it removes each note, and refuses a note at any other place (in limits, say) before it reads more. Then it refuses each of these, with the place in plain words, and gives no snapshot:

- every problem of `validateSnapshot`;
- a row whose shape has an answer kind that is not in `ANSWER_KINDS`;
- a sheet of a topic that does not start two pages after the sheet before it, in the order of the topic;
- with `requireFullLevel: true`, a level that is not 20 topics of 10 sheets (one topic can be frozen alone to try it);
- every problem of `checkBank` (200 seeds, forms, row texts, sampled seeds of figures, every combination of each word problem, the time log on every front page, and the drawings).

A snapshot's level may hold `groups` (each `{ "keyTopic": n }`) and a topic may hold `buildsOn` (topic codes such as `2-18`): the placement ladder (UNI-312). `validateSnapshot` reads only their form and the engine decides nothing on them; the bank freeze checks their rules (`docs/workbook-v2-bank.md`, "Freeze a level"). A topic may also hold `test`, the rows of the placement test, and `tested`, the flag the bank freeze sets (UNI-313). `validateSnapshot` reads the form of each test row (`bank/test-rows.ts`: a shape row or a row two people entered, one of 3 answer forms, never a word problem). `checkedRow` gives a row's checked questions, each with its prompt as the child sees it and its boxes, for the placement test's ladder reader.

The drawings wait until the rest has no problem. A good draft gives the snapshot, its hash and a capacity report: for each row its places (`items`), the questions that its limits allow (`possible`) and `attemptsWithoutRepeat` (possible divided by items, rounded down), and for each sheet the smallest of these. A row with fewer than 2 attempts warns: the next attempt of its sheet repeats a question. A warning does not refuse.

`npm run workbook:v2:freeze -- --draft FILE --out FILE` refuses an output file that is there already, before it starts. It writes nothing on a problem. It writes the snapshot into a hidden folder beside the file and links it to the name of the file in one step, which the system refuses when the name is taken, so a reader never sees a part of a file. It reads the file back and compares its hash. It prints the sheets, the rows, the hash, the attempts of each sheet and each warning. The invented topic freezes in about 5.5 seconds: its sheet of word problems has 24 combinations that print a text of their own, and its 200 seeds run for 2 regions and 2 themes.

## Word problems

A word problem is a defined question that a person approved, filled by code: no AI runs at book time (`themes/`, `shapes/story.ts`). A snapshot with story rows holds four more fields, and one with none may leave them all out: `defaultRegion`, `regionPacks`, `scenarios` and `questions`.

- **A defined question** has an `id`, a `scenarioKind`, optional `regions` (it is made only for those packs), `slots` (named numbers, each a range of whole numbers with an optional `multipleOf`, such as 2 for a number that is halved), a `unit` (`[unit]` of the scenario or `[unit.<name>]` of the region pack; the answer prints its plural form), a `solver`, a `difficulty`, and at least 2 `phrasings`. A phrasing has an id and a list of tokens, each `{"word": text}` or `{"math": text}`, with placeholders in brackets: a slot (`[groups]`), a word of the scenario (`[place]`, `[container]`, `[containers]`, `[thing]`, `[things]`, `[verb]`, `[unit]`, `[units]`, and its other words `[word.<key>]` and `[words.<key>]`; a capital first letter, such as `[Words.helper]`, prints the word with a capital for the start of a sentence) or a word of the region pack (`[unit.length]`, `[units.length]`, `[coin.quarter]`, `[coins.quarter]`, `[spell.colour]`).
- **A phrasing** prints each slot exactly one time, and no digit of its own, so the numbers of a text are its slots. A word token is one word. A slot right before a plural word (`[things]`, `[words.order]`, `[units.length]`) can never be 1, and one before a singular word is always 1.
- **The solver** is a tree of data, never code: `{"slot": name}`, `{"number": n}` (0 to 1000), `{"fraction": [1, 2]}` (½, ¼ or ¾, and only in a multiplication) and `{"op": "+" | "-" | "×" | "÷", "left": ..., "right": ...}`, with 4 operations at most. Each operation is one worked step, such as `½ × 18 = 9`, and must give a whole number of 0 or more. `validateSnapshot` works the formula for every choice of numbers that the slots allow (10,000 at most) and refuses a step that does not, and an answer of 1, because the unit below the area is plural. The last step is the answer with its unit.
- **A scenario** is one approved set of words that fit together: `id`, `interest` (`"default"` is the theme of the launch), `kind`, `place` and `verb` (strings), `container`, `thing` and `unit` (each `{one, many}`), `quantityLimits`, a range for each slot of its questions, and optional `words`: the other words of the theme that its questions name, such as who acts or what a thing is for (`{"worker": {"one": "baker", "many": "bakers"}}`). Any person, event or purpose in a phrasing is one of these words, so that another theme can replace it; every scenario of a kind needs each word that the phrasings of its kind name. Each kind that a question uses needs a scenario of the interest `"default"`, and an interest has one scenario of a kind at most. Each slot of a question must have a limit in each scenario of its kind, with numbers in common; a limit that no question of the kind uses is refused. A book takes the scenario of its interest, or the default one when its interest has none of that kind.
- **A region pack** has a two-letter `id`, `units` (each `{one, many}`), `coins` (`rounding`: `"none"` or `"nearest-5-cents"`, and a list of coins with their cents) and `spelling`. Unit keys, coin ids and spelling keys must start with a small letter and use only small letters, digits and dashes, matching the `[unit.<key>]`, `[coin.<id>]` and `[spell.<key>]` placeholder grammar. The snapshot names its `defaultRegion`.
- **A story row** has `"shape": "story"` and the limits `{"questions": [ids]}`. A question of other regions is left out of the row in a region; each region pack must leave as many questions as the row has places. A sheet repeats a defined question only when it must: one with other numbers is the same story, so the capacity of a row counts its questions.
- **The filler** (`fill` in `themes/fill.ts`) fills one phrasing with the numbers, the scenario and the region pack, and gives the tokens and the unit of the answer. A word of several words is several tokens. A placeholder that does not resolve, or a bracket that is left, stops it, and so does an article that does not fit a word of the scenario after it: another theme fills the same phrasing with its own words. A word of a scenario may name the article of its one form (`"article": "an"` for "hour"); otherwise "a" may not come before a vowel and "an" must. `validateSnapshot` fills every phrasing of each question with each scenario and region pack that it can meet, with its widest numbers. `choosePhrasing` takes the phrasing from the seed: one that the child has not seen while there is one.
- **The face** is `story`: the tokens, the unit and the blank. In `stories-1x3` the number of a question stands beside the first line of its text; the text is a flow of 464 by 68 points at 12 points with a leading of 5 (three lines); below it on the left is a work area of at least `PRINT_RULES.storyWork` (220 by 104 points), and on the right the answer area with its reach and the 16-point unit below the reach, aligned with the left edge of the box. The three places end at 697 points, above the time log and the QR code. The question holds the text, the work area and the answer area, and only its text and unit ink it.
- **The page rules** want the text and the unit at these places, a text that is not empty, a unit that is not empty, the work area below the text, outside every reach and at least of its size, no ink of the question over the work area, and one answer column. The image check keeps the work area, the answer area and the reach blank.
- **The second computation** (`checks/story-answers.ts`) reads the page: the numbers of the text must be the numbers of the question, in the order of its phrasing; the unit below the area must be the unit of the answer; the formula of the item, worked again by other code with exact fractions, must give the answer; and the last step must be `answerLine` of the answer and draw nothing.
- **The bank check** draws every combination of each question of a story row: every phrasing, with every scenario of its kind and every region pack that it is for, with its widest numbers, at every place of both sides of its template, with every check of a book (layers 1 and 3, and the time log), and alone (layer 2). Combinations that print the same text, unit and answer are drawn one time. Its text is also measured with every digit 0 to 9 in each place of its numbers, in a place narrower by what the digits can add, because the widest digits need not be those of the largest number. Typst breaks lines first fit, so a text whose every number is as wide as this one never needs more lines. A problem names the sheet, the side, the row, the question, the phrasing, the scenario, the region and the place, such as `"question-1"`.

## Rows in order and swapped forms

A fact limit `tables` is stored as a set: the first numbers in rising order, such as `[2, 5, 10]`; a range is refused. The limit `order` is `mixed`, `up` or `down`. For the last two, `orderedRuns(limits, items)` gives every row that it can be: consecutive questions of one table (of the tables one after the other when no table is long enough). The seed of the row names the first of them, and the builder takes the next one when it repeats a question. A row is one decision, so a seed for each place could not make it, and the builder cannot sort a row into the order of a table because it knows no math. The difficulty of the questions is stored as always, the range of the limits still decides whether a row may stand below another one, and the sort of the side leaves the row alone.

`swapped(question, limits)` gives the swapped form of a fact (7 × 5 for 5 × 7) and whether the limits allow it, or null (5 × 5, and every subtraction). The swapped form of 35 ÷ 7 is 35 ÷ 5, with another answer (the registration says `swapChangesAnswer`); 49 ÷ 7, 7 ÷ 7 and 0 ÷ 7 have none. A repeat prints it (see "Repeat books").

## Repeats

For a shape with a list, `build/row-questions.ts` chooses the questions of all its rows on a sheet together, as a function of the seeds only:

- No question repeats on a sheet when the rows of both sides can all be different, and none repeats on a side when the rows of that side can.
- A row in order takes the first run, from the one that its seed names, that shares no question with the rows in order before it and leaves enough for all other rows. Then each place of a mixed row takes the question that its seed gives, or one of those that are left, each with the same chance. When none is left, an earlier place moves to another question (an augmenting path).
- When the sides cannot be different, the back side uses as few questions of the front as its choice allows. When a side cannot be different, a question repeats, but never in one row.
- Legacy selection tries up to 20,000 choices of runs and then uses its fallback. Selection 2 uses an exact search without this cap.

A shape that prints one question in more than one form gives its `identity`: for a division the two numbers, so that 37 ÷ 4 in a line and in a bracket, with one area or two, are one question.

A shape with no list asks 500 times for a question that the sheet does not have, then takes one that the side or at least the row does not have. It stops as soon as the sheet has met as many different questions of these limits as `count` says and none of them is less used than the one it holds: more tries would give the same question. A book with a repeat is built: `notices` of the book, which the command prints, name each row that has a question of an earlier row of the side or of the front side. The bank check stops a row that asks for more questions than its own limits allow.

## Repeat books

A repeat book is the next book of a child: the sheets that failed and the next new ones. Each part is pure and takes plain data; nothing is stored but what happened (UNI-243 and UNI-258 add the tables).

**The result of a sheet** (`results/sheet-results.ts`) counts only the first try of each question: right, wrong or blank (a blank is wrong). A correction never changes it, and a question with no mark is unmarked. `masteryPercent` is data (90, say, or 80), never a branch on a level. `maxMistakes` is `total - ceil(total × masteryPercent / 100)`, so 16 questions at 90% allow 1 mistake.

1. More mistakes than `maxMistakes` is `repeat`, whatever is unmarked.
2. Else less than 80% of the questions marked is `unknown`.
3. Else `mastered` when the right ones are at least `masteryPercent` of the marked ones, and `repeat` when not.

A sheet with no questions, a mastery percent that is not a whole number from 1 to 100, two marks of one question and a mark of an unknown question are refused.

**The position** (`assemble/position.ts`) is computed each time from the issued sheets of all books (attempt 2 and later must carry durable `reason: "repeat" | "unscanned"`; attempt 1 may omit `reason` or pass `"new"`), the accepted page scans and the sheet results, and never stored. For each sheet from the start sheet on, in the order of its topics and of the sheets in each topic, the latest attempt decides:

1. `mastered`: done.
2. `repeat`: the next attempt is due, also when the result comes after a later book moved on.
3. `unknown` or no result: when less than half of the pages of that book were scanned, the sheet repeats one time and the team gets a notice. A sheet that already has an `unscanned` repeat, or a book with half or more scanned, counts as passed until its marks arrive. So unscanned books never make a loop, even if a late result arrives on an earlier attempt.

The queue has the repeats first, then the sheets that were never issued, each in the order of the level. A page scanned twice counts one time. A sheet with 3 failed attempts gets a nudge to Maya, which no page prints. An unknown sheet, an attempt below 1, an attempt or a page of a book twice, a later attempt in an earlier book, a scan of a page that no book issued and a result of an attempt that is not issued are refused.

**One physical book** (`assemble/plan-book.ts`; see [scheduling and split books](workbook-v2-assembler.md#book-size)): `planNextBook` takes the first sheets of the queue, `floor(pagesPerDay × days / 2)` of them (or `sheetsCount`, which must agree with `pagesPerDay` and `days` when both are given), at most 58 (116 interior pages plus 4 cover pages = 120 in all). A book has an even number of sheets, so that its pages and the 4 pages of the cover are a multiple of 4 with no blank page: an odd count takes one more sheet of the queue (it belongs to the last day), and refuses when the queue has no more sheets to make an even book. The first sheet of each day starts the day. Every day is whole, except the last: it may have one more sheet (for an even count), or, in a book that ends its level (its last sheet is the last sheet of the snapshot, `endsSnapshot`), fewer: a child who starts late in a level gets the sheets that are left, and the book stays even. It needs exactly 2 QR texts for each sheet, runs `plainCopy` and checks frame layout rules (QR fit, spine/margin zones, marks, footer, and time-log slots), and gives a request that `planBook` accepts, with the region, the scenario and the history when it has them.

**The history** (`build/book-history.ts`) belongs to one child. The publish job verifies each answer against its issued sheet, page, question and print revision. A new print contract includes a hash of the item identities on the page. For an earlier contract, the job also checks the plan from the saved input.

Compact inputs use selection 2. They record the latest book number for each eligible question, the prior attempts needed by the request and the seen phrasings of eligible stories. The build includes facts and phrasings from earlier sheets of the current book. Saved inputs without a selection version use their original rules.

The allocation holds the input path, input digest and issued-history version. The immutable input file contains the compact history. It records the latest issued book number even if the book supplies no eligible facts. A retry uses the same input while its history version is current. A compact reservation from before this field was added uses its original rules if it must reconstruct its input. The publish function checks the history version under the child lock. A retry can replace a stale unpublished plan under the same key, book number and QR tokens. The same RPCs accept old allocation records without a version or an input digest. An old publication still changes the history version for any pending versioned plan.

- takes a question that the child has not seen first, then one seen longest ago. An issued fact uses the number of its latest book. In the book in progress, each sheet gets a rank after the latest issued one. The rank advances after each sheet, so an earlier sheet counts as older than a later sheet. Equal issued ranks stay equal. Age comparisons keep the original rank distances, including when the current sheet rank exceeds the largest safe integer in saved JSON. A sheet never repeats a question to avoid a seen one: that comes after the rules of "Repeats". The planner scores legal assignments of ordered and mixed rows together. Among equally eligible assignments, it prefers a different ordered run from the last attempt before it compares age. A shape with no list counts how recently the child saw a question after how often the sheet has it. A book is never refused for lack of unseen questions.
- prints a question of the last attempt in its swapped form (7 × 5 for 5 × 7, 35 ÷ 5 for 35 ÷ 7) when the limits of its row allow it, the last attempt did not print that form, and the sheet does not print it yet. With a child id, the swapped form must also be at least as old as the selected form. A row in order keeps its table.
- changes the order of a side that would print exactly what the last attempt printed, in the same order: in the first group of questions of one row with equal difficulty that can change, the first goes to the end. The order from easy to hard stays, so a side whose questions all differ in difficulty keeps its one order.
- passes the seen phrasings to `bindSheet` (`StoryLimits.seen`, each `<question>/<phrasing>`), so `choosePhrasing` takes one that the child has not read while there is one. A word problem is one question whatever its numbers, so an unseen defined question comes first too.

**The attempt mark:** the footer of a repeated sheet says its attempt after the page, `Level 3 · Page 381 · #2`, in the footer rectangle, outside the spine zone, with no change to any answer or work area. The first attempt prints `Level 3 · Page 381` as before, so its PDF and images are the same bytes. `checkPage` wants exactly this text (`footerText`). A test builds Book 1 with the real Typst, invents marks, computes the position, builds Book 2 with every check, and rebuilds Book 1 from its saved input to the same PDF and page images.

## Steps

A question has a list of `Step` (`contract.ts`): `text`, the line that a parent reads, and `marks`, what the step puts on the paper. A `StepMark` is one number at one place: place 0 is the ones, place 1 the tens, and so on. The last step is the answer, with no marks. 247 × 3 has these steps:

| Text | Marks |
|---|---|
| 3 × 7 = 21, write 1, carry 2 | write 1 at 0, carry 2 at 1 |
| 3 × 4 = 12, plus 2 is 14, write 4, carry 1 | write 4 at 1, carry 1 at 2 |
| 3 × 2 = 6, plus 1 is 7 | write 7 at 2 |
| 741 | |

A subtraction has two more marks, both with `row: "top"`: "cross-out" strikes the number that a place shows now, and "borrow" writes the new one above it. 302 - 147 has these steps:

| Text | Marks |
|---|---|
| borrow 1 hundred, 3 hundreds become 2 hundreds | cross-out 3 at 2, borrow 2 at 2, borrow 10 at 1 |
| borrow 1 ten, 10 tens become 9 tens | cross-out 10 at 1, borrow 9 at 1, borrow 12 at 0 |
| 12 - 7 = 5, write 5 | write 5 at 0 |
| 9 - 4 = 5, write 5 | write 5 at 1 |
| 2 - 1 = 1 | write 1 at 2 |
| 155 | |

A division has four marks, each one digit at a place of the dividend and in a row: row 0 is the line of the quotient, and the rows of the work below the dividend count from 1. 614 ÷ 6 has these steps:

| Text | Marks |
|---|---|
| 6 × 1 = 6, 6 × 2 = 12 is too much, write 1 | quotient 1 at 2, product 6 at 2 in row 1 |
| 6 - 6 = 0, bring down 1, now 1 | rest 0 at 2 and bring-down 1 at 1, in row 2 |
| 1 is less than 6, write 0, bring down 4, now 14 | quotient 0 at 1, bring-down 4 at 0 in row 2 |
| 6 × 2 = 12, 6 × 3 = 18 is too much, write 2 | quotient 2 at 0, product 1 at 1 and 2 at 0, in row 3 |
| 14 - 12 = 2 | rest 2 at 0 in row 4 |
| 102 R2 | |

The estimate of each digit says the largest multiple that fits and that the next one is too much. When the first digit is too small and more than two digits are there, the first step is `4 is less than 6, use 43`, with no marks; two digits that are the whole dividend are used together with no word. All words are in `SAY` (`shapes/division.ts`).

The registration of a shape says how its answer is worked (`working`). A column stack must say `columns`, and a bracket must not.

With `places` (`placesProblem` in `testing/step-marks.ts`), the printed rows must be a whole number of 2 to 4 digits with no 0 in front, and a row for each of its places from the highest one, and the answer parts must be those places. One step says the value of each place in that order, with the digit of the printed number there: `4 thousands is 4000`, `0 tens is 0`, and the word of one for the digit 1 (`1 ten is 10`); the clause kind `place` reads it and checks the words and that the digit times the place is the value. The next step adds exactly these values, in that order, to the printed number (`4000 + 300 + 0 + 7 = 4307`), and the last one is the digits. No step draws anything. A place clause is refused in `columns`, `lines` and `division`.

With `lines`, each step before the answer is one true equation with a whole number, nothing is drawn, and the value of each part is the result of some line. With `fractions`, the same holds for chains of exact values with fractions, mixed numbers and brackets (see "Fractions").

With `division` (`testing/division-steps.ts`), the checker starts from the printed dividend and divisor, in a line or in a bracket, and works on the paper. It wants as many printed areas as the answer has parts. Each digit of the dividend is used one time from the left. Each step must be the one that comes next: a multiple of the printed divisor that fits while the next one is said and is too much, the subtraction of exactly the part that the paper shows, the next digit brought down with the right number, or a 0 where the divisor does not fit, never in front of the quotient. The marks of each step must be exactly its digits at their places and rows, no step is left out, repeated or too many, the digits of the quotient are the first part, and the last rest is the remainder, or 0 when there is one part. No mark and no clause of a division may stand in columns or lines, and no mark of columns in a division.

With `columns` (the harness checks each rule, `testing/steps-evaluator.ts` and `testing/step-marks.ts`):

- Every working step follows a closed clause grammar, in strict order, separated by `", "`: an equation (`3 × 4 = 12`) or, in a column whose lower number has no digit there, only the top digit (`3, plus 1 is 4`; a last column with nothing to add says `3, write 3`), an optional incoming carry addition (`plus 2 is 14`), a write clause (`write 4`; required before the last column, optional on the last column where it must write all digits of the column total), and an optional carry clause (`carry 1`; required before the last column when the total is 10 or more, forbidden on the last column). Unknown clauses, repeated clauses, out-of-order clauses, or wrong numbers fail.
- All "write" marks together are the digits of the answer: each place one time.
- A step that carries writes one digit and puts its "carry" mark one place above that digit. The next step writes that place and adds the same digit.
- The words say the same as the marks, and no mark and no word says a carry of 0.
- A step that borrows has exactly two clauses, `borrow 1 ten` and `4 tens become 3 tens`, with the right unit and singular or plural words ("1 ten becomes 0 tens").

A column face is also worked on its paper (`testing/step-marks.ts`); its printed rows must be two, with `+`, `-` or `×` before the lower number. The checker starts from the two printed rows and goes column by column from the ones. Each step must have exactly the operands that its column shows then, in the printed order and with the printed sign (`3 × 4` for the 4 of 247 × 3), or the only digit of a column that has one. It writes its own place, and no column is left out, repeated or too many. For a subtraction it applies each step in order and refuses one that does not follow from what the paper shows then:

- A borrow is for the column that is next, and only when that column has too little. It comes from the nearest place above that is not 0, crosses out the number that this place shows, writes one less, and shows ten more in the place just below. Over zeros the next borrow then hands the ten on, place by place.
- A column says exactly what the paper shows (`12 - 7`, or only the top number when nothing is below), and writes the digit that is left at its own place.
- A zero in front of the answer is not written: the step says `write nothing` and has no marks. A first digit that became 0 with nothing below it has no step. Any other column with no step is refused.

What the marks cannot say yet: two partial products. A later shape adds typed marks to `STEP_MARKS` (and its clause kind in the single list `CLAUSE_KINDS` in `testing/steps-evaluator.ts`, plus its check in `testing/step-marks.ts`) without changing the forms above or the shapes themselves.

## Limits and large spaces

Limits are ranges, sets in rising order and words with no default, so that one meaning has one form (`readLimitFields` in `shapes/shape.ts` reads them). The limits of `mul.column` are in `shapes/mul-column-count.ts`. A carry is a carry into the next written column: `carryIntoTens`, `carryIntoHundreds` and `carryIntoThousands` are ranges of the carry itself (0 is none), and `carries` counts the columns that get one. What the last column makes is written, not carried.

`add.column` and `sub.column` share `shapes/column-count.ts`. Their carries are the same, each 0 or 1; `borrows` and `borrowFromTens` to `borrowFromThousands` say the same of the places that give a ten. `carryChain` is a carry that a column makes only because it gets one. `acrossZero` and `acrossTwoZeros` are a borrow that one zero, or two, of the top number must get first. A zero in a place of a number (`aZeroInTens`, `bZeroInOnes`, ...) is after its first digit. Numbers start at 1, and the top number never has fewer digits than the lower one. Contradicting limits have the count 0. `readLimits` then names each limit that alone could be wider to have some, or, when no one change is enough, all limits that are narrower than they could be (`emptyProblem` in `shapes/shape.ts`, also for `mul.column`).

A shape whose space is too large to list must not list it for each question. `mul.column` has 79,920 questions: `shapes/mul-column-count.ts` counts them by place and finds the question at one place of the order, with no list and nothing kept between calls. A question takes about 0.1 ms or less, and the choice is the same as from the whole list. `count.skip` has 1,857,096: it counts lines (step, start, terms) and choices of blanks apart, because only the number of terms joins them. `add.column` (90,899,091) and `sub.column` (49,995,000) take 0.02 to 0.4 ms a question. They fill the columns from the ones up and keep, for each thing that the columns so far can change above, in how many ways it comes. Their registrations count from the first column down (`testing/column-facts.ts`), and read a difference as the sum that it undoes.

A small space (`shapes/small-space.ts`) is listed for each question, and the shape gives the list to the builder.

The three division shapes share `shapes/division.ts` (the method, its words, both forms and the `remainder` limit: "none", "any", "some" or a range, where a range that a word says is refused) and `shapes/division-rows.ts` (the second computation: it tries every quotient and remainder and wants exactly one pair). The `form` of a row is "line" or "bracket", never both. A divisor is never 0 or 1, and a dividend that is less than its divisor needs a `quotient` limit with 0. `div.fact` (99 questions) and `div.remainder` (432) are small spaces. `div.long` has 7,920 pairs of numbers and gives the builder no list: the facts of each pair are bits that are made one time. Each call makes a temporary list of the places of the matching pairs, counts it or picks from it, and keeps nothing. This takes less than 0.1 ms. In `div.long`, `start` says whether the first digit is enough, `leftOver` counts the digits of the quotient before the last one that leave something, and `zeroInside` and `zeroAtEnd` are zeros of the quotient.

`place.value` asks for the digit of each place of a number from 10 to 9999. Its limits are `digits` (2 to 4), `number`, `zeros` (how many digits are 0, up to 3) and `zeroInOnes`, `zeroInTens` and `zeroInHundreds`. The first digit is never 0, so `zeroInTens: "only"` allows 3 and 4 digits only, and `zeroInHundreds: "only"` 4 digits only. The facts of the 9,990 numbers are made one time; each call filters them and keeps nothing, and the choice is the place `pick` gives in the rising list. The shape gives the builder no list. `forms` gives the largest number of each count of digits, so that each count of rows is fitted. More digits are harder; then zeros inside the number (before its last digit that is not 0), more of them harder; then zeros only at the end; then no zero; then the larger number. The second computation reads the number and the labels and takes each digit by division (`Math.floor(n / 10^p) % 10`). A 0 still has its area, and its answer is "0": the instruction of a side must say so ("A zero is 0."), which is content of the bank that nothing checks. For marking: an empty area is not a 0 (see "Marking" above).

## Adding a shape

1. Add one shape file in `shapes/` with `version: 1`, and the shape in `shapes/index.ts` (`SHAPES`).
2. Add its registration in a file of its own, `testing/registrations/<shape>.ts`, and the file in the list of `testing/shape-registrations.ts`. It shares no code with the shape and speaks of printed rows only (`testing/shape-registration.ts` has the interface; `testing/example-shapes.ts` has a listed space and a space that is too large to list):
   - `limits`: one rule for each limit, as data (`rangeLimit`, `neverLimit`, `onlyLimit`). With many limits, `oftenWide` keeps most of the made limits wide, or almost no question is left: the suite asks for 60 limits that some question meets. The harness makes limits, wider limits and bad limits from the rules.
   - `read(rows)`: the answer, one feature for each limit, at least one width and every worked step with its marks (`step("2 × 4 = 8, write 8", "w8@0")`), computed from the printed rows in another way than the shape.
   - `space`: the list of every printed question, or the count and the ends for any limits. `listed` is a part of a large space whose questions are all inspected (2 and 3 digits of `mul.column`).
   - `cases` (the limits of each bank row must be one), `smallSpaces` with complete lists by hand, `witnesses` (for each limit a question inside and one that breaks only it), and the named lists.
   - `working`, and only for a shape that has them: `ordered` (which limits ask for a row in order, and what comes after a question), `swapped` (the printed swapped form) and `swapChangesAnswer`. The `identity` of a shape must tell the questions of one list apart.
   - Steps: the harness compares the whole list of steps and marks with the list of the reader, checks every clause of each step against the closed grammar (`testing/steps-evaluator.ts`), and checks the marks against the clauses and answer ("Steps" above).
3. Run `npm run workbook:v2:fingerprints` (with `-- --shape <id>` for one shape), then `npx vitest run src/lib/workbook-v2/shapes --sequence.shuffle`.

`worstCase` is one question that is the widest in every width and in digit places. If the widths pull apart (99 - 4 leaves as much as 100 - 5 in fewer places), register the digit places as the width.

The harness (`testing/shape-harness.ts`, with the step checks in `shape-steps.ts` and the fit checks in `shape-fit.ts`) takes 1,000 production seeds for each shape: `planBook` builds one book with both sides and all places of each template that fits any of the limits, and each generated question is compared with the reader, the rules, the second solver, the steps and the ranges. Limits come from fast-check with a fixed seed, so a failure comes back in the next run, and its message holds the call that repeats it. `testing/shape-harness.test.ts` holds a broken shape for each check. A new answer kind needs its name in `ANSWER_KINDS` (`contract.ts`) and its rule in `VALUE_FORMS`, and a new part its name in `PART_NAME` (both in `checks/answer-form.ts`); the rest compares whole answers.

**Fingerprints:** `testing/fingerprints/<shape id>.json` holds one file per shape, with one SHA-256 for each version of that shape: every question of a listed space, or every `listed` question and small space plus 1,000 seeded questions of a large one, with the registered limits, and the list, the forms, the rows in order and the swapped forms of a shape that has them. An answer in one area counts as its kind and value, as before answers had parts. In a large space, questions outside `listed` and `smallSpaces` have sampled coverage only. A change of the output needs a new `version`, then the command. Parallel branches that add shapes merge cleanly because `.gitattributes` sets `merge=union` on `shapes/index.ts` and `testing/shape-registrations.ts`, and each shape has its own registration file and fingerprint file. A stored entry never changes: `scripts/shape-fingerprint-base.mjs` compares the folder with the base of the branch, in the `scope` job of CI (the one job that always has the base) and in `npm run check:fast`.

## Tests

`npx vitest run src/lib/workbook-v2` takes about 10 seconds with 3 workers and needs no browser, network or database. The tests that draw pages use the real Typst. In CI they run in the `engine` job (`Workbook engine` in `.github/workflows/ci.yml`), which installs the pinned Typst, runs `npm run check:guard`, runs `npm run engine:typecheck`, runs the engine tests, and reports the test time against the 15 s budget. In CI those tests fail when Typst is absent; on a laptop without it they are skipped and print the reason.

## In a Vercel function

`openRenderer(vercelAssets(process.cwd()))` draws with the official pinned Typst program for linux x64, and `buildBook` runs all checks as on a laptop. Proved on a preview deployment on 2026-11-24 (UNI-138): the PDF and each page image were the same bytes as on a Mac. With a new renderer the two-page book took 0.75 to 1.02 s (three calls in one function instance), and the temp folder was empty after each call. The Node binding of Typst was faster (0.3 to 0.6 s) but gave other page images, always reads the fonts of the computer, and cannot be pinned by SHA-256 or stopped, so it is not used.

- **Program:** it must be a regular file with the pinned SHA-256. `npm run typst:stage` puts the verified program (53 MB) in `.workbook-v2/`, which Git ignores. `workbookV2TraceFiles()` lists the files that the bundle of the function must hold.
- **No permission to run:** the bundle can only be read. When the program in it may not run, each drawing copies the verified bytes into its private temp folder.
- **Connected:** these functions build v2 books: `/api/workbook-v2-publish` (see "Publishing"), `/api/workbook-v2-book-checks`, and, for the next book of a test family, `/api/admin/children/[id]/workbook-runs` and `/api/next-book-prepare` (see "The next book of a child"). `vercel.json` runs `npm run typst:stage && npm run build`, so a failed download fails the deployment. `next.config.ts` gives `workbookV2TraceFiles()` to these routes only (`WORKBOOK_V2_ROUTES`). The admin route also keeps its Chromium files for the v1 run.

## Publishing

The book job (UNI-141) puts a v2 book into today's workbook tables, so that the scan code, Maya and the parent answer view read it as they read a v1 book. It is outside the engine, in `src/lib/workbook-v2-publish/`, and only for families in `public.test_accounts`: the job and both database functions refuse any other family, before they write a row or a file.

| Module | What it does |
|---|---|
| `job.ts` | `publishV2Book(deps, request)`: the steps below, and the timing record |
| `input.ts` | checks the request (a request key, whole days of the same size with a short last day only in a book that ends its level, pages a multiple of 4 and at most 120), plans the book with every check that needs no drawing, and makes the allocation with the level item limit and the planned count |
| `contract-writer.ts` | the rows of a built book: a print contract for each page (scan marks in image pixels, 150 dpi), each question's box and regions, a copied question package, the item answers, the sheets, the time logs and the printed revision; `workbookProblem` checks them, with the item limit from the allocation (2,000 by default) |
| `package-copy.ts` | the copy of a question as a question package: the printed prompt and a box for each answer part with its exact value (its unit as the label). It has no operation and is not scored by code ("not-checked"), so every reader finds it and none marks from it |
| `memory-store.ts`, `supabase-store.ts` | the store of allocations and books, and the file store; `publish-store.test.ts` runs the same tests on both |
| `replay.ts` | rebuilds a book from its saved input and compares the bytes |
| `full-book.ts` | an invented Level 3 snapshot and the plan of a full-size book: 54 sheets, 112 pages, 9 days, 1,236 questions, with all seven answer layouts (one area, a quotient and a remainder, a row of blanks, the digits of places, a quantity, a fraction and an improper fraction). The scan conformance fixture adds rows for fractions, exact decimals and decimal place names. The publish route keeps its original 1,306-question snapshot so saved requests replay with identical inputs |

**The order of the job:**

1. Check the family and plan the book. For a compact input, verify the issued history first. Reserve its workbook number, QR tokens and input path with `allocate_v2_workbook` before any upload. Then save the canonical input at `<parent>/<workbook>/<input hash>.json`. A retry uses the same key for the same child, sheets, region, interest and snapshot. If an upload was interrupted, reconstruct the input from that reservation and check its hash and, for compact inputs, its byte digest. Storage checks the exact reserved path under the child lock. A losing first attempt has no folder to upload into. A replaced reservation keeps its workbook folder and deletion ownership. A book that has the input hash already is given back with no build.
2. `buildBook`.
3. Upload the PDF and each page image as `<parent>/<workbook>/<SHA-256>.pdf` or `.png`. A path that exists already holds the same bytes, so it counts as stored.
4. `publish_v2_workbook` writes the workbook, pages, questions, item answers, sheets and time logs in one transaction, or nothing. The same input hash again writes nothing and gives back the book. When the call fails or its answer is lost, the job reads the book by its input hash before one retry.

**Tables** (migration `20261127023500_workbook_v2_publish`): `workbooks` gets `generator` (`v1` or `v2`), the snapshot id and hash, `engine_version`, `renderer_version` (`typst@<version>`, the same on every computer), `font_hashes` (each font and `page.typ`), `input_hash` (unique), `input_path` and `pages_per_day`; a v2 book has all of them and a v1 book none, and they never change. `workbook_item_answers` holds one row for each printed question, the one authority for its answer: the parameters, the prompt, the answer kind, value, unit and parts, the worked steps, the shape and its version, and the hash of the item. `workbook_sheets` holds one row for each issued sheet and `workbook_time_logs` one for each day (`reading_state` starts `pending`). `workbook_v2_allocations` keeps the allocations; only admins read it. Item answers and issued sheets are immutable. The allocator can replace a stale reservation before publication. Parents read the rows of their own shipped books; the input file and the PDF stay with the team (`Workbook print files stay with the team`). Every new table cascades from the parent and the child and has the family and child write fences.

**The timing record** of each run: `httpStatus`, `status` (`published` or `existing`), the workbook id, its printed revision, the input hash and path, `counts` (pages, questions, item answers, sheets, time logs), `bytes` (`pdf + images + input = total`) and `timingMs` (`allocate + build + upload + publish + overhead = total`; each step is rounded down and the total up). A book that existed has counts of 0.

**The check route:** `POST /api/workbook-v2-publish` with `Authorization: Bearer <CRON_SECRET>` and `{"childId": ..., "requestKey": ..., "sheets": 60}` builds the full-size invented book in the function (`maxDuration` 60) and answers with the timing record: 201 published, 200 existing, 400 a bad body, 401, 403 a family that is not a test family, 404 in production unless `WORKBOOK_V2_TEST_PUBLISH=on`, 422 a book that cannot be made, 429 while the instance builds one.

### Time-based pace and physical volumes

For Workbook 2 and later, the job can take a child position, a level config, a minimum number of read days, and a time estimator. With enough verified readings, automatic pacing chooses the largest whole-sheet target that fits the publishing limits and keeps each scheduled day below 25 minutes. With fewer readings, it tries the stored paces from newest to oldest, then the level default. The first target with a valid schedule is used.

The caller can include the saved parent's pace choice. More or fewer moves the last usable stored pace by one sheet a day, with the level default used when there is no stored pace. More may exceed the time limit. With enough readings, fewer must still fit below the limit and keep can shorten the schedule. With fewer readings, keep uses the same fallback as automatic pacing. Odd targets use the whole sheets assigned by the planner. The time check includes both portions of a day that crosses the split.

Supply distinct `requestKey` and `secondRequestKey` values to allow two physical volumes. Each volume has its own allocation, item limit and publication transaction. Before the job saves or publishes the first volume, `allocate_v2_workbook_pair` (migration `20261203180819`) reserves both volumes in one transaction: both request keys, both sets of sheet attempts and two consecutive workbook numbers. If the database refuses either volume, it saves neither. Examples are a second key that has another book, an attempt that another reservation holds, a retired reservation and a family that is not a test family. The job then builds, uploads and publishes the first volume, and after it the second volume from its own reservation. A compact second volume sees stale history after the first is issued. The allocator then replaces its history and keeps its workbook ID, number, QR tokens, keys and pace identity. If the job stops between the two publications, another request cannot take the second key or its sheets. Retry with the same request and both keys. The job gives back the first book with no build and resumes the second with the saved pace. Each volume's timing record gives its own publication status. A first reservation from an older writer can have no second reservation. A retry then reserves the second volume alone. An older fixed-schedule writer can also omit the volume marker. A retry then checks the saved pace identity and exact sheets before it resumes the pair.

### Compact history rollout and rollback

The production route uses the existing `WORKBOOK_V2_TEST_PUBLISH` gate. The bridge release can read and resume both allocation formats. `WORKBOOK_V2_COMPACT_HISTORY=on` selects compact history for new reservations. With the switch unset, new reservations use the legacy format. A retry always uses the stored format. A stale compact reservation can refresh even when new compact reservations are disabled.

1. Keep the test publication gate closed and let any current calls finish. Keep the issued-history migration `20261202090000` and the later allocator changes in place. Apply the additive input ownership migration after them. It adds a Storage fence and does not replace either publication RPC.
2. Deploy the bridge with `WORKBOOK_V2_COMPACT_HISTORY` unset. Keep a release that can read `latestIssuedBook` as the rollback target. With the test publication gate open for an approved test, verify a pending legacy retry and a committed same-key retry. Check both before enabling compact writes.
3. Enable `WORKBOOK_V2_COMPACT_HISTORY=on` on the bridge only after the release owner approves. Use the same test publication gate.
4. To roll back dispatch, unset `WORKBOOK_V2_COMPACT_HISTORY` and deploy the bridge. Keep the existing database functions and files. Retry a compact request with its original key and request. A committed key returns its book. A pending key resumes the saved input or reconstructs it from its reservation. A release that reads only the first compact format cannot resume a new-format pending key. A stale retry can create this format even with compact dispatch off.

A legacy print contract has no item membership fingerprint. Page and sheet counts, topic labels, and the remaining answer rows cannot prove that a book supplies no eligible facts, story phrasings, or prior attempts. The history reader verifies the complete printed chain and the saved input for these books, including when the rows it can see appear irrelevant. If verification fails during a stale compact retry, the reservation stays pending and the job stops before a replacement or upload. Restore access to the original saved input and printed records, verify their hashes, and retry the same request key. If that evidence cannot be recovered, the request stays blocked. Changing the writer switch does not change this retry.

### Retire an unrecoverable reservation

First retry the original request with the same key. If the request failed on issued evidence, restore and verify that evidence before the retry. Retirement leaves the issued evidence checks in force.

Use retirement only when the reservation cannot be recovered and its writer has stopped. Find each attempt for the exact child and request key. For an HTTP attempt, record the matching server invocation ID and its terminal status. For a local job, record the matching process or job ID and its exit. Confirm with the caller that no retry is queued or running for that key.

A client timeout or the age of a reservation gives no evidence that the writer stopped. If the activity of any attempt is uncertain, leave the reservation alone.

The database operator reads the exact row and records the reason and evidence for retirement. Use the observed row ID and input hash in the operator call.

Run the operator call in a `READ COMMITTED` transaction.

```sql
select id, input_hash, workbook_id, workbook_number
from public.workbook_v2_allocations
where child_id = '<child ID>'::uuid and request_key = '<request key>';

select workbook_ops.retire_v2_workbook_allocation('<observed row ID>'::uuid, '<observed input hash>');
```

`retired` records retirement. `existing` reports that the same row was already retired. A refusal for a changed reservation or an issued workbook requires a review of the current state.

Retirement releases that row's claim on unissued sheet attempts. Other active reservations and issued attempts keep their claims. The original key, workbook ID and number stay reserved. Publication and new writes to that workbook folder stop. Existing files stay in the folder for family deletion. Use a new request key only when the child can be planned from verified evidence.

A writer with an older database snapshot can receive `40001`. Retry in a new transaction so the writer can read the current reservation state.

Storage writes without a visible reservation share a guard row selected by the workbook ID. A registration changes that row. Two workbook IDs that select the same row can cause a registration to wait or require a retry.

Child deletion removes the allocation. A private record keeps the retired folder blocked until family deletion removes that record.

Measured on 2026-11-26 from a laptop against the hosted project, for the full-size book (1,990 questions, PDF 0.92 MB, images 8.9 MB, input 29 KB): allocate 1.3 s, build 4.5 s, upload 3.2 s, publish 8.6 s, total 17.5 s. In the database `publish_v2_workbook` takes 1.1 to 1.4 s (the triggers of the tables are most of it), and the call through PostgREST with its 4.3 MB argument took 5.2 s the first time. A second run gave back the book in 3.6 s and wrote nothing. A function in `sfo1` is near the database; its time is not measured yet.

**Replay:** `npm run workbook:v2:replay -- --workbook <uuid>` (with `SUPABASE_URL` and `SUPABASE_SECRET_KEY`) reads the book's identity and fingerprints, downloads its input file, and compares the input hash, the engine version, the renderer version and each font and drawing file hash before it builds; a difference is named and nothing is built. Then it proves that the PDF and every page image are the same bytes. `--bundle <folder>` (with `input.json` and `expected.json`) and `--input-file` with the expected hashes work offline. The full-size book replayed on a laptop in 4.4 s, the same bytes.

## The next book of a child

`makeBook(deps, childId)` (UNI-260, `src/lib/workbook-v2-publish/make-book.ts`) plans the next v2 book of a child from what is stored and publishes it with `publishV2Book`. It is only for families in `public.test_accounts`, and only while `WORKBOOK_V2_NEXT_BOOK` is `test-only` (`docs/environment.md`). Off, it reads and writes nothing.

| Module | What it does |
|---|---|
| `make-book.ts` | `makeBook`, the request keys, the refusals, and `makeBookAnswer` (the admin answer) |
| `next-book-policy.ts` | the defaults that are open product decisions (see "Policy") |
| `next-book-claims.ts` | `runV2NextBooks`: the day-7 phase of the next-book cron |
| `make-book-server.ts` | the Supabase reads, the team notice, monitoring and the claim reader (`server-only`) |
| `workbook-start.ts` | `recordWorkbookStart`: the start a placement test writes for Workbook 1 (see "Where Workbook 1 starts") |

**Where Workbook 1 starts** (UNI-325, Assessment v2 spec UNI-305 part 7): `recordWorkbookStart(store, childId, result)` takes a finished placement result. Only the first placement of a test-family child with no workbook and no `child_bank_state` row writes: one row for the level of the start topic, whose `start_sheet_id` is the first sheet of that topic in the level's live snapshot (`workbookStart`, pure). The check and the insert are one step per child: the service-only RPC `record_workbook_start` (migration `20261205035842`) takes a transaction lock keyed by the child, checks the same rule as `startWrite` again and inserts the row, never an update. Two first placements of one child at different levels therefore cannot give it two open levels (`makeBook` would refuse `several-levels`): the second one writes nothing (`has-start`), and a retry at the same level gives `exists`. The rolled-back hosted probe `supabase/tests/record_workbook_start_hosted.sql` checks the grants, the lock and each outcome. A Clear writes nothing (no Workbook 1). A child with a v2 book or a start (an earlier test, or the legacy map of UNI-264) and a child on v1 books get no new start: a later test only makes a report. The start is an input; `position()` computes the queue from it (ADR 0007), so Workbook 1 holds that level's sheets from the start sheet on and no sheet of a gap topic. Nothing calls it yet: the attempt service of the new test (spec part 5) will, when a test finishes.

**What it reads:** the family (`store.family`), the child's books of every status, the child's `child_bank_state` rows, the level's snapshot, the issued sheets, accepted scans and sheet results of the child's v2 books (`BookStore`), `scan_marking_revisions`, and `children.interests`. The job reads the pace history and the family's postal region itself.

**The steps:**

1. Refuse quietly (no report) a child id that is not a UUID, an unknown child and a family that is not a test family. Nothing is read about the child.
2. The source book is the child's newest shipped workbook. The request key is `v2-next:<source workbook>`, and `v2-first:<child>` when no book is shipped. The second volume's key adds `:2`. The admin button and the day-7 trigger of the same book ask for the same keys. When the newest shipped book is the first volume of a split book whose second volume is not published yet, the source is that pair's own source (the newest shipped book before the first volume, whose first key holds that volume), so the pair is finished and no book is planned from the first volume alone; the day-7 trigger of the pair's source and of the shipped first volume both finish it. Any other day-7 trigger whose book is no longer the newest shipped book answers `superseded`.
3. Refuse quietly (`not-enrolled`) a child with no `child_bank_state` row and no reservation of these keys: the child is not in the v2 program, so the admin button starts the v1 run and the v1 next-book step keeps the child. Refuse (`newer-book`) when an unshipped book is newer than the source and is not a volume of these keys.
4. When the first key has a reservation, plan nothing again. When every reserved volume is published, give the books back (`existing`) with no build. Otherwise `resumeV2Book` publishes the saved reservations as they are: the sheets, days, queue reasons, pages a day, volume, region and scenario of each allocation, with the stored snapshot whose `content_hash` is the allocation's `snapshotHash` (`sha256(canonicalJson(snapshot))`), whatever level is open or live now. A split book gives back or publishes the first volume, then publishes the second from its own reservation. The second key is always read: a first reservation that an older writer saved with no volume marker is split when the second key holds a reservation of the same pace request, and its days are then checked as the first volume of that schedule. A missing reserved snapshot fails at the `snapshot` step, and a split book with no second reservation fails at the `publish` step. The answer is `published` when this call published any volume.
5. With no reservation, the level is the one `child_bank_state` row whose level test is not `passed`. No open row (`no-level`) or more than one (`several-levels`) is refused and reported. The snapshot is the newest snapshot of a `live` level.
6. Refuse (`results-behind`) while the sheet results are behind the marks. The recovery queue rebuilds them.
7. `childPosition` over the child's v2 books numbered up to the source book only.
8. Build the `PacedPublishRequest`: both keys, the snapshot, the position, the level config, the parent's saved request (`fewer`, `same` or `more` as `fewer`, `keep` or `more`) with the level's pace band, the first interest that the snapshot has stories for, the minimum read days and the estimator. `publishV2Book` then allocates both volumes in one transaction, saves the input at `<parent>/<workbook>/<input hash>.json` in the private `workbook-pages` bucket, builds with the three checks, uploads, and publishes with one database function. An existing file counts as stored, and a lost publish answer is read back before one retry.
9. When less than half of the last book was scanned, `position.teamNotices` is not empty. `note_v2_scan_coverage` writes it once as a `next-book-scan-coverage` entry in `workbook_audit` on the new book (migrations `20261203191841` and `20261203192152`, which refuses a family that is not in `test_accounts`). It takes 1 to 50 notices of 1 to 240 bytes each, so the entry stays under the 20,000-byte `detail` check; `fitNotices` cuts a longer notice and puts a count of the rest in place of notices after the 49th. A retry writes nothing more. The book's admin page shows the notice above the print steps, and the audit log lists it. A failed notice keeps the book and is reported. On a resume (step 4), the position is read again with the reserved snapshot and its notices, if any, are written; a position that cannot be read now gives `unchecked` and no report.

**Retry safety:** only the first try plans. Once the first key has a reservation, a retry after a lost answer or a stop at any step publishes that reservation (step 4) or gives back the book; new scans, a changed `pages_request`, changed interests, a newer snapshot or a passed level test between the tries cannot change or block it. It never publishes a second book.

**Callers:**

- Admin "Prepare next workbook" (`/api/admin/children/[id]/workbook-runs`): a test-family child gets the v2 book, built in this function. 201 published, 200 existing, 409 a refusal in plain words, 500 a stopped step. The page then opens the workbook. Other families, a `not-enrolled` test child, and every family while the switch is off, start the v1 run as before.
- Day-7 cron (`/api/next-book-prepare`): the v1 step runs first, with the route's 55-second deadline. It skips a test family's child that has a `child_bank_state` row, but only when the v2 server could be made (the switch is on and the database client and book job keys exist); an unseeded test child keeps the v1 step. Then the v2 phase reads each test family's newest day-7 scan trigger claim whose next book is not out and calls `makeBook` with that claim's book as the source. It reads the claims in pages of 1,000 by id, so old claims never stop it. It builds at most one book a run in the time the v1 step left, and starts no claim read and no book with less than 45 seconds left, so a v2 book never delays the v1 step of other families. A stopped v2 phase is reported (`phase`). The answer holds counts only.

**Policy** (`next-book-policy.ts`, each one replaceable through `deps.policy`): at least 3 verified read days before the child's own time is used (`DEFAULT_MINIMUM_READ_DAYS`); minutes a page as all minutes over all verified pages (`pooledMinutesPerPage`); the level config from `WORKBOOK_1_PACES` with the level's mastery line; the pace band from `PACE_RANGES`. A level with no confirmed pace is refused (`no-pace`). The fallback with too few read days is the job's: the stored paces from newest to oldest, then the level default.

**Monitoring:** a failure sends `workbook.v2_book_failed` with the step only (`family`, `books`, `level`, `snapshot`, `position`, `publish`, `notice`, `claims` for the day-7 claim read, or `phase` when the day-7 v2 phase stopped). No child, family, workbook or problem text is sent (`docs/product-monitoring.md`).

**Family deletion:** the input file, PDF and page images are in `<parent>/<workbook>/` of `workbook-pages`, which family deletion empties (`FAMILY_BUCKETS`). The allocations and the audit entry cascade from the parent and the child.

## Where the next parts connect

- The freeze of a level is `freezeBank`; the bank tables and the admin tool (B1, B8) call it. The questions, scenarios and region packs of a snapshot are the rows of `bank_questions`, `bank_scenarios` and `bank_region_packs`.
- A new book uses the approved story pack for the family's postal region when known. The job refuses a missing family pack before allocation. For test families with no known postal region, the job uses the snapshot default if the request gives no pack. A math-only book needs no pack. A retry uses its saved region. The builder uses the default scenario when none is set. UNI-243 stores the sheet results (`child_sheet_results`, `child_bank_state`).
- Marking reads the captures of a page (B6): the time log is the first. When UNI-254 adds the level-test booklet, use `readTimeLogCapture` for its start and end times.
- The next book of a test family (UNI-260) is "The next book of a child". Real families need a founder decision before the switch opens to them.
- More shapes: follow "Adding a shape" above. A new look of a question is a new `Face` and a template that takes it.

## Signed numbers

`int.signed` is a small space: two whole numbers of 1 to 20 with `+`, `-`, `×` or `÷` (`operation`, or `any`), a division exact. `size` bounds each number of a sum, a difference or a product, and the divisor and the quotient of a division. `negativeFirst`, `negativeSecond` and `negativeResult` are `never`, `allowed` or `only`. A number below 0 prints in brackets, `(-3) + 5`, so its sign never reads as the sign of the operation. Its second computation is the exact arithmetic of `shapes/fraction-read.ts`, and its registration uses `testing/fraction-facts.ts`; both read a minus sign in front of a number or a bracket. Its steps are worked `fractions`: taking away is adding the opposite (`4 - (-7) = 4 + 7`), a sum of opposite signs is a difference of sizes (`(-8) + 5 = -(8 - 5)`), and a product or quotient of opposite signs is the opposite of the product or quotient of sizes. It prints on the stand-in template `expressions-1x10` until part 2 of UNI-275 draws it with the notation drawer.

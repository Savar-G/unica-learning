# Workbook DESIGN.md

The look of every Unica workbook page. The renderer (#309, #310) builds pages from these tokens and templates, and the
generator (#311) only fills named slots: it never chooses a layout, font, size or colour. What goes into a workbook and
why is in [`CONTEXT.md`](CONTEXT.md).

**Source of truth:** Cedric's four sample workbooks (FigJam "Personalized Learning, Delivered", page **Workbook design**;
PDFs in [`samples/`](samples/)). **Mateo (`267:131`) is the style reference.** Every value below was read from those
Figma frames on 2026-10-30, not estimated from the PDFs. Where the samples disagree with each other, this file picks one
value and says so in section 9.

**Two engines.** Section 2 is the type table of the v2 pages (`src/lib/workbook-v2`). The rest of this file, except where
a line names v2, describes the U1 to U30 pages (`src/lib/workbook-template.ts`), which still take their fonts, sizes and
text colours from `src/lib/workbook-template-css.ts`. That file also makes chips, tick boxes and number badges larger at
U1 to U9.

## 1. Page

| Token | Value |
|---|---|
| Size | US Letter, 8.5 by 11 in. Design units are Figma px at 96 per inch: 816 by 1056 |
| Print | Colour, 612 by 792 pt PDF. No bleed: nothing runs to the edge. Saddle stitch: the book is padded with blank pages at the end to a multiple of 4 (D-191; at most 84 pages) |
| Margin | 64 px on all four sides |
| Column | 688 px wide, one column; blocks inside it split into 2 or 3 columns |
| Header + content | 856 px tall: the header (at least 112 from U10), gap 8, then the content area. Books stored with the older layout keep 866 (header 126, gap 20, content area 720) |
| Content area | 688 px wide, the rest of that height. **Every page fills to this same bottom edge; nothing overflows** (the fit check fails a page that does) |
| Footer | 688 by 48 px, top at y 939 (19 below the content area) |
| Scan marks | None on a v2 page with scan layout 3 (engine s29 and later): the scanner places a photo from the QR code and print the page already has. Frozen v2 layout 2 books, printed before s29, and every U1 to U30 page have an L-shaped corner mark, 18 by 18 px, 3 px stroke `#111111`, 22 px in from each corner (0.5 in from the binding edge on U1 to U30 pages) |
| Background | `#FFFFFF` |

## 2. Type

One type table serves every workbook page and every level (D-351, approved by Savar and Cedric on 2026-12-01 from the
six approved Level 3 frames). **No workbook text uses a font, weight, size or ink outside this table.** A level does not
scale it. A new level, topic or layout uses these roles; a new role comes only with founder approval.

**One source.** The table lives in one file: `src/lib/workbook-v2/design/tokens.json`. The v2 renderer, its drawing file
and its PDF and image checks read that file. The Typst source test checks that text style arguments come from roles.
The runtime checks verify the reported size, weight and tracking. `npm run check:guard` checks for direct style
literals and a stale table. `npm run design:type-table` writes the table below from the file. A change to the type table
needs founder approval. Make the change in the token file. The v2 cover (UNI-252) and the level-test booklet (UNI-254)
use the same tokens, and the welcome guide (UNI-227) uses them when it is built.

Sizes are in pt, with the Figma px of the frames (1 px = 0.75 pt). Line height is the distance from one line to the
next. Tracking is in Figma pixels. Text is set as typed.

<!-- type-table:start. Written by npm run design:type-table from src/lib/workbook-v2/design/tokens.json. Do not edit by hand. -->
| Role | Font | Weight | Size pt (px) | Line height pt | Tracking px | Ink |
|---|---|---|---|---|---|---|
| Unit code | Geist Mono | Bold 700 | 15 (20) | 22.5 (150%) | 0 | `#0C0C0E` |
| Page title | Geist | SemiBold 600 | 14.5 (19.33) | 21.75 (150%) | 0 | `#0C0C0E` |
| Time log | Geist Mono | Regular 400 | 9.5 (12.67) | 14.25 (150%) | 0 | `#27272A` |
| Instruction | Geist | Medium 500 | 12 (16) | 18 (150%) | 0 | `#0C0C0E` |
| Number label | Geist Mono | SemiBold 600 | 12 (16) | 18 (150%) | 0 | `#0C0C0E` |
| Column maths | Geist Mono | Regular 400 | 21 (28) | 31.5 (150%) | 6.67 | `#0C0C0E` |
| Horizontal fact | Geist Mono | Regular 400 | 16.5 (22) | 24.75 (150%) | -0.22 | `#0C0C0E` |
| Body large | Geist | Regular 400 | 13 (17.33) | 18.75 (144%) | 0 | `#0C0C0E` |
| Answer unit | Geist | Medium 500 | 13.5 (18) | 20.25 (150%) | 0 | `#0C0C0E` |
| Example maths | Geist Mono | Regular 400 | 18 (24) | 27 (150%) | 4 | `#0C0C0E` |
| Example result | Geist Mono | Bold 700 | 18 (24) | 27 (150%) | 4 | `#0C0C0E` |
| Example carry digit | Geist Mono | Bold 700 | 10.5 (14) | 15.75 (150%) | 0 | `#0C0C0E` |
| Example connector | Geist Mono | Regular 400 | 16 (21.33) | 24 (150%) | 0 | `#52525B` |
| Example label | Geist Mono | SemiBold 600 | 8 (10.67) | 12 (150%) | 0.43 | `#52525B` |
| Example caption | Geist | Regular 400 | 10.5 (14) | 15.75 (150%) | 0 | `#52525B` |
| Lead-in label | Geist | Bold 700 | 10.5 (14) | 15.75 (150%) | 0 | `#0C0C0E` |
| Small body | Geist | Regular 400 | 10.5 (14) | 15.75 (150%) | 0 | `#0C0C0E` |
| Footer page | Geist Mono | Regular 400 | 11 (14.67) | 16.5 (150%) | 0 | `#52525B` |
| Plan title | Geist | Bold 700 | 24 (32) | 36 (150%) | -0.8 | `#0C0C0E` |
| Small label | Geist Mono | Bold 700 | 10 (13.33) | 15 (150%) | 0.67 | `#0C0C0E` |
| Table cell | Geist | Regular 400 | 12 (16) | 18 (150%) | 0 | `#27272A` |
| Table number | Geist Mono | Regular 400 | 12 (16) | 18 (150%) | 0 | `#27272A` |
| Plan body | Geist | Regular 400 | 12 (16) | 18 (150%) | 0 | `#27272A` |
| Cover brand | Geist | Medium 500 | 18 (24) | 27 (150%) | -0.48 | `#0C0C0E` |
| Cover level | Geist | Light 300 | 90 (120) | 90 (100%) | -2.4 | `#0C0C0E` |
| Cover book number | Geist | Medium 500 | 18 (24) | 18 (100%) | -0.48 | `#0C0C0E` |
| Cover topic | Geist | Light 300 | 45 (60) | 46.5 (103%) | -2.4 | `#0C0C0E` |

| Ink | Print grey (0 is black, 255 is white) |
|---|---|
| `#0C0C0E` | 12 |
| `#27272A` | 39 |
| `#52525B` | 83 |
<!-- type-table:end -->

Where and when each role is used:

| Role | Where used | When used |
|---|---|---|
| Unit code | Page header, left ("3-4") | Every practice page |
| Page title | Page header, after the unit code, bottom aligned | Every practice page |
| Time log | Page header, right ("Time __:__ to __:__") | First page of each day only |
| Instruction | Under the header | Every practice page, one line |
| Number label | Question and step numbers; day labels ("Day 1") | Before every question; day header; plan table first column |
| Column maths | Practice stacks (digits and sign) | Every column question. Tracking applies to digits. The sign has zero tracking. |
| Horizontal fact | Fact rows ("6 × 3 =") | Fluency pages |
| Body large | Word problem text; cover child's box text and bullets | Word problems; cover |
| Answer unit | After the answer box ("muffins") | Word problems with a unit |
| Example maths | Worked-example stacks | Intro and new-method pages. Tracking applies to digits. The sign has zero tracking. |
| Example result | Answer row of a worked example | Intro and new-method pages |
| Example carry digit | Small carry above a worked-example stack | Regrouping examples |
| Example connector | "→" and "=" between two examples | Worked examples with two parts |
| Example label | "Step 1", "Step 2", "← carry" | Worked examples and first carry questions |
| Example caption | "(Addition)", the line under the instruction | Worked examples |
| Lead-in label | "Note:", "1. Ones:" | Start of a note or a worked step |
| Small body | Note text, worked-step text | Notes; worked examples |
| Footer page | "Page 11", inner bottom corner (the QR code takes the outer bottom corner) | Every interior page |
| Plan title | Top of the plan page | Plan page only |
| Small label | Chip and card labels; plan table header, "How each day works", "1. Time log"; cover label ("Made from ...") | Day pages; plan page; cover child's box |
| Table cell | Plan topic column | Plan page |
| Table number | Plan pages column ("1–4") | Plan page |
| Plan body | "How each day works" text | Plan page |
| Cover brand | "Unica Learning", top left | Front cover |
| Cover level | "Level 3" | Front cover |
| Cover book number | "Book 4", under the level | Front cover |
| Cover topic | "Multiplication and division" | Front cover, one or two lines |

Where a paragraph is one text box per line (the cover box, the plan "How each day works"), the distance from one line to
the next is the line height of its role.

**Allowed fonts and weights.** Geist Light 300 (cover level and cover topic only), Regular 400, Medium 500, SemiBold 600
and Bold 700; Geist Mono Regular 400, SemiBold 600 and Bold 700. Use Geist Mono in the roles that specify it.
Inline numbers in word problems use the same Geist Regular body role as the words. Thin, ExtraLight, ExtraBold,
Black, Geist Mono Light and Medium, italics and other font families are outside the table. Set short labels in
upper case where the component calls for it.

**Inks.** Text uses `#0C0C0E` (main), `#27272A` (secondary) or `#52525B` (muted), and no other colour; no text is orange.
All three print inside the book, as one grey each with black only (the grey of each is in the second table above).
Answer areas, their outlines, the QR code (and the scan marks of a layout 2 book), rules and every other line stay black on white.

**The v2 renderer** draws these roles today: unit code and page title (the two texts of the heading), instruction, number label, column maths (stack digits and signs, bracket numbers, the number of a
place-value question), horizontal fact (equations, sequences, the texts above a bracket, the numbers of a bar model),
example maths (the bracket sign and the stacks of a worked example), example result, example carry digit, example
connector, lead-in label ("Note:" and the start of a worked step), example caption (the caption of a worked example),
body large (word problems, graph prompts, and a token of a question row that has a
space, a word or more than 6 characters), answer unit (units and place-value labels), example label (the "Solution"
label of a worked example, its "Step 1" labels and the "← carry" label), small body (the graph note, the words of a
worked step and of a note), time log (time logs and graph numbers) and footer page.
Since engine 2.0.0-s30 it also draws the parts of FigJam section 09 (UNI-181): answer boxes with round corners of 3 pt,
the carry boxes of a worked example that carries (step 1 white with a dashed ink border, step 2 grey with "+4" and a
solid border), the carry places above the tens of the first row of stacks under such an example (dashed grey borders of
4.5 pt dashes and 2.25 pt gaps), a note with a worked pair (Intro-final), and the unit of a word problem always right of
its box (a wide unit moves the box left). A practice fact prints in one line with a space on each side of its sign and
before "=" ("6 × 12 ="); a longer fact has narrower spaces of one width, never under half a space. A note after row 1 of
a carry page moves row 3 below the bottom of the rows (700 pt): the row runs beside the QR code, and its slot and work
area are cut to stay off the QR code with its quiet zone and off the page number. A part of a question goes below
700 pt only where it does not stand over the QR code across the page. The words of a note take at most 2 lines of its
panel, and an instruction must fit on one line, except that some long-division review pages may use two (D-381); the engine
measures both.
Notation keeps the STIX Two Math font and takes the size and ink of its role. The token file names the role of each of
these texts (`elements`). Typst applies the tracking of each text
run. Practice stack digits use the glyph advance plus the role's digit tracking, measured from the ones position.
The renderer pins Geist Regular, Medium, SemiBold and Bold and Geist Mono Regular, SemiBold and Bold from the Geist
v1.9.2 release. Geist Light is for the cover (UNI-252).

## 3. Page types and colours

Use the number label role for day labels and the small label role for chip text. Both use main ink (`#0C0C0E`).
Apply the page type colour to chip fills and panels.

| Page type | Chip fill | Panels |
|---|---|---|
| Warm-up | `#E3F5EC` | Fix it box |
| Practice (incl. Practice 2) | `#E3F5EC` | Watch one `#E3F5EC` |
| New idea (and Unit B new step) | `#EAF0FF` | Worked example `#EAF0FF`; Try this first and Now you cards |
| Word problems, Math in the world | `#FFEDE5` | Info cards `#FFEDE5` |
| Remember these + Mixed set | Mixed set `#FFD23F`; Remember these `#FFF6D6` | Remember these panel `#FFF6D6` |
| Challenge | `#FFF0B8` with a 1.5 px `#2B2622` border | Challenge cards |
| Fix it (chip only) | `#FDECEC` | Fix it box `#FDECEC` |
| Spot the error (chip only) | `#EAF0FF` | Blue-outlined card |

Other colours:

| Use | Value |
|---|---|
| Ink | `#0C0C0E` |
| Secondary and muted text | `#27272A` and `#52525B`, only in the roles of section 2 |
| Hairline and card borders | `#D4D4DA` (1 px) |
| Work box border | `#CCCCD1` (1 px) |
| Table row rules | `#E0E0E5` (1 px) |
| Writing lines | `#9A9AA2` (1 px); lighter `#B8B8C0` |
| Choice strip | `#F4F4F5` |
| Brand blue (counters, outlines) | `#3366F0` |
| Brand orange (wordmark dot, cover card, counters) | `#FF6A3D` |
| Brand green (counters) | `#16A06A` |
| Brand yellow (highlight, Mixed set) | `#FFD23F` |
| Taken-away or unused counters | `#D4D4DA` |

## 4. Components

All radii in px. Strokes are inside the shape.

**Header** (688 wide, vertical, gap 8): on the first page of each day only, a Name and Date row (18 tall) with writing rules. Add 18 px of separation below this row. Then print the day label, page title and one-line instruction.

**Footer** (688 by 48, horizontal, gap 12; D-187): QR code 58 by 58 at the left; then a stack of two lines, gap 3: the
page ID (`UL·LEAH·W03·D01·P2`) and the book page number ("Page 4", in the footer page role of section 2); the wordmark at
the right edge.

**Chip** (height 28, radius 999, padding 6 by 10, gap 8): an optional 16 px icon and the label. Mateo icons: book for
New idea, target for Practice, lightning for Warm-up, shuffle for Mixed set, magnifier for Spot the error, light bulb for
Challenge, wrench for Fix it. The Challenge chip is 31 tall with its 1.5 px border. A side note may follow the chip
(gap 10).

**Answer box** (white, 1.2 px `#0C0C0E`, radius 6): height 40 (44 beside 17 px maths, 46 for large inline answers; 56 at
U1 to U3). A number or quantity with four or more written characters gets at least 30 image pixels per character
(about 19 CSS px), including commas, decimal points and signs. The separately printed unit is outside the box. If
the box and question cannot share a line, the box can wrap beneath it. A stacked sum can take a wider row.
Short answers keep the standard sizes. In a half-width card a long word answer's box gives way to what fits
beside the work space (Cedric, 2026-11-22). Every answer box is an item answer region with a stored position (#309).

**Tick box** (20 by 20, 26 by 26 at U1 to U9, radius 3, 2 px `#0C0C0E`, white) inside a **choice strip** (`#F4F4F5`, radius 8, height 42,
padding 8 by 14, gap 28 between choices; tighter strips 36 to 37 tall with gap 20). After the strip: "Tick one" with a
16 by 16 example box (radius 2, 1.5 px `#0C0C0E`) holding a tick. The instruction before the strip always names the
choices.

**Work box**: white space with no border. A label such as "Method 1: ..." prints at the top left; "Show your work" does not when the page's work line names the question. Inline height 64 (Mixed set); in cards it fills the card's free space.

**Writing lines** ("How do you know?", "First I ...", "Then I ..."): 1 px `#9A9AA2`, the first at least 36 px below its prompt and each
next one at least 34 px below the last (skeleton), full column
or card width.

**Item card** (Now finish two, On your own, word problems): white, 1 px `#D4D4DA`, radius 10, padding 16. A card holds one
item; two cards side by side are 336 wide with a 16 gap.

**Number badge** for numbered cards: a 24 px grey circle with the number in the number label role (section 2). **Step
badge** in a Mixed set: a 20 px `#0C0C0E` circle with a white number.

**Worked example panel**: `#EAF0FF`, radius 12, padding 18 by 22. Label "WORKED EXAMPLE · <what>"; either two white
inner cards ("METHOD 1 · ...", "METHOD 2 · ...", radius 12; the samples say "WAY 1", "WAY 2") side by side, or the worked figure at the left and "WHAT'S GOING ON"
text at the right (gap 26). Use the small label role for panel and card headings. Use the worked-example roles in
section 2 for the maths, including any result or carry digit, and the small body role for the explanation.

**Try this first card** and **Now you card**: white, 1.5 px `#3366F0`, radius 12, padding 16 20 18 20, gap 12 to 14.
Use the small label role for the labels.

**Read the example panel**: `#E3F5EC`, radius 12 (10 in Leah). Use the example result role for the worked answer.

**Remember panel** (Unit B reminder): `#EAF0FF`, radius 12 to 16. Use the small label role for the label.

**Remember these panel** (review recap): `#FFF6D6`, radius 16. Use the small label role for the label.

**Spot the error card**: white, 1.5 px `#3366F0`, radius 12, after a "SPOT THE ERROR" label. Holds the worked
answer, "Is it right?" with Yes and No, then "If not, fix it:" and an answer box (#479).

**Fix it box**: `#FDECEC`, radius 12, after a "FIX IT" chip; the questions sit in white inner cards (radius 12) or in
answer boxes with "WORK IT HERE" boxes below.

**Warm-up**: use ordinary fluency facts only, with even spacing. Do not add a separate mental-math box.

**Mixed set item**: use the standard's mastered step and its number range. Print the question and its answer region in the same grid as the review. Keep story text in code.

**Challenge card**: `#F4F2F0`, 1.5 px `#2B2622`, radius 12, padding 16; the question at the top left, any yes or no or
true or false choices at its right, then a white work box filling the rest with the answer box at its bottom right. A card has no
label inside it ("Show your work" is on the page's work line); a written reason's prompt ("How do you know?") is part of the
question text. A Show what you know card with work space puts its answer box at the bottom right the same way. On the 8-page day: 3 full-width cards a day (D-228; 688 wide, gap 16); on the
6-page day: the cards sit side by side. The samples' 2 by 2 grid of four is not used.

**Math in the world**: an info row of cards (`#FFEDE5`, radius 8, small label role: for example EDGING $4 per metre, SOIL,
BUDGET), a "PLAN: WHAT WILL YOU FIND, AND IN WHAT ORDER?" work box, lettered parts a to d with answer boxes, a large
work box, and a "Final answer:" writing line.

**Visual models** (drawn by code from item data, never images): number lines (2 px ink line, ticks, labels in the horizontal
fact role; hops as 2 px `#2453D4` arcs; start and end points as filled `#3366F0` dots); ten-frames (2 by 5
cells, 1.2 px ink, counters as filled circles); counters and dot groups (orange `#FF6A3D`, blue `#3366F0`, green
`#16A06A`, taken away `#D4D4DA`); base-ten blocks (rods and unit squares, white with 1 px ink outline, traded units
grey); arrays of squares (`#3366F0`); place-value charts (column headings in the small label role); circles
with labelled radius and diameter (2 px `#2453D4`); column arithmetic with crossed-out digits and trades in the example carry digit role.

## 5. Cover

Top row: the wordmark at the left (cover brand role, with its orange square); "Workbook <n> · 10 days" at the right (small label role;
the samples say "Sample workbook · 3 days").

The Unica mark: a 3 by 3 grid of 36 px squares with 1.2 px ink borders; filled cells top-left `#FFD23F`, top-right
`#3366F0`, centre `#FF6A3D`, bottom-left `#16A06A`.

"Made for <Name> · Level U<n> · <level title>" (body large role; the level title from the curriculum data, for example "Big numbers and multiplication facts"; at most 2 lines). The plain cover title uses two lines with the second line on the yellow highlight. The Made from card keeps its assessment or previous-workbook source label. Under it, a second card "From <name>'s plan" lists up to three topics of the plan. Do not print a parent task or a next-page notice. Keep the footer.

## 5a. Binding blanks

Show the level map in the browser account. Do not print a My levels page. Add blank pages at the end to reach a multiple of four.

## 6. How + Plan page

Header line "How it works · <Name>'s plan" (small label role) and "Workbook <n>" at the right.

**Plan table**: columns DAY, TOPIC, PAGES (with REQUIRED TIME when the book has day times) and DONE (small label role, under a 1 px ink rule); one row a day (54
tall, 1 px `#E0E0E5` rules; a 1 px ink rule under the column heads): "Day 1" (number label role), the Unit A topic over the Unit B topic (both table cell role),
the book page range (table number role), and a **done tick box** per day (20 px, as section 4;
from the skeleton, not in the samples). Day 5 and Day 10 rows name the Friday 5; Day 10 is "Show what you know". In a
test workbook the Day 7 row says the level test is done alone.

**How it works**: four chips with two lines each (plan body role): 5 DAYS A WEEK (green: "Do the days in order, 5 days a week. About <x> minutes a day.", with ", plus Extra if there's time" when the book has Extra),
SCAN (yellow: "Sign in at unicalearning.com/account, then choose Scan pages."), STUCK? (blue: "Ask for help using Maya, the AI Teaching Assistant."), FIX IT (red:
"Anything your child got wrong in the previous workbook comes back as new questions."; workbook 1 has its own line). This is the only page that mentions scanning or
the Teaching Assistant.

## 7. Day templates

Each page is the header, a stack of blocks in the content area (gap 12 to 20), and the footer. Slot limits are maximums
for 688 by 720; the fit check measures the real height.

### 7.1 The 8-page day (U4 to U18; the reference)

Level gates from the skeleton: the Warm-up runs from U8 and the Mixed set from U10 (below those levels, see 7.3);
the Try this first card from U19. On Days 5 and 10 the Friday 5 replaces the Mixed set on page 7.
The generator plans no unit B today (CONTEXT.md section 4.1), so page 6 is one more practice page of that day's step.

| Page | Title, subtitle | Blocks (slots) |
|---|---|---|
| 1 Warm-up | "Warm-up"; "A warm-up on things you learned before. Do every question." (no timing or counting words, Savar 2026-11-09) | WARM-UP chip, no side note; fact grid, 2 columns (gap 32), up to 12 facts (8 at U8 and U9); Fix it box (workbook 2 on, Days 1 to 5, up to 3 items) |
| 2 New idea | the skill's short title, or the unit title when skills mix (D-201); "Read how it works, then try it." or "Try it first. Then see how it works." (U19 on) | NEW IDEA chip (+ "Unit A · new step"); Try this first card (U19 on); worked example panel, two ways or figure + "What's going on"; Spot the error card or Now you card (2 to 4 items) |
| 3 Practice | the skill's short title, or the unit title when skills mix (D-201); "Read the example, then answer the questions." | PRACTICE chip + one-line rule; Watch one panel (1 worked item, labelled "READ THE EXAMPLE"); "GETTING STARTED" (2 items); "ON YOUR OWN" (3 to 8 items) |
| 4 Practice 2 | the skill's short title, or the unit title when skills mix (D-201); "Each row is a little harder than the one before." | PRACTICE chip; rows of items getting harder (column problems in a 2-column grid, labelled rows "GETTING STARTED", "A LITTLE HARDER", "HARDER AGAIN"); one Solve it two ways item (heading "Use 2 ways"; on the Number stories page at U4 to U9, D-226; METHOD 1 and METHOD 2 work boxes + Answer box); one Spot the error card |
| 5 Word problems | "Number stories to <n>" up to U12, "Word problems" from U13 (D-201); "Read it. Work it out in the box. Write the answer." | 3 stories, each: number, story (up to 3 lines), optional picture (dots, blocks), work box, ANSWER box with unit word; one "How do you know?" or "Did you need to ...? How do you know?" with 2 writing lines. Story number in the number label role; stories separated by full-width 1.5 px `#FF6A3D` rules; answer boxes 80 to 96 by 40 |
| 6 Unit B | the skill's short title, or the Unit B unit title when skills mix (D-201); "Answer the questions. Use the example if you need help." | NEW IDEA or REMEMBER chip + "Unit B · new step" or "From yesterday"; reminder panel (figure + "What's going on"); PRACTICE chip; up to 8 items, "HARDER: TWO MORE EACH" rows last |
| 7 Review + Mixed set | "Review" ("Review and Friday 5" with the Friday 5; "Remember these?" until 2026-11-09); "Things you learned before, so they stay fresh." | 8 review items in 2 columns (answer boxes at the right of each column); MIXED SET chip + "Tick the operation, then write the answer."; 2 Mixed set items |
| 8 Challenge | "Challenge"; "Test yourself." | CHALLENGE chip; 3 Challenge cards a day (D-228; the skeleton had 1 to 2), full width and stacked, each with a large work box; spare room goes to spaced review. The samples' four cards in a 2 by 2 grid were sample-only |

### 7.2 Other page counts

- **6-page day (U19 to U30, Ethan):** 1 Warm-up (fact grid, Fix it box); 2 New idea (Try
  this first first); 3 Practice (Watch one, Finish these, On your own, Solve it two ways, Spot the error), replaced by **Math in the
  world** on Days 4 and 9 (skeleton: it replaces one practice page; Ethan's Day 3 sample puts it on page 3); 4 Word
  problems; 5 Unit B (reminder + practice); 6 Remember these? (6 items) + Mixed set (2
  items) + 2 Challenge cards side by side.
- **4 to 6-page parent-led day (U1 to U3):** not in the samples yet. Skeleton rules: the parent reads every instruction
  aloud; instructions are a short line, up to 3 lines on a card (D-201: no read-aloud mark; the grown-up line already
  says to read each line aloud), with a pencil only where the child circles; the child answers by circling, matching, colouring, drawing a line
  or writing one numeral; 6 to 10 items a page; large boxes (at least 56 px). With no sample, the
  generator builds these levels from the skeleton's rules (CONTEXT.md, open question 3).
- **Friday 5 (Days 5 and 10):** replaces the Mixed set block on page 7: a FRIDAY 5 chip (Mixed set colours) with "5
  from earlier days.", then 5 numbered items, each with its answer box. No sample yet.
- **Show what you know (Day 10):** one of each of the workbook's steps, and the hardest ones again, framed as a
  celebration (Review colours). No sample yet.
- **Level test (Day 7 of a test workbook):** its own page type; every unit, no hints, at least one context question;
  "Do this on your own." under the title. No sample yet.

### 7.3 Early levels (U4 to U9, from Ava)

- Fewer items, in the same type roles (a level does not scale the type, D-351): warm-up facts in 2 columns, with no separate mental-math item.
- No "For the grown-up:" line: adult guidance prints only at U1 to U3 (#479).
- Pictures carry the stories: dot groups beside every word problem; ten-frames and number lines in practice.
- The skeleton starts the Warm-up at U8 and the Mixed set at U10 (the samples are for format only). Default until Savar
  reviews the generated books: below U8, page 1 is a **Remember these?** picture review (review share; Fix it box from
  workbook 2); below U10, page 7 is **Remember these?** plus one-step picture stories (no operation to tick).
- U4 to U6 are parent-supported: icon instructions, the parent reads on request.

## 8. Rules the renderer and generator keep

1. The generator fills slots with content data; the renderer owns every position, and every font, weight, size and ink
   comes from the type table (section 2).
2. Every answer item has a number, an answer region, and a stored box on the page image (D-187).
3. Every day page shows the header and the footer (QR, page ID, page number, wordmark); the cover, plan and blank pages
   show the footer. A layout 3 page prints no scan marks, and its contract writer refuses a page model with a `scan-mark`
   region. A frozen layout 2 book and every U1 to U30 page print the four scan marks.
4. Nothing overflows the content area; a page that does not fit is regenerated, never shrunk.
5. Clarity comes from instructions and structure, not bigger elements: every choice names its options; every box says
   what goes in it when it is not obvious.
6. No school grade, no scan or Teaching Assistant prompt on a day page, no answer key in the book.
7. Use one page type per page. Apply its colour to chip fills and panels. Use the inks in section 2 for text.
8. Every level uses this one design language. A new level, topic or page layout prints for a family only after the
   founder design audit (D-347).

## 9. Where the samples differ, and the value this file uses

| Thing | Samples | This file |
|---|---|---|
| Answer box radius | 4 and 6 | 6 |
| Challenge card | Mateo days 1 to 3: radius 12 / `#2B2622` 1.5 / `#F4F2F0`, radius 16 / ink 1.5 / `#F1F0EE`, radius 18 / ink 1.2 / `#F4F3F1` | radius 12, `#2B2622` 1.5, `#F4F2F0` (Mateo day 1) |
| Challenge chip border | `#2B2622` (Mateo, Leah, Ava), ink (Ethan) | `#2B2622` |
| Spot the error card | blue outline (Mateo, Leah, Ethan), orange `#FFF6F0` with `#C2410C` (Ava) | blue outline |
| Fix it box border | none (Mateo, Leah, Ethan), 1.5 px `#E5484D` (Ava) | none |
| Chip icons | Mateo and Leah have icons, Ava and Ethan mostly not | icons as in Mateo |
| Chip label case | upper-case text (Mateo) or text-case UPPER (Leah) | upper case |
| New idea chip fill | `#EAF0FF`; Ethan `#E6ECFC` | `#EAF0FF` |
| Watch one radius | 12 (Mateo, Ethan), 10 (Leah), 16 (Ava) | 12 |
| Story wording | "Mum" | "Mom" (CONTEXT.md section 8) |
| Footer | page ID only | page ID + page number (D-187) |
| Two-ways labels | "WAY 1", "WAY 2" | "METHOD 1", "METHOD 2" (skeleton) |
| Writing line spacing | 34 px apart | first line at least 36 px below the prompt (skeleton) |

## 10. Cedric's review notes on the Mateo sample (to fix in templates)

From the FigJam stickies beside the Mateo sample:

- Remove notes that say to call the Teaching Assistant or scan the page (done: rule 6).
- Numbers are not centred in the circles of the white spaces (centre digits in number badges and dots).
- Not enough space on the "How do you know?" line in one place (the first line at least 36 px below the prompt, 2 lines minimum).
- Boxes that look like they are meant to be filled in when they are not (only answer regions get ink borders; given
  values sit in plain text or tinted panels).
- "Tick one what?": every choice strip's instruction names the choices, and Mixed set items show both steps clearly.
- In a Remember these list, the big box for items 9 to 12 was unclear (each item keeps its own answer box beside it).
- Spacing issue around one diagram label.

## 9. Plain story language (D-201)

Page titles use the same plain language. A page with one skill uses that skill's short title. A page with several
skills from one unit uses the unit title. Story and review pages keep their title rules. Each skill title has at most
4 words, uses sentence case, and differs from the other skill titles in its unit. Code rejects missing titles and
banned phrases. The print check uses the real font and title size and rejects a title that cannot print on one line.

Every story question at every level uses plain language. This includes picture cards on practice and review pages,
word problems, picture stories and the Mixed set. Bare number sentences and pure equation cards stay as equations.
Simplify everyday words and keep the math.

1. A person with a first name and real things: "Gus has 2 plums.", never bare counts such as "2 plums" or "9 dots".
2. One action per sentence: "He finds 5 more."
3. The question names the counted thing again and says "now" or asks plainly: "How many plums does Gus have now?".
   Never "in all", "altogether", "total" or "left over".
4. Things only do what they really can: "9 frogs. 7 hop away." is fine; "9 dots. 7 hop off." is wrong.
5. The math words the curriculum teaches stay ("ten-frame", "take away"); only everyday words are simplified.

At U1 to U9 code writes every story (`src/lib/workbook-wording.ts`). From U10 the AI writes them under these rules, and
code refuses a quantity question on any page with a banned phrase, with no person, or whose question does not name
the counted thing again when code knows the noun. The question is written again, never printed. The picture uses the
same counts and colours as the text. The real fit check refuses any card with more than 3 lines at every level.



## Workbook feedback #479

Issue #479 updates the workbook print contract. Name and Date print only on each day's first page. Keep at least 18 px of extra separation before the day label. Use the same question and answer grid across rows. Story-card answer areas align at the bottom of each row.

Answer boxes are at least 56 px high at U1 to U9 and 48 px from U10. Calculation space is white and sits under the question. Use 32 px for a short calculation with round numbers, 64 px for other multi-digit calculations, and 96 px for multi-step calculations. A digit recall needs no calculation space, and neither does a question that is only its calculation ("834 − 121 = ?") with no carrying or borrowing: the child would copy it again, so it is not on the "Show your work" line. One that carries or borrows keeps its space, and so does one whose decimals have different numbers of places ("12 + 0.5 = ?"): lining up the decimal point is the skill. Two-method regions include space for their method labels. Larger story and Challenge areas grow into the available room. Calculation pages can use six questions when their work areas require the room. A calculation Practice 2 page with both an error question and a two-method question can use four ordinary questions, for six tasks in total. Other practice pages keep at least eight. A calculation New idea page can keep two practice questions beside its worked example. A calculation practice page can use a short reminder to make room for work. Complete every two-column row. A comparison ("Write < or >: 278 ? 578") prints its answer box between the two numbers ("278 [ ] 578"). An answer box that does not fit beside its question (a long word answer) takes its own row at the right. Friday 5 keeps five questions and uses a full-width final row. Add questions while they fit, up to about 33 minutes a day. Every day must stay below 35 minutes. Challenge keeps three cards. Strict overflow checks stay in force.

Every day page has a short, plain instruction. A page with calculation space prints, on its own line under the instruction, in the lead-in label role on the yellow `#FFD23F` highlight, "Show your work under questions 7 and 8." with the real question numbers (Savar, 2026-11-09); the instruction does not say it too, and those work spaces print no label. Keep its circle instruction. A review section is labelled "Review", at most once a page and never under a title that says Review; a reminder box under the "Remember" chip has no "Remember" label of its own. Adult guidance is only for Kindergarten. Use "Read how it works, then try it." for a new idea and "Test yourself." under "Challenge". The error card shows "SPOT THE ERROR", the worked answer, "Is it right?", Yes and No, then "If not, fix it:" and an answer box. Do not print a person's work label.

The cover has a plain title and up to three topics of the plan. It has no parent task or next-page notice. The help page names Maya and browser scanning. Do not print a My levels page. Savar must approve the new U4 sample before merge.

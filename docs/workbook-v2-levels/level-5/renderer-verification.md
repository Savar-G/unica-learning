# Level 5 Book 1 renderer verification

## Reproducing the checks

- Use the Level 5 placement and compact-layout preflight bank, draft format 1. Its file SHA-256 is `949a514682368c0c0e925c992d4be381b1b8d81cb30adb38410f2eb9380e8896`. Compare the same bytes on main at `5728b15f6` and the renderer stack at `e80849fb6`.
- For admission, pass the parsed draft to `checkDraft(draft)` and `validateSnapshot(contentOf(draft))`. For the bank draw, pass `contentOf(draft)` to `checkBank(source, renderer, { seeds: 1, requireFullPage: true })`. For the flagged sides, check `pageCoverageProblems` before and after `fitDrawnWorkbookPages` on the same planned pages. Use the checkout's pinned Typst 0.15.1 and fonts.
- Use the offline sealed Level 5 Book 1 print runbook's reference bundle as a unit: the captured workbook row, its saved input, its sealed interior and print PDFs, and the matching interior page models. The files and their identifying fingerprints are private.
- For the sealed reprint, use `workbookCover(deps, row.id, true)` with local row and file readers for the saved input and interior, then `cmp` the resulting PDF with the sealed print. For saved-source replay, use `readSavedInput`, then `buildBook({ snapshot: saved.snapshot, book: saved.book }, renderer, checksOf(saved), undefined, STORED_BOOK)`. To compare regions, use `fitDrawnWorkbookPages(renderer, planStoredBook(saved).pages)` after checking the plan succeeded.
- Rasterize each interior with Poppler 26.11.0 using `pdftoppm -r 144 -png`. Compare the SHA-256 of each corresponding PNG. Extract text with `pdftotext -layout INPUT.pdf -` and compare each form-feed-delimited page.

## Admission

The same 200-sheet bank candidate fails draft and release-content admission on main at `5728b15f6`. Each admission route reports these 31 findings.

| Findings | Cause on main | Correction in the renderer stack |
| ---: | --- | --- |
| 5 | Missing mixed-division templates. One side needs the 4+4 layout, three need 6+4, and one needs 10+2. | #1704 registers and checks the three layouts. |
| 1 | The 4+4 back has an 88-character instruction against the 80-character limit. | #1704 measures two lines for that balanced back. |
| 22 | Missing `book-guided-fractions`. | #1705 registers the authored fraction slots. |
| 1 | Missing `example-book-guided-fractions`. | #1705 registers the compact worked variant. |
| 1 | The authored example on the same worked side has no Solution panel. | #1705 provides the panel through that variant. |
| 1 | The eight-row paired rewrite front needs a three-digit numerator and main admits two digits. | #1706 admits a third digit on that front and checks the separate regions. |

The stack admits the draft and release content with zero findings and zero warnings. It exercised 926 question rows and 2,184 page draws with one generated seed per sheet and the widest forms. All four supplemental faces bound and drew with synthetic records. The general publisher also issued Book 1 in memory from starts 5-1, 5-3, 5-8 and 5-13. Each repeated request returned the existing book. All 368 interior page contracts and 2,463 expected answer parts passed their checks.

## Strict page coverage

D-359 and D-382 place the shared answer column at the widest finished fraction equation. The strict page check measures outer-quarter occupancy as a proxy for wasted working space. It cannot distinguish a short stacked equation with an adjacent writing box from a missing column of exercises. D-384 records the compact template exception for the right quarter. The left quarter, upper and lower question bands, and the printed answer and reach checks still apply. The general six-row guided template keeps both horizontal thresholds.

The previous run reported 23 compact fraction sides and one mixed division back. The mixed back missed the lower band by 11.34 pt in its unpainted plan and filled it after fitting. The bank checker now rechecks flagged balanced pages after the same measured fit used for print. The new strict draw finished with zero coverage, print or fit findings across 2,184 page draws.

## Sealed print and source replay

The admin path reproduced the sealed 100-page print byte for byte. The 44 original raster differences below compare the sealed interior with the earlier source replay. That replay matched 52 of 96 rasters and 70 text pages. The audit assigns 42 original differences to deliberate print changes and two to raster rounding confined to the Solution equation. No original raster difference came from the separate shared-column bug described below.

### A. General-path bug fixed

The old compact guided template put the final box at the shared column while leaving shorter equations at their original position. A synthetic mixed-width sheet reproduced a 23.8 pt gap in the model where the optical target was 3.18 pt. The new layout moves the line ending in the result as a unit, applying the standard optical equals adjustment. For a folded row, the first line stays in place. Numerator blanks and denominators travel with their equation. The finished result boxes retain their positions and all writing boxes retain their sizes.

The repair applies to 394 rows on 53 pages of the saved-question replay, including 11 of the original 44 (25, 31, 41, 49, 59, 65, 68, 70, 77, 81 and 82). The original gap reached 123.8 pt in the model. All 394 now use the 3.18 pt model gap, which gives the 4 pt visible gap after the equals glyph's side bearing and the answer outline. The replay checked all 96 QR values and capture fields and the full printed question, instruction, title and Solution content. The final replay matches 10 rasters and 24 layout-aware text pages exactly. The 42 additional raster differences are all from this fix.

### B. Deliberate print changes for Thursday review

- Compact facts, mixed division facts and LCM use D-368 optical equals clearance and tracked mono widths. Their answer and reach changes are at most 3.825 pt.
- The eight paired-division pages keep the quotient and remainder box sizes. Five pages increase the work areas from 90 × 54 pt to 216 pt wide, with at least 54 pt height. Three already had the wider area and now use the measured row starts. The day opener on page 9 also uses the standard instruction position. These changes follow D-361 and the three-pair layout in D-362.
- Six day openers use the D-360 measured word breaks. Their title type, title wording, time capture and unit code are preserved.
- Compact numerators remain above their printed denominators under D-357 and D-368. The eight-row paired front also uses the D-383 fitted denominator frame. The scan regions remain separate.

### C. Solution raster rounding

The two worked fraction samples isolate the changes to their Solution equations. Their panel rectangles, equation and explanation tokens, answer and reach geometry, and layout-aware PDF text agree. The tracked mono advance differs by 0.165 pt per additional glyph. The 144 dpi grayscale raster changed in 1,083 pixels on page 25 and 2,063 pixels on page 65, all within the Solution panel. Each changed dark pixel was within one pixel on page 25 or two pixels on page 65 of an equally dark pixel in the other raster. The check used a threshold of 127 out of 255 and compared both directions.

### Original 44 page differences

The displacements are from the original comparison and give the maximum rectangle delta across x, y, width and height in points. An A repair can also affect one of these pages as recorded above.

| Page | Template | Model regions that differ | Largest answer / reach difference (pt) | Extracted text | Disposition |
| ---: | --- | --- | --- | --- | --- |
| 1 | `example-book-facts-2x8` | Example, label, question, answer, reach | 3.66 / 3.66 | Same | B. Measured compact arithmetic |
| 2 | `book-facts-2x8` | Label, question, answer, reach | 0.66 / 0.66 | Whitespace | B. Measured compact arithmetic |
| 3 | `book-facts-2x8` | Label, question, answer, reach | 3.825 / 3.825 | Same | B. Measured compact arithmetic |
| 4 | `book-facts-2x8` | Label, question, answer, reach | 0.825 / 0.825 | Whitespace | B. Measured compact arithmetic |
| 5 | `book-facts-2x8` | Label, question, answer, reach | 3.66 / 3.66 | Whitespace | B. Measured compact arithmetic |
| 6 | `book-facts-2x8` | Label, question, answer, reach | 0.66 / 0.66 | Same | B. Measured compact arithmetic |
| 7 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace | B. Division working area |
| 9 | `division-review-2x3` | Instruction, label, question, work, answer, reach | 20.4 / 23 | Whitespace | B. Division working area |
| 10 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace | B. Division working area |
| 11 | `division-review-2x3` | Label, question, work, answer, reach | 10.94 / 10.94 | Whitespace | B. Division working area |
| 12 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace | B. Division working area |
| 13 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace | B. Division working area |
| 14 | `division-review-2x3` | Label, question, work, answer, reach | 10.94 / 10.94 | Whitespace | B. Division working area |
| 15 | `book-mixed-division-6-4` | Label, question, answer, reach | 0.66 / 0.66 | Same | B. Measured compact arithmetic |
| 16 | `book-mixed-division-10-2` | Label, question, answer, reach | 0.825 / 0.825 | Whitespace | B. Measured compact arithmetic |
| 17 | `division-review-2x3` | Label, question, work, answer, reach | 10.94 / 10.94 | Whitespace | B. Division working area |
| 18 | `book-facts-2x8` | Label, question, answer, reach | 0.825 / 0.825 | Whitespace | B. Measured compact arithmetic |
| 19 | `book-facts-2x8` | Label, question, answer, reach | 3.825 / 3.825 | Whitespace | B. Measured compact arithmetic |
| 20 | `book-mixed-division-6-4` | Label, question, answer, reach | 0.66 / 0.66 | Same | B. Measured compact arithmetic |
| 21 | `book-mixed-division-6-4` | Label, question, answer, reach | 0.66 / 0.66 | Whitespace | B. Measured compact arithmetic |
| 25 | `example-book-fractions-1x8` | Example | 0 / 0 | Same | C. Solution raster rounding |
| 31 | `book-guided-fractions` | Heading | 0 / 0 | Token order | B. Measured title break |
| 41 | `book-guided-fractions` | Heading | 0 / 0 | Token order | B. Measured title break |
| 49 | `book-guided-fractions` | Heading | 0 / 0 | Token order | B. Measured title break |
| 59 | `book-guided-fractions` | Heading | 0 / 0 | Token order | B. Measured title break |
| 65 | `example-book-guided-fractions` | Example | 0 / 0 | Same | C. Solution raster rounding |
| 67 | `fraction-rewrite-singles-2x6` | Heading, label, question, answer, reach | 0.119 / 0.119 | Token order | B. Measured title break |
| 68 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same | B. Stacked rewrite spacing |
| 70 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same | B. Stacked rewrite spacing |
| 77 | `book-guided-fractions` | Heading | 0 / 0 | Token order | B. Measured title break |
| 81 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same | B. Stacked rewrite spacing |
| 82 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same | B. Stacked rewrite spacing |
| 85 | `example-book-lcm-1x8` | Example, label, question, answer, reach | 1.815 / 1.815 | Whitespace | B. Measured compact arithmetic |
| 86 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same | B. Measured compact arithmetic |
| 87 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same | B. Measured compact arithmetic |
| 88 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same | B. Measured compact arithmetic |
| 89 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace | B. Measured compact arithmetic |
| 90 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same | B. Measured compact arithmetic |
| 91 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace | B. Measured compact arithmetic |
| 92 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Same | B. Measured compact arithmetic |
| 93 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace | B. Measured compact arithmetic |
| 94 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace | B. Measured compact arithmetic |
| 95 | `book-rewrite-pairs-1x8` | Label, question, answer, reach | 0.089 / 0.089 | Same | B. Stacked rewrite spacing |
| 96 | `book-lcm-rewrite-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same | B. Measured compact arithmetic |

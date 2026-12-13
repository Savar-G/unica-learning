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

The strict bank draw reported the 24 sides below and zero other print or fit findings. The bank checker tests coverage on the planned page before measured fitting. The mixed-division back passes a separate coverage check after fitting. Its working area reaches the lower quarter after the rows spread. The compact fraction sides still miss the right-quarter boundary after fitting: their equations and shared answer column end before that boundary. Numbers in the table give the shortfall in points.

| Topic | Sheet | Side | Reason |
| --- | ---: | --- | --- |
| 5-1 | 4 | Back | Bottom quarter short by 11.34 pt before fitting. Passes after fitting. |
| 5-2 | 6 | Front | Right quarter short by 114.10 pt before and after fitting. |
| 5-2 | 6 | Back | Right quarter short by 114.10 pt before and after fitting. |
| 5-2 | 7 | Front | Right quarter short by 90.30 pt before and after fitting. |
| 5-2 | 7 | Back | Right quarter short by 90.30 pt before and after fitting. |
| 5-3 | 5 | Front | Right quarter short by 114.10 pt before and after fitting. |
| 5-3 | 5 | Back | Right quarter short by 114.10 pt before and after fitting. |
| 5-3 | 6 | Front | Right quarter short by 100.20 pt before and after fitting. |
| 5-3 | 6 | Back | Right quarter short by 100.20 pt before and after fitting. |
| 5-4 | 1 | Front | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 1 | Back | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 2 | Back | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 3 | Front | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 3 | Back | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 4 | Front | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 4 | Back | Right quarter short by 8.20 pt before and after fitting. |
| 5-4 | 5 | Front | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 5 | Back | Right quarter short by 8.20 pt before and after fitting. |
| 5-4 | 6 | Front | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 6 | Back | Right quarter short by 137.90 pt before and after fitting. |
| 5-4 | 7 | Front | Right quarter short by 137.90 pt before and after fitting. |
| 5-4 | 7 | Back | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 9 | Front | Right quarter short by 18.10 pt before and after fitting. |
| 5-4 | 9 | Back | Right quarter short by 18.10 pt before and after fitting. |

## Sealed print and source replay

The admin print pipeline reproduced the 100-page sealed print byte for byte. The separate regeneration from saved questions passed the current build checks for all 96 interior pages. At 144 dpi, 52 page rasters matched. Layout-aware extracted text matched on 70 pages, differed only in whitespace on 20, and came out in a different order on six with the same token inventory. The 96 QR link values matched.

The table gives every raster difference by physical interior page. Rectangle differences report the maximum absolute change across x, y, width and height in points. The comparison uses the captured models for the sealed interior and for the replay. It includes geometry and PDF text comparison results.

| Page | Template | Model regions that differ | Largest answer / reach difference (pt) | Extracted text |
| ---: | --- | --- | --- | --- |
| 1 | `example-book-facts-2x8` | Example, label, question, answer, reach | 3.66 / 3.66 | Same |
| 2 | `book-facts-2x8` | Label, question, answer, reach | 0.66 / 0.66 | Whitespace |
| 3 | `book-facts-2x8` | Label, question, answer, reach | 3.825 / 3.825 | Same |
| 4 | `book-facts-2x8` | Label, question, answer, reach | 0.825 / 0.825 | Whitespace |
| 5 | `book-facts-2x8` | Label, question, answer, reach | 3.66 / 3.66 | Whitespace |
| 6 | `book-facts-2x8` | Label, question, answer, reach | 0.66 / 0.66 | Same |
| 7 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace |
| 9 | `division-review-2x3` | Instruction, label, question, work, answer, reach | 20.4 / 23 | Whitespace |
| 10 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace |
| 11 | `division-review-2x3` | Label, question, work, answer, reach | 10.94 / 10.94 | Whitespace |
| 12 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace |
| 13 | `division-review-2x3` | Label, question, work, answer, reach | 16.936 / 19.536 | Whitespace |
| 14 | `division-review-2x3` | Label, question, work, answer, reach | 10.94 / 10.94 | Whitespace |
| 15 | `book-mixed-division-6-4` | Label, question, answer, reach | 0.66 / 0.66 | Same |
| 16 | `book-mixed-division-10-2` | Label, question, answer, reach | 0.825 / 0.825 | Whitespace |
| 17 | `division-review-2x3` | Label, question, work, answer, reach | 10.94 / 10.94 | Whitespace |
| 18 | `book-facts-2x8` | Label, question, answer, reach | 0.825 / 0.825 | Whitespace |
| 19 | `book-facts-2x8` | Label, question, answer, reach | 3.825 / 3.825 | Whitespace |
| 20 | `book-mixed-division-6-4` | Label, question, answer, reach | 0.66 / 0.66 | Same |
| 21 | `book-mixed-division-6-4` | Label, question, answer, reach | 0.66 / 0.66 | Whitespace |
| 25 | `example-book-fractions-1x8` | Example | 0 / 0 | Same |
| 31 | `book-guided-fractions` | Heading | 0 / 0 | Token order |
| 41 | `book-guided-fractions` | Heading | 0 / 0 | Token order |
| 49 | `book-guided-fractions` | Heading | 0 / 0 | Token order |
| 59 | `book-guided-fractions` | Heading | 0 / 0 | Token order |
| 65 | `example-book-guided-fractions` | Example | 0 / 0 | Same |
| 67 | `fraction-rewrite-singles-2x6` | Heading, label, question, answer, reach | 0.119 / 0.119 | Token order |
| 68 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same |
| 70 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same |
| 77 | `book-guided-fractions` | Heading | 0 / 0 | Token order |
| 81 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same |
| 82 | `book-guided-fractions` | Label, question, answer, reach | 0.089 / 0.089 | Same |
| 85 | `example-book-lcm-1x8` | Example, label, question, answer, reach | 1.815 / 1.815 | Whitespace |
| 86 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same |
| 87 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same |
| 88 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same |
| 89 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace |
| 90 | `book-lcm-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same |
| 91 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace |
| 92 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Same |
| 93 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace |
| 94 | `book-lcm-1x8` | Label, question, answer, reach | 1.815 / 1.815 | Whitespace |
| 95 | `book-rewrite-pairs-1x8` | Label, question, answer, reach | 0.089 / 0.089 | Same |
| 96 | `book-lcm-rewrite-1x8` | Label, question, answer, reach | 1.65 / 1.65 | Same |

The compact facts, mixed reviews and LCM rows use the current measured mono advances and equals clearance. The earlier print used fixed cell widths for those rows. The paired-division pages also differ in workspace and marking reach. Three supplemental division faces use earlier vertical positions, and one day opener sets its instruction lower in the sealed print. The day-title differences come from the current measured wrap. Solution panel equation placement accounts for the example-only differences. The rewrite rows use the current label and equals measurements, and the eight-row front uses a shorter denominator frame. All eight compact story rasters match.

The remaining release checks are strict coverage on the 23 compact fraction sides, exact regeneration of the 44 differing rasters, and a repeat of admission and draw on landed main.

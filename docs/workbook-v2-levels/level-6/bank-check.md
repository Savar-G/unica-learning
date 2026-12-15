# Level 6 bank check

The private authoring draft covers 20 topics and 200 two-sided sheets. It has 21 fixed Solution examples and original same-topic word problems. Topic 17 can use the current whole-number story engine. The other 190 sheets wait for additional question shapes and layouts.

## Read-only admission recheck, 2026-12-13

Rechecked engine main at `5728b15f6` with both the original 200-sheet draft and a prior mapping to current shape names. The original draft still admits the ten Topic 6-17 sheets and refuses 190. The mapped draft admits 21 sheets individually and refuses 179. Both full drafts are refused. Individual admission checks the sheet and its available item pools, before drawing.

| Draft | Findings |
| --- | --- |
| Original | 706 unregistered row shapes and 380 missing side templates |
| With existing shape mappings | 341 unregistered row shapes, 355 missing side templates, and four difficulty-order findings |

| Missing template | Sides after mapping | Work to verify |
| --- | ---: | --- |
| Six-place full-width maths | 300 | Use the existing exact fraction and decimal generators where they preserve the written operations. Check groups, intermediate lines, missing operands, and three-fraction rewrites against the answer regions. |
| Six-place column working | 17 | Verify partial-product or decimal-point alignment, enough room to write, and the final-answer reaches. |
| Three full-width stories | 38 | Verify exact numeric answers with units and room for working. Each row needs three more distinct questions for two unseen attempts. |

The 21 individually admitted sheets had zero native draw errors in a one-seed check plus widest-item draws. The check flagged 38 page-coverage findings across the 11 mapped sheets outside Topic 6-17. These sheets still need print fit review.

The authored Solution panel engine is available through [#1611](https://github.com/Savar-G/unica-learning/pull/1611). Level 6 still needs to attach and verify the opener examples on its worksheet templates. For layout work, reconcile the Level 6 geometry with the shared changes tracked in [UNI-351](https://linear.app/unica-learning/issue/UNI-351) and [UNI-386](https://linear.app/unica-learning/issue/UNI-386). The earlier print results below describe the original bank run.

## Import and print

| Scope | Result |
| --- | --- |
| Topic 6-17, sheets 1–10 | Imported and exported the same draft through the local Level 6 working-copy store. The native bank check passed 10 sheets, 34 rows, 200 seeds, and 24,000 generated questions. All 20 sample sides rendered. |
| All 20 topics | The native importer refused the full draft before writing. The bank check found 1,086 missing-shape and missing-layout entries. |
| Worked examples | 21 examples appear in the authoring review. The print engine needs a Solution area on the opening front of each topic. Topic 6-17 sheet 2 also needs a place for a started equation on the front. |

The remaining layouts need full-width maths practice (300 sides), column working (42 sides), and story working with non-whole-number answers (38 sides). The practice review checks that recall appears first and follows the approved steps. Engine difficulty, answer reading, and print fit still need verification once the missing shapes are available. Six print headings were shortened to fit the 44-character limit. The approved headings are retained with the draft.

## Unseen-repeat capacity

| Rows | Capacity for one full unseen repeat |
| --- | --- |
| Topic 6-17, all 34 rows | Native capacity reaches two attempts on all ten sheets. |
| Topics 6-1 to 6-16 and 6-18 to 6-20, practice sheets 1–9 | The draft pools can supply two attempts with distinct items across both sides after widening the chains with cancellation, common multiples, and familiar terminating conversions. Recheck with the registered generators. |
| Topics 6-1 to 6-16 and 6-18 to 6-20, sheet 10, both sides | All 38 story rows have three defined questions for three positions. Each side needs three more distinct questions for a full unseen repeat. Four wording options for a question count as one question. |

## Sheets waiting for a shape

Ranges are sheet numbers within the named topic.

| Missing shape or print element | Sheets |
| --- | --- |
| Column multiplication with two partial-product rows | 6-1 1–3 (both sides), 4 (back), 5 (front) |
| Printed Solution block | All 20 topics, sheet 1 (front) |
| Improper fractions with whole and mixed-number answers | 6-1 4–5, 7, 9 (both sides), 6, 8 (back) |
| Different question forms on one side | 6-1 4, 6–8 (back), 5 (front), 9 (both sides); 6-4 4 (back), 5 (both sides); 6-14 6 (back); 6-20 6 (back) |
| Simplifying fractions | 6-1 6, 8–9 (both sides), 7 (back) |
| Defined stories with fractional, mixed-number, or decimal answers and calculations | Topics 6-1 to 6-16 and 6-18 to 6-20, sheet 10 (both sides) |
| Two-term fraction arithmetic | 6-2 1–9 (both sides) |
| Fraction arithmetic chains | 6-3 1–9 (both sides); 6-4 5–9 (both sides); 6-5 1–9 (both sides); 6-6 1–9 (both sides) |
| Least common multiple of three numbers | 6-4 1–3 (both sides), 4 (back), 5 (front) |
| Three equivalent fractions with a shared denominator | 6-4 4–5 (both sides) |
| Fraction expressions with operation order and grouping | 6-7 1–9 (both sides); 6-8 1–9 (both sides); 6-9 1–9 (both sides); 6-10 1–9 (both sides); 6-11 1–9 (both sides); 6-12 1–9 (both sides); 6-13 1–9 (both sides) |
| Decimal place values and conversion to fraction notation | 6-14 1–5 (both sides), 6 (back) |
| Arithmetic with decimals and fractions in one expression | 6-14 6–9 (both sides); 6-15 1–9 (both sides); 6-16 1–9 (both sides) |
| Fraction equations with a missing value | 6-18 1–9 (both sides) |
| Decimal column arithmetic | 6-19 1–9 (both sides); 6-20 6–9 (both sides) |
| Fraction conversion to exact decimal notation | 6-20 1–5 (both sides), 6 (back) |

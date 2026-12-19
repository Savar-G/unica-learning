# Level 6 projection audit

Audit the fixed snapshot together with positioned text, equals glyph advances and stroked outlines extracted from the corresponding 400-face regional print PDF. Use the original PDF for each region. The audit emits JSON and exits 1 when any rule reports a finding. Its synthetic suite exercises the failure path independently of the projection.

```sh
python3 scripts/workbook-v2-level-six-extract-pdf.py "$PDF" > "$PDF_FACTS"
node_modules/.bin/esbuild scripts/workbook-v2-level-six-rule-audit.ts --bundle --platform=node --format=esm --packages=external --outfile=.next/l6-rule-audit.mjs
node .next/l6-rule-audit.mjs "$BANK" "$PDF_FACTS" CA docs/workbook-v2-levels/level-6/ladders.json
node .next/l6-rule-audit.mjs "$BANK" "$US_PDF_FACTS" US docs/workbook-v2-levels/level-6/ladders.json
```

PDF extraction uses PyMuPDF and reads text and vectors without rasterizing pages. Use `CA` and `US` with the corresponding regional PDF facts. Find the approved ladder's Markdown rows by the reported page number.

R1 compares ordered operand slots independently of wording and grouping. A near-step is three ascending or descending values whose steps differ by at most 25% of the larger step. Close-pair findings require the same operator order and at least two corresponding operands whose numerical values change by at most 2. Denominator majorities count each written denominator or decimal place base at most once per question. A repeated decimal whole part at multiple precisions is a separate finding.

R2 checks every practice question. Only a review row on a face whose ladder names review gets a review exemption. The add-or-multiply-only rule for 6-19 applies to review rows too.

R3 uses 60 for common and answer denominators and at most three decimal places. Decimals written through thousandths do not add place-value denominators to the LCD in 6-14, 6-15, 6-16, 6-19 and 6-20. A written fraction still counts. Pages 265–266 and 385–388 have the approved /100 conversion exception. The audit lists the ladder row for each exception. Opener size compares maximum written operand, common denominator and precision against the authored Solution's initial expression.

The adjacent-sheet check compares topic-local peaks across both faces. A jump must at least double and increase by at least 20 for common or answer denominators, by 1 for the largest operand, or by 2 for decimal places. The baseline change from 9 to 60 at p103 exceeds this threshold. Story references, context ranges, and Solution fit still include machine signals that need review.

R4 permits nested LCM inputs on the two explicit teaching faces of 6-4 sheet 1. The ladder rows are p61 and p62. R1 applies on both faces. From p63 onward, removing any listed input must change the LCM.

The audit lists the ladder rows that explicitly teach shared denominators. A final optional JSON argument documents residual close pairs and denominator majorities after re-selection. Each entry gives the region, page, code and reason. The report retains those findings for review, and every other finding must pass.

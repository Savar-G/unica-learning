# Level 6 projection audit

Audit the fixed snapshot together with positioned text, equals glyph advances and stroked outlines extracted from the corresponding 400-face regional print PDF. Use the original PDF for each region. The audit emits JSON and exits 1 when any rule reports a finding. Its synthetic suite exercises the failure path independently of the projection.

```sh
python3 scripts/workbook-v2-level-six-extract-pdf.py "$PDF" > "$PDF_FACTS"
node_modules/.bin/esbuild scripts/workbook-v2-level-six-rule-audit.ts --bundle --platform=node --format=esm --packages=external --outfile=.next/l6-rule-audit.mjs
node .next/l6-rule-audit.mjs "$BANK" "$PDF_FACTS" CA docs/workbook-v2-levels/level-6/ladders.json
node .next/l6-rule-audit.mjs "$BANK" "$US_PDF_FACTS" US docs/workbook-v2-levels/level-6/ladders.json
```

PDF extraction uses PyMuPDF and reads text and vectors without rasterizing pages. Use `CA` and `US` with the corresponding regional PDF facts. Find the approved ladder's Markdown rows by the reported page number.

R3 uses 60 for common and answer denominators and at most three decimal places. Explicit conversion steps for hundredths and thousandths take their limits from the ladder row. Opener size compares the maximum written operand, common denominator and precision against the authored Solution's initial expression. Progression compares maximum recorded difficulty early and later. Machine comparisons of story variety, references, context ranges and Solution fit are review signals. The receipt records the numeric thresholds and any misses against the full-page review.

R4 permits nested LCM inputs on the two explicit teaching faces of 6-4 sheet 1. The ladder rows are p61 and p62. R1 applies on both faces. From p63 onward, removing any listed input must change the LCM.

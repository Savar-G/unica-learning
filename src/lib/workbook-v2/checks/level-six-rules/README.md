# Level 6 projection audit

Audit the fixed snapshot together with positioned text, equals glyph advances and stroked outlines extracted from the corresponding 400-face regional print PDF. Use the original PDF for each region. The audit emits JSON and exits 1 when any rule reports a finding. Its synthetic suite exercises the failure path independently of the projection.

```sh
python3 scripts/workbook-v2-level-six-extract-pdf.py "$PDF" > "$PDF_FACTS"
node_modules/.bin/esbuild scripts/workbook-v2-level-six-rule-audit.ts --bundle --platform=node --format=esm --packages=external --outfile=.next/l6-rule-audit.mjs
node .next/l6-rule-audit.mjs "$BANK" "$PDF_FACTS" CA docs/workbook-v2-levels/level-6/ladders.json
node .next/l6-rule-audit.mjs "$BANK" "$US_PDF_FACTS" US docs/workbook-v2-levels/level-6/ladders.json
```

PDF extraction uses PyMuPDF and reads text and vectors without rasterizing pages. Use `CA` and `US` with the corresponding regional PDF facts. Find the approved ladder's Markdown rows by the reported page number.

R3 limits common and answer denominators to 60 and decimal precision to three places. Written decimals are excluded from the common-denominator calculation in 6-14, 6-15, 6-16, 6-19 and 6-20. The /100 conversion exceptions are p265–266 and p385–388. Opener size compares the maximum written operand, common denominator and precision against the authored Solution. The receipt includes each topic's maxima, progression and applicable ladder exceptions.

R4 permits nested LCM inputs on the two explicit teaching faces of 6-4 sheet 1. The ladder rows are p61 and p62. R1 applies on both faces. From p63 onward, removing any listed input must change the LCM.

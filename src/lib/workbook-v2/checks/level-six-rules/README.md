# Level 6 projection audit

Audit the fixed snapshot together with positioned text, equals ink and stroked outlines extracted from the corresponding 400-face regional print PDF. Use the original PDF for each region. The audit emits JSON and exits 1 when any rule reports a finding. Its synthetic suite exercises the failure path independently of the projection.

```sh
python3 scripts/workbook-v2-level-six-extract-pdf.py "$PDF" > "$PDF_FACTS"
node_modules/.bin/esbuild scripts/workbook-v2-level-six-rule-audit.ts --bundle --platform=node --format=esm --packages=external --outfile=.next/l6-rule-audit.mjs
node .next/l6-rule-audit.mjs "$BANK" "$PDF_FACTS" CA docs/workbook-v2-levels/level-6/ladders.json
node .next/l6-rule-audit.mjs "$BANK" "$US_PDF_FACTS" US docs/workbook-v2-levels/level-6/ladders.json
```

PDF extraction uses PyMuPDF. It measures equals ink at 300 dpi against the near edge of the box outline, with 4.8 pt of clearance required. It also reports inline story mixed-number spacing and the padding around the Solution body. Use `CA` and `US` with the corresponding regional PDF facts. Find the approved ladder's Markdown rows by the reported page number.

R1 compares operands and grouped parts. In exercises with three or more numbers it reports pairs sharing all but one value, including the whole part of a mixed number. Two two-operand exercises may share a value. Three may not. It checks repeats across the two faces of each sheet, the structure and wording of stories, and the spread of story amounts. A story's structure is the role of each quantity (a measure, a count or a part) in its calculation plus the kind of quantity the question asks for, so two stories with matching arithmetic but different roles or questions are not repeats. When a story's arithmetic is the structure its ladder row requires, it is exempt from the cross-topic owner check, but it may not reuse an earlier topic's story with that structure: an identical setup or two shared context words is reported as a cross-topic story context. A near-step is three ascending or descending values whose steps differ by at most 25% of the larger step. Denominator majorities count only printed fraction denominators, at most once per question. A repeated decimal whole part at multiple precisions is a separate finding.

R2 checks every practice question and the worked example. The worked example's numbers must sit within the sheet's practice range. When the Solution and every practice question hold a single number, the Solution may sit at the top of that range if it is not below the smallest practice number and shares a practice number's band: the same count of whole-part digits and decimal places, or of whole-part digits and denominator digits. Only a review row on a face whose ladder names review gets a review exemption. The add-or-multiply-only rule for 6-19 applies to review rows too. Ladder rows marked Introduce require a Solution, as does the first 6-19 multiplication sheet.

R3 uses 60 for common, intermediate common and answer denominators, with no negative intermediate results. Opener answer denominators are at most 24. Answer denominators with a prime factor above 12 are reserved for decimal-to-fraction work. Decimals written through thousandths do not add place-value denominators to the LCD in 6-14, 6-15, 6-16, 6-19 and 6-20. A written fraction still counts. Pages 265–266 and 385–388 have the approved /100 conversion exception. The audit lists the ladder row for each exception. Opener size compares maximum written operand, common denominator and precision against the authored Solution's initial expression. For 6-4 it lists standalone LCM answers separately. Their ceiling is 120, and sheet 2's standalone answers may be at most twice the worked LCM.

The adjacent-sheet check compares topic-local peaks across both faces. A jump must at least double and increase by at least 20 for common or answer denominators, by 1 for the largest operand, or by 2 for decimal places. The baseline change from 9 to 60 at p103 exceeds this threshold. Story references, context ranges, and Solution fit still include machine signals that need review.

R4 permits nested LCM inputs on the two explicit teaching faces of 6-4 sheet 1. The ladder rows are p61 and p62. R1 applies on both faces. From p63 onward, removing any listed input must change the LCM.

The audit lists the ladder rows that explicitly teach shared denominators. A final optional JSON argument documents residual close pairs and denominator majorities after re-selection. Each entry gives the region, page, code and reason. The report retains those findings for review, and every other finding must pass.

R5 also reads each printed story phrasing from the bank. A quantity followed by a bare unit symbol such as `m` or `L`, or a number joined to one, is reported: units come from the region's unit tokens. When a story asks "How many", the noun it counts must be the answer label's noun, singular or plural (`story-label-noun`): a story that counts servings cannot have an answer labelled portions.

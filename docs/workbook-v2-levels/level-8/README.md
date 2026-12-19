# Level 8 preparation and approvals

Level 8 has 20 topics and 400 sides. The Level 8 approvals for UNI-202 were recorded on 2026-11-30. The [reference level prep guide](../../reference-level-prep.md) describes how the reports are built.

**The contents chart is still a stand-in.** Its status is `machine_read`. The 89 page records cannot verify placement without the full chart. Every ladder side uses an approved Unica sequence with no verified page citation. The reports count 200 unverified fronts and 200 unverified backs.

| File | What to use |
| --- | --- |
| `approvals.json` | Approved titles, standards tags, methods, resolutions for all gaps, and algebra answer acceptance |
| `ladders.json` / `.md` | The 400 approved sides and teaching order, including changes A through E |
| `topic-map.json` / `.md` | Provisional inventory and worksheet ranges |
| `missing-pages.json` / `.md` | Evidence gaps, with the approved resolutions in `approvals.json` |
| `shape-map.json` / `.md` | Existing print shapes that can represent the recorded item forms |
| `shape-list.json` / `.md` | The types of problems and answer formats the bank needs |

Use the approved title and tags by topic code. Topics 8-8 and 8-9 have no matching tags in the selected BC and US standards. Keep 8-1 and 8-2 and teach the written methods. The method approvals close the 88 unknown steps and the two division gaps. Use original equation stories and exact division by a one- or two-digit number. Each topic's tenth sheet stays on its own skills.

Use the approved opening examples for 8-1, 8-8 and 8-15 while the binder fronts are unavailable. After the chart is photographed and independently read, rebuild the reports and verify the cited placement against it. Revisit approved steps only where the chart changes a topic boundary.

## Algebra answer acceptance

Accept terms, factors and variable assignments in any order that preserves the answer. Apply the **reduce it** rule to fractions inside answers. An equivalent fraction earns full credit with the note if it is unreduced or has a different mixed or improper form than the key expects. Keep the requested answer form mandatory when converting to that form is the skill.

Require finished algebra. An answer with uncollected like terms or incomplete factoring is wrong. Give feedback on the unfinished step. In an answer box that prints `x =`, accept both `5` and `x = 5`. Store powers with superscripts and write both the variable and its value in the answer key.

## Book 1 proof gate

Check all 400 faces per locale against the approved ladder and their rendered evidence. The gate fails for a rule violation, a missing face or check, or evidence from a different code commit or bank. Review includes question variety, topic and Solution fit, number size, self-answering prompts, story wording and amounts, measured spacing, and printed directions and symbols.

Keep fraction common denominators and written fraction answer denominators at 60 or less. Simplify answers. Use terminating decimals in stories and at most three decimal places unless the ladder step is about thousandths. Algebra uses integer coefficient magnitudes and fractional coefficient denominators of at most 12. Numeric algebra solutions are integers or fractions with denominators of at most 12. Systems have integer solutions unless the matching practice or review step explicitly calls for fractional answers.

The first two sheets of a topic stay within the size of its fixed Solution, then the topic progresses along the ladder. Record each larger-value row and its observed bounds.

Every question names the written procedures it needs from its own content, not its page number. Each procedure must appear in a fixed Solution on its sheet's front or an earlier front of the level. A fixed Solution must show a procedure that its practice uses. From sheet 3, each side must climb from the previous step of its topic. The step adds a new form, makes a form appear on every row, removes a guide, adds a procedure, or combines at least two earlier steps. A repeated or small-number step must use larger values. Backs practise without a worked panel. Each earlier review row at the top of a back is listed as an explicit exception. Page 170 presents a single comparison with separate answer fields for both systems.

A one-unknown story Solution names x with the answer's unit. It writes one equation that uses the story's givens and is true only for the answer, solves it to x = answer, and ends with the answer and its unit. The check applies to every story Solution, not to listed pages. Page 199 may end with one sharing question after its price questions because its fixed Solution teaches sharing with a leftover and a shortage.

Pages 281 and 282 each have three scored square-of-a-sum questions. Page 281 shows the fixed small-coefficient Solution. Page 282 starts with the short recall and has no worked panel. Treat a change of letters or the order of the terms as the same square across the two faces. The Level 8 page pace and marking threshold still apply.

```sh
level=docs/workbook-v2-levels/level-8
python3 scripts/workbook-level-8-gate.py --atlas "$model" --approvals "$level/approvals.json" --ladder "$level/ladders.json" --evidence "$face_evidence" --output "$report"
python3 scripts/workbook-level-8-gate.test.py
```

The full-face review and exact-head CI checks are required before sign-off.

## Verification

Raw records and method records stay outside the repository. The reports describe problem forms and cite page identifiers.

```sh
out=docs/workbook-v2-levels/level-8
npm run reference:prep -- validate --records <records> --methods <methods> --out "$out" --source kumon --level H --unica-level 8 --review-topics 1,2 --ladders "$out/ladders.json"
npm run reference:prep -- check-private --records <records> --methods <methods> --out "$out" --source kumon --ladders "$out/ladders.json"
```

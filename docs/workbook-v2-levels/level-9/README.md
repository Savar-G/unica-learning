# Level 9 preparation

This draft gives UNI-206 a teaching sequence to review for all 20 topics. Each topic has ten double-sided sheets. The opener introduces one method. The back starts with short recall from that topic, then continues the front's work with fewer prompts. The last sheet applies the topic to stories, ending in a two-step problem.

| File | Use in the founder review |
| --- | --- |
| [Topic map](topic-map.md) | Working titles, ranges, evidence coverage and method digests in the JSON |
| [Ladders](ladders.md) | All 400 sides in order with the evidence or reason for each choice |
| [Missing pages](missing-pages.md) | Missing openers, every front and back without verified method evidence, and forms the classifier cannot identify |
| [Shape map](shape-map.md) | Results of the B2 check against verified reference items |
| [Shape list](shape-list.md) | Proposed print and answer requirements for the draft ladders |
| [Founder questions](founder-questions.md) | Decisions to record in UNI-206 |

## Evidence

Level 9 is calibrated against reference Level I. The topic ranges are inferred from the page labels and ten-sheet blocks. The contents chart is a stand-in, so standard times are left blank. The topic map calls these ranges “contents” because it reads that chart.

The private input snapshot uses the settled compare records. All 101 captured sides have a current core question-and-answer check, and covered questions are skipped rather than guessed. The method tool can use 21 sides under its existing evidence statuses. It withholds method facts for 80 sides and labels them `machine_read`. Another 299 sides have no record. The missing-pages list keeps both kinds of gap so the founders can choose a written fallback or a follow-up check.

The 20 method records stay private. Each is a draft with computed evidence and a proposed method. In the ladders, `observed` identifies a checked exercise family at the same position, `interpolated` places a proposed step using checked same-topic evidence, and `own` identifies a Unica-authored step. All backs and story sides are proposed. Topics 9-1 and 9-2 review Level 8.

Graph sheets keep the reference's drawing on a printed grid, and every graph question also has answer boxes that the scan marks now. Marking the drawing comes later. The ladder text calls the formula that solves any quadratic the “general root formula”, because its usual name is a printed page label and the leak check treats it as page text. The child-facing wording is chosen at bank drafting.

## Validation

Use the [reference level prep guide](../../reference-level-prep.md) with the private record and method folders. Set both paths below to folders outside every Git checkout.

```sh
records="/absolute/path/to/private/records"
methods="/absolute/path/to/private/methods"
out=docs/workbook-v2-levels/level-9
npm run reference:prep -- validate --records "$records" --methods "$methods" --out "$out" --source kumon --level I --unica-level 9 --review-topics 1,2
npm run reference:prep -- check-private --records "$records" --methods "$methods" --out "$out" --source kumon
```

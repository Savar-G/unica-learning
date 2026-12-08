# Level 10 preparation

This draft gives UNI-210 a teaching sequence to review for all 20 topics. Each topic has ten double-sided sheets. The opener introduces one method. The back starts with short recall from that topic, then continues the front's work with fewer prompts. The last sheet applies the topic to stories, ending in a two-step problem.

| File | Use in the founder review |
| --- | --- |
| [Topic map](topic-map.md) | Working titles, ranges, evidence coverage and method digests in the JSON. Every reference sheet range is **inferred**: where the table says “(contents)”, read “inferred ten-sheet block”, because no contents chart has been photographed |
| [Ladders](ladders.md) | All 400 sides in order with the evidence or reason for each choice |
| [Missing pages](missing-pages.md) | Missing openers, every front and back without verified method evidence, and forms the classifier cannot identify |
| [Shape map](shape-map.md) | Results of the B2 check against verified reference items |
| [Shape list](shape-list.md) | Proposed print and answer requirements for the draft ladders, including how each proof step is asked |
| [Founder questions](founder-questions.md) | Decisions to record in UNI-210 |

## Evidence

Level 10 is calibrated against reference Level J. The topic ranges are inferred from the page labels and ten-sheet blocks. Every labelled page falls inside its block. The contents chart is a stand-in, so standard times are left blank. The topic map calls these ranges “contents” because it reads that chart.

The private input snapshot uses the settled compare records. All 101 captured sides have a current core question-and-answer check, and covered questions are skipped rather than guessed. The method tool can use 17 sides under its existing evidence statuses. It withholds method facts for 84 sides and labels them `machine_read`. Another 299 sides have no record. The missing-pages list keeps both kinds of gap so the founders can choose a written fallback or a follow-up check.

The 20 method records stay private. Each is a draft with computed evidence and a proposed method. In the ladders, `observed` identifies a checked exercise family at the same position, `interpolated` places a proposed step using checked same-topic evidence, and `own` identifies a Unica-authored step. All backs and story sides are proposed. No topic is marked as review of Level 9.

The ladder text calls the formula that solves any quadratic the “general root formula” and its even-coefficient form the “half-coefficient root formula”, as Level 9 does. Proof sheets in 10-19 and 10-20 ask each step as its own answer, so marking can check every one. The shape list sets out how each kind of proof step is asked.

## Graphs

The approved rule for Levels 9 to 12 keeps the reference's graphing: a printed grid where the child draws, with answer boxes beside it that the scan marks. None of the 101 captured Level J sides has a graph, grid, figure or drawing, and no ladder side replaces one with value-only questions. If a later photo shows a graph or construction page, it follows that rule.

## Validation

Use the [reference level prep guide](../../reference-level-prep.md) with the private record and method folders. Set both paths below to folders outside every Git checkout.

```sh
records="/absolute/path/to/private/records"
methods="/absolute/path/to/private/methods"
out=docs/workbook-v2-levels/level-10
npm run reference:prep -- validate --records "$records" --methods "$methods" --out "$out" --source kumon --level J --unica-level 10 --ladders "$out/ladders.json"
npm run reference:prep -- check-private --records "$records" --methods "$methods" --out "$out" --source kumon
```

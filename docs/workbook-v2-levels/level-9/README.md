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

## Graph-reading items (bank v2)

The [placement draft](placement-draft.json) lists one row of each item. Each graph topic has one placement item. The child reads a static graph and types the answer with the existing `number` or `solution_pair` reader. The child does not draw.

| Topic | Shape | Form | Question |
| --- | --- | --- | --- |
| 9-11 | `graph.read-slope` | `number` | What is the slope of the line shown? |
| 9-12 | `graph.read-y-intercept` | `number` | What is the y-intercept of the line shown? |
| 9-13 | `graph.read-x-intercept` | `number` | A straight line passes through both marked points. At what value of x does it cross the x-axis? |
| 9-14 | `graph.read-meet` | `solution_pair` | At what point do the two lines meet? |
| 9-15 | `graph.read-vertex` | `solution_pair` | What is the vertex of the parabola shown? |
| 9-16 | `graph.read-turning-point` | `solution_pair` | The parabola shown opens downward. What is its vertex? |
| 9-17 | `graph.read-line-parabola` | `solution_pair` | The line meets the parabola at two points. What is the meeting point with the greater x-coordinate? |

Every key is a whole number on the −6 to 6 grid, at a grid intersection or read between two marked intersections. The child never needs to estimate. Each prompt starts with the graph described in words. The placement screen reads that description back as the shared graph spec (`src/lib/workbook-v2/graph-spec.ts`) and draws it. A screen reader gets the same description as the graph's text alternative. The print line drawings and `graph.parabola-grid` use the same spec, so print and screen cannot drift.

Each draft row uses narrower limits than `GRAPH_READING_ITEMS` in `src/lib/workbook-v2/shapes/graph-reading.ts`, and the `read-graph-number` or `read-graph-point` prompt wording. Screenshots at 390 px and 1440 px are in [graph-reading-shots](graph-reading-shots/). They use test data.

## Drawing templates for Workbook 1

Use `box-only-graphs-1x3` for one written response per graph and
`box-only-graph-fields-1x2` for two labelled responses. Use
`box-only-graph-fields-1x1` where a graph needs three labelled responses. The
`example-` variants reserve space for a Solution. Apply them on the drawing
sheets listed in [founder question 10](founder-questions.md#10-keep-the-drawing-pages-and-the-proof-page-changed).
The scan crops the written responses. The page still gives each drawing its own grid.

Use `paired-number-lines-1x5` for 9-10 paired and chained range practice.
A continuous range item with two inequality signs gets a blank ticked line.
Single-inequality recall, empty solutions and whole-number lists keep their
written responses. An equation face can supply a whole-number tick window
when the default −6 to 6 window is too narrow.

Use `labelled-geometry-1x3` or its `example-` variant for supported length
figures. Diagram labels are checked against a second calculation from the
printed dimensions. The existing integer cuboid and pyramid keys keep their
answer kind. Exact cuboid diagonals and pyramid slant heights use
`geometry.solid-radical-distance`.

# Level 11 preparation

Level 11 follows the 20 topic blocks of reference Level K. Each block has ten front-and-back sheets. The topic map uses working titles from the captured page labels and infers the ten-sheet ranges. A photographed contents chart and standard times are unavailable.

| File | Use in UNI-214 |
| --- | --- |
| [Topic map](topic-map.md) | Topic order, working titles, Unica page ranges and evidence inventory |
| [Ladders](ladders.md) | 400 proposed sides, with a worked opener and a two-sided, same-topic word sheet |
| [Missing pages](missing-pages.md) | Side-by-side inventory and next step for every opener, front and back without verified method evidence |
| [Method evidence](method-evidence.md) | The teaching decision left open in each topic |
| [Shape list](shape-list.md) and [shape map](shape-map.md) | Print and answer requirements for the proposed ladder and existing shape coverage of verified items |
| [Founder questions](founder-questions.md) | Decisions before the bank draft |

The compare records contain 95 captured sides with checked questions and answers. The page descriptions remain single-read, so these records retain their original status and the method tool withholds method facts for all 95. Another 305 sides have no record. The 20 private method records each propose one teaching approach and mark it as a guess. Every ladder line is `own`. Covered questions contribute no inferred text, answer or method.

Every second side begins with same-topic recall and continues at the front's difficulty with less help. Sheet 10 applies the topic to a word problem and progresses to a second step on the back. The first two topics review earlier work. Their placement and any shortening go to founder review before bank drafting.

The raw pages, worked examples, method records and interactive founder review stay private. Set the two input paths to the private prep snapshot and method folder before running the checks. The stand-in contents record belongs to that snapshot alone.

```sh
records='/absolute/path/to/records'
methods='/absolute/path/to/methods'
out=docs/workbook-v2-levels/level-11
npm run reference:prep -- validate --records "$records" --methods "$methods" --out "$out" --source kumon --level K --unica-level 11 --review-topics 1,2
npm run reference:prep -- check-private --records "$records" --methods "$methods" --out "$out" --source kumon
```

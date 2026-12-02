# Level 12 preparation

Level 12 follows the Level L sequence for logarithms, limits, derivatives, integrals and their applications. It has 20 topics of ten double-sided sheets. Each topic starts with a worked example and ends with a same-topic word sheet. The backs begin with recall from the topic and continue at the front's difficulty with fewer prompts.

| File | What it contains |
| --- | --- |
| [Topic map](topic-map.md) | Working titles and page ranges, with method record digests in the JSON |
| [Ladders](ladders.md) | All 400 sides in order, with reasons and evidence where available |
| [Missing pages](missing-pages.md) | Missing openers, unverified or absent sides and exercise families the classifier cannot identify |
| [Evidence notes](method-evidence.md) | What the evidence supports and which checks to prioritize |
| [Shape map](shape-map.md) and [shape list](shape-list.md) | Verified reference forms against B2 and proposed print and answer requirements |
| [Founder decisions](founder-questions.md) | Eight approved general decisions |
| [Approvals](approvals.json) | Approved titles and ladders, proposed standards tags and the 12-3 freeze condition |
| [Standards](standards.md) | Curriculum sources and partial or unmatched coverage |

The December 1 review approved all eight general decisions and all 20 proposed titles and ladders. Use the approved titles from `approvals.json` for bank drafting. Check topic 12-3 against a contents or opener photo before freezing Level 12 (UNI-220).

## Reference coverage

The topic map uses a stand-in chart derived from captured sheet labels and consecutive ten-sheet blocks. The private stand-in uses the tool’s `double_read` status to allow report generation. Its titles and boundaries are inferred, and standard times are unknown. The entire 21–30 block is absent from the captures, so 12-3 is a proposed logarithm application topic pending a contents or opener photo.

The private input snapshot preserves all 84 settled side records and their source statuses. A person checked the core questions and answers. Covered questions remain skipped. Three sides qualify for the prep tool's verified evidence category. It withholds method facts for 81 machine-read sides. Another 316 sides lack a record. The classifier cannot infer a method from the three verified notation and application pages, so the private method records keep their procedures as proposals. The ladder uses one observed front, three interpolated fronts and 396 original sides. One original story back cites its reference for difficulty.

The 20 method records remain private. The founder review approved the drafted teaching approach. The method records retain their individual tool status and remain outside the bank. The public reports contain page codes, evidence counts and original teaching plans.

## Validation

Use the [reference level prep guide](../../reference-level-prep.md). Set both input paths to directories outside every Git checkout.

```sh
records=/absolute/path/to/private/records
methods=/absolute/path/to/private/methods
out=docs/workbook-v2-levels/level-12
npm run reference:prep -- validate --records "$records" --methods "$methods" --out "$out" --source kumon --level L --unica-level 12
npm run reference:prep -- check-private --records "$records" --methods "$methods" --out "$out" --source kumon
```

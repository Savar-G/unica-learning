# Level 4 preparation and approvals

Unica Level 4 has 20 topics, each with ten front-and-back sheets. The [reference level prep guide](../../reference-level-prep.md) describes how the reports are built.

| File | Use in UNI-195 |
| --- | --- |
| `approvals.json` | Approved topic and child-facing titles, BC and US tags, ladder changes and reasons, methods, missing-page decisions and fraction answer acceptance |
| `ladders.json` / `.md` | The 400 approved sides and their order |
| `topic-map.json` / `.md` | The evidence inventory and the page range for each topic |
| `missing-pages.json` / `.md` | The steps and openers found in the evidence audit |
| `shape-map.json` / `.md` | Printable shape coverage for the photographed items |
| `shape-list.json` / `.md` | Build requirements for forms and fractions |

Read approved titles and tags from `approvals.json` by topic code. Join a method gap by `topic` and `step` and follow its `closure` and `method`. The eight gaps in 4-1 use Level 3's column methods. The four newly checked fronts are reflected in the evidence reports and cited in the ladder. Openers with optional binder photos use the approved examples in the meantime.

Start each unphotographed back with the earlier steps of its topic in teaching order. Continue the front's skill with less help. Finish the last word side with two-step problems within the same topic. The division topics use the remainder to answer the story question. The approved Level 3 division recall in topics 4-7 and 4-8 applies only to the specified practice fronts.

## Bank approvals

The optional `bank` record under `topics["4-1"]` lists the approved sheet numbers in `sheets` and their approval date in `approvedOn`. A `status` of `partial` lists the sheets still awaiting approval in `pendingSheets`. Use `approved` when every sheet has been approved and omit `pendingSheets`.

## Fraction answer acceptance

Use **simplifying** in Levels 4 and 5. The answer key records the value and the expected form. For Level 4 and up, an equivalent unreduced fraction or an improper fraction where a mixed number was expected is right with a **reduce it** note. It counts toward mastery. A wrong value is wrong. Where converting a mixed number to an improper fraction is the skill, the answer must be improper. The `fractionAnswerAcceptance` record in `approvals.json` gives the bank draft the same policy.

## Validation

The raw reference records and method records stay private, outside the repository. The prep reports describe question forms without repeating printed questions or worked examples.

```sh
out=docs/workbook-v2-levels/level-4
npm run reference:prep -- validate --records <records> --methods <methods> --out "$out" --source kumon --level D --unica-level 4 --review-topics 1
npm run reference:prep -- check-private --records <records> --methods <methods> --out "$out" --source kumon
```

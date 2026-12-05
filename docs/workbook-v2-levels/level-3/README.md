# Level 3 preparation and approvals

Unica Level 3: 20 topics (`3-1` to `3-20`), Unica pages 1 to 400. Tool and rules: `docs/reference-level-prep.md`.

## What git tracks here

These files hold only Unica's own words: topic codes and working titles, page and sheet codes, plain descriptions of each step, Unica's ladder lines, and counts. The ladder describes each step in words: it repeats no printed item, worked-example number or printed number chain of the photographed pages.

| File | What it holds | Made by |
| --- | --- | --- |
| `topic-map.json` / `.md` | The 20 topics, their Unica pages, and the photographed sheets of each topic | `build-reports` |
| `ladders.json` | 400 approved basis lines (20 topics × 10 sheets × front and back) | LV3a and LV3b |
| `ladders.md` | The page of the ladder | `build-reports` |
| `missing-pages.json` / `.md` | The steps with no worked method, the missing openers, and the sides with no photo, each with the action to fill it | `build-reports` |
| `worked-examples.json` | Approved Unica worked-example IDs and confirmed prior-review skips | review decisions |
| `shape-map.json` / `.md` | Each verified source item checked against the B2 shapes and faces of today | `build-reports` |
| `approvals.json` | Approved titles, standards tags, ladder decisions, and the resolution for each missing method and opener | LV3b |

## What stays private

The page records (`--records`) and the method records (`--methods`) stay outside every git checkout. They hold the printed text and the printed math of the photographed pages and the method sentences. Never copy them, or text or math from them, into this folder. `check-private` reads every file of this folder in full (working tree, git index and HEAD) and stops on any such text or math.

## Inputs for the bank draft (UNI-183)

- Use `approvals.json` for the approved title and BC and US standards tags keyed by topic code. Use the same title for the child-facing bank title. `ladders.json` already includes the approved changes. Each topic's approval lists the affected sides and reasons.
- Join `missingMethods` to the audit by topic code and step. Use the written method or approved choice recorded for that step. The audit reports the available evidence from photographed pages.
- Use the nine approved own opening examples. The binder photos are optional and still open. Unphotographed fronts and backs use the approved ladder. The backs start with earlier steps in the order taught and finish with the newest step.
- The remaining shape gaps are in `shape-map.md`. The bank draft accounts for those gaps and uses the private source records for observed steps.

## Bank approvals

The optional `bank` record under `topics["3-1"]` lists the approved sheet numbers in `sheets` and their approval date in `approvedOn`. A `status` of `partial` lists the sheets still awaiting approval in `pendingSheets`. Use `approved` when every sheet has been approved and omit `pendingSheets`.

## Check it again

Give the private folders in place of `<records>` and `<methods>`. Use the current ladder for validation. The pilot lines in topics 6 and 11 include the approved update to the last word side.

```sh
O=docs/workbook-v2-levels/level-3
npm run reference:prep -- validate --records <records> --methods <methods> --out $O --source kumon --level C --unica-level 3 --review-topics 1,2,3,4,5
npm run reference:prep -- check-private --out $O --source kumon --records <records> --methods <methods>
```

After a change to approvals in `worked-examples.json`, to `ladders.json`, or to the records, run `build-reports` with the same options as `validate`, then `validate` and `check-private` again.

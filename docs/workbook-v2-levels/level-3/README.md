# Level 3 (LV3a) preparation

Unica Level 3: 20 topics (`3-1` to `3-20`), Unica pages 1 to 400. Tool and rules: `docs/reference-level-prep.md`.

## What git tracks here

These files hold only Unica's own words: topic codes and working titles, page and sheet codes, plain descriptions of each step, Unica's ladder lines, and counts. The ladder describes each step in words: it repeats no printed item, worked-example number or printed number chain of the photographed pages.

| File | What it holds | Made by |
| --- | --- | --- |
| `topic-map.json` / `.md` | The 20 topics, their Unica pages, and the photographed sheets of each topic | `build-reports` |
| `ladders.json` | 400 basis lines (20 topics x 10 sheets x front and back). Topics 6 and 11 are the UNI-136 pilot lines, unchanged | a person |
| `ladders.md` | The page of the ladder | `build-reports` |
| `missing-pages.json` / `.md` | The steps with no worked method, the missing openers, and the sides with no photo, each with the action to fill it | `build-reports` |
| `shape-map.json` / `.md` | Each of the 740 source items checked against the B2 shapes and faces of today | `build-reports` |

## What stays private

The page records (`--records`) and the method records (`--methods`) stay outside every git checkout. They hold the printed text and the printed math of the photographed pages and the method sentences. Never copy them, or text or math from them, into this folder. `check-private` reads every file of this folder in full (working tree, git index and HEAD) and stops on any such text or math.

## What to decide

- 69 steps have no worked method in the photographed pages. Topics 1 to 5 review an earlier level: you may skip their steps if both founders confirm.
- 9 topics have no photographed first sheet (topics 11 and 13 to 20). The ladder gives each a Unica opener (`own`). Photograph the first sheet, or approve the opener.
- 142 fronts and 200 backs have no photo. Each back side in the ladder is `own`: no example, less support, and review of the same topic at the top of the page.
- 646 of 740 items print with a B2 shape and face today. 94 need build work (see `shape-map.md`).
- Two people approve each method record with `npm run reference:method -- approve`.

## Check it again

Give the private folders in place of `<records>` and `<methods>`, and the reviewed pilot ladder in place of `<pilot>`.

```sh
O=docs/workbook-v2-levels/level-3
npm run reference:prep -- validate --records <records> --methods <methods> --out $O --source kumon --level C --unica-level 3 --review-topics 1,2,3,4,5 --reviewed <pilot> --reviewed-topics 6,11
npm run reference:prep -- check-private --out $O --source kumon --records <records> --methods <methods>
```

After a change to `ladders.json` or to the records, run `build-reports` with the same options as `validate` (no `--reviewed` options), then `validate` and `check-private` again.

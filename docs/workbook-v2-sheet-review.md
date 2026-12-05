# Workbook v2: sheet review

Savar and Cedric review every sheet of the bank's working copy on one admin page (UNI-268, PS 12.1 and 12.2, build step B8). They see both pages drawn in the real templates with 3 seeds side by side. They comment, resolve comments, and approve, ask for changes on or reject one exact revision. Every level is reviewed this way, in full, before it is frozen.

Code: `src/lib/workbook-v2-review/`. Pages: `/admin/bank/sheets` (the sheets of a level) and `/admin/bank/sheets/[sheetId]` (one sheet). Route: `/api/admin/bank/sheets/[sheetId]/review`. Migration: `20261205200000_bank_sheet_review`.

## What a reviewer sees

- **Pages.** Both pages of the sheet for seeds 1, 2 and 3, front then back. Seed 1 starts a day, so its front page has the time log; seeds 2 and 3 do not. The page numbers are those the freeze gives (topic order, odd front pages). A seed that the book builder refuses shows its problems in place of its pages.
- **Decision.** Three buttons for the revision shown: Approve, Ask for changes, Reject, with an optional note. The state of the sheet is the latest decision of its current revision. The history lists every decision of the sheet, newest first, and marks those of earlier revisions.
- **Comments.** A comment is written on the current revision, about the whole sheet or one seed's front or back. Open comments come first. A comment stays on the sheet after an edit, marked with the revision it was written on. Any admin can resolve a comment once.

The author and reviewer is the signed-in admin's `admin_users` name, else the email. The browser never names them.

## How the pages are drawn

`render-plan.ts` is pure. It makes a one-sheet snapshot of the sheet from the working copy (`frozenSnapshot`, then only this sheet and its topic, and the word problems only for a sheet with a word problem row). Each seed is a one-sheet book (child `sheet-review-seed-N`, attempt 1) that `planBook` plans with every check that needs no drawing. A problem elsewhere in the level never hides a sheet.

`render-cache.ts` sends the pages of every planned seed to the book renderer in one call (one Typst run, six pages), the same `openRenderer` as the book job. The images are stored in the private bucket `bank-sheet-renders` under `<render key>/seed-N-<side>.png`. The render key is the SHA-256 of the cache version, `ENGINE_VERSION` and each seed's `inputHash` (which covers the one-sheet snapshot and the book request). So the same revision is drawn once, an edit of one sheet draws only that sheet again, and an engine change draws everything again. The page shows each image through a signed link of 10 minutes. On a computer without Typst the page says the pages could not be drawn, and comments and decisions still work.

The full checks of a drawn book (fit, ink, PDF) are the bank check's job (UNI-270), not this page's.

## Storage

| Table | Holds |
| -- | -- |
| `bank_reviews` | One decision of one revision (existing table). `decision` is `approved`, `changes_requested` or `rejected`. The freeze needs the latest review of the current revision to be `approved`, so a request for changes holds a sheet back as a rejection does. |
| `bank_sheet_comments` | `level_id`, `sheet_id`, `revision`, optional `seed` (1 to 3) and `side` (`front`, `back`), `author`, `body` (1 to 4,000 characters), time. Insert only. A trigger refuses a comment on another revision than the sheet's current one, on a retired sheet, or with the wrong level (`PT409`). |
| `bank_sheet_comment_resolutions` | One row per resolved comment (`comment_id` is the key): `resolved_by`, time. Insert only; a second resolve is `23505`. |

All are service-role only: RLS on, no policy, no grant to `anon` or `authenticated`. Updates, deletes (also of no row) and truncates are refused for every role (`bank_refuse_change`, `55000`). The pages read them with the secret key after `requireAdmin`; the route answers 404 to anyone who is not an admin. The hosted probe `supabase/tests/bank_sheet_review_hosted.sql` checks the rules and rolls back.

## Open time

Target, on Vercel (`sfo1`, the database in `us-west-1`):

- **Cached** (a revision that was opened before): the sheet opens in **under 2 s**.
- **First open of a revision** (six pages drawn): **under 6 s**.

Measure it signed in as an admin, after deploy, with the timing route: `GET /api/admin/bank/sheets/<sheetId>/review` answers `{ httpStatus, sheetId, revision, cache, problem, pages, imageBytes, payloadBytes, totalMs, parts: { readMs, planMs, cacheMs, renderMs, storeMs, signMs, otherMs } }` and a `Server-Timing` header. It does the same work as the page. The parts add up to `totalMs`. Record the HTTP status, `payloadBytes`, `imageBytes`, `cache` and `totalMs` of a first open (`miss`) and a second open (`hit`), and the status and size of the page itself (`/admin/bank/sheets/<sheetId>`). The page images load from their signed links after the HTML, so `imageBytes` is what the browser downloads on top of the page.

## Check it with a synthetic topic

`src/lib/workbook-v2-review/fixtures/synthetic-review-topic.json` is an invented level `99` (id `synth-sheet-review`) with one topic and three invented sheets: columns (`synth-review-columns`), bar models (`synth-review-bars`) and word problems (`synth-review-stories`). The unit tests import it into the memory bank.

To check the live page with Aside, copy the file to a folder outside every git checkout (the import refuses a file inside one) and import it: `npm run workbook:v2:bank:import -- --draft <copy>`. Then open `/admin/bank/sheets?level=synth-sheet-review`. Working-copy rows can never be deleted, so the synthetic level stays as a draft level that is never frozen; it is not on the placement ladder (only frozen levels are).

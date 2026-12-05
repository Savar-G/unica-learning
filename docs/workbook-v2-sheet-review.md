# Workbook v2: sheet review

Savar and Cedric review every sheet of the bank's working copy on one admin page (UNI-268, PS 12.1 and 12.2, build step B8). They see both pages drawn in the real templates with 3 seeds side by side. They comment, resolve comments, and approve, ask for changes on or reject one exact revision. Every level is reviewed this way, in full, before it is frozen.

Code: `src/lib/workbook-v2-review/`. Pages: `/admin/bank/sheets` (the sheets of a level) and `/admin/bank/sheets/[sheetId]` (one sheet). Route: `/api/admin/bank/sheets/[sheetId]/review`. Migration: `20261205200000_bank_sheet_review`.

## What a reviewer sees

- **Pages.** Both pages of the sheet for seeds 1, 2 and 3, front then back. Seed 1 starts a day, so its front page has the time log; seeds 2 and 3 do not. The page numbers are those the freeze gives (topic order, odd front pages). A seed that the book builder refuses shows its problems in place of its pages.
- **Decision.** Three buttons for the revision shown: Approve, Ask for changes, Reject, with an optional note. The state of the sheet is the latest decision of its current revision. An approval whose inputs hash is not the current one shows as "Needs a new review", in the list and on the sheet: the same rule as the freeze. The history lists every decision of the sheet, newest first, and marks those of earlier revisions. Each decision also sends the inputs hash of the pages shown (see "What a decision covers") and a request key.
- **Approve needs every page.** The page offers Approve only when all six pages (both sides of the 3 seeds) were drawn and shown. When a seed does not plan, or Storage or the renderer fails, only Ask for changes and Reject are offered. The server does not trust the form: it checks the same rule (`allPagesShown`, through `drawReview` with no renderer). It refuses an approval (409) unless every seed plans and all six images of the inputs shown are in the render cache and get a signed link. A Storage error in any step (list or sign) refuses it too.
- **Comments.** A comment is written on the current revision, about the whole sheet or one seed's front or back (a seed and a side together, or neither). Open comments come first. A comment stays on the sheet after an edit, marked with the revision it was written on. Any admin can resolve a comment once.

The author and reviewer is the signed-in admin's `admin_users` name, else the email. The browser never names them.

## What a decision covers

A sheet's revision covers only its own row. A sheet with a word problem row draws from the level's questions, scenarios and region packs, which have revisions of their own. So an edit of a question (for example, "Today" added to its wording) changes the pages of the sheet and keeps the sheet at the same revision. A revision alone can therefore not show that the reviewer saw the pages.

So each decision names the **inputs hash** of the pages shown (`src/lib/workbook-v2-bank/sheet-inputs.ts`): the SHA-256 of the one-sheet snapshot (level, topic, sheet, and the hash of the word problems when the sheet has a word problem row). The page number and the topic code come from the sheet's place in the level, so they stay out of the hash: a sheet added or retired before this one does not undo its approval.

- `reviewItem` refuses a decision whose hash is not the hash of the current inputs (409: reload the sheet and decide again).
- The decision is stored in `bank_sheet_decisions` with its hash and the level version (`bank_levels.updated_at`) of the rows that `reviewItem` checked the hash against. A trigger locks the level row and refuses the decision (`PT409`) when the level has another version, then writes its `bank_reviews` row in the same statement. So a page decision is never stored without its hash, and never for a level state other than the one checked: an edit that runs between the check and the write (also with a freeze in between) makes the write fail. Every edit gives a new level version: `bank_write_level` sets it, a direct edit of a child row moves it (`bank_touch_level_version`), and a direct edit of the level row itself moves it too (`bank_level_version_forward`: an update that changes the row and does not set a later `updated_at` gets one; an update that changes nothing keeps it).
- The freeze (`approvalProblems`) refuses a sheet whose latest approval of its current revision has a hash that is not the hash of the current inputs (`isStaleApproval`). An approval with no hash (one recorded outside the page) counts as before. The freeze reads each review with the hash of its page decision in one query (a PostgREST embed), so it never reads a page decision as one with no hash. `bank_freeze_level` cannot draw, so it does not check the hash itself; its stale-read check makes it write only the rows that the freeze code checked.
- Each decision names a request key (a UUID that the page makes). The page keeps the key of a decision until it is saved, in `sessionStorage` per sheet, also across a reload; the same decision sent again uses the same key, and another decision (or another note) gets a new key. `request_key` is unique. The store first reads the decision stored under the key: a retry answers it only when it is the same decision in full (sheet, revision, reviewer, decision, note and inputs hash); any other request with that key is refused (409), and nothing is stored. The insert returns the decision itself; nothing is read after it.

## How the pages are drawn

`render-plan.ts` is pure. It makes a one-sheet snapshot of the sheet from the working copy (`frozenSnapshot`, then only this sheet and its topic, and the word problems only for a sheet with a word problem row). Each seed is a one-sheet book (child `sheet-review-seed-N`, attempt 1) that `planBook` plans with every check that needs no drawing. A problem elsewhere in the level never hides a sheet.

`render-cache.ts` sends the pages of every planned seed to the book renderer in one call (one Typst run, six pages), the same `openRenderer` as the book job. The images are stored in the private bucket `bank-sheet-renders` under `<render key>/seed-N-<side>.png`. The render key is the SHA-256 of the cache version, `ENGINE_VERSION` and each seed's `inputHash` (which covers the one-sheet snapshot and the book request). So the same revision is drawn once, an edit of one sheet draws only that sheet again, and an engine change draws everything again. The page shows each image through a signed link of 10 minutes, and each image is stored with `Cache-Control: private, no-store, max-age=0`, so no browser or CDN keeps a copy that can outlive its link. (A lifetime of any length cannot do this: a fetch at second 590 of the link with `max-age=600` stays fresh until second 1190.) On a computer without Typst, or when Storage fails in any step (list, store or sign), the page says the pages could not be drawn; comments, Ask for changes and Reject still work, and Approve is not offered.

The full checks of a drawn book (fit, ink, PDF) are the bank check's job (UNI-270), not this page's.

## Storage

| Table | Holds |
| -- | -- |
| `bank_reviews` | One decision of one revision (existing table). `decision` is `approved`, `changes_requested` or `rejected`. The freeze needs the latest review of the current revision to be `approved`, so a request for changes holds a sheet back as a rejection does. |
| `bank_sheet_comments` | `level_id`, `sheet_id`, `revision`, optional `seed` (1 to 3) and `side` (`front`, `back`), both or neither (`bank_sheet_comments_place_check`), `author`, `body` (1 to 4,000 characters), time. Insert only. A trigger refuses a comment on another revision than the sheet's current one, on a retired sheet, or with the wrong level (`PT409`). It locks the level row for share first, in the order of `bank_write_level`, and reads the sheet row under a key share lock (the lock of its foreign key check), which does not wait for an edit that keeps the key. Every edit also writes the level row, so the level lock orders the comment with each edit, and a comment cannot deadlock with an import or with a direct sheet edit. |
| `bank_sheet_comment_resolutions` | One row per resolved comment (`comment_id` is the key): `resolved_by`, time. Insert only; a second resolve is `23505`. |
| `bank_sheet_decisions` | One decision made on the page: `review_id` (the `bank_reviews` row that its trigger writes), `level_id`, `sheet_id`, `revision`, `reviewer`, `decision`, `comment`, `inputs_hash` (64 hex digits), `level_version` (the level version the hash was checked against; another version is `PT409`), `request_key` (unique UUID; a second insert is `23505`), time. Insert only. |

All are service-role only: RLS on, no policy, no privilege for `anon` or `authenticated`, and only `select` and `insert` for `service_role` (the migration revokes the rest that Supabase's default privileges give). Updates, deletes (also of no row) and truncates are refused for every role, the table owner too (`bank_refuse_change`, `55000`). The comment list reads every comment in pages of 1,000 rows, so a sheet with more than 1,000 comments shows them all. The pages read them with the secret key after `requireAdmin`; the route answers 404 to anyone who is not an admin. The hosted probe `supabase/tests/bank_sheet_review_hosted.sql` checks the rules and rolls back.

## Open time

Target, on Vercel (`sfo1`, the database in `us-west-1`):

- **Cached** (a revision that was opened before): the sheet opens in **under 2 s**.
- **First open of a revision** (six pages drawn): **under 6 s**.

Measure it signed in as an admin, after deploy, with the timing route: `GET /api/admin/bank/sheets/<sheetId>/review` answers `{ httpStatus, sheetId, revision, cache, problem, pages, imageBytes, payloadBytes, totalMs, parts: { readMs, planMs, cacheMs, renderMs, storeMs, signMs, otherMs } }` and a `Server-Timing` header. It does the same work as the page. The parts and the total come from the same clock readings, and each part is rounded at its running sum, so the parts add up to `totalMs` exactly. Record the HTTP status, `payloadBytes`, `imageBytes`, `cache` and `totalMs` of a first open (`miss`) and a second open (`hit`), and the status and size of the page itself (`/admin/bank/sheets/<sheetId>`). The page images load from their signed links after the HTML, so `imageBytes` is what the browser downloads on top of the page.

## Check it with a synthetic topic

`src/lib/workbook-v2-review/fixtures/synthetic-review-topic.json` is an invented level `99` (id `synth-sheet-review`) with one topic and three invented sheets: columns (`synth-review-columns`), bar models (`synth-review-bars`) and word problems (`synth-review-stories`). The unit tests import it into the memory bank.

To check the live page with Aside, copy the file to a folder outside every git checkout (the import refuses a file inside one) and import it: `npm run workbook:v2:bank:import -- --draft <copy>`. Then open `/admin/bank/sheets?level=synth-sheet-review`. Working-copy rows can never be deleted, so the synthetic level stays as a draft level that is never frozen; it is not on the placement ladder (only frozen levels are).

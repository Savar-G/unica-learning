# S4 marking contract

Source: issue #457 and the integration checklist supplied on 5 November 2026.
Base: 89ecf73965eccbf0f59e49401b69cf09a4e12579. PR #640 and PR #657 are included.

D-235 permits implementation. Family release stays off. This change does not set SCAN_PAGES_ENABLED.
Do not release before sample approval, S3a #637, provider privacy verification, the fixed whole-page model comparison, hosted probes, visual approval and independent review.

## Ownership and states

| Record | Owner | State rule |
| --- | --- | --- |
| Photo and crops | Existing scan lifecycle | Terminal deletion or expiry prevents dispatch and application. Physical cleanup follows the terminal record. |
| Job | Family, child, evidence photo | Queued, running, extracted or finished. The photo/family lifecycle supplies terminal refusal. One active worker per family and printed page. A lease takeover invalidates the previous token. |
| Item | Workbook, immutable revision, page, item | One original. Pending items can move to a later job. Finalized items and parent versions cannot be replaced by recognition. |
| Reading | Canonical item and evidence | Bounded text, typed value, model and prompt version. Image expiry preserves it. Child or family deletion removes it. |
| Publication | Canonical item | Durable original event intent. Append-only SHA-256 event key never changes across photos and remains 72 characters for every permitted item ID. Recovery publishes an intent once. |
| Budget | Whole service, UTC month | USD 50. Reported charge or outstanding maximum, including unknown cost. Dispatch admission is atomic. The reservation survives deletion without family or image references. |

Upload processing, calibration and marking share the configured family active-job count under the same family lock. Accepted unsent photos and reservations also count toward the bounded future queue. A worker stores dispatch intent before each transport attempt. It stores validated extraction before applying observations. It resumes stored extraction without another request. Two transport attempts and two job dispatches are the same shared limit, not multiplied limits. A cost with no verified maximum stops dispatch. No enabled production price bound ships in this change.

An answer-marking request contains one metadata-free whole normalized page and local item/region aliases with measured boxes. It contains no separate account, workbook, child or family identifiers, answer keys, printed examples, stored question text, or model authority to score. The one exception is a two-ways method region: it carries the question text, so the model can say whether the work solves it. It never carries the answer. Code checks each reading against trusted packages. An item that code cannot check stays pending or unscored. A two-ways item is marked from both methods and the answer; see [Two-ways marking](scan-pages.md).

## Effective results and follow-on slices

All page and profile readers use the canonical effective observation. `markingEvent` owns eligibility. Raw original events stay append-only. The effective projection replaces marking events by canonical key for profile facts and AI inputs. Skill states receive the same eligible set. Future #458 must use an expected result version, append a correction link and preserve the original reading. It must not append another original event. Future #470 can page canonical results by stable keys; photo expiry is not a history filter. Second tries need separate evidence and never enter this original projection.

Parent solutions are withheld while any item is pending or needs a parent check. This slice exposes no solution content. Parent views show Right, Wrong, Blank, Not scored, Not marked yet, or "Our team is checking this answer." (#715, D-303). Admin detail includes the authenticated photo/crop routes, reading, eligibility, original event link, job state and dispatch cost. No signed image URL is created.

## Falsifiers and proof limits

- Concurrent scans fail the contract if both replace a finalized item or publish two original events.
- A version change fails the contract if an old job overwrites it.
- Deletion or expiry fails the contract if a released response creates a mark, event, derivative or later dispatch.
- Budget tests fail if charges plus outstanding reservations exceed USD 50, including at rollover and after deletion.
- Completion fails if an all-unscored page needs a score, or a parent check counts as complete.
- Privacy fails if a request includes separate identity, keys, examples or unrelated page text. A time-only request sends the two printed box crops and their local aliases.
- Authorization fails if another family or anonymous caller can read images or results.
- Local tests prove only synthetic workflow and local SQL behavior. They do not prove recognition accuracy, hosted permissions, camera readiness, browser layout, provider retention or release acceptance.

## Parent integration

Apply `supabase/migrations/20261105_scan_marking.sql` after the merged scan stack, scan crops, child deletion and profile-history migrations. It creates no enabled price row. Generate `src/lib/database.types.ts` with the normal generator. The three new RPC names and their nullable arguments are intentionally checked against generated types; compilation must fail until those types exist.

`SCAN_MARKING_ENABLED=test-only` permits only server-verified test families and admins. `families` also admits a real family while its child's plan is running ([scan pages](scan-pages.md#families-mode)). Its default is off. Send and the cron use the same worker; there is no parent retry route (its POST was removed on 2026-11-11, unused). Existing `sent_at` photos enter the persisted recovery cursor. Neither the parent result page nor an image GET starts model work. Keep both scanning and marking closed to ordinary families.

A price row needs a verified worst-case charge for one whole image up to its pixel limit, the bounded alias/instruction input, 4096 total output tokens and the configured model. Reserve that maximum separately for each transport dispatch: a job makes at most 8 (its 2 counted dispatches, plus up to 2 clean 429s, a 429 and its retry, for each of its 3 deferrals, #868), and keeps at most 2 of those holds, since a clean 429 frees its hold when it is settled. So one photo holds at most 2 maxima in the monthly cap, and 3 for the moment a dispatch is out before its settle. Record the pricing source, date, calculation and provider settings in its evidence. Do not enter the USD 0.02 target as the maximum. No verified bound was supplied or invented here. The Haiku comparison still needs the same fixed synthetic whole-page set, thresholds and global ledger admission. No paid comparison ran in this task.

The job's `blocked_reason` records budget, off, unverified-price, exhausted-attempt (`attempts`), `pending` or `unfinished` states. `unfinished` (scan edge sweep, 2026-11-14) finishes a job whose every answer read blank, with nothing applied: no final mark, no event, and the page's items let go; a later photo of the page marks it. A final mark, a blank included, is never read again. See [Blank or unfinished pages](scan-pages.md#blank-or-unfinished-pages). `pending` means the photo waits for a later run, which the recovery job gives it within 15 minutes: the call did not start (too little time left, #726), the model call failed, or the provider answered a clean 429 (a deferral, below). The parent sees "Not marked yet" for it, never "Could not mark", which only an `attempts` job (or a rejected photo) shows. A hold releases the worker lease without resetting its dispatch count.

Clean 429s (#868, migration `20261114023202_scan_marking_clean_failures`). `src/lib/scan-marking-failure.ts` reads each transport attempt's HTTP answer, never the model's output. Only a 429 whose body is OpenRouter's own error envelope (the evaluation's `clean429` rule: no cost, generation id or usage at any depth) is clean. A 429 waits before its retry: its `Retry-After` (whole seconds or an RFC 7231 IMF-fixdate; anything else is read as none), else 2 s (`MARKING_RETRY_WAIT_MS`), at most 10 s (`MARKING_RETRY_WAIT_CAP_MS`), and only when 20 s of the call's time is left after the wait (`markingRetryWait`); otherwise there is no retry now. `settle` sends the 429's status and body; the database checks the body again (a body it cannot read as JSON is not clean), and only then records `scan_marking_dispatches.clean_failure = 'rate-limit'`, frees the hold (`charged_micros` 0) and answers `"clean"`. Such a dispatch does not use up one of the job's two dispatches. The run defers the photo only on a clean 429 the database confirmed: the job waits as `pending`, and `scan_marking_jobs.deferrals` counts it; `defer` spends a deferral only when the job's latest dispatch is a recorded clean 429, else it pauses the job as `pending`. After 3 deferrals (`MARKING_MAX_DEFERRALS`) the next one sends the unread items to our team, as `attempts` does. A job has at most 8 dispatches in all (`MARKING_MAX_TRANSPORT_DISPATCHES`: 2 counted plus 2 clean 429s for each of the 3 deferrals, so every deferral is reachable); `src/lib/scan-marking-limits.test.ts` checks that the migration uses the same 2, 3 and 8. A time-out, 408, 5xx or lost answer may have been charged: it uses up a dispatch and keeps its full hold, exactly as before #868, and so does a 429 the database did not accept, or one whose settle failed. A rate limit is the provider limiting us, not the photo: the recovery run stops at the first photo deferred on one, or refused for its dispatch count right after one (a budget, price or switch refusal moves on to the next photo as before), (`onRateLimit`, logged as `rate_limited` with its `retry_after_s`), so the queued photos keep their deferrals for the next run. A job that never finished on a photo that has since expired or gone can never be marked: the history shows its page as "Could not mark" and keeps it in the admin `failed` filter, unless a sent retake of the page can still mark it (a retake never sent cannot). A job waiting as `pending` reads "Not marked yet" to everyone, and is never in a parent's failed filter. Admins see it in the `failed` filter unless the job's own latest dispatch is a clean 429 settled within `DEFERRAL_FRESH_MS` (20 minutes: one recovery interval plus a run), so a job held by time-outs, 5xx answers or a call that never started stays visible; a closed plan (`off`) is no failure. The history and monitor reads (`scan_marking_command`, replaced by the same migration) give each job its `lastDispatch` (`cleanFailure`, `settledAt`); a monitor spend row carries `cleanFailure`, and a clean 429 reads `deferred`, not `failed`, so admin costs keep throttling apart from marking failures. A cancelled call ends its 429 wait at once, sends no retry and defers the photo. A settle that fails twice is logged once, with no ids; its full hold stays. A budget hold preserves the photo and every pending answer. Reconciliation never shifts a charge to another month. The UTC month is read after the budget lock.

**No parent mark changes (2026-11-14, Cedric).** A parent cannot change a mark; only our team can, through `admin_set_scan_mark` on `/admin/scans`. `PATCH /api/account/scans/<id>/marking` answers 403 `refused` to every request and records nothing; the page results show no "Change this mark". The service-only `scan_marking_command` keeps its `change` action (parents never had a grant on it, so the route refusal is enough), and parent changes made before this date stay in `scan_mark_changes`; only admins see that history (`/admin/scans/<id>`), and the parent page results no longer show "Mark changes". The rest of this paragraph is the S5 record as built.

S5 (#458) added `PATCH /api/account/scans/<id>/marking`. The body is `{ itemId, version, result }`, where `result` is `right`, `wrong` or `blank`. The parent session and photo bind the family, child, workbook, page and immutable print revision. The crop uses the canonical observation's evidence photo. A retake does not substitute its new writing for the original crop. The server checks that evidence photo's current expiry before it offers the crop. The service-only command locks the canonical item and checks its current version. A conflict returns HTTP 409 with the current page. A successful change increments the item and child marking revisions. It preserves the original event, reading, typed values, model and prompt. It appends `scan_mark_changes` in the same transaction. The history has both version links, the previous record, the new observation, the parent and the server time. Only family or child deletion removes these records through the existing cascades.

For #470, `MarkingStore.effective(parent, child)` reads canonical rows with keyset pagination, through the service-only RPC and current family/child checks. `effectiveMarkingEvents` projects the current result over the append-only original event. `effectiveSkillMarks` uses the same published eligible set. Read prior photo extractions as evidence, not extra originals. S5 implements the parent correction action. Second-try collection, the final marks dashboard, reminder episodes and new workbook snapshots remain outside this slice.

The new family-owned tables are `scan_marking_jobs`, `scan_marking_items`, `scan_marking_revisions` and `scan_marking_dispatches`. Each has direct child/family cascades and both write fences. No bucket or file path was added. Existing photo/crop cleanup and deleted-folder guards remain in use. The global `scan_marking_spend` table keeps only a random dispatch id, UTC period, model, amounts and times after a family is deleted. Its family-owned link is removed. It holds no child, family, workbook, photo, text or file reference. This prevents deletion from releasing an unknown provider charge. Retention clocks and anonymous test-copy serializers are unchanged.

Local reproduction uses a fresh disposable database per run. The runner refuses network addresses and non-disposable database names. Start a local PostgreSQL cluster with only a Unix socket under `/tmp/pd457-pg-*`. Create a fresh database whose name starts with `pd457_`. Run `SCAN_MARKING_SOCKET=<socket directory> SCAN_MARKING_DATABASE=<fresh database> node supabase/tests/scan_marking.cjs --bootstrap`. The runner loads actual production functions and triggers with reduced dependency tables. It also runs `supabase/tests/scan_marking.sql` and confirms rollback. This proves no hosted permission, signed-URL API, real worker credential or physical camera behavior.

## Hosted schema verification after review fixes

The private schema was applied as `20261106001050` (`scan_marking`). The calibration cleanup compatibility correction was applied as `20261106001331` (`scan_calibration_previous`). The normal type generator refreshed `database.types.ts` after both applications. No marking price is enabled.

The hosted catalog confirms RLS on all seven new tables, no browser or direct service-role writes, service-only write RPCs, empty function search paths, and both family/child fences and cascades on all four family-owned tables. The hosted rollback probe `supabase/tests/scan_marking_hosted.sql` reached `SCAN_MARKING_HOSTED_PROBE_OK`, left zero probe families, and verified the real role boundary, bounded UTF-8 item key, expired outbox recovery, prior calibration lease, child cascade and sibling preservation. Synthetic geometry in that probe is not camera or calibration acceptance.

Local SQL now has 38 passing cases, including concurrent profile-save recovery after image expiry/deletion, no dispatch/reservation after a budget-lock wait crosses a deadline, and calibration/normalization/marking sharing the active count in both orders and concurrent calls. Review-page mastery uses the frozen Friday 5, Mixed and Show what you know parts.

S4 does not replace `send_scan_photos`. The other controller's `scan_sent_check` migration (`20261106001155`) stays installed. The post-change Send definition hash is `ed3be6821e4bec1d105dd5b68da78321`.

Browser evidence uses synthetic result props in the actual dashboard frame and result component at 390, 820 and 1280 pixels. It verifies layout, state text, wrapping, focus and native refresh behavior. It does not verify real authentication, Storage HTTP endpoints, admin image delivery, camera inputs, provider recognition or deployed scheduling. Those release holds remain.

The S4 sheet-check guard was applied as `20261106003403` (`scan_marking_sheet_check`). An earlier Send and a `ready` label are insufficient. New work discovery, frame loading, claim, dispatch, extraction and application require numeric `result.sheetCheck >= 1`. The function share-locks the current calibration after the photo lock, so a recheck/refusal cannot change it during a fenced operation. Existing committed publication/profile recovery remains independent of image availability. The application frame reader checks the numeric version as well. Legacy absent/null/string/zero/fractional-below-one/malformed values are refused; versions 1 and 2 are positive controls. No Send function is replaced.

PR637 is integrated from main b22a7ad640506c62327b744fcf4a809983959ada. Its recheck path now shares S4 admission through scan_recheck_admission (20261106005438), without changing Send. The combined local SQL suite has 48 passing cases. See .design/experiments/r457/integration-pr637.md for the failing-before cases, hosted rollback proof and remaining release limits.

## S5 migration and verification

Apply `20261106_scan_mark_changes.sql` after `20261106_scan_marking_sheet_check.sql` and the merged `20261106_scan_recheck_admission.sql`. S4 and its profile and deletion dependencies must already exist. Then run `npm run db:types`. The implementation child did not apply hosted migrations or change generated types. Root owns these steps before deployment.

The migration renames the deployed automatic command and puts a service-only wrapper at its existing name. All automatic operations still run the same photo, lease and sheet-version guards. The parent change branch does not read Storage or require an active photo. It cannot restore an image or dispatch AI. It accepts scored or pending required items. It refuses unscored or unavailable items. Trusted print eligibility still decides mastery. Parent judgment never records a child's second try.

Page results, profile facts, skill states and future planner inputs use the existing effective-result projection. That projection counts the canonical original once. Parent changes clear effective mistake and stuck-step causes. Raw original events and previous profile inputs remain unchanged. The existing profile save compares the marking revision and build token. A late save cannot replace facts from a newer change. Event publication and the profile rebuild use durable outbox and revision records. The existing recovery cursor retries them after a process failure, including after photo expiry. A facts-only save keeps the marking revision pending when skill-history reads or writes fail. That retry flag commits with the facts and stays on any later AI findings save. The parent receives a saved status with `recoveryPending` when these later steps fail.

Admin scan detail reads correction history in pages of 100 rows. Follow More changes until the page is empty. No image expiry filter applies. This history is service-only. Browser roles have no direct table or RPC access. The new table has RLS, family and child write fences, and cascading family and child foreign keys. No bucket, provider call, retention deadline or anonymous-copy field was added.

For local proof, use a fresh disposable database on a dedicated Unix socket under `/tmp/pd457-pg-s5-*`. Run the S4 fixture first, then the S5 runner:

```bash
SCAN_MARKING_SOCKET=/tmp/pd457-pg-s5-EXAMPLE SCAN_MARKING_DATABASE=pd457_s5 node supabase/tests/scan_marking.cjs --bootstrap
SCAN_MARKING_SOCKET=/tmp/pd457-pg-s5-EXAMPLE SCAN_MARKING_DATABASE=pd457_s5 node supabase/tests/scan_mark_changes.cjs
```

The S5 runner uses the public PATCH handler, production service action, canonical store, effective projection and public profile rebuild. It replaces authentication and persistence transports with local synthetic seams. Production SQL owns versions, history, publication acknowledgment, profile compare-and-set and deletion fences. It sends no network request. `--installed` repeats the S5 cases without applying its migration again. `--old-code` loads the base route from `f3133376535b3c96f4c81f62f1f8d1cc80322a23` and must fail because that route has no parent correction action.

Local evidence does not prove hosted RLS, Storage APIs, actual worker credentials, provider retention, recognition accuracy, camera behavior, rendered layout or human approval. Keep marking and dashboard family release off. Root owns the exact full done gate and these release checks.

## S8 history migration and local proof

Apply `20261106_scan_page_history.sql` after the merged S5 `20261106_scan_mark_changes.sql`. The earlier S4, sheet-check and recheck-admission migrations must already exist in that order. The new migration adds two lookup indexes. It renames the complete S4/S5 command to `scan_marking_saved_command`, revokes its direct execution, and adds service-only history/monitor branches at the existing RPC name. All other actions delegate to the saved function. It does not replace Send, automatic marking, publication, profile recovery, the correction action or their write guards. There is no new retained table or bucket.

Root applies and verifies the migration on the hosted project, then runs `npm run db:types` and checks the final build. The implementation child does not access hosted services or edit generated types. The existing RPC signature lets the local build retain generated-type checks without a type override.

Local reproduction uses one disposable PostgreSQL cluster with only a Unix socket under `/tmp/pd457-pg-s5-pd470-*`. Run S4 bootstrap and S5 first. Then run the new probe:

```bash
SCAN_MARKING_SOCKET=/tmp/pd457-pg-s5-pd470-EXAMPLE SCAN_MARKING_DATABASE=pd457_s8 node supabase/tests/scan_marking.cjs --bootstrap
SCAN_MARKING_SOCKET=/tmp/pd457-pg-s5-pd470-EXAMPLE SCAN_MARKING_DATABASE=pd457_s8 node supabase/tests/scan_mark_changes.cjs
SCAN_MARKING_SOCKET=/tmp/pd457-pg-s5-pd470-EXAMPLE SCAN_MARKING_DATABASE=pd457_s8 node supabase/tests/scan_history.cjs
```

The S8 probe adds only the reduced fixture's missing metadata columns. It applies the real migration and runs the real lean history adapter and public projection against synthetic canonical marks, retakes, jobs and cost records. It compares the complete prior command and Send function bodies. It exercises more than 100 pages, correction races, image expiry, scoped parent/Admin reads, browser-role refusal, family/child freezes and deletion. No image or model dependency enters the history reader. No paid dispatch or hosted request runs.

The monitor's spend outcome is the saved job outcome for each linked dispatch. It is not a provider attempt log. Reported cost, unknown reservations, logical jobs and adapter attempts stay separate. After family deletion, the anonymous global ledger continues to hold unknown charges. Local SQL proves these calculations and refusals on reduced dependency tables. It does not prove the hosted catalog, Storage policy enforcement or real worker permissions.

## No parent judging: team marks (#715, D-303)

The AI marks every answer and no screen asks a parent to judge one. Since 2026-11-14 a parent does not change a finished mark either: only our team does. A parent can take another photo of the page.

- Not read yet: the item says "Not marked yet" and has no control. Page history says "Not marked yet".
- Unsure: the AI read the item (the row has a model, or the observation holds a reading) without a sure result, or the item is an old format a person marks. The item says exactly "Our team is checking this answer." Only a reading the AI marked blurry or cut off adds that reason and "You can also send a new photo of this page." Page history says "Our team is checking". One rule: `waitsForTeam` in `src/lib/scan-marking.ts`, and the same condition in `admin_scan_team_queue` and `admin_set_scan_mark`.
- The PATCH route refuses every parent change (403, 2026-11-14).
- `/admin/scans` lists the answers waiting for our team, oldest first, with the total and a link to each scan. A waiting answer with no saved photo says so and has Right, Wrong and Blank in its row, except one rule (`teamMarkNeedsPhoto`, the same in `admin_set_scan_mark`): an answer that counts toward progress and has no learning event yet needs a photo, because its event must name the photo it came from. Its row says it cannot be marked here and to ask the family for a new photo of the page, and the function answers `no_photo` and saves nothing. `/admin/scans/<photo>` has "Answers for our team to mark" with Right, Wrong and Blank. `POST /api/admin/scans/marks` (body `{ item, version, result }`) calls `admin_set_scan_mark` with the admin's own session; the function checks `public.admin_users`, locks the item, checks its version and that it still waits for the team, and appends a `scan_mark_changes` row with actor `admin` and `admin_id`, in the same transaction as the item update and the marking revision. The route then publishes the event and rebuilds the profile with the server key, the same way as after a parent change. Progress history reads the row as a person's mark. A parent can change a team mark afterwards.
- Write-words: code decides whether the reading names the key (`src/lib/scan-marking-words.ts`). A number name in an ordinary form (with "and" only after hundred or thousand, hyphens, case, spacing, run together) is right; a different number is wrong; a misspelling counts only when it is in the short closed list `KNOWN_MISSPELLINGS` (fourty, ninty, ninteen, eightteen, twelv, fivety, fivty, fiveteen, hundered, hunderd), and then follows `MISSPELLED_NUMBER_NAME` (right until Savar answers); any other word, a real word such as "fifths", "sixties" or "tens" included, makes the reading unsure. Nothing is guessed from how close a word is. A word key needs the same words (only case and spacing are ignored); true/false, even/odd and yes/no opposites are wrong.

Migrations: `20261107204619_scan_team_marks.sql` (additive: `admin_id`, the team list index and the two admin functions; applied) and `20261107211637_scan_mark_changes_team_actor.sql` (widens the actor check to `parent` or `admin`; applied). Before the second, a team mark failed on its insert and saved nothing. `20261107213302_scan_team_mark_followups.sql` (applied; function bodies only): `parent_explanation_command` counts a person's mark as finished for actor `parent` or `admin`, so a team mark no longer blocks the page's explanations (an answer still needs a sure reading to be explained, as for a parent mark), and the two admin functions use the one waiting rule. `20261107220421_scan_team_mark_no_photo.sql` (applied; function body only): `admin_set_scan_mark` answers `no_photo` instead of raising. Local checks on a disposable Postgres: `supabase/tests/scan_team_marks_stub.sql` and `node supabase/tests/scan_team_mark_explanation.cjs`.

## Route (#900, D-337)

Production marking sends a page photo to Claude only on `anthropic` or `azure/global`, in that order, with no fallback to other endpoints and both Google endpoints ignored (`MARKING_CLAUDE_ENDPOINTS` in `src/lib/scan-marking-ai.ts`). Google Cloud's terms do not allow its generative AI in a service likely to be used by people under 18. On 2026-11-13 both endpoints listed the same price as `google-vertex/global`, the endpoint the 2026-11-07 price proof was made for, so the enabled `scan_marking_prices` maximum still bounds a request; `azure/us` costs 10% more and is left out. A model that runs only on Google has no production client. The evaluation tools keep the pinned endpoints of `data/scan-marking-models.json` and pass their own route.

## Workbook v2 marking (UNI-143)

The marking worker reads the exact item's answer and parts from `workbook_item_answers`. It binds each record to the family, child, workbook, page, printed revision and question before claim. The compatibility package supplies the existing Maya and parent answer views. The v2 teaching reference records the issued sheet and attempt. Its first-try marks feed the sheet-result rebuild.

On the first page of a day, the answer-marking request also reads the two visible time boxes. The time log has local aliases and produces no answer observation or learning event. When no answer needs reading, the worker can send an optional request with only the Start and Finish box crops. It verifies both boxes against the print layout and uses the saved, straightened image at the print size. If either crop is missing, invalid, or cut off, the worker skips the optional request. A blank needs two visibly empty boxes. A failed or skipped read gives `unclear` and preserves a valid reading.

Each optional attempt reserves and settles against the shared UTC monthly marking budget (D-208), including retries. A confirmed clean 429 releases its reservation. An unknown charge keeps the full reservation. If the budget refuses admission, the worker sends no optional request and preserves the saved marks. Check shared remaining capacity in the scan marking monitor when optional captures increase.

### Drawn lines (UNI-302)

Levels 9 to 12 can print `line-graphs-1x3`: each question has its answer box and a coordinate grid. Two lines on one grid are labelled ① and ②. The publisher stores the grid as a `drawing` region with its key (`LineGraph`, `src/lib/workbook-v2/line-graph.ts`). The key holds 3 lattice points per line, computed from the issued question and never from the boxed answer. The marking worker binds the drawing only when the stored key equals the key computed again from `workbook_item_answers.shape` and `params`, the grid is inside its question, and it does not overlap an answer reach. A book without drawing regions is read as before.

The reader gets the grid's origin and size, never its key. It reports each stroke as a label and 3 points (and the label's centre for two lines). `readDrawing` (`src/lib/scan-marking-drawing.ts`) then checks the straightened page in pixels:

- The printed grey rules must be at their contract places. If not, the issue is `alignment`.
- No pixel on a printed rule or axis is child ink. Each band is the rule's printed width (1.35 pt, or 2.5 pt for the x and y axes) plus 1.5 image pixels on each side. A shadow, a crease or heavy toner can make a rule as dark as pencil, so a dark rule is never a stroke, a label or a reason for a blank to fail.
- Each claimed stroke must be ink along its length, so a claimed line on an empty grid is never scored. Points that lie on a rule with no ink beside them show nothing. At least a third of the points along a stroke must show, so a stroke drawn on a rule or an axis (every flat line, y = k) stays pending for the team. A blank needs the reader's blank and no ink.
- Each key point within 0.24 cells of the read line (with 2 key points that are not clear paper) is right. The read line can sit up to the ink radius (0.17 cells) from the pencil, so the pencil itself can be about 0.30 cells from a key point and still be right. A key point at least 0.45 cells from every line that the ink allows is wrong. Anything between, or a missing or unclear label, stays pending for the team.
- Extra ink of up to about one cell of stroke (a stray mark) is ignored. More extra ink makes the drawing pending (`multiple-marks`).
- With two lines, code checks that each label is ink near its own line, but not which digit it is. When each line is right for the other line's key, the drawing stays pending instead of wrong, because a misread label gives the same reading.
- A grid not wholly inside the photo is `cut-off`, is never sent to the reader or the second look, and stays pending. An `alignment` or `read-failed` grid is not sent to the second look either: the second reading sees the same pixels, so it cannot settle it.

**Unsure wins over wrong.** The same rule applies to the lines of one drawing and to the parts of an item: any unsure part keeps the result unsure (pending). Otherwise one wrong part makes it wrong, and every part must be right for right. The drawing counts as one more part of the item: a right box never hides a wrong, missing or unsure line, and a right line never hides a wrong box. A wrong box beside an unsure line stays pending.

The tests use synthetic straightened scans only. A physical-photo check of real pencil lines is still needed.

### Time log rules (UNI-246)

`readTimeLogCapture` in `src/lib/scan-marking-time-log.ts` is the one shared reading of a time log. The marking worker calls it, and the level-test booklet (UNI-254) must call it for its start and end times. Its input is the text of each box: `""` for an empty box and `null` for a box that could not be read. It gives a reading state (`read`, `blank` or `unclear`), the text of each box as read (also when the state is `unclear`), the resolved clock times as minutes of the day, and the minutes as a whole number.

- Two empty boxes give `blank`.
- A time is `H:MM`, with or without `am` or `pm` (`a.m.` and `p.m.` also). A time without am or pm can mean two clock times. The reading takes the pair where the end comes after the start with the fewest minutes between them, across noon or midnight when needed. For example, "11:50" to "12:10" is 20 minutes, and "11:50 pm" to "12:10 am" is 20 minutes.
- A box that cannot be read, an end that is not after the start, or minutes outside `TIME_LOG_MINUTES` (1 to 90 minutes) give `unclear`. Two times written in the wrong order give `unclear` only when no reading puts the end after the start within the range: "9:23" to "9:05" is `unclear`, but "11:50" to "1:10" reads as 80 minutes (11:50 am to 1:10 pm).
- The database copies the range: `recover_scan_time_log` saves a queued `read` outside 1 to 90 minutes as `unclear`, so it never replaces a `read`. The test of `scan-marking-time-log.ts` fails when the two ranges differ.
- The minutes are never scored. A bad or missing time log never changes or holds back the page's marks.

`workbook_time_logs` keeps one row for each book day (`workbook_time_logs_day_key`). A later photo of the day's first page never adds a row. It changes the day's reading by these rules (migration `20261202045436_workbook_v2_time_log_retake`):

- A later `read` replaces any earlier reading, an earlier `read` included.
- A later `blank` or `unclear` never replaces a `read`. A good reading is kept.
- A later `blank` replaces an `unclear`. A later `unclear` fills only a day that has no reading yet.

Only the newest photo can write: a page has one active photo (`scan_one_active_page`), and recovery needs a saved photo, so the capture of a replaced photo is cleared without a write. The day stores the minutes and the text as read, not the resolved clock times.

A parent can retake a sent page when its marking ended `unfinished` (`retakeCandidate` in `src/lib/scan-retake.ts`). A fully marked page is ineligible for an ordinary parent retake.

The worker commits the answer extraction and the normalized capture under the same lease. The scan recovery run calls `recover_scan_time_logs` in a separate transaction after it finishes answer work. The sweep tries up to four due captures. Its cursor moves past busy families or rows and wraps to the oldest due capture. A failed time-log write sets a one-minute retry. The same family, child and print checks apply. Recovery clears the pending data after the write succeeds or the capture becomes ineligible.

Apply the time-log migration `20261202045436_workbook_v2_time_log_retake` before deploying the UNI-246 worker. For rollback, roll back all marking workers before any database downgrade. Keep the updated recovery function installed while pending corrections finish. Before a database downgrade, verify that no corrections remain in `scan_marking_jobs.pending_time_log`. The older function clears a pending correction when a day already has a valid reading. Reinstalling the newer function cannot replay a cleared correction.

Apply the UNI-143 migrations before deploying the worker. An older worker can still mark v1. Run `supabase/tests/workbook_v2_scan_marking_hosted.sql` as the database owner through the Supabase Management API SQL endpoint, or with `psql -X -v ON_ERROR_STOP=1 -f supabase/tests/workbook_v2_scan_marking_hosted.sql`. The probe calls recovery only for the photos that it creates. The exact `WORKBOOK_V2_SCAN_MARKING_PROBE_OK` exception confirms success and rolls back the probe. Treat every other result as a failure.

Run the global queue probe only on a fresh disposable PostgreSQL database. Use a Unix socket under `/tmp/pd457-pg-uni143-*` and a database named `pd457_uni143_*`. Run these commands from the repository root.

```sh
export SCAN_MARKING_SOCKET=/tmp/pd457-pg-uni143-EXAMPLE
export SCAN_MARKING_DATABASE=pd457_uni143_final
node supabase/tests/scan_marking.cjs --bootstrap
fixture="$HOME/Library/Application Support/Unica Learning/UNI-143/reduced-fixture.sql"
psql -X -1 -v ON_ERROR_STOP=1 -h "$SCAN_MARKING_SOCKET" -d "$SCAN_MARKING_DATABASE" \
  -f "$fixture" \
  -c 'alter table public.scan_marking_jobs add column escalation jsonb' \
  -c 'alter table public.scan_marking_dispatches add column clean_failure text' \
  -f supabase/migrations/20261127222236_workbook_v2_publish_keep_contract_checks.sql \
  -f supabase/migrations/20261129020826_workbook_v2_scan_marking.sql \
  -f supabase/migrations/20261129024811_workbook_v2_scan_time_log_recovery.sql
node supabase/tests/workbook_v2_scan_time_log_queue.cjs --prior
psql -X -1 -v ON_ERROR_STOP=1 -h "$SCAN_MARKING_SOCKET" -d "$SCAN_MARKING_DATABASE" \
  -f supabase/migrations/20261129033302_workbook_v2_scan_time_log_queue.sql
psql -X -1 -v ON_ERROR_STOP=1 -h "$SCAN_MARKING_SOCKET" -d "$SCAN_MARKING_DATABASE" \
  -f supabase/migrations/20261202045436_workbook_v2_time_log_retake.sql
node supabase/tests/workbook_v2_scan_time_log_queue.cjs
```

# Assessment v2: report email and email-link claim (UNI-345)

Status: phase 2 (app code) on branch `site/uni-345-parent-screens`. The migration
`supabase/migrations/20261205204308_assessment_v2_report_claim.sql` is applied in Production (2026-12-05, hosted probe
`PROBE_OK`). Phase 2 built the report email, the send route, the token report view, `/start/save` and its button, and the
family-deletion drop (code map below). The Supabase Auth calls of the button are not yet checked on the hosted project
(see the end). Privacy decision: D-349 (approved by Savar 2026-12-05), which changes D-348 for this case; `/privacy`
discloses it.

Savar's decisions (2026-12-05): a new account made by the link asks only for the parent's first name (no phone); a known
account with exactly one child of the typed first name reuses that child, otherwise a new child is added; the link works
7 days (until the unclaimed test is deleted); a signed-in parent gets the report at the account's email, shown read-only
instead of the email field; the email holds a short report summary with the child's first name and the link.

## The two paths

After the child's End screen the parent gives an email, then the region and the three goal answers (UNI-345 screens).

| Who is on the device | What happens |
|---|---|
| A signed-in parent with a confirmed email | The UNI-318 claim saves the test to that account at once. The report email goes to the account's email, with a link to `/account/report/<id>`. No pending row, no claim link. |
| Anyone else (signed out, or signed in with an unconfirmed email) | The server stores a **pending claim** and emails the report with a claim link. The report shows on screen at once through the attempt token. Clicking the link signs the parent in (a new account for a new email, the existing account for a known email) and saves the test with the child's first name, region and goals from the screens. No code to type. |

In both cases the banner over the report says "A copy is in your inbox too." only when the send answered `sent`.

## Where the data lives

`public.assessment_v2_pending_claims`, one row per attempt (primary key `attempt_id`, foreign key to the attempt with
`on delete cascade`). Service role only, row-level security on.

| State | Columns that hold data |
|---|---|
| open (`closed_at` null) | `email` (trimmed, lower case), `first_name` (1 to 40, trimmed), `province`, `country`, `subdivision`, `learning_goal`, `math_feeling`, `math_help`, `link_token_hash`, `link_expires_at`, `send_count`, times |
| closed (`closed_at` set) | only `link_token_hash`, `link_expires_at`, `send_count`, times. Every personal column is null (check `assessment_v2_pending_claims_state_check`). |

`public.assessment_v2_report_sends` keeps one row per signed-out report send inside the global window, with only its
time (like `assessment_v2_resume_sends`).

## The link

- **Secret.** 32 random bytes, base64url (`newToken()` in `src/lib/sign-in-link.ts`). The database keeps only the
  SHA-256 hash (`link_token_hash`, unique). It is never the attempt token.
- **Life.** `link_expires_at = min(now + 7 days, started_at + 7 days)`, so in practice the moment the unclaimed attempt
  is deleted. The row goes with the attempt, so a link can never outlive the data even if the caller computes it wrong.
- **One link at a time.** Each new send replaces the token: only the newest emailed link works (a typo fixed on the
  screen kills the link that went to the wrong address).
- **Single use.** Any claim closes the row. A closed row answers `used` and signs no one in.
- **Opening the page changes nothing.** `/start/save?t=<token>` (planned; `/start/*` sends no referrer) shows what will
  be saved and one button, as `/sign-in/link` does, so a mail scanner cannot use the link. The button posts to
  `/api/assessment-v2/claim-link/use` with the same-origin check of the sign-in link route.

The button's steps (built; see "Phase 2 code"):

1. Hash the token and read the row. Not open, past its time, or unknown: back to the page, which says why.
2. Find the Auth user of the row's email, or create it with the email confirmed. If it existed with no parent row (a
   half signup), set a password nobody knows first (finish rule 2 in `src/app/api/account/finish/route.ts`).
3. Take `claim_family_finish` for that user (one finish at a time), call `assessment_v2_claim_by_link`, let the claim go.
4. On `claimed` or `already_claimed_by_self`: start the session the way `/api/account/sign-in-link/use` does
   (`generateLink` magic link, then `verifyOtp`), then open `/account/report/<id>?ready=1`.
5. Any refusal: back to the page with the refusal (see the state grid). `name_required` shows the name field.

`assessment_v2_claim_by_link` answers `claimed`, `already_claimed_by_self` (with `childId`, `reportOnly`, `attemptId`,
`createdParent`), or `unknown`, `used`, `link_expired`, `email_mismatch`, `name_required`, `unavailable`, `busy`,
`not_found`, `expired`, `not_completed`, `already_claimed`, `child_not_found`, `too_many_children`. Every refusal leaves
no parent row, no child and the link open.

## Limits

Each signed-out send is counted by `assessment_v2_record_report_claim` before the email goes: at most 3 sends an
attempt (`send_count`) and at most 20 across all attempts in 10 minutes (one advisory lock, like the resume email). A
refused send writes nothing and sends nothing; the screen still shows the report. A new account through a link goes
through `create_family`'s lock, its deletion fence and its cap (20 new families in 10 minutes). The signed-in path sends
one email after a `claimed` answer only (a retried claim answers `already_claimed_by_self` and sends nothing).

## Deletion

| Event | What goes |
|---|---|
| The unclaimed attempt reaches 7 days (`delete_expired_unclaimed_v2_attempts`) | the attempt, its answers and its pending row (cascade) |
| The attempt is claimed (any path) | the pending row's personal columns, in the claim's transaction |
| Family deletion | the family's attempts as before; it also calls `assessment_v2_drop_pending_claims_for_email(<parent email>)` for open rows with the family's email |
| Child deletion | the child's attempts and their closed pending rows (cascade) |

## The report before any account

The attempt token (in the tab's storage, never in the address) lets its holder see the report while the attempt is
completed, unclaimed and has an open pending row. Phase 2 added `GET /api/assessment-v2/attempts/[id]/report` (token in
the header, like the other attempt routes) and a loader that takes the child facts from the pending row (first name,
region) instead of `children`. The screen renders `V2ReportCard` under the banner, without a navigation. Once the
attempt is claimed, the token view answers "This report is saved to an account. Sign in to see it." The view never
holds the flags.

## Send log

Kind `assessment_v2_report` is in both `email_sends` checks and is a secret kind (the signed-out email holds the claim
link): the row keeps only the kind, the time, the family (signed-in path), the outcome and Resend's id. Phase 2 added it
to `PARENT_SEND_KINDS` and `SECRET_SEND_KINDS` in `src/lib/email-send-kinds.ts`. Logs print only the outcome, never the
address or the link.

## Rule table

Source `orchestrator` marks a choice of this design that Savar has not confirmed (see Open questions).

| ID | Rule | Source | Must pass | Must stop | Test |
|---|---|---|---|---|---|
| RC-1 | New tables and functions are service-role only; functions are security definer with `search_path = ''` | AGENTS.md, brief | service role runs them | anon or authenticated reads or runs them | probe RC-1 |
| RC-2 | An open row holds the email (lower case), first name, region and goals; a closed row holds none of them | Savar 2026-12-05; D-349 | open row with all answers | closed row with any personal column; mixed-case email | probe RC-2 |
| RC-3 | A pending claim is recorded only for a completed, unclaimed attempt whose token the caller holds | brief; UNI-318 | completed, unclaimed, right token | in progress, expired, claimed, missing, wrong token | probe RC-3; `report-send.test.ts` (RC-3) |
| RC-4 | A new send replaces the link token | orchestrator | newest link | an older link of the same attempt | probe RC-4, RC-6 |
| RC-5 | 3 sends an attempt, 20 in 10 minutes globally; a refused send writes and sends nothing | brief ("like the resume email") | sends 1 to 3 under the window | 4th send; a full window | probe RC-5; `report-send.test.ts` (RC-5, with `fast-check`) |
| RC-6 | A replaced link answers `unknown` | orchestrator | - | claim with the old token | probe RC-6 |
| RC-7 | The link works until `min(now + 7 days, started_at + 7 days)` and never outlives the attempt | orchestrator | before the time | after the time; after the cleanup | probe RC-7, RC-15; `report-send.test.ts` (RC-7, `fast-check`) |
| RC-8 | The link claims only to the Auth account of the row's email, never to the device's session | Savar 2026-12-05 | the row's email (any case) | another email | probe RC-8; `claim-link.test.ts` (RC-8) |
| RC-9 | New email: new account, parent row, child from the saved answers. Known email: that account; the chosen child or a new one | Savar 2026-12-05; child choice orchestrator (Q3) | both | - | probe RC-9; `claim-link.test.ts` (RC-9, decision 3, `fast-check` for the name match) |
| RC-10 | A new account needs the parent's name (2 to 120) | `parents.name` check; Q1 | name given | no name (answers `name_required`, writes nothing) | probe RC-10; `claim-link.test.ts` (RC-10: no Auth user before the name) |
| RC-11 | A new family through a link passes `create_family`'s lock, deletion fence and cap | #82, D-093 | under the cap | cap reached (`busy`); family being deleted (`unavailable`) | probe RC-11 |
| RC-12 | A refused click leaves no parent row, no child, and the link open | orchestrator | - | half family after a refusal | probe RC-12; `claim-link.test.ts` (RC-12) |
| RC-13 | Any claim (link or signed-in) closes the pending row in the same transaction | D-349 | closed after claim | open row on a claimed attempt | probe RC-13; `report-send.test.ts`, `claim-link.test.ts` (memory store) |
| RC-14 | A used link signs no one in and changes nothing; the page offers "Open the report" to the signed-in owner, else "Sign in" | #63 pattern; orchestrator | - | a second sign-in from one link | probe RC-14; `claim-link.test.ts` (RC-14) |
| RC-15 | Pending rows go with the attempt, and family deletion drops open rows with its email | D-348, D-349 | - | a row after the attempt or the family is gone | probe RC-15; `deletion.test.ts` (RC-15) |
| RC-16 | `assessment_v2_report` send rows keep no address, subject, copy or child | D-348 send-log rule; brief | kind, time, outcome, Resend id | any copy column | probe RC-16; `email-sends.test.ts` |
| RC-17 | Opening the link page changes nothing; only the same-origin button post claims | #63 | button post | a GET that claims; a cross-origin post | `claim-link.test.ts` (RC-17) |
| RC-18 | The token holder sees the report while completed, unclaimed, with an open row; after a claim, a sign-in notice | Savar 2026-12-05; after-claim orchestrator | before claim | after claim; wrong token; flags in the view | `view.test.ts` (RC-18), `report-send.test.ts` (route) |
| RC-19 | A signed-in parent with a confirmed email claims at once and gets the report email at the account email, no link | Savar 2026-12-05; address choice orchestrator (Q4) | one email after `claimed` | an email on `already_claimed_by_self`; a claim link | `report-send.test.ts`, `placement-v2.test.ts` (RC-19) |
| RC-20 | A signed-in parent with an unconfirmed email takes the link path | orchestrator | link to the typed email | an at-once claim | `report-send.test.ts` (RC-20) |
| RC-21 | "A copy is in your inbox too." shows only after the send answered `sent` | Savar 2026-12-05 | sent | refused, unknown, rate limited | `placement-v2.test.ts` (RC-21) |
| RC-22 | Logs hold only the outcome, never the address, the link or a token | resume-email rule (UNI-317) | - | address or token in a log line | `report-send.test.ts`, `claim-link.test.ts` (RC-22) |
| RC-23 | A half-signup Auth user gets a password nobody knows before the family is made; one finish at a time | finish route rules 2 and 4 | - | a stranger's earlier password on the new family | `claim-link.test.ts` (RC-23); hosted check open |
| RC-24 | The claim link token is never the attempt token | orchestrator | - | the attempt token in an email link | `report-send.test.ts` (RC-24) |

## State grid

"Screen" is the test device after the parent's last answer; "Page" is `/start/save` opened from the email; "Button" is
its post.

| Attempt / pending state | Screen | Email | Page | Button | Token report view | Account report |
|---|---|---|---|---|---|---|
| completed, no pending row (card not sent) | email card | none | - | - | not found | not found |
| completed, open row, link valid | report under the banner, "A copy is in your inbox too." if sent | report with "Save the report to your account" | "Save {name}'s report"; name field when no account has the email; warning when another account is signed in here | claims, signs in, opens the account report | report | not found (unclaimed) |
| completed, open row, send refused (rate limited) | report under the banner, "We could not send the email right now" | none | - | - | report | not found |
| completed, open row, old link (replaced) | - | older email | "This link does not work" | `unknown` back to the page | report | not found |
| completed, open row, past `link_expires_at` (before the cleanup run) | - | sent earlier | "This link has expired. Your child can take a new test." | `link_expired` | report | not found |
| claimed by the link (row closed) | - | - | owner signed in here: "Already saved. Open the report"; else "Already saved. Sign in" | `used`, no sign-in | "Saved to an account. Sign in to see it." | report |
| claimed by a signed-in parent (row closed or none) | report (account route) | report with "Open the report" | as the row above | `used` | sign-in notice | report |
| button refused: `busy` | - | - | "We are busy. Try again in a few minutes." (link stays open) | no write | report | not found |
| button refused: `unavailable` | - | - | "This account is being deleted." | no write | report | not found |
| button refused: `too_many_children` | - | - | "Your account has the most children it can hold." | no write | report | not found |
| button refused: `name_required` | - | - | name field | no write | report | not found |
| attempt deleted (7 days) or row dropped by family deletion | - | sent earlier | "This link does not work" | `unknown` | not found | not found |
| attempt in progress or expired | test or expired notice | none | - | - | not found | not found |

## Phase 2 code

| Part | Code |
|---|---|
| Report email copy, link token and life | `src/lib/assessment-v2-attempt/report-email.ts` |
| Send (both paths, limits, send only after `recorded` or `claimed`) | `src/lib/assessment-v2-attempt/report-send.ts` |
| Pending-claim store (memory and Supabase) | `src/lib/assessment-v2-attempt/report-claim-store.ts` |
| `POST` and `GET /api/assessment-v2/attempts/[id]/report` | `src/lib/assessment-v2-attempt/report-route.ts` |
| Token report view (child facts from the pending row) | `buildV2TokenReport` in `src/lib/assessment-v2-report/server.ts` |
| `/start/save` and `POST /api/assessment-v2/claim-link/use` | `src/lib/assessment-v2-attempt/claim-link.ts`, Auth seam `claim-link-server.ts` |
| Screens (account address read-only, report in place under the banner) | `src/components/placement-v2-parent.tsx`, `V2ReportReady` in `src/components/report-v2.tsx` |
| Family deletion drop | `dropPendingClaims` in `src/lib/assessment/deletion.ts` and `src/lib/family-deletion-store.ts` |

The button's order: the link is checked first (unknown, used, expired), then a new email without the parent's name
answers `name_required`, all before any Auth user exists. A known email (a parent row) uses that account and reuses its
one child whose first name matches (trimmed, any case); zero or two matches add a child. A new email gets
`auth.admin.createUser({ email, email_confirm: true })` (no password). When Auth answers that the email exists with no
parent row (a half signup), the user is found with `auth.admin.generateLink({ type: "magiclink" })`, and under
`claim_family_finish` gets a password nobody knows and the email confirmed (`auth.admin.updateUserById`), which ends its
sessions. Then `assessment_v2_claim_by_link`, the finish claim's release, and the session: `signOut({ scope: "local" })`
when another account is signed in here, then `generateLink` magic link and `verifyOtp`, as `/api/account/sign-in-link/use`.

What a refusal leaves: nothing in the database (the RPC's subtransaction). An Auth user made by this click stays when the
RPC then refuses (`busy` at the family cap, or a race): a confirmed Auth user with no password and no family. The email
signup leaves the same after `create_family` answers `busy` (its Auth user is confirmed by the code). A later click reuses
it as a half signup.

Still open: run the button once on a preview with `ASSESSMENT_V2_ENABLED=on` against the hosted project (new email,
known email, half signup), since the Auth calls above are not verified there.

## Questions Savar answered (2026-12-05, all as recommended)

- **Q1** A new account needs a parent name (`parents.name` is required). Recommended: the link page asks "Your first
  name" for a new email only. The SQL answers `name_required` without it.
- **Q2** The signup form requires a phone; a link account has none (the column allows null). Recommended: no phone now.
- **Q3** Known account with one child of the same first name: reuse that child (recommended: exactly one
  case-insensitive match, its region and goals updated) or always a new child?
- **Q4** Signed-in parent with a confirmed email: send to the account email and show it read-only instead of the field (recommended)?
- **Q5** Link life until the test is deleted (7 days from the start, recommended) or 24 hours like the sign-in link?
- **Q6** The email holds the report summary with the child's first name (recommended), or only the link?

Unverified: the Supabase Auth calls of the button (`createUser` with a confirmed email, its `email_exists` answer,
`generateLink` to find a half signup's user, `updateUserById`, and the session start) are built from
`/api/account/sign-in-link/use` and the finish route and are tested only with an in-memory Auth fake. The migration's
probe passed on the hosted project.

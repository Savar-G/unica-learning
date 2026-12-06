# Assessment v2 report email and claim

UNI-345 implements D-349, the limited exception to the anonymous test policy in D-348. The two migrations
`20261205204308_assessment_v2_report_claim.sql` and `20261205231531_assessment_v2_report_claim_fixes.sql` are live.
`20261206010506_assessment_v2_report_claim_locks.sql` updates their functions and adds deletion snapshots and delivery
receipts. The final migration and `supabase/tests/assessment_v2_report_claim_hosted.sql` still need hosted verification.

## Sending the report

After the test, the parent gives the child's first name, region and goals. The card on `/start/test` and
`/start/resume` shows the signed-in parent's verified account address or asks for a typed address. POST to
`/api/assessment-v2/attempts/[id]/report` checks that the live session matches the destination the card showed.
It answers `session_changed` if the parent must reload. The attempt token goes in the Authorization header.

| Destination | Result |
|---|---|
| Signed-in family account with a confirmed email | The signed-in claim saves the report. Immediately before delivery, the server reads the Auth email again and skips delivery if the address or its verification changed. The email opens `/account/report/<id>`. |
| Typed address | The server records a pending claim and emails a short report summary with a save link. The response carries the report built from this send's own child details. |
| Signed-in team or admin account | The report can only be saved to a family account. The API refuses before writing. The SQL claim also checks `public.admin_users`, the registry behind `public.admin_team_ids()`. |

Each typed-address send counts toward three sends per attempt and 20 across attempts in 10 minutes. The global
window is serialized with an advisory lock. A refusal writes no pending row or send count. `send_limit` means the
attempt has used its three sends. Only `rate_limited` tells the parent to try again in a few minutes. The report
still appears if a send is limited, refused, or fails. Logs record outcomes and the provider message ID, with
no address, link, or email copy.

A delivery receipt records the attempt, path and status. If the transport is still working at 750 ms, the POST
returns `sending` with the receipt ID and registers `after()` to record the outcome. The screen reads its own receipt
via `GET /api/assessment-v2/attempts/[id]/report?delivery=<id>`, using the attempt token in the header. It offers a
manual resend after a failure. The signed-in path reuses the saved report and attempts delivery again after a
failure. Concurrent signed-in requests share an active receipt, and a successful receipt prevents another send.
A receipt left sending by an interrupted request ages out after 45 seconds. An uncertain transport outcome can
still have reached the inbox before a parent requests another email. Receipts contain no personal details and
are deleted with the attempt.

## The save link

The link lives for up to seven days from the test start. It carries a domain-separated HMAC of the attempt ID,
normalized address, and the entire saved child profile (name, region and goals). The database stores the token's
SHA-256 hash. Resends with the same address and profile keep the same link regardless of arrival order. A send
with a different profile or address replaces the active token. Returning to an earlier address and profile can
reuse that exact token and save only those same details. A resend after rotation of `SUPABASE_SECRET_KEY`
replaces the active token even if the address and profile are unchanged. An existing link still works after the
rotation until an admitted resend replaces it or it expires.

The link is `/start/save#t=<token>`. The browser clears the fragment and holds the token in memory. The same-origin
POST to `/api/assessment-v2/claim-link/read` only reads. The button posts to `/api/assessment-v2/claim-link/use`.
Both require the site's Origin. This page uses `Referrer-Policy: same-origin` so same-origin posts keep their Origin.
Google Ads, Vercel Analytics and replay skip the route.

| Recipient | What the button can do |
|---|---|
| No Auth user exists for the email | Ask for the parent's first name. Create a confirmed Auth user with trusted app metadata tied to the link hash. Under the family admission lock and finish hold, SQL verifies the live confirmed address, creation marker, deletion fence and family cap, then saves a new parent and child. The server signs in as exactly the new Auth ID and opens the report. |
| Existing parent, confirmed half signup, or unconfirmed signup | Guide the parent to sign in with an email code, finish setting up the account if asked, then reload the test screen on the original device and save there. The link makes no changes to the account or report. A concurrent signup that wins creation gets the same guidance. |
| Team or admin identity | Show the family-account refusal. SQL checks the registry before any write in the link and signed-in claims. |
| Closed link | Sign no one in. A signed-in owner can open the report, and another signed-in account is offered sign-out before sign-in. |
| Replaced or expired link | Show the link error. |

The link claim does not change Auth rows or sessions in SQL. Its Auth row lock is read-only and uses `NOWAIT` to
avoid waiting on an email change that may already be taking family locks. The database rolls back any parent
or child write if the claim fails. If Auth creation succeeds and a later step fails, that account remains.
A subsequent button press sees an existing account and offers the normal sign-in path. New link accounts ask
only for the parent's first name and have no phone number. The normal sign-in code flow handles existing accounts.

## Storage and deletion

`assessment_v2_pending_claims` has one row per attempt. An open row contains the normalized address, child
first name, region, goals, link hash and expiry, and send count and times. A claim, through either path, closes
the row in its transaction and clears all personal columns. The closed row keeps the hash, expiry, count and times.
Attempts, answers, pending rows and delivery receipts go together when the unclaimed test reaches seven days.
A signed-in child or family deletion also cascades their claimed attempts.

Before deleting Auth, the deleting worker snapshots the normalized parent and Auth addresses on the leased
`family_deletions` request. Both drops use that list. An interrupted final drop can retry it even after Auth
and the parent row are gone. The snapshot and drops share the signed-out send lock. The recorded addresses also
keep the send fence active until the deletion request completes. Completion removes the request and its addresses.
The send log retains no recipient information.

## Verification

| Rule | Coverage |
|---|---|
| RC-1, RC-2, RC-3, RC-16 | Hosted probe for grants, RLS, personal columns, admissible attempts and secret email logs. |
| RC-4, RC-6, RC-7, RC-24 | `report-send.test.ts` for same-profile and changed-profile resends, separate credentials and expiry. Hosted probe for the active hash. |
| RC-5, RC-21 | `report-send.test.ts` and `placement-v2.test.ts` for both send limits, receipt registration at 750 ms, terminal copy and manual retry. |
| RC-8, RC-9, RC-10, RC-11, RC-12, RC-23, RC-25 | `claim-link.test.ts` and hosted probe for new-account-only saves, existing Auth identities, team refusal, the live address, the name, rollback and the exact session ID. |
| RC-13, RC-14, RC-17 | `claim-link.test.ts`, `save-report.test.ts`, `referrer-policy.test.ts` and hosted probe for closure, used links, fragments and same-origin posts. |
| RC-15 | `deletion.test.ts` for an interrupted final drop and retry after Auth disappears. `family-deletion-store.test.ts` for the production adapter call sequence. Hosted probe for the durable address scope and send fence. |
| RC-18, RC-19, RC-20, RC-22 | `report-send.test.ts` and `placement-v2.test.ts` for destination changes, the live address immediately before send, report view, failed signed-in delivery retry and private logs. |

The Mac rollout still needs the migration, refreshed database types and the hosted probe. On a protected preview,
check the new-account session, both kinds of half signup through the sign-in code flow, and the save screen for
an existing parent and a team identity. Verify that the delivered email preserves the link fragment.

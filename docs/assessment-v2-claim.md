# Saving a placement report

After the assessment, the parent enters the child's first name if this device has none, selects the region, and answers three questions. The report screen opens on the same device. Its preview request uses the existing attempt token in the Authorization header. It uses the submitted name and region to render the report and writes no rows.

A parent with a confirmed session sees their account email read-only. The last answer opens the report and starts the save. A signed-out parent can read the preview, then enter an email and use the normal email sign-in code on the same device. The Auth provider can provision a new identity as part of its ordinary OTP signup. The placement app requests and verifies the code through the same browser path as sign-in. The Auth email carries only the code. The placement app does not call Auth admin creation, generate recovery credentials, or issue sessions.

After verification the browser posts to `/api/assessment-v2/attempts/[id]/claim`. The server verifies the session and the attempt token. If the session changed, the screen returns to sign-in. Team and admin identities are refused using `admin_users`, the registry behind `admin_team_ids()`. Refusals precede claim writes.

An existing family reuses its only child whose trimmed first name matches, ignoring case. When two or more match, the parent chooses one or adds a new child. With no match it adds a child. For a first family save, the parent gives their name after sign-in. The claim creates the parent and first child through `create_family`, including its admission cap and deletion fence, then links the assessment in the same transaction. The report form does not ask for a phone number.

Once saved, the account report opens with its existing ready banner. The reporting route requires sign-in and checks ownership. An assessment already started for a child in the account links directly to its report. The token preview closes once a family owns the attempt. Family and child deletion remove the saved attempt and its answers through the existing foreign keys.

## Report email and limits

A fresh save queues one `assessment_v2_report` delivery in the request's background callback. It loads the saved report for its owner, then reads the current confirmed Auth address, report ownership and deletion state together immediately before delivery. The address must still be confirmed and match the address at claim time. The message has a short summary with the child's first name, and a regular account report link. The email log keeps no address or copy.

Delivery is best effort. The saved report opens even if delivery fails. An idempotent retry of a claim does not queue another email. If deletion starts after the last check, an email already on its way to the delivery provider can still arrive. The region and goal draft stays on the report screen while the parent enters the code. If the tab reloads before the save, the parent enters those answers again. Unsaved attempts expire after seven days. The separate link to resume an unfinished test still works as before.

## Database rollout

Apply `20261206010506_assessment_v2_report_claim_locks.sql` before deploying the code. It adds the service-role-only `assessment_v2_save_report` wrapper for account setup, same-name matching and claim checks under the existing row locks. It reuses `assessment_v2_claim_attempt` and `create_family`. It also adds the service-role-only read of the confirmed report recipient. No live migrations or tables change. Regenerate database types and run `supabase/tests/assessment_v2_report_claim_hosted.sql` after applying it.

Migrations `20261205204308_assessment_v2_report_claim.sql` and `20261205231531_assessment_v2_report_claim_fixes.sql` are live. Their link functions `assessment_v2_record_report_claim`, `assessment_v2_claim_by_link`, and `assessment_v2_drop_pending_claims_for_email` have no app callers. Leave them and the legacy `assessment_v2_pending_claims` and `assessment_v2_report_sends` tables for a cleanup ticket. The existing foreign key still removes legacy pending rows with their attempts. The rewritten migration has no delivery receipts or deletion email snapshots.

## Verification

- `placement-v2.test.ts` exercises preview, OTP send and verification, first family, child selection, and the read-only signed-in address.
- `claim.test.ts` covers the signed-in claim, team refusal, ownership, same-name reuse and choice, concurrency, and deletion.
- `report-send.test.ts` covers the preview request boundary, delivery after save, confirmed address changes, deletion, and email failure.
- The hosted SQL probe covers grants, family setup, name matching, idempotent claims, and deletion under a new Auth ID.

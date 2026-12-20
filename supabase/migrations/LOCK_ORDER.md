# Database lock order and migration-first rules

Every new migration under `supabase/migrations/` is checked by `scripts/migration-guard.mjs` (runs in `npm run check:fast`, pre-push, and CI).

## Canonical lock hierarchy

When a function or transaction locks more than one resource, acquire locks strictly in ascending rank order so no two paths can form a `40P01` cycle:

| Rank | Resource | Lock mode & notes |
|---|---|---|
| 1 | `auth.users` | `FOR KEY SHARE` on first-family paths before `family_finish_claims` / `create_family` (prevents cycles with Auth user deletion cascades). |
| 2 | `create_family` / `family_finish_claims` | First-family creation only; never taken on existing families. |
| 3 | `public.parents` | **`FOR SHARE` only** (never `FOR UPDATE` outside deletion workers annotated `-- lock-order: deletion-only`). `FOR SHARE` stays compatible with `fence_family_write`, `UPDATE children`, `workbook_delivery_receipts`, and concurrent claims. |
| 4 | `pg_advisory_xact_lock(...)` | Per-parent serialization lock (`assessment_v2_claim:<parent_id>` etc.). Must come **after** `parents FOR SHARE` so an in-flight legacy caller holding `parents FOR UPDATE` can never cycle. |
| 5 | `public.assessment_v2_attempts` | `FOR UPDATE` (matches `assessment_v2_commit_start` and `start_report_retake`). |
| 6 | `public.children` | `FOR NO KEY UPDATE` or `FOR KEY SHARE` where the transaction only needs to preserve the child. |
| 7 | `report-checkout:<child_id>` | Per-child checkout advisory lock. Take this after the applicable attempt and child row locks. |
| 8 | `child-bank-state:<child_id>`, then `unica.bank_freeze_level` | The R2 bank lock order. Checkout settles its start in this same order. |

Checkout registration, completion, card update and Workbook 1 publication take the parent before the child. Completion locks its completed attempt before the child, and the R2 start writer reacquires those same rows. The completion trigger on an attempt already owns the attempt and takes the checkout lock without adding a child lock. The region trigger already owns the child. The active-plan and test-unmark triggers hold the parent and need only the checkout lock (test-unmark visits children in ID order). Retake expires old attempts before acquiring the checkout lock. Results email locks parent, attempt and child first. Moving the per-child lock to rank 4 would invert the order for the row triggers. Rank 4 continues to cover per-parent serialization such as the claim lock.

`record_report_card_v1` (UNI-360) takes ranks 3, 5 (`FOR SHARE` on the attempt the purchase decision read) and 6, then writes the `public.card_setups` row. Nothing locks `card_setups` and then a child, so the card row write comes after rank 6. Region writes (`update_child_region`, the v2 claim) wait on the child lock while a card record holds it.

A family's v2 group row (`public.workbook_v2_families`) is taken `FOR SHARE` after the parent and before the attempt (`assessment_v2_commit_start`), so leaving the group and writing a start wait for each other. `admin_set_v2_family` takes no lock after its delete, so checkout can also reach this row while it holds later ranks. Do not lock `public.test_accounts` the same way inside checkout: deleting that row runs a trigger that takes the checkout lock (rank 7).

`mark_workbook`, `admin_void_workbook` and `approve_workbook_draft` take the child (rank 6), then the `public.workbook_drafts` row, then the `public.workbooks` row. The edit functions take the draft, the workbook, then the edit, and never a child lock stronger than `FOR KEY SHARE`.

## Editing a bank sheet by hand

Prefer `public.bank_write_level` for imports. For a manual edit, lock the owning `bank_levels` row **before touching the sheet**, in the same transaction. Keep the sheet ID and level unchanged. Replace the sample IDs, expected revision and content edit below. Run one statement at a time. If the `SELECT` or `UPDATE` returns no row, roll back and reload the sheet.

```sql
begin;
select id from public.bank_levels where id = 'sample-level' for update;

update public.bank_sheets
set content = jsonb_set(content, '{front,instruction}', '"Add the numbers."'),
    revision = revision + 1,
    updated_at = clock_timestamp()
where level_id = 'sample-level' and sheet_id = 'sample-sheet' and revision = 1
returning sheet_id, revision;
commit;
```

A comment locks the level `FOR SHARE`, then the sheet `FOR KEY SHARE`. A bare sheet update locks the sheet first, then `bank_touch_level_version` updates the level. A content-only update is compatible with the sheet lock, but even `SET sheet_id = sheet_id` can take a conflicting lock and cause `40P01`. Omit the key from `SET` and always lock the level first, including when a tool generates the update.

The [two-session probe](../tests/bank_sheet_review_locks.mjs) runs in `npm run sandbox -- npm run test:report-checkout`.

## Migration-first safety rules (enforced by `repo-guard`)

1. **Bound every `ALTER TABLE`:** use an explicit transaction with `BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '30s';` before any `ALTER TABLE` so an `ACCESS EXCLUSIVE` lock never queues traffic indefinitely.
2. **Never break live `origin/main` callers:** migrations apply **before** the new app code deploys. If a migration runs `CREATE OR REPLACE FUNCTION` on an RPC already called in `src/`, keep every returned status code and column shape accepted by live `origin/main` (or introduce a new RPC name for new status codes) and immediately precede each function with a `-- compat:` note explaining why live callers stay safe.
3. **`SECURITY DEFINER`:** always specify `SET search_path = ''` (or `pg_catalog, public`).
4. **Verify before PR:** run the relevant hosted probe (`supabase/tests/*_hosted.sql`) and any multi-session race tests on local Postgres 17 before opening a PR.

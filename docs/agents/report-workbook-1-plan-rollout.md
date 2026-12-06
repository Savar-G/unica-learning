# R3 Workbook 1 report planning preflight

Scratch rehearsal for #1412 at `6beab01f7479014ad2e6c8163cab0eaf348dc1a3`, against main `410cba63ebad8d9b4e572710d5879c68db10bf96` and R2 #1405 `61920a7b4290b3e06d6cfd6465cb2ea15e240b6b`. R2 includes that main head. Wait for R2 to merge and repeat the merge check against the actual main head before publishing the R3 branch.

## Merge resolution

- Keep the extracted, parent-scoped `supabaseV2ChildReader` and construct one bank store for the report and its planning store. Read pinned titles once and pass the same titles to the view and planner.
- Keep main's nullable `regionLabelOf` and set `regionKnown` from `purchaseCurrency(child) !== null`. Return that flag together with R3's optional `planning`. The region prompt follows the flag independently of purchase eligibility. The planner retains its existing committed-start, enrolment and fallback rules.
- The R2 rehearsal also conflicts in `src/lib/product-monitoring.ts`. Keep R2's `workbook.v2_start_failed` and all four R3 report events.
- The existing report-loader test includes an unknown region with a saved Workbook 1 plan. It checks that the report still exposes the plan and has no region label or purchase step.

## Rollout gate

Hold R3 migration and deployment until plan writes and claim retries agree on lock order. In the disposable probe, the current claim, save and release each return PostgreSQL `40P01` when a session holding the parent lock tries to lock the same attempt. Production catalog reads confirmed that the current claim locks the parent before the attempt and the attempt write fences take a parent share lock.

Use the family write fence before taking an attempt row lock for every R3 plan mutation. A service-only database mutation can take the parent fence and then update the attempt in the same transaction. Keep owner and completion predicates, exact previous-plan comparison, lease expiry, and the equal-lease predicate on save and release. Replacing just the claim RPC leaves the two direct attempt updates with the same ordering risk. The probe also demonstrates that taking the parent fence before each write lets both sessions finish. Rerun the probe against the actual revised mutations before authorizing rollout.

```sh
node supabase/tests/report_workbook_1_plan.mjs
node supabase/tests/report_workbook_1_plan.mjs --lock-order
```

The first command starts a private local cluster, applies the R3 SQL in a transaction, checks service-only execution, ownership, completion, lease and compare-and-replace, then rolls back and checks that the original R2 decision remains. The second also runs the two-session check. Its expected current result is a failed lock-order assertion. Both commands discard the cluster.

## Authorized rollout after the gate clears

1. Recheck the post-R2 main merge and verify the hosted R2 columns, start RPC and one-open-start index through the approved Supabase connector. At this rehearsal the catalog showed `child_bank_state_one_open_start` at live version `20261206023004` and `workbook_start_once` at `20261206023012`. It showed no R3 migration, columns or RPC. Recheck immediately before any authorized apply.
2. Apply the reviewed additive R3 migration through Supabase MCP. The current local migration is `20261205234810_report_workbook_1_plan.sql`. Record the actual hosted version and verify the catalog has nullable `workbook_1_plan jsonb` and `workbook_1_plan_claimed_at timestamptz` and the reviewed service-only write RPCs. The current claim signature is `claim_report_workbook_1_plan(uuid,uuid,uuid,jsonb)`. Verify that anon and authenticated cannot execute the new write RPCs.
3. Regenerate `src/lib/database.types.ts` with `npm run db:types`, or use the approved connector's generated types if the CLI is unavailable. Commit the generated result with the rollout revision. R3 as rehearsed adds no CHECK constraints. Regenerate `database.checks.ts` with `npm run db:checks` only if the final SQL changes a CHECK constraint. Recheck any introduced nullable RPC parameters against the actual generated signatures and the existing `database.ts` overrides.
4. Generate Next route types and run the CI app type checker through `unica-heavy`. The rehearsal has three expected diagnostics for the missing plan columns and claim RPC. They must clear after generation. Rerun the report view, route, planning store, region route, R2 start and state-list checks, then wait for GitHub CI and review.
5. When the revised branch is authorized to deploy, smoke-test with a synthetic family. Verify unknown region still prompts for a location, a known Canadian location preserves the eligible offer, and repeated report reads reuse the stored plan. Check aggregate `report_plan_failed` and `report_plan_busy` events.

## Rollback

A failure before migration commit should roll back the migration transaction. After a successful additive apply, roll back the application to the previous compatible deployment if needed. Keep the new nullable columns, function and stored plan data in place while older code serves reports. Keep R2 starts and the recorded migration history. Any later removal of the new schema requires its own review after dependent deployments are drained.

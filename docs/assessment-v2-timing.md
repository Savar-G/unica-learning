# Assessment v2 timing

How long the v2 placement test takes, per grade, from real tests and from manual timing runs. Migration `20261208040000_assessment_v2_timing.sql`; reader and writer `src/lib/assessment-v2-attempt/timing-store.ts`; CLI `npm run assessment:timing`.

## What is stored and read

- `assessment_v2_timing_benchmarks` keeps manual human timing runs for good: `team_row_timing` (a team member timing a level's rows), `pilot_child`, `full_test_dry_run`. These runs are kept here because pre-launch runs are often never claimed, and unclaimed attempts are deleted after 7 days. Each row has a grade, a level or both, the duration, and optionally the active time, the question count, the device and a linked attempt. Deleting the linked attempt keeps the row and clears the link. `measured_by` is the team member's name. Notes describe the run only: never a child's name, an email or any family detail. The app refuses an email address in either field.
- `assessment_v2_grade_timing_summary` gives completed attempts per `(grade, cohort)`:
  - `cohort` is `test_account` when the parent is in `test_accounts` or is an admin (`admin_users`; `admin_team_ids()` returns nothing to the service role). Every other attempt is `real_child`, including unclaimed ones (`unclaimed_count`).
  - Rushed attempts are left out of every average and counted in `rushed_excluded_count`. The rule is the report's own `REPORT_RUSH_RULE` / `isClearlyRushed`: the result is not `clear`, there are at least 15 answers, and at least half of them are wrong in under 4 seconds. It is computed from the answers because the stored `flags` have no rushed field. `timing-store.test.ts` pins the SQL numbers to `REPORT_RUSH_RULE`.
  - Active time is the question time minus time away from the tab, plus the facts step's elapsed time. The browser's `time_ms` runs from the question showing to the answer, so it includes time away. The facts step never writes `assessment_v2_answers`, so no time is counted twice. `avg_facts_ms` and `avg_away_ms` show the two parts. Wall time is `completed_at - started_at`.
  - Medians and p90s are `percentile_cont`, which interpolates linearly. Times are whole milliseconds.
- `assessment_v2_benchmark_timing_summary` gives the benchmarks per `(grade, level_id, source)`.

Everything is service role only. The table has row-level security and no browser grants or policies. The views are `security_invoker`, and only the service role can select from them. Each view reads a SQL function (`assessment_v2_grade_timing`, `assessment_v2_benchmark_timing`) with no filter. A function's optional id list lets the hosted probe check exact numbers on its own synthetic rows.

## Apply

1. Apply the migration (it is additive; `lock_timeout` 5 s bounds the foreign key's brief lock on `assessment_v2_attempts`).
2. Run `supabase/tests/assessment_v2_timing_hosted.sql` as the database owner. It rolls back and ends with the notice `assessment_v2_timing probe passed`.
3. Run `npm run db:types` and commit the regenerated types.

## Use

```sh
npm run assessment:timing
npm run assessment:timing -- --record --grade=3 --level=level-3 --source=team_row_timing --minutes=18.5 --questions=24 --by=<name> --notes="Rows 1-24, no breaks"
```

The CLI reads `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and `SUPABASE_SECRET_KEY` from the environment, falling back to `.env.local`. `--help` lists the optional fields: `--active-minutes`, `--device`, `--attempt`, `--at`.

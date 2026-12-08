# Assessment v2 timing

How long the v2 placement test takes, per grade, from real tests and from manual timing runs. Migration `20261208040000_assessment_v2_timing.sql`; reader and writer `src/lib/assessment-v2-attempt/timing-store.ts`; CLI `npm run assessment:timing`.

## What is stored and read

- `assessment_v2_timing_benchmarks` keeps manual human timing runs for good: `team_row_timing` (a team member timing a level's rows), `pilot_child`, `full_test_dry_run`. These runs are kept here because pre-launch runs are often never claimed, and unclaimed attempts are deleted after 7 days. Each row has a grade, a level or both, the duration, and optionally the active time, the question count, the device and a linked attempt. Deleting the linked attempt keeps the row and clears the link. Nothing in a row is free text, so no child's name, email or family detail can be stored: `measured_by` is the team member's lowercase handle (`savar`, `cedric`; `^[a-z][a-z0-9_-]{1,31}$`) and `run_tag` is an optional lowercase slug naming the run (`phase1-l3-rows`, `pilot-computer`; `^[a-z0-9][a-z0-9_-]{0,47}$`). The table's checks and `timing-store.ts` hold the same patterns; the app trims and lowercases both before checking.
- `assessment_v2_grade_timing_summary` gives completed attempts per `(grade, cohort)`:
  - `cohort` is `test_account` when the parent is in `test_accounts` or is an admin (`admin_users`; `admin_team_ids()` returns nothing to the service role). Every other attempt is `real_child`, including unclaimed ones (`unclaimed_count`).
  - Rushed attempts are left out of every average and counted in `rushed_excluded_count`. The rule is the report's own `REPORT_RUSH_RULE` / `isClearlyRushed`: the result is an object (a JSON `null` or non-object result counts as no result, never as rushed) and is not `clear`, there are at least 15 answers, and at least half of them are wrong in under 4 seconds. It is computed from the answers because the stored `flags` have no rushed field. `timing-store.test.ts` pins the SQL numbers to `REPORT_RUSH_RULE`.
  - Active time is the question time minus time away from the tab, plus the facts step's elapsed time. The facts time counts only when `result.facts.elapsedMs` is a JSON whole number from 0 to 600000 ms (`MAX_FACTS_ELAPSED_MS` in `src/lib/assessment-v2/facts.ts`, pinned by `timing-store.test.ts`); anything else (`1e30`, `-5`, `12.5`, text, over the bound) counts as 0, so a damaged result can neither break nor skew the summary. The browser's `time_ms` runs from the question showing to the answer, so it includes time away. The facts step never writes `assessment_v2_answers`, so no time is counted twice. `avg_facts_ms` and `avg_away_ms` show the two parts. Wall time is `completed_at - started_at`.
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
npm run assessment:timing -- --record --grade=3 --level=level-3 --source=team_row_timing --minutes=18.5 --questions=24 --by=savar --tag=phase1-l3-rows
```

The CLI takes the Supabase URL from the shell when the shell sets `SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_URL`; `.env.local` supplies a URL only when the shell sets neither, so `.env.local` can never send a write to a different project than the shell named. `SUPABASE_SECRET_KEY` comes from the shell, else `.env.local`. `--record` stops after the insert and exits 0 once the run is stored; run the CLI again with no options to see the summaries. Error messages name the flag or the argument's position, never the value typed. `--help` lists the optional fields: `--active-minutes`, `--device`, `--attempt`, `--at`, `--tag`.

-- Assessment v2 timing: how long the placement test takes, per grade. Additive only; no existing table, view or
-- function changes.
--   * assessment_v2_timing_benchmarks: manual human timing runs kept for good (a team member timing a level's rows, a
--     pilot child, a full dry run). These are not attempts: a pre-launch run is often never claimed, and unclaimed
--     attempts are deleted after 7 days. A row holds the grade and/or level, the source, the times, the device and who on
--     the team measured it. No child name, no email and no family detail, ever (D-348), so there is no free text:
--     measured_by is a team member's short lowercase handle (savar, cedric) and run_tag an optional lowercase slug that
--     names the run (phase1-l3-rows, pilot-computer). Both are checked here and in timing-store.ts.
--     attempt_id optionally links the attempt the run was taken on; deleting that attempt (family deletion, the 7-day
--     purge) keeps the benchmark and clears the link.
--   * assessment_v2_grade_timing / assessment_v2_grade_timing_summary: completed attempts per (grade, cohort).
--       - cohort 'test_account': the attempt's parent is in public.test_accounts or is an admin (public.admin_users, the
--         table behind public.admin_team_ids(), which returns no rows for the service role because it checks is_admin()).
--         Every other attempt is 'real_child', including unclaimed ones (parent_id null; counted in unclaimed_count).
--       - Rushed attempts are left out of every average and counted in rushed_excluded_count. The rule is
--         REPORT_RUSH_RULE / isClearlyRushed (src/lib/assessment-v2-attempt/report-reliability.ts), computed from the
--         answers because the stored flags (computeAttemptV2Flags) carry no rushed field: the result is an object
--         (a JSON null or non-object result reads as no result, as decodeResult in facts-record.ts does), its status is
--         not 'clear', at least 15 answers, and at least half of them wrong in under 4000 ms (raw time_ms).
--       - Active time = the question time without tab-away time (sum of greatest(time_ms - away_ms, 0): the browser's
--         time_ms runs from the question showing to the answer, away time included) + the facts step's elapsed time
--         (result.facts.elapsedMs). The elapsed time counts only when result and result.facts are objects and elapsedMs is
--         a JSON whole number from 0 to 600000 (MAX_FACTS_ELAPSED_MS in src/lib/assessment-v2/facts.ts, the longest
--         facts step; timing-store.test.ts pins the two together); anything else (1e30, -5, 12.5, text, too long)
--         counts as 0, so one damaged result can neither break nor skew the summary. The facts step never writes
--         assessment_v2_answers, so nothing is counted twice. avg_facts_ms and avg_away_ms show the two parts.
--       - Wall time = completed_at - started_at: everything, including the facts step, time away and resume gaps.
--   * assessment_v2_benchmark_timing / assessment_v2_benchmark_timing_summary: benchmarks per (grade, level_id, source).
--   * Each summary view reads its function with no filter. The function's optional id list lets the hosted probe
--     (supabase/tests/assessment_v2_timing_hosted.sql) check exact averages, medians and p90s on its own synthetic rows
--     while real rows exist. Medians and p90s are percentile_cont (linear interpolation); times are rounded to whole ms.
--   * Service role only: row-level security on the table, no browser grants, no browser policies; the views run with the
--     caller's privileges (security_invoker) and only the service role may select from them or run the functions.

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.assessment_v2_timing_benchmarks (
  id uuid primary key default gen_random_uuid(),
  grade integer check (grade is null or grade between 3 and 12),
  level_id text check (level_id is null or level_id ~ '^level-([1-9]|1[0-2])$'),
  source text not null check (source in ('team_row_timing', 'pilot_child', 'full_test_dry_run')),
  duration_ms integer not null check (duration_ms > 0),
  active_ms integer check (active_ms is null or active_ms > 0),
  question_count integer check (question_count is null or question_count > 0),
  device text check (device is null or device in ('computer', 'phone', 'tablet')),
  attempt_id uuid references public.assessment_v2_attempts (id) on delete set null,
  measured_by text not null check (measured_by ~ '^[a-z][a-z0-9_-]{1,31}$'),
  run_tag text check (run_tag is null or run_tag ~ '^[a-z0-9][a-z0-9_-]{0,47}$'),
  measured_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint assessment_v2_timing_benchmarks_scope_check check (grade is not null or level_id is not null)
);
create index assessment_v2_timing_benchmarks_grade_idx on public.assessment_v2_timing_benchmarks (grade, source);
create index assessment_v2_timing_benchmarks_level_idx on public.assessment_v2_timing_benchmarks (level_id, source);
-- The attempt purge and family deletion clear attempt_id through the foreign key: keep that lookup indexed.
create index assessment_v2_timing_benchmarks_attempt_idx on public.assessment_v2_timing_benchmarks (attempt_id) where attempt_id is not null;

alter table public.assessment_v2_timing_benchmarks enable row level security;
revoke all on public.assessment_v2_timing_benchmarks from public, anon, authenticated;
grant all on public.assessment_v2_timing_benchmarks to service_role;

comment on table public.assessment_v2_timing_benchmarks is
  'Manual human timing runs of the Assessment v2 placement test (team row timing, pilot children, full dry runs). Service role only; no child or family detail.';

create function public.assessment_v2_grade_timing(p_attempt_ids uuid[] default null)
returns table (
  grade integer,
  cohort text,
  attempt_count integer,
  rushed_excluded_count integer,
  unclaimed_count integer,
  avg_active_ms bigint,
  median_active_ms bigint,
  p90_active_ms bigint,
  avg_wall_ms bigint,
  median_wall_ms bigint,
  p90_wall_ms bigint,
  avg_facts_ms bigint,
  avg_away_ms bigint,
  avg_questions_asked numeric
)
language sql stable security invoker set search_path = ''
as $$
  with timed as (
    select
      t.grade as g,
      case
        when t.parent_id is not null and (
          exists (select 1 from public.test_accounts ta where ta.parent_id = t.parent_id)
          or exists (select 1 from public.admin_users au where au.user_id = t.parent_id)
        ) then 'test_account'
        else 'real_child'
      end as c,
      t.parent_id is null as unclaimed,
      x.questions,
      (x.question_active_ms + f.facts_ms)::double precision as active_ms,
      (extract(epoch from (t.completed_at - t.started_at)) * 1000)::double precision as wall_ms,
      f.facts_ms,
      x.away_ms,
      -- REPORT_RUSH_RULE (report-reliability.ts): an object result, not 'clear', >= 15 answers, >= half wrong in under
      -- 4000 ms. "is not distinct from" keeps a SQL null result false rather than null.
      (jsonb_typeof(t.result) is not distinct from 'object'
        and t.result->>'status' is distinct from 'clear'
        and x.questions >= 15
        and x.wrong_fast >= x.questions * 0.5) as is_rushed
    from public.assessment_v2_attempts t
    cross join lateral (
      select
        count(*)::integer as questions,
        coalesce(sum(greatest(a.time_ms - a.away_ms, 0)), 0)::numeric as question_active_ms,
        coalesce(sum(least(a.away_ms, a.time_ms)), 0)::numeric as away_ms,
        count(*) filter (where not a."right" and a.time_ms < 4000)::integer as wrong_fast
      from public.assessment_v2_answers a
      where a.attempt_id = t.id
    ) x
    cross join lateral (
      -- Nested cases: the cast runs only on 1 to 7 digits, and the bound check only after it.
      select case
        when jsonb_typeof(t.result) = 'object'
          and jsonb_typeof(t.result->'facts') = 'object'
          and jsonb_typeof(t.result->'facts'->'elapsedMs') = 'number'
          and (t.result->'facts'->>'elapsedMs') ~ '^[0-9]{1,7}$'
          then case
            when (t.result->'facts'->>'elapsedMs')::integer <= 600000 then (t.result->'facts'->>'elapsedMs')::integer
            else 0
          end
        else 0
      end as facts_ms
    ) f
    where t.status = 'completed'
      and t.completed_at is not null
      and (p_attempt_ids is null or t.id = any (p_attempt_ids))
  )
  select
    timed.g,
    timed.c,
    (count(*) filter (where not timed.is_rushed))::integer,
    (count(*) filter (where timed.is_rushed))::integer,
    (count(*) filter (where not timed.is_rushed and timed.unclaimed))::integer,
    round(avg(timed.active_ms) filter (where not timed.is_rushed))::bigint,
    round(percentile_cont(0.5) within group (order by timed.active_ms) filter (where not timed.is_rushed))::bigint,
    round(percentile_cont(0.9) within group (order by timed.active_ms) filter (where not timed.is_rushed))::bigint,
    round(avg(timed.wall_ms) filter (where not timed.is_rushed))::bigint,
    round(percentile_cont(0.5) within group (order by timed.wall_ms) filter (where not timed.is_rushed))::bigint,
    round(percentile_cont(0.9) within group (order by timed.wall_ms) filter (where not timed.is_rushed))::bigint,
    round(avg(timed.facts_ms) filter (where not timed.is_rushed))::bigint,
    round(avg(timed.away_ms) filter (where not timed.is_rushed))::bigint,
    round(avg(timed.questions) filter (where not timed.is_rushed), 1)
  from timed
  group by timed.g, timed.c
$$;

create function public.assessment_v2_benchmark_timing(p_benchmark_ids uuid[] default null)
returns table (
  grade integer,
  level_id text,
  source text,
  sample_count integer,
  avg_duration_ms bigint,
  median_duration_ms bigint,
  p90_duration_ms bigint,
  avg_active_ms bigint,
  avg_question_count numeric,
  latest_measured_at timestamptz
)
language sql stable security invoker set search_path = ''
as $$
  select
    b.grade,
    b.level_id,
    b.source,
    count(*)::integer,
    round(avg(b.duration_ms))::bigint,
    round(percentile_cont(0.5) within group (order by b.duration_ms::double precision))::bigint,
    round(percentile_cont(0.9) within group (order by b.duration_ms::double precision))::bigint,
    round(avg(b.active_ms))::bigint,
    round(avg(b.question_count), 1),
    max(b.measured_at)
  from public.assessment_v2_timing_benchmarks b
  where p_benchmark_ids is null or b.id = any (p_benchmark_ids)
  group by b.grade, b.level_id, b.source
$$;

create view public.assessment_v2_grade_timing_summary with (security_invoker = true) as
  select grade, cohort, attempt_count, rushed_excluded_count, unclaimed_count,
    avg_active_ms, median_active_ms, p90_active_ms, avg_wall_ms, median_wall_ms, p90_wall_ms,
    avg_facts_ms, avg_away_ms, avg_questions_asked
  from public.assessment_v2_grade_timing(null);

create view public.assessment_v2_benchmark_timing_summary with (security_invoker = true) as
  select grade, level_id, source, sample_count, avg_duration_ms, median_duration_ms, p90_duration_ms,
    avg_active_ms, avg_question_count, latest_measured_at
  from public.assessment_v2_benchmark_timing(null);

revoke all on function public.assessment_v2_grade_timing(uuid[]) from public, anon, authenticated;
revoke all on function public.assessment_v2_benchmark_timing(uuid[]) from public, anon, authenticated;
grant execute on function public.assessment_v2_grade_timing(uuid[]) to service_role;
grant execute on function public.assessment_v2_benchmark_timing(uuid[]) to service_role;

revoke all on public.assessment_v2_grade_timing_summary from public, anon, authenticated, service_role;
revoke all on public.assessment_v2_benchmark_timing_summary from public, anon, authenticated, service_role;
grant select on public.assessment_v2_grade_timing_summary to service_role;
grant select on public.assessment_v2_benchmark_timing_summary to service_role;

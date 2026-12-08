-- Assessment > Overview (/admin/assessment): the v2 placement tests and the workbook waitlist joins their reports made.
-- Additive only: two new admin-only read functions; no table, view or existing function changes.
--
--   * admin_assessment_v2_attempts(p_from, p_to, p_with_tests): one row per v2 attempt started in [p_from, p_to) (a null
--     bound is open), newest first. The page summarizes the rows (src/lib/admin-assessment.ts): started, completed,
--     still in progress or abandoned, time taken and where each child placed, by grade.
--       - Timing follows public.assessment_v2_grade_timing (migration 20261208040000_assessment_v2_timing.sql) per
--         attempt, so the page's medians and p90s match assessment_v2_grade_timing_summary on the same attempts (the
--         hosted probe supabase/tests/admin_assessment_v2_overview_hosted.sql checks that they agree):
--         active_ms = sum(greatest(time_ms - away_ms, 0)) over the answers + the facts step's elapsed time (a JSON whole
--         number from 0 to 600000 in result.facts.elapsedMs, else 0); wall_ms = completed_at - started_at; rushed = the
--         result is an object, its status is not 'clear', at least 15 answers and at least half of them wrong in under
--         4000 ms. Both times and rushed are null/false until the attempt is completed.
--       - waitlist_at: the child's v2 waitlist join that this attempt's report made (see below), or null.
--   * admin_assessment_v2_waitlist(p_from, p_to, p_with_tests): one row per v2 waitlist join created in [p_from, p_to),
--     newest first, with the attempt whose report made it.
--       - A v2 report writes waitlist_joins with report_id null (joinWaitlist in src/lib/next-step-server.ts: a v2
--         report's id is its attempt's, not a reports row). A join is a v2 join when report_id is null and the child has a
--         completed v2 attempt finished at or before the join; its attempt is the child's latest such attempt. A v1 join
--         keeps its report_id (set null only if that report row is deleted, which happens with the child).
--   * Test families: a parent in public.test_accounts or an admin (public.admin_users, the table behind
--     public.admin_team_ids()), the same set as admin_health_v1 and the timing view's test_account cohort. p_with_tests
--     false leaves their rows out; true returns them with is_test set, so the page can tag them.
--   * Unclaimed attempts (parent_id null: the report was never saved) are included; a daily job deletes them after seven
--     days, and family or child deletion removes saved ones, so older ranges hold only what still exists.
--   * Admins only (is_admin() inside, 42501 otherwise), read only, security definer with an empty search_path. Granted to
--     authenticated only; anon and public get nothing. One call per page load; no locks.

create function public.admin_assessment_v2_attempts(p_from timestamptz, p_to timestamptz, p_with_tests boolean)
returns table (
  id uuid,
  grade integer,
  status text,
  started_at timestamptz,
  completed_at timestamptz,
  resume_until timestamptz,
  parent_id uuid,
  child_id uuid,
  parent_name text,
  child_name text,
  is_test boolean,
  report_only boolean,
  result_status text,
  start_level_id text,
  start_topic_id text,
  live_lower integer,
  question_count integer,
  active_ms bigint,
  wall_ms bigint,
  rushed boolean,
  waitlist_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_with_tests is null then raise exception 'assessment_tests' using errcode = '22004'; end if;
  return query
  with team as (
    select ta.parent_id as tid from public.test_accounts ta
    union select au.user_id from public.admin_users au
  ),
  picked as (
    select t.*, (t.parent_id is not null and t.parent_id in (select team.tid from team)) as test_family,
      (jsonb_typeof(t.result) is not distinct from 'object') as has_result
    from public.assessment_v2_attempts t
    where (p_from is null or t.started_at >= p_from)
      and (p_to is null or t.started_at < p_to)
  )
  select
    p.id,
    p.grade,
    p.status,
    p.started_at,
    p.completed_at,
    p.resume_until,
    p.parent_id,
    p.child_id,
    pa.name,
    c.first_name,
    p.test_family,
    p.report_only,
    case when p.has_result then p.result->>'status' end,
    case when p.has_result and jsonb_typeof(p.result->'start') = 'object' then p.result->'start'->>'levelId' end,
    case when p.has_result and jsonb_typeof(p.result->'start') = 'object' then p.result->'start'->>'topicId' end,
    case when jsonb_typeof(p.rules) = 'object' and jsonb_typeof(p.rules->'liveLevels') = 'object'
      and (p.rules->'liveLevels'->>'lower') ~ '^[1-9][0-9]?$' then (p.rules->'liveLevels'->>'lower')::integer end,
    x.questions,
    case when p.status = 'completed' then round(x.question_active_ms + f.facts_ms)::bigint end,
    case when p.status = 'completed' and p.completed_at is not null
      then round(extract(epoch from (p.completed_at - p.started_at)) * 1000)::bigint end,
    -- REPORT_RUSH_RULE, as in assessment_v2_grade_timing.
    coalesce(p.status = 'completed' and p.has_result
      and p.result->>'status' is distinct from 'clear'
      and x.questions >= 15
      and x.wrong_fast >= x.questions * 0.5, false),
    w.created_at
  from picked p
  left join public.parents pa on pa.id = p.parent_id
  left join public.children c on c.id = p.child_id
  cross join lateral (
    select
      count(*)::integer as questions,
      coalesce(sum(greatest(a.time_ms - a.away_ms, 0)), 0)::numeric as question_active_ms,
      count(*) filter (where not a."right" and a.time_ms < 4000)::integer as wrong_fast
    from public.assessment_v2_answers a
    where a.attempt_id = p.id
  ) x
  cross join lateral (
    -- The facts step's time, as assessment_v2_grade_timing reads it: the cast runs only on 1 to 7 digits.
    select case
      when p.has_result
        and jsonb_typeof(p.result->'facts') = 'object'
        and jsonb_typeof(p.result->'facts'->'elapsedMs') = 'number'
        and (p.result->'facts'->>'elapsedMs') ~ '^[0-9]{1,7}$'
        then case
          when (p.result->'facts'->>'elapsedMs')::integer <= 600000 then (p.result->'facts'->>'elapsedMs')::integer
          else 0
        end
      else 0
    end as facts_ms
  ) f
  left join lateral (
    -- The v2 waitlist join this attempt's report made: the child's join with no report row, made at or after this
    -- attempt finished, with no later finished attempt of the child before it.
    select j.created_at
    from public.waitlist_joins j
    where p.status = 'completed' and p.child_id is not null
      and j.child_id = p.child_id and j.report_id is null and j.created_at >= p.completed_at
      and not exists (
        select 1 from public.assessment_v2_attempts o
        where o.child_id = p.child_id and o.status = 'completed'
          and (o.completed_at, o.id) > (p.completed_at, p.id) and o.completed_at <= j.created_at
      )
  ) w on true
  where p_with_tests or not p.test_family
  order by p.started_at desc, p.id;
end $$;

create function public.admin_assessment_v2_waitlist(p_from timestamptz, p_to timestamptz, p_with_tests boolean)
returns table (
  id uuid,
  created_at timestamptz,
  parent_id uuid,
  child_id uuid,
  parent_name text,
  child_name text,
  province text,
  is_test boolean,
  attempt_id uuid,
  grade integer,
  result_status text,
  start_level_id text,
  start_topic_id text,
  live_lower integer
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_with_tests is null then raise exception 'assessment_tests' using errcode = '22004'; end if;
  return query
  with team as (
    select ta.parent_id as tid from public.test_accounts ta
    union select au.user_id from public.admin_users au
  )
  select
    j.id,
    j.created_at,
    j.parent_id,
    j.child_id,
    pa.name,
    c.first_name,
    j.province,
    (j.parent_id in (select team.tid from team)),
    a.id,
    a.grade,
    case when jsonb_typeof(a.result) = 'object' then a.result->>'status' end,
    case when jsonb_typeof(a.result) = 'object' and jsonb_typeof(a.result->'start') = 'object' then a.result->'start'->>'levelId' end,
    case when jsonb_typeof(a.result) = 'object' and jsonb_typeof(a.result->'start') = 'object' then a.result->'start'->>'topicId' end,
    case when jsonb_typeof(a.rules) = 'object' and jsonb_typeof(a.rules->'liveLevels') = 'object'
      and (a.rules->'liveLevels'->>'lower') ~ '^[1-9][0-9]?$' then (a.rules->'liveLevels'->>'lower')::integer end
  from public.waitlist_joins j
  join lateral (
    select o.id, o.grade, o.result, o.rules
    from public.assessment_v2_attempts o
    where o.child_id = j.child_id and o.status = 'completed' and o.completed_at <= j.created_at
    order by o.completed_at desc, o.id desc
    limit 1
  ) a on true
  left join public.parents pa on pa.id = j.parent_id
  left join public.children c on c.id = j.child_id
  where j.report_id is null
    and (p_from is null or j.created_at >= p_from)
    and (p_to is null or j.created_at < p_to)
    and (p_with_tests or j.parent_id not in (select team.tid from team))
  order by j.created_at desc, j.id;
end $$;

revoke all on function public.admin_assessment_v2_attempts(timestamptz, timestamptz, boolean) from public, anon;
revoke all on function public.admin_assessment_v2_waitlist(timestamptz, timestamptz, boolean) from public, anon;
grant execute on function public.admin_assessment_v2_attempts(timestamptz, timestamptz, boolean) to authenticated;
grant execute on function public.admin_assessment_v2_waitlist(timestamptz, timestamptz, boolean) to authenticated;

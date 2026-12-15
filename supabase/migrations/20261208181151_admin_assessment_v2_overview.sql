-- Assessment > Overview (/admin/assessment): the v2 placement tests and the workbook waitlist joins their reports made.
-- Additive only: one new nullable column and two partial indexes on existing tables, and two new admin-only read
-- functions; no existing column, view or function changes.
--
--   * waitlist_joins.v2_attempt_id: the v2 attempt whose report showed the waitlist offer the parent took. joinWaitlist
--     (src/lib/next-step-server.ts) writes it with the row, from the report the parent joined from (a v2 report's id is
--     its attempt's), so a report saved later can never take the credit. The row is still one per child and the first
--     click's row stays (on conflict do nothing), so the write is idempotent. No foreign key, on purpose: the insert
--     then takes no lock on assessment_v2_attempts (LOCK_ORDER.md rank 5) after its child key check (rank 6), and an
--     attempt deleted later leaves the id, which the functions below read as "no attempt" rather than guess another.
--     Rows written before this column have it null; the functions infer their attempt (see "Credit" below) and say so.
--   * Credit, the attempt a v2 waitlist join belongs to. A v2 join has report_id null (a v1 join keeps its report row's
--     id). With v2_attempt_id set, it is that attempt (exact). Without it (rows from before this column), it is the
--     child's latest finished attempt, finished at or before the join, whose report could offer the waitlist: a result
--     with a start topic, not Clear, not report only (attemptPurchase in src/lib/assessment-v2-report/purchase.ts);
--     those rows come back with inferred = true. A join with no such attempt is no v2 join.
--   * admin_assessment_v2_attempts(p_from, p_to, p_with_tests, p_limit): the newest p_limit v2 attempts started in
--     [p_from, p_to) (a null bound is open), newest first. The page summarizes the rows (src/lib/admin-assessment.ts):
--     started, completed, still in progress or abandoned, time taken, where each child placed and whether its report
--     led to a waitlist join, by grade. The limit applies before the answers are read, so one call's work is bounded.
--       - Timing follows public.assessment_v2_grade_timing (migration 20261208040000_assessment_v2_timing.sql) per
--         attempt, so the page's medians and p90s match assessment_v2_grade_timing_summary on the same attempts (the
--         hosted probe supabase/tests/admin_assessment_v2_overview_hosted.sql checks that they agree):
--         active_ms = sum(greatest(time_ms - away_ms, 0)) over the answers + the facts step's elapsed time (a JSON whole
--         number from 0 to 600000 in result.facts.elapsedMs, else 0); wall_ms = completed_at - started_at; rushed = the
--         result is an object, its status is not 'clear', at least 15 answers and at least half of them wrong in under
--         4000 ms. Both times and rushed are null/false until the attempt is completed.
--       - waitlist_at, waitlist_inferred: the v2 waitlist join credited to this attempt (at any time so far), or null.
--   * admin_assessment_v2_waitlist(p_from, p_to, p_with_tests, p_limit): the newest p_limit v2 waitlist joins created
--     in [p_from, p_to), newest first, with the credited attempt and whether the credit is inferred.
--   * Test families: a parent in public.test_accounts or an admin (public.admin_users, the table behind
--     public.admin_team_ids()), the same set as admin_health_v1 and the timing view's test_account cohort. p_with_tests
--     false leaves their rows out; true returns them with is_test set, so the page can tag them.
--   * Unclaimed attempts (parent_id null: the report was never saved) are included; a daily job deletes them after seven
--     days, and family or child deletion removes saved ones, so older ranges hold only what still exists.
--   * Admins only (is_admin() inside, 42501 otherwise), read only, security definer with an empty search_path. Granted to
--     authenticated only; anon and public get nothing. One call of each per page load; no row locks.

set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.waitlist_joins add column v2_attempt_id uuid;
comment on column public.waitlist_joins.v2_attempt_id is
  'The v2 attempt whose report showed the waitlist offer this join took (joinWaitlist). Null for v1 joins and for v2 joins made before the column existed.';

-- The attempts read finds the join credited to an attempt by this id.
create index waitlist_joins_v2_attempt_id_idx on public.waitlist_joins (v2_attempt_id) where v2_attempt_id is not null;
-- The inferred credit: a child's latest finished attempt at or before a join.
create index assessment_v2_attempts_child_completed_idx on public.assessment_v2_attempts (child_id, completed_at desc, id desc)
  where status = 'completed' and child_id is not null;

create function public.admin_assessment_v2_attempts(p_from timestamptz, p_to timestamptz, p_with_tests boolean, p_limit integer)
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
  waitlist_at timestamptz,
  waitlist_inferred boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_with_tests is null then raise exception 'assessment_tests' using errcode = '22004'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'assessment_limit' using errcode = '22023'; end if;
  return query
  with team as (
    select ta.parent_id as tid from public.test_accounts ta
    union select au.user_id from public.admin_users au
  ),
  picked as (
    -- The newest p_limit attempts in the range, test families already left out, so the answer reads below run on these
    -- rows only.
    select s.* from (
      select t.*, (t.parent_id is not null and exists (select 1 from team where team.tid = t.parent_id)) as test_family,
        (jsonb_typeof(t.result) is not distinct from 'object') as has_result
      from public.assessment_v2_attempts t
      where (p_from is null or t.started_at >= p_from)
        and (p_to is null or t.started_at < p_to)
    ) s
    where p_with_tests or not s.test_family
    order by s.started_at desc, s.id
    limit p_limit
  ),
  credit as (
    -- Each v2 waitlist join of these children and the attempt it is credited to (see "Credit" in the header).
    select j.created_at, j.v2_attempt_id is null as inferred,
      case when j.v2_attempt_id is not null then j.v2_attempt_id else i.id end as attempt_id
    from public.waitlist_joins j
    left join lateral (
      select o.id
      from public.assessment_v2_attempts o
      where j.v2_attempt_id is null
        and o.child_id = j.child_id and o.status = 'completed' and o.completed_at <= j.created_at
        and o.claimed_at <= j.created_at
        and not o.report_only
        and jsonb_typeof(o.result) = 'object' and o.result->>'status' is distinct from 'clear'
        and jsonb_typeof(o.result->'start') = 'object' and coalesce(o.result->'start'->>'topicId', '') <> ''
      order by o.completed_at desc, o.id desc
      limit 1
    ) i on true
    where j.report_id is null
      and j.child_id in (select picked.child_id from picked where picked.child_id is not null)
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
    w.created_at,
    coalesce(w.inferred, false)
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
  -- One join per child (waitlist_joins.child_id is unique), so at most one credit per attempt.
  left join credit w on p.status = 'completed' and w.attempt_id = p.id
  order by p.started_at desc, p.id;
end $$;

create function public.admin_assessment_v2_waitlist(p_from timestamptz, p_to timestamptz, p_with_tests boolean, p_limit integer)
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
  inferred boolean,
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
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'assessment_limit' using errcode = '22023'; end if;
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
    exists (select 1 from team where team.tid = j.parent_id),
    a.id,
    j.v2_attempt_id is null,
    a.grade,
    case when jsonb_typeof(a.result) = 'object' then a.result->>'status' end,
    case when jsonb_typeof(a.result) = 'object' and jsonb_typeof(a.result->'start') = 'object' then a.result->'start'->>'levelId' end,
    case when jsonb_typeof(a.result) = 'object' and jsonb_typeof(a.result->'start') = 'object' then a.result->'start'->>'topicId' end,
    case when jsonb_typeof(a.rules) = 'object' and jsonb_typeof(a.rules->'liveLevels') = 'object'
      and (a.rules->'liveLevels'->>'lower') ~ '^[1-9][0-9]?$' then (a.rules->'liveLevels'->>'lower')::integer end
  from public.waitlist_joins j
  -- The credited attempt (see "Credit" in the header): exact when the row names it, else inferred from attempts whose
  -- report could offer the waitlist.
  join lateral (
    select o.id, o.grade, o.result, o.rules
    from public.assessment_v2_attempts o
    where j.v2_attempt_id is not null and o.id = j.v2_attempt_id
    union all
    select q.id, q.grade, q.result, q.rules from (
      select o.id, o.grade, o.result, o.rules
      from public.assessment_v2_attempts o
      where j.v2_attempt_id is null
        and o.child_id = j.child_id and o.status = 'completed' and o.completed_at <= j.created_at
        and o.claimed_at <= j.created_at
        and not o.report_only
        and jsonb_typeof(o.result) = 'object' and o.result->>'status' is distinct from 'clear'
        and jsonb_typeof(o.result->'start') = 'object' and coalesce(o.result->'start'->>'topicId', '') <> ''
      order by o.completed_at desc, o.id desc
      limit 1
    ) q
  ) a on true
  left join public.parents pa on pa.id = j.parent_id
  left join public.children c on c.id = j.child_id
  where j.report_id is null
    and (p_from is null or j.created_at >= p_from)
    and (p_to is null or j.created_at < p_to)
    and (p_with_tests or not exists (select 1 from team where team.tid = j.parent_id))
  order by j.created_at desc, j.id
  limit p_limit;
end $$;

revoke all on function public.admin_assessment_v2_attempts(timestamptz, timestamptz, boolean, integer) from public, anon;
revoke all on function public.admin_assessment_v2_waitlist(timestamptz, timestamptz, boolean, integer) from public, anon;
grant execute on function public.admin_assessment_v2_attempts(timestamptz, timestamptz, boolean, integer) to authenticated;
grant execute on function public.admin_assessment_v2_waitlist(timestamptz, timestamptz, boolean, integer) to authenticated;

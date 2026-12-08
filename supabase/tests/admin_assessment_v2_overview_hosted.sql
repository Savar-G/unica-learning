-- Run as database owner after applying 20261208181151_admin_assessment_v2_overview.sql (and the timing migration
-- 20261208040000_assessment_v2_timing.sql it is compared with). Every row is synthetic (@example.invalid families, a
-- window in 2001 that no real test falls in); the final PROBE_OK exception rolls the transaction back.
-- Checks: grants and definer settings; admins only (42501 for a parent); counts and fields of
-- admin_assessment_v2_attempts and admin_assessment_v2_waitlist; test and team families left out unless p_with_tests;
-- the per-attempt times agree with assessment_v2_grade_timing on the same attempts; v2 waitlist join linking.
begin;
set local statement_timeout = '15s';
do $$
declare
  v_from timestamptz := '2001-01-01 00:00:00+00';
  v_to timestamptz := '2001-01-02 00:00:00+00';
  v_real uuid := gen_random_uuid();
  v_test uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_c1 uuid := gen_random_uuid();
  v_c2 uuid := gen_random_uuid();
  v_c3 uuid := gen_random_uuid();
  v_c4 uuid := gen_random_uuid();
  v_ct uuid := gen_random_uuid();
  v_ca uuid := gen_random_uuid();
  v_r1 uuid := gen_random_uuid();
  v_r2 uuid := gen_random_uuid();
  v_r3 uuid := gen_random_uuid();
  v_r4 uuid := gen_random_uuid();
  v_rushed uuid := gen_random_uuid();
  v_open uuid := gen_random_uuid();
  v_expired uuid := gen_random_uuid();
  v_unsaved uuid := gen_random_uuid();
  v_t1 uuid := gen_random_uuid();
  v_a1 uuid := gen_random_uuid();
  v_outside uuid := gen_random_uuid();
  v_role text;
  v_fn text;
  v_row record;
  v_count integer;
  v_ids uuid[];
begin
  -- 1. Grants: authenticated may call, public and anon may not; security definer with an empty search_path.
  foreach v_fn in array array['public.admin_assessment_v2_attempts(timestamptz, timestamptz, boolean)',
                              'public.admin_assessment_v2_waitlist(timestamptz, timestamptz, boolean)'] loop
    if has_function_privilege('anon', v_fn, 'execute') then raise exception 'anon can run %', v_fn; end if;
    if not has_function_privilege('authenticated', v_fn, 'execute') then raise exception 'authenticated cannot run %', v_fn; end if;
    if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.oid = v_fn::regprocedure
          and (not p.prosecdef or not ('search_path=""' = any (p.proconfig)))) then
      raise exception '% must be security definer with an empty search_path', v_fn;
    end if;
    if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
        where p.oid = v_fn::regprocedure and x.grantee = 0 and x.privilege_type = 'EXECUTE') then
      raise exception 'public can run %', v_fn;
    end if;
  end loop;

  -- 2. Synthetic families: a real one, a test-marked one and an admin's own.
  insert into auth.users (id, email, email_confirmed_at) values
    (v_real, v_real || '@example.invalid', now()), (v_test, v_test || '@example.invalid', now()), (v_admin, v_admin || '@example.invalid', now());
  insert into public.admin_users (user_id, email, name) values (v_admin, v_admin || '@example.invalid', 'Probe Admin');
  insert into public.parents (id, name, email) values
    (v_real, 'Probe Real', v_real || '@example.invalid'), (v_test, 'Probe Test', v_test || '@example.invalid'), (v_admin, 'Probe Admin', v_admin || '@example.invalid');
  insert into public.test_accounts (parent_id, marked_by) values (v_test, v_admin);
  insert into public.children (id, parent_id, first_name, grade, province) values
    (v_c1, v_real, 'Probeone', 3, 'ON'), (v_c2, v_real, 'Probetwo', 3, 'ON'), (v_c3, v_real, 'Probethree', 5, 'ON'),
    (v_c4, v_real, 'Probefour', 5, 'ON'), (v_ct, v_test, 'Probetest', 4, 'ON'), (v_ca, v_admin, 'Probeadmin', 4, 'ON');

  -- Attempts: started at 2001-01-01 10:00 plus an offset in minutes; wall = completion minus start.
  insert into public.assessment_v2_attempts
    (id, access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, started_at, resume_until,
     completed_at, result, parent_id, child_id)
  select a.id, md5(a.id::text) || md5(a.id::text), a.status, a.grade, 1, 'probe', a.rules, '[]',
    v_from + interval '10 hours' + make_interval(mins => a.start_min), a.resume_until,
    case when a.status = 'completed' then v_from + interval '10 hours' + make_interval(mins => a.start_min) + make_interval(secs => a.wall_ms / 1000.0) end,
    case when a.status = 'completed' then a.result end, a.parent_id, a.child_id
  from (values
    -- grade 3: the floor start (3-1 with Levels 3 to 6 live), with facts time; and a Level 3 start.
    (v_r1, 'completed', 3, 0, 600000, '{"liveLevels":{"lower":3,"upper":6}}'::jsonb,
      '{"status":"placed","start":{"levelId":"level-3","topicId":"3-1"},"facts":{"elapsedMs":100000}}'::jsonb, v_real, v_c1, v_to),
    (v_r2, 'completed', 3, 10, 1200000, '{"liveLevels":{"lower":3,"upper":6}}'::jsonb,
      '{"status":"placed","start":{"levelId":"level-3","topicId":"3-6"}}'::jsonb, v_real, v_c2, v_to),
    -- grade 5: a Clear, a Level 4 start and a rushed Level 5 start.
    (v_r3, 'completed', 5, 20, 1800000, '{"liveLevels":{"lower":3,"upper":6}}'::jsonb, '{"status":"clear","start":null}'::jsonb, v_real, v_c3, v_to),
    (v_r4, 'completed', 5, 30, 2400000, '{"liveLevels":{"lower":3,"upper":6}}'::jsonb,
      '{"status":"early-sign","start":{"levelId":"level-4","topicId":"4-15"}}'::jsonb, v_real, v_c4, v_to),
    (v_rushed, 'completed', 5, 40, 120000, '{}'::jsonb, '{"status":"placed","start":{"levelId":"level-5","topicId":"5-2"}}'::jsonb, v_real, v_c4, v_to),
    -- unfinished: one still resumable (resume_until far ahead), one expired; one unsaved finished test.
    (v_open, 'in_progress', 3, 50, 0, '{}'::jsonb, null::jsonb, v_real, v_c1, now() + interval '1 day'),
    (v_expired, 'expired', 5, 60, 0, '{}'::jsonb, null::jsonb, null, null, v_to),
    (v_unsaved, 'completed', 5, 70, 900000, '[]'::jsonb, '{"status":"placed","start":{"levelId":"level-5","topicId":"5-9"}}'::jsonb, null, null, v_to),
    -- test and team families.
    (v_t1, 'completed', 4, 80, 300000, '{}'::jsonb, '{"status":"placed","start":{"levelId":"level-4","topicId":"4-2"}}'::jsonb, v_test, v_ct, v_to),
    (v_a1, 'completed', 4, 90, 300000, '{}'::jsonb, '{"status":"clear"}'::jsonb, v_admin, v_ca, v_to),
    -- outside the window (a day later).
    (v_outside, 'completed', 3, 1500, 300000, '{}'::jsonb, '{"status":"clear"}'::jsonb, v_real, v_c2, v_to + interval '1 day')
  ) as a(id, status, grade, start_min, wall_ms, rules, result, parent_id, child_id, resume_until);

  insert into public.assessment_v2_answers (attempt_id, position, level_id, topic_id, question_id, boxes, "right", time_ms, away_count, away_ms)
  select q.attempt_id, q.position, 'level-3', 'probe', 'probe-' || q.position, '["1"]', q.is_right, q.time_ms, case when q.away_ms > 0 then 1 else 0 end, q.away_ms
  from (
    values (v_r1, 0, true, 200000, 0), (v_r2, 0, true, 600000, 100000), (v_r3, 0, true, 700000, 0), (v_r4, 0, true, 900000, 0),
      (v_unsaved, 0, true, 400000, 0), (v_open, 0, true, 5000, 0), (v_t1, 0, true, 120000, 0), (v_a1, 0, true, 120000, 0)
    union all
    -- Rushed: 8 of 15 wrong in under 4000 ms.
    select v_rushed, n, n >= 8, case when n >= 8 then 10000 else 2000 end, 0 from generate_series(0, 14) n
  ) as q(attempt_id, position, is_right, time_ms, away_ms);

  -- Waitlist joins (one per child): c1 after its floor test (a v2 join); c3 after its Clear; c2 before its test finished
  -- (not linked to it, and with no earlier finished test it is no v2 join); the test family's after its test.
  insert into public.waitlist_joins (parent_id, child_id, report_id, province, created_at) values
    (v_real, v_c1, null, 'ON', v_from + interval '11 hours'),
    (v_real, v_c3, null, 'AB', v_from + interval '11 hours 30 minutes'),
    (v_real, v_c2, null, 'ON', v_from + interval '10 hours 5 minutes'),
    (v_test, v_ct, null, 'other', v_from + interval '12 hours');

  -- 3. Admins only: a parent's session is refused.
  perform set_config('request.jwt.claim.sub', v_real::text, true);
  set local role authenticated;
  begin
    perform * from public.admin_assessment_v2_attempts(v_from, v_to, false);
    raise exception 'a parent read the attempts';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.admin_assessment_v2_waitlist(v_from, v_to, false);
    raise exception 'a parent read the waitlist';
  exception when insufficient_privilege then null;
  end;

  -- 4. As an admin, without test families.
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  select count(*) into v_count from public.admin_assessment_v2_attempts(v_from, v_to, false);
  if v_count is distinct from 8 then raise exception 'expected 8 real attempts in the window, found %', v_count; end if;
  if exists (select 1 from public.admin_assessment_v2_attempts(v_from, v_to, false) where id in (v_t1, v_a1, v_outside) or is_test) then
    raise exception 'a test family or an attempt outside the window was listed';
  end if;
  begin
    perform * from public.admin_assessment_v2_attempts(v_from, v_to, null);
    raise exception 'a null switch was accepted';
  exception when null_value_not_allowed then null;
  end;
  -- Newest first.
  if (select array_agg(id) from (select id from public.admin_assessment_v2_attempts(v_from, v_to, false) limit 2) s)
      is distinct from array[v_unsaved, v_expired] then
    raise exception 'attempts are not newest first';
  end if;

  select * into v_row from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_r1;
  if v_row.grade is distinct from 3 or v_row.status is distinct from 'completed' or v_row.child_name is distinct from 'Probeone'
    or v_row.parent_name is distinct from 'Probe Real' or v_row.result_status is distinct from 'placed'
    or v_row.start_level_id is distinct from 'level-3' or v_row.start_topic_id is distinct from '3-1' or v_row.live_lower is distinct from 3
    or v_row.question_count is distinct from 1 or v_row.active_ms is distinct from 300000::bigint or v_row.wall_ms is distinct from 600000::bigint
    or v_row.rushed or v_row.waitlist_at is distinct from v_from + interval '11 hours' then
    raise exception 'the floor attempt row is wrong: %', row_to_json(v_row);
  end if;
  -- time_ms 600000 with 100000 away: 500000 active.
  if (select active_ms from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_r2) is distinct from 500000::bigint then
    raise exception 'away time was counted as active';
  end if;
  select * into v_row from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_r3;
  if v_row.result_status is distinct from 'clear' or v_row.start_topic_id is not null or v_row.waitlist_at is distinct from v_from + interval '11 hours 30 minutes' then
    raise exception 'the Clear attempt row is wrong: %', row_to_json(v_row);
  end if;
  if not (select rushed from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_rushed) then
    raise exception 'the rushed attempt is not rushed';
  end if;
  select * into v_row from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_open;
  if v_row.active_ms is not null or v_row.wall_ms is not null or v_row.rushed or v_row.waitlist_at is not null or v_row.result_status is not null then
    raise exception 'an unfinished attempt has times or a result: %', row_to_json(v_row);
  end if;
  select * into v_row from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_unsaved;
  if v_row.parent_id is not null or v_row.child_name is not null or v_row.live_lower is not null or v_row.is_test then
    raise exception 'the unsaved attempt row is wrong: %', row_to_json(v_row);
  end if;
  -- c2 joined before its test finished: not this report's join.
  if (select waitlist_at from public.admin_assessment_v2_attempts(v_from, v_to, false) where id = v_r2) is not null then
    raise exception 'a join made before the test finished was linked to it';
  end if;

  -- The rest runs as the database owner (assessment_v2_grade_timing is service role only), still with the admin's claim.
  reset role;

  -- 5. The times agree with assessment_v2_grade_timing (rushed left out) on the same attempts, per grade.
  for v_row in
    select g.grade, g.median_active_ms, g.p90_active_ms, g.median_wall_ms, g.p90_wall_ms, g.attempt_count, g.rushed_excluded_count,
      m.med_a, m.p90_a, m.med_w, m.p90_w, m.timed, m.rushed_n
    from public.assessment_v2_grade_timing(array[v_r1, v_r2, v_r3, v_r4, v_rushed, v_unsaved]) g
    join (
      select o.grade,
        round(percentile_cont(0.5) within group (order by o.active_ms) filter (where not o.rushed))::bigint as med_a,
        round(percentile_cont(0.9) within group (order by o.active_ms) filter (where not o.rushed))::bigint as p90_a,
        round(percentile_cont(0.5) within group (order by o.wall_ms) filter (where not o.rushed))::bigint as med_w,
        round(percentile_cont(0.9) within group (order by o.wall_ms) filter (where not o.rushed))::bigint as p90_w,
        (count(*) filter (where not o.rushed))::integer as timed, (count(*) filter (where o.rushed))::integer as rushed_n
      from public.admin_assessment_v2_attempts(v_from, v_to, false) o
      where o.status = 'completed'
      group by o.grade
    ) m on m.grade = g.grade
    where g.cohort = 'real_child'
  loop
    if v_row.median_active_ms is distinct from v_row.med_a or v_row.p90_active_ms is distinct from v_row.p90_a
      or v_row.median_wall_ms is distinct from v_row.med_w or v_row.p90_wall_ms is distinct from v_row.p90_w
      or v_row.attempt_count is distinct from v_row.timed or v_row.rushed_excluded_count is distinct from v_row.rushed_n then
      raise exception 'times disagree with assessment_v2_grade_timing: %', row_to_json(v_row);
    end if;
  end loop;
  if (select count(*) from public.assessment_v2_grade_timing(array[v_r1, v_r2, v_r3, v_r4, v_rushed, v_unsaved]) where cohort = 'real_child') is distinct from 2 then
    raise exception 'expected two graded timing rows to compare';
  end if;

  -- 6. The waitlist: only v2 joins (report_id null, a finished test before the join), newest first, without test families.
  select array_agg(id order by created_at desc) into v_ids from public.waitlist_joins where child_id in (v_c1, v_c3);
  if (select array_agg(id) from public.admin_assessment_v2_waitlist(v_from, v_to, false)) is distinct from v_ids then
    raise exception 'the waitlist rows are wrong: %', (select json_agg(w) from public.admin_assessment_v2_waitlist(v_from, v_to, false) w);
  end if;
  select * into v_row from public.admin_assessment_v2_waitlist(v_from, v_to, false) where child_id = v_c1;
  if v_row.attempt_id is distinct from v_r1 or v_row.grade is distinct from 3 or v_row.start_topic_id is distinct from '3-1'
    or v_row.live_lower is distinct from 3 or v_row.child_name is distinct from 'Probeone' or v_row.province is distinct from 'ON' or v_row.is_test then
    raise exception 'the floor join row is wrong: %', row_to_json(v_row);
  end if;
  if (select result_status from public.admin_assessment_v2_waitlist(v_from, v_to, false) where child_id = v_c3) is distinct from 'clear' then
    raise exception 'the Clear join row is wrong';
  end if;

  -- 7. With test families: they come back, tagged.
  select count(*) into v_count from public.admin_assessment_v2_attempts(v_from, v_to, true);
  if v_count is distinct from 10 then raise exception 'expected 10 attempts with test families, found %', v_count; end if;
  if (select count(*) from public.admin_assessment_v2_attempts(v_from, v_to, true) where is_test) is distinct from 2 then
    raise exception 'test and team families must be tagged';
  end if;
  select * into v_row from public.admin_assessment_v2_waitlist(v_from, v_to, true) where child_id = v_ct;
  if not found or not v_row.is_test or v_row.attempt_id is distinct from v_t1 then raise exception 'the test family join is missing or untagged'; end if;
  -- Open bounds: a null p_to reaches the attempt a day later.
  if not exists (select 1 from public.admin_assessment_v2_attempts(v_from, null, false) where id = v_outside) then
    raise exception 'a null upper bound must be open';
  end if;

  raise exception 'PROBE_OK';
exception when others then
  if sqlerrm <> 'PROBE_OK' then raise; end if;
  raise notice 'admin_assessment_v2_overview probe passed';
end $$;
rollback;

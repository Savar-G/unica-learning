-- Run as database owner after applying 20261208040000_assessment_v2_timing.sql.
-- Every row is synthetic (grade 7, @example.invalid families); the final PROBE_OK exception rolls the transaction back.
-- The summary functions take the probe's own ids, so the exact averages, medians and p90s below hold while real rows
-- exist; the views (which read the functions with no filter) are checked for grants, security_invoker and agreement.
--
-- Expected grade 7 numbers (percentile_cont: linear interpolation at (n - 1) * p):
--   real_child   active [300000, 500000, 700000, 900000]  -> avg 600000, median 600000, p90 840000
--                wall   [600000, 1200000, 1800000, 2400000] -> avg 1500000, median 1500000, p90 2220000
--                questions [1, 2, 1, 1] -> 1.3; facts avg 25000; away avg 25000; 1 rushed left out; 1 unclaimed
--   test_account active [15000, 94000, 120000] -> avg 76333, median 94000, p90 114800
--                wall   [60000, 200000, 300000] -> avg 186667, median 200000, p90 280000; questions 10.3
--   Damaged facts times (1e30, -5, 12.5, 600001, 99999999999) each count as 0 facts ms and never error; exactly 600000
--   counts. A JSON null result with 15 fast wrong answers is no result, so it is not rushed (decodeResult).
-- Every aggregate check uses "is distinct from", so an unexpected null fails.
begin;
set local statement_timeout = '15s';
do $$
declare
  v_now timestamptz := now();
  v_real uuid := gen_random_uuid();
  v_real_child uuid := gen_random_uuid();
  v_test uuid := gen_random_uuid();
  v_test_child uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_admin_child uuid := gen_random_uuid();
  v_r1 uuid := gen_random_uuid();
  v_r2 uuid := gen_random_uuid();
  v_r3 uuid := gen_random_uuid();
  v_u1 uuid := gen_random_uuid();
  v_rushed uuid := gen_random_uuid();
  v_open uuid := gen_random_uuid();
  v_expired uuid := gen_random_uuid();
  v_t1 uuid := gen_random_uuid();
  v_t2 uuid := gen_random_uuid();
  v_a1 uuid := gen_random_uuid();
  v_f1 uuid := gen_random_uuid();
  v_f2 uuid := gen_random_uuid();
  v_f3 uuid := gen_random_uuid();
  v_f4 uuid := gen_random_uuid();
  v_f5 uuid := gen_random_uuid();
  v_f6 uuid := gen_random_uuid();
  v_null uuid := gen_random_uuid();
  v_b1 uuid;
  v_b2 uuid;
  v_b3 uuid;
  v_b4 uuid;
  v_b5 uuid;
  v_role text;
  v_id uuid;
  v_values text;
  v_row record;
  v_count integer;
begin
  -- 1. Privileges: service role only, row-level security on, invoker views, no definer functions.
  if not (select relrowsecurity from pg_class where oid = 'public.assessment_v2_timing_benchmarks'::regclass) then
    raise exception 'timing benchmarks need row-level security';
  end if;
  foreach v_role in array array['anon', 'authenticated'] loop
    if has_table_privilege(v_role, 'public.assessment_v2_timing_benchmarks', 'select')
      or has_table_privilege(v_role, 'public.assessment_v2_timing_benchmarks', 'insert')
      or has_table_privilege(v_role, 'public.assessment_v2_timing_benchmarks', 'update')
      or has_table_privilege(v_role, 'public.assessment_v2_timing_benchmarks', 'delete')
      or has_table_privilege(v_role, 'public.assessment_v2_grade_timing_summary', 'select')
      or has_table_privilege(v_role, 'public.assessment_v2_benchmark_timing_summary', 'select')
      or has_function_privilege(v_role, 'public.assessment_v2_grade_timing(uuid[])', 'execute')
      or has_function_privilege(v_role, 'public.assessment_v2_benchmark_timing(uuid[])', 'execute') then
      raise exception '% must have no timing grant', v_role;
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.assessment_v2_timing_benchmarks', 'select')
    or not has_table_privilege('service_role', 'public.assessment_v2_timing_benchmarks', 'insert')
    or not has_table_privilege('service_role', 'public.assessment_v2_grade_timing_summary', 'select')
    or not has_table_privilege('service_role', 'public.assessment_v2_benchmark_timing_summary', 'select')
    or has_table_privilege('service_role', 'public.assessment_v2_grade_timing_summary', 'insert')
    or has_table_privilege('service_role', 'public.assessment_v2_benchmark_timing_summary', 'update')
    or not has_function_privilege('service_role', 'public.assessment_v2_grade_timing(uuid[])', 'execute')
    or not has_function_privilege('service_role', 'public.assessment_v2_benchmark_timing(uuid[])', 'execute') then
    raise exception 'service role grants are wrong';
  end if;
  -- security_invoker views read the base tables as the caller: the service role must read every one of them.
  if not has_table_privilege('service_role', 'public.assessment_v2_attempts', 'select')
    or not has_table_privilege('service_role', 'public.assessment_v2_answers', 'select')
    or not has_table_privilege('service_role', 'public.test_accounts', 'select')
    or not has_table_privilege('service_role', 'public.admin_users', 'select') then
    raise exception 'service role cannot read a table the timing views read';
  end if;
  if (select count(*) from pg_class
      where oid in ('public.assessment_v2_grade_timing_summary'::regclass, 'public.assessment_v2_benchmark_timing_summary'::regclass)
        and 'security_invoker=true' = any (reloptions)) is distinct from 2 then
    raise exception 'timing views must be security_invoker';
  end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
      and proname in ('assessment_v2_grade_timing', 'assessment_v2_benchmark_timing')
      and (prosecdef or not ('search_path=""' = any (proconfig)))) then
    raise exception 'timing functions must be security invoker with an empty search_path';
  end if;

  -- 2. Synthetic families: a real one, a test-marked one and an admin's own.
  insert into auth.users (id, email, email_confirmed_at) values
    (v_real, v_real || '@example.invalid', v_now),
    (v_test, v_test || '@example.invalid', v_now),
    (v_admin, v_admin || '@example.invalid', v_now);
  insert into public.admin_users (user_id, email, name) values (v_admin, v_admin || '@example.invalid', 'Probe Admin');
  insert into public.parents (id, name, email) values
    (v_real, 'Probe Real', v_real || '@example.invalid'),
    (v_test, 'Probe Test', v_test || '@example.invalid'),
    (v_admin, 'Probe Admin', v_admin || '@example.invalid');
  insert into public.test_accounts (parent_id, marked_by) values (v_test, v_admin);
  insert into public.children (id, parent_id, first_name, grade, province) values
    (v_real_child, v_real, 'Probe', 7, 'BC'),
    (v_test_child, v_test, 'Probe', 7, 'BC'),
    (v_admin_child, v_admin, 'Probe', 7, 'BC');

  insert into public.assessment_v2_attempts
    (id, access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, started_at, resume_until,
     completed_at, result, parent_id, child_id)
  select a.id, md5(a.id::text) || md5(a.id::text), a.status, 7, 1, 'probe', '{}', '[]',
    v_now - make_interval(secs => a.wall_ms / 1000.0), v_now + interval '1 day',
    case when a.status = 'completed' then v_now end, case when a.status = 'completed' then a.result end,
    a.parent_id, a.child_id
  from (values
    (v_r1, 'completed', '{"status":"placed"}'::jsonb, 600000, v_real, v_real_child),
    (v_r2, 'completed', '{"status":"placed","facts":{"elapsedMs":100000}}'::jsonb, 1200000, v_real, v_real_child),
    (v_r3, 'completed', '{"status":"early-sign","facts":{"elapsedMs":"damaged"}}'::jsonb, 1800000, v_real, v_real_child),
    (v_u1, 'completed', '{"status":"placed"}'::jsonb, 2400000, null, null),
    (v_rushed, 'completed', '{"status":"placed"}'::jsonb, 120000, v_real, v_real_child),
    (v_open, 'in_progress', null, 60000, v_real, v_real_child),
    (v_expired, 'expired', null, 60000, null, null),
    (v_t1, 'completed', '{"status":"placed"}'::jsonb, 300000, v_test, v_test_child),
    (v_t2, 'completed', '{"status":"early-sign"}'::jsonb, 200000, v_test, v_test_child),
    (v_a1, 'completed', '{"status":"clear"}'::jsonb, 60000, v_admin, v_admin_child),
    -- Damaged facts times: each must count as 0 and never break the summary. v_f6 is exactly the bound and counts.
    (v_f1, 'completed', '{"status":"placed","facts":{"elapsedMs":1e30}}'::jsonb, 120000, v_real, v_real_child),
    (v_f2, 'completed', '{"status":"placed","facts":{"elapsedMs":-5}}'::jsonb, 120000, v_real, v_real_child),
    (v_f3, 'completed', '{"status":"placed","facts":{"elapsedMs":12.5}}'::jsonb, 120000, v_real, v_real_child),
    (v_f4, 'completed', '{"status":"placed","facts":{"elapsedMs":600001}}'::jsonb, 120000, v_real, v_real_child),
    (v_f5, 'completed', '{"status":"placed","facts":{"elapsedMs":99999999999}}'::jsonb, 120000, v_real, v_real_child),
    (v_f6, 'completed', '{"status":"placed","facts":{"elapsedMs":600000}}'::jsonb, 120000, v_real, v_real_child),
    -- A JSON null result (not SQL null): no result, so never rushed.
    (v_null, 'completed', 'null'::jsonb, 60000, v_real, v_real_child)
  ) as a(id, status, result, wall_ms, parent_id, child_id);

  insert into public.assessment_v2_answers
    (attempt_id, position, level_id, topic_id, question_id, boxes, "right", time_ms, away_count, away_ms)
  select q.attempt_id, q.position, 'level-7', 'probe', 'probe-' || q.position, '["1"]', q.is_right, q.time_ms,
    case when q.away_ms > 0 then 1 else 0 end, q.away_ms
  from (
    values
      (v_r1, 0, true, 300000, 0),
      -- time_ms includes the 100000 ms away: 200000 active.
      (v_r2, 0, true, 300000, 100000),
      (v_r2, 1, false, 200000, 0),
      (v_r3, 0, true, 700000, 0),
      (v_u1, 0, true, 900000, 0),
      (v_open, 0, true, 5000, 0),
      (v_t1, 0, true, 120000, 0),
      (v_f1, 0, true, 60000, 0),
      (v_f2, 0, true, 60000, 0),
      (v_f3, 0, true, 60000, 0),
      (v_f4, 0, true, 60000, 0),
      (v_f5, 0, true, 60000, 0),
      (v_f6, 0, true, 60000, 0)
    union all
    -- Rushed: 8 of 15 wrong in under 4000 ms with a 'placed' result.
    select v_rushed, n, n >= 8, case when n >= 8 then 10000 else 2000 end, 0 from generate_series(0, 14) n
    union all
    -- Not rushed: 7 of 15 wrong and fast is under half. 7 * 2000 + 8 * 10000 = 94000 ms.
    select v_t2, n, n >= 7, case when n >= 7 then 10000 else 2000 end, 0 from generate_series(0, 14) n
    union all
    -- Not rushed: every answer wrong and fast, but the result is 'clear'. 15 * 1000 = 15000 ms.
    select v_a1, n, false, 1000, 0 from generate_series(0, 14) n
    union all
    -- Not rushed: every answer wrong and fast, but the result is JSON null. 15 * 1000 = 15000 ms.
    select v_null, n, false, 1000, 0 from generate_series(0, 14) n
  ) as q(attempt_id, position, is_right, time_ms, away_ms);

  -- 3. Grade summary on the probe's attempts.
  select count(*) into v_count from public.assessment_v2_grade_timing(array[v_open, v_expired]);
  if v_count is distinct from 0 then raise exception 'unfinished attempts must not be summarized'; end if;
  select count(*) into v_count from public.assessment_v2_grade_timing(array[v_r1, v_r2, v_r3, v_u1, v_rushed, v_open, v_expired, v_t1, v_t2, v_a1]);
  if v_count is distinct from 2 then raise exception 'expected one real and one test row, found %', v_count; end if;

  select * into v_row from public.assessment_v2_grade_timing(array[v_r1, v_r2, v_r3, v_u1, v_rushed, v_open, v_expired, v_t1, v_t2, v_a1])
  where cohort = 'real_child';
  if v_row.grade is distinct from 7 or v_row.attempt_count is distinct from 4 or v_row.rushed_excluded_count is distinct from 1
    or v_row.unclaimed_count is distinct from 1
    or v_row.avg_active_ms is distinct from 600000::bigint or v_row.median_active_ms is distinct from 600000::bigint
    or v_row.p90_active_ms is distinct from 840000::bigint
    or v_row.avg_wall_ms is distinct from 1500000::bigint or v_row.median_wall_ms is distinct from 1500000::bigint
    or v_row.p90_wall_ms is distinct from 2220000::bigint
    or v_row.avg_facts_ms is distinct from 25000::bigint or v_row.avg_away_ms is distinct from 25000::bigint
    or v_row.avg_questions_asked is distinct from 1.3 then
    raise exception 'real_child summary is wrong: %', row_to_json(v_row);
  end if;

  select * into v_row from public.assessment_v2_grade_timing(array[v_r1, v_r2, v_r3, v_u1, v_rushed, v_open, v_expired, v_t1, v_t2, v_a1])
  where cohort = 'test_account';
  if v_row.grade is distinct from 7 or v_row.attempt_count is distinct from 3 or v_row.rushed_excluded_count is distinct from 0
    or v_row.unclaimed_count is distinct from 0
    or v_row.avg_active_ms is distinct from 76333::bigint or v_row.median_active_ms is distinct from 94000::bigint
    or v_row.p90_active_ms is distinct from 114800::bigint
    or v_row.avg_wall_ms is distinct from 186667::bigint or v_row.median_wall_ms is distinct from 200000::bigint
    or v_row.p90_wall_ms is distinct from 280000::bigint
    or v_row.avg_facts_ms is distinct from 0::bigint or v_row.avg_away_ms is distinct from 0::bigint
    or v_row.avg_questions_asked is distinct from 10.3 then
    raise exception 'test_account summary is wrong: %', row_to_json(v_row);
  end if;

  -- An admin's own family and a test-marked family are each test_account on their own.
  if (select cohort from public.assessment_v2_grade_timing(array[v_a1])) is distinct from 'test_account'
    or (select cohort from public.assessment_v2_grade_timing(array[v_t1])) is distinct from 'test_account'
    or (select cohort from public.assessment_v2_grade_timing(array[v_u1])) is distinct from 'real_child' then
    raise exception 'cohort is wrong for an admin, a test family or an unclaimed attempt';
  end if;

  -- A group of rushed attempts only: counted, with no averages.
  select * into v_row from public.assessment_v2_grade_timing(array[v_rushed]);
  if v_row.attempt_count is distinct from 0 or v_row.rushed_excluded_count is distinct from 1 or v_row.avg_active_ms is not null
    or v_row.median_wall_ms is not null or v_row.avg_questions_asked is not null then
    raise exception 'rushed-only summary is wrong: %', row_to_json(v_row);
  end if;

  -- Damaged facts times: no error (22003 or otherwise), 0 facts ms each, active time = question time only.
  select count(*) into v_count from public.assessment_v2_grade_timing(array[v_f1, v_f2, v_f3, v_f4, v_f5]);
  if v_count is distinct from 1 then raise exception 'damaged facts times must give one real_child row, found %', v_count; end if;
  select * into v_row from public.assessment_v2_grade_timing(array[v_f1, v_f2, v_f3, v_f4, v_f5]);
  if v_row.cohort is distinct from 'real_child' or v_row.attempt_count is distinct from 5 or v_row.rushed_excluded_count is distinct from 0
    or v_row.avg_facts_ms is distinct from 0::bigint or v_row.avg_away_ms is distinct from 0::bigint
    or v_row.avg_active_ms is distinct from 60000::bigint or v_row.median_active_ms is distinct from 60000::bigint
    or v_row.p90_active_ms is distinct from 60000::bigint or v_row.avg_wall_ms is distinct from 120000::bigint
    or v_row.avg_questions_asked is distinct from 1.0 then
    raise exception 'damaged facts times skewed the summary: %', row_to_json(v_row);
  end if;
  foreach v_id in array array[v_f1, v_f2, v_f3, v_f4, v_f5] loop
    if (select avg_facts_ms from public.assessment_v2_grade_timing(array[v_id])) is distinct from 0::bigint then
      raise exception 'a damaged facts time counted: %', (select result from public.assessment_v2_attempts where id = v_id);
    end if;
  end loop;
  -- Exactly the bound counts in full.
  select * into v_row from public.assessment_v2_grade_timing(array[v_f6]);
  if v_row.avg_facts_ms is distinct from 600000::bigint or v_row.avg_active_ms is distinct from 660000::bigint then
    raise exception 'a facts time at the bound must count: %', row_to_json(v_row);
  end if;

  -- A JSON null result with 15 fast wrong answers is no result: not rushed, so it is averaged.
  select * into v_row from public.assessment_v2_grade_timing(array[v_null]);
  if v_row.attempt_count is distinct from 1 or v_row.rushed_excluded_count is distinct from 0
    or v_row.avg_active_ms is distinct from 15000::bigint or v_row.avg_facts_ms is distinct from 0::bigint
    or v_row.avg_questions_asked is distinct from 15.0 then
    raise exception 'a JSON null result must not count as rushed: %', row_to_json(v_row);
  end if;

  -- 4. Benchmark constraints: each of these is refused. Columns: grade, level_id, source, duration_ms, active_ms,
  -- question_count, device, measured_by, run_tag. measured_by is a lowercase handle and run_tag a lowercase slug: no
  -- name, email or free text can be stored.
  foreach v_values in array array[
    $v$(2, 'level-3', 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(13, 'level-3', 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(null, 'level-0', 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(null, 'level-13', 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(null, 'level-03', 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(null, 'Level-3', 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(null, null, 'team_row_timing', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(7, null, 'manual', 1000, null, null, null, 'probe-team', null)$v$,
    $v$(7, null, null, 1000, null, null, null, 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', 0, null, null, null, 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', -1, null, null, null, 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', null, null, null, null, 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, 0, null, null, 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, 0, null, 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, 'watch', 'probe-team', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, '   ', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, null, null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'Probe Team', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'Savar', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe@example.invalid', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'p', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, '1probe', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, ' probe', null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe' || chr(10), null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'p' || repeat('x', 32), null)$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', '')$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', 'Phase1')$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', 'quiet room, parent watched')$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', 'probe@example.invalid')$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', '-pilot')$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', 'pilot' || chr(10))$v$,
    $v$(7, null, 'team_row_timing', 1000, null, null, null, 'probe-team', repeat('x', 49))$v$
  ] loop
    begin
      execute 'insert into public.assessment_v2_timing_benchmarks '
        || '(grade, level_id, source, duration_ms, active_ms, question_count, device, measured_by, run_tag) values ' || v_values;
      raise exception 'benchmark accepted: %', v_values;
    exception when check_violation or not_null_violation then null;
    end;
  end loop;
  if exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'assessment_v2_timing_benchmarks' and column_name = 'notes') then
    raise exception 'timing benchmarks must have no free-text notes column';
  end if;
  -- The longest handle and tag fit.
  insert into public.assessment_v2_timing_benchmarks (grade, source, duration_ms, measured_by, run_tag)
  values (8, 'pilot_child', 1000, 'p' || repeat('x', 31), repeat('x', 48));
  begin
    insert into public.assessment_v2_timing_benchmarks (grade, source, duration_ms, attempt_id, measured_by)
    values (7, 'pilot_child', 1000, gen_random_uuid(), 'probe-team');
    raise exception 'benchmark accepted an unknown attempt';
  exception when foreign_key_violation then null;
  end;

  -- 5. Valid benchmarks and their summary.
  insert into public.assessment_v2_timing_benchmarks (grade, level_id, source, duration_ms, active_ms, question_count, device, measured_by, measured_at)
  values (7, 'level-7', 'team_row_timing', 600000, 500000, 10, 'computer', 'probe-team', v_now - interval '2 days') returning id into v_b1;
  insert into public.assessment_v2_timing_benchmarks (grade, level_id, source, duration_ms, question_count, device, measured_by, measured_at)
  values (7, 'level-7', 'team_row_timing', 900000, 20, 'tablet', 'probe-team', v_now - interval '1 day') returning id into v_b2;
  insert into public.assessment_v2_timing_benchmarks (grade, level_id, source, duration_ms, active_ms, device, measured_by, run_tag)
  values (7, 'level-7', 'team_row_timing', 1200000, 700000, 'phone', 'probe-team', 'synthetic-probe-run') returning id into v_b3;
  insert into public.assessment_v2_timing_benchmarks (level_id, source, duration_ms, measured_by)
  values ('level-7', 'pilot_child', 1500000, 'probe-team') returning id into v_b4;
  insert into public.assessment_v2_timing_benchmarks (grade, source, duration_ms, attempt_id, measured_by)
  values (7, 'full_test_dry_run', 2400000, v_r1, 'probe-team') returning id into v_b5;
  if (select created_at from public.assessment_v2_timing_benchmarks where id = v_b3) is null
    or (select measured_at from public.assessment_v2_timing_benchmarks where id = v_b4) is null then
    raise exception 'benchmark default times are missing';
  end if;

  select count(*) into v_count from public.assessment_v2_benchmark_timing(array[v_b1, v_b2, v_b3, v_b4, v_b5]);
  if v_count is distinct from 3 then raise exception 'expected three benchmark groups, found %', v_count; end if;
  select * into v_row from public.assessment_v2_benchmark_timing(array[v_b1, v_b2, v_b3, v_b4, v_b5])
  where grade = 7 and level_id = 'level-7' and source = 'team_row_timing';
  if v_row.sample_count is distinct from 3 or v_row.avg_duration_ms is distinct from 900000::bigint
    or v_row.median_duration_ms is distinct from 900000::bigint or v_row.p90_duration_ms is distinct from 1140000::bigint
    or v_row.avg_active_ms is distinct from 600000::bigint or v_row.avg_question_count is distinct from 15.0
    or v_row.latest_measured_at is distinct from v_now then
    raise exception 'team_row_timing benchmark summary is wrong: %', row_to_json(v_row);
  end if;
  select * into v_row from public.assessment_v2_benchmark_timing(array[v_b1, v_b2, v_b3, v_b4, v_b5])
  where grade is null and level_id = 'level-7' and source = 'pilot_child';
  if v_row.sample_count is distinct from 1 or v_row.p90_duration_ms is distinct from 1500000::bigint or v_row.avg_active_ms is not null
    or v_row.avg_question_count is not null then
    raise exception 'level-only benchmark summary is wrong: %', row_to_json(v_row);
  end if;
  select * into v_row from public.assessment_v2_benchmark_timing(array[v_b1, v_b2, v_b3, v_b4, v_b5])
  where grade = 7 and level_id is null and source = 'full_test_dry_run';
  if v_row.sample_count is distinct from 1 or v_row.median_duration_ms is distinct from 2400000::bigint then
    raise exception 'grade-only benchmark summary is wrong: %', row_to_json(v_row);
  end if;

  -- 6. The service role reads the views and functions; the views agree with the functions read with no filter. The
  -- unfiltered reads include the damaged facts times above (1e30 and the rest), so they prove the views never error.
  execute 'set local role service_role';
  select count(*) into v_count from public.assessment_v2_grade_timing_summary where grade = 7 and cohort = 'real_child' and attempt_count >= 4 and rushed_excluded_count >= 1;
  if v_count is distinct from 1 then raise exception 'service role cannot see the grade summary'; end if;
  select count(*) into v_count from public.assessment_v2_benchmark_timing_summary where grade = 7 and level_id = 'level-7' and source = 'team_row_timing' and sample_count >= 3;
  if v_count is distinct from 1 then raise exception 'service role cannot see the benchmark summary'; end if;
  if (select count(*) from public.assessment_v2_grade_timing_summary) is distinct from (select count(*) from public.assessment_v2_grade_timing(null))
    or (select count(*) from public.assessment_v2_benchmark_timing_summary) is distinct from (select count(*) from public.assessment_v2_benchmark_timing(null)) then
    raise exception 'a timing view disagrees with its function';
  end if;
  insert into public.assessment_v2_timing_benchmarks (grade, source, duration_ms, measured_by) values (8, 'pilot_child', 1000, 'probe-team');
  execute 'reset role';
  foreach v_role in array array['anon', 'authenticated'] loop
    begin
      execute format('set local role %I', v_role);
      perform 1 from public.assessment_v2_grade_timing_summary limit 1;
      raise exception '% read the grade summary', v_role;
    exception when insufficient_privilege then null;
    end;
    execute 'reset role';
  end loop;

  -- 7. Deleting a linked attempt keeps its benchmark and clears the link.
  if (select attempt_id from public.assessment_v2_timing_benchmarks where id = v_b5) is distinct from v_r1 then
    raise exception 'the benchmark must link its attempt before the delete';
  end if;
  delete from public.assessment_v2_attempts where id = v_r1;
  if exists (select 1 from public.assessment_v2_attempts where id = v_r1) then raise exception 'the linked attempt was not deleted'; end if;
  select count(*) into v_count from public.assessment_v2_timing_benchmarks where id = v_b5 and attempt_id is null;
  if v_count is distinct from 1 then
    raise exception 'a deleted attempt must keep its benchmark and clear the link (found % rows)', v_count;
  end if;
  if (select duration_ms from public.assessment_v2_timing_benchmarks where id = v_b5) is distinct from 2400000 then
    raise exception 'a deleted attempt must leave the benchmark''s times alone';
  end if;

  raise exception 'PROBE_OK';
exception when others then
  if sqlerrm <> 'PROBE_OK' then raise; end if;
  raise notice 'assessment_v2_timing probe passed';
end $$;
rollback;

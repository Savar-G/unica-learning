-- Hosted assertions for UNI-364 (migrations 20261205230300_child_bank_state_one_open_start, then
-- 20261205230338_workbook_start_once). Every synthetic family, child, attempt,
-- level and snapshot rolls back. Run it through the Management API query endpoint after the migration; it answers one row
-- of named checks or an error. One session cannot run two calls at the same moment, so the probe checks the rules the
-- locks make atomic: the commit holds the bank lock to the end of its transaction, every later call sees the first row, the one-open-start index refuses a second open row, a freeze that
-- drops an open start sheet is refused, a legacy start whose sheet is already absent blocks no freeze, and a level with
-- an open start cannot leave live through bank_write_level until the child passes it. The lock
-- order itself (no deadlock with a claim retry, no freeze delayed by a waiting start) needs two sessions and committed
-- rows, which a rolled-back probe cannot have: node supabase/tests/workbook_start_once_locks.cjs checks it on a local
-- cluster with the production functions.
begin;
set local statement_timeout = '15s';
do $$
declare
  p uuid := gen_random_uuid(); p_out uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); c_v1 uuid := gen_random_uuid(); c_card uuid := gen_random_uuid(); c_clear uuid := gen_random_uuid(); c_out uuid := gen_random_uuid(); c_legacy uuid := gen_random_uuid();
  w_v1 uuid := gen_random_uuid();
  lvl text := 'probe-start-' || substr(md5(random()::text), 1, 8);
  h1 text := repeat('1', 64); h2 text := repeat('2', 64);
  s1 uuid; s2 uuid; s3 uuid;
  a1 uuid; a2 uuid; a_clear uuid; a_v1 uuid; a_card uuid; a_out uuid; a_open uuid;
  placed jsonb; topic jsonb;
  fn constant text := 'public.assessment_v2_commit_start(uuid,text,text)';
  old_fn constant text := 'public.record_workbook_start(uuid,uuid,text,text,text,text)';
  trigger_fn constant text := 'public.bank_snapshot_keeps_open_starts()';
  level_fn constant text := 'public.bank_level_keeps_open_starts()';
  lvl_row public.bank_levels;
  k bigint; r jsonb; role_name text; v_state text; checks text[] := '{}';
begin
  -- Grants: only the service role calls the commit; nobody calls the old writer any more.
  foreach role_name in array array['anon', 'authenticated'] loop
    if has_function_privilege(role_name, fn, 'EXECUTE') then raise exception 'browser_grant %', role_name; end if;
  end loop;
  if has_function_privilege('public', fn, 'EXECUTE') then raise exception 'public_grant'; end if;
  if not has_function_privilege('service_role', fn, 'EXECUTE') then raise exception 'service_grant_missing'; end if;
  if not (select prosecdef from pg_proc where oid = fn::regprocedure) then raise exception 'not_security_definer'; end if;
  if has_function_privilege('service_role', old_fn, 'EXECUTE') then raise exception 'old_writer_still_granted'; end if;
  -- The freeze guard and the live-level guard are trigger functions: no role and not PUBLIC may call them (Supabase's
  -- default privileges grant EXECUTE to service_role, which the migration revokes).
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(role_name, trigger_fn, 'EXECUTE') then raise exception 'trigger_grant %', role_name; end if;
    if has_function_privilege(role_name, level_fn, 'EXECUTE') then raise exception 'level_trigger_grant %', role_name; end if;
  end loop;
  if has_function_privilege('public', trigger_fn, 'EXECUTE') then raise exception 'trigger_public_grant'; end if;
  if has_function_privilege('public', level_fn, 'EXECUTE') then raise exception 'level_trigger_public_grant'; end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'child_bank_state'
      and indexname = 'child_bank_state_one_open_start' and indexdef like 'CREATE UNIQUE INDEX%') then
    raise exception 'one_open_start_index_missing';
  end if;
  checks := array_append(checks, 'grants'::text);

  -- A live probe level with one snapshot: topic P-7 holds ps-7a then ps-7b.
  insert into public.bank_levels (id, display_name, position, status) values (lvl, 'P', 900 + floor(random() * 90)::int, 'live');
  topic := jsonb_build_object('id', 'probe-topic-7', 'code', 'P-7', 'title', 'Probe', 'sheets', jsonb_build_array('ps-7a', 'ps-7b'));
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
  values (lvl, 1, lvl || '-v1', h1, h1, 'probe', 3, 'Probe') returning id into s1;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s1, 'topic', 'probe-topic-7', 0, topic, h1), (s1, 'sheet', 'ps-7a', 0, '{"id":"ps-7a"}', h1), (s1, 'sheet', 'ps-7b', 1, '{"id":"ps-7b"}', h1);
  perform set_config('unica.in_bank_freeze_level', '', true);

  -- A test family with a new child, a v1 child, a child with a saved card and a Clear child; and a family outside the group.
  insert into auth.users(id, email) values (p, p || '@example.invalid'), (p_out, p_out || '@example.invalid');
  insert into public.parents(id, name, email) values (p, 'Start probe', p || '@example.invalid'), (p_out, 'Start probe out', p_out || '@example.invalid');
  insert into public.test_accounts(parent_id, marked_by) values (p, p);
  insert into public.children(id, parent_id, first_name, grade, province) values
    (c, p, 'Probe', 4, 'BC'), (c_v1, p, 'Older', 4, 'BC'), (c_card, p, 'Card', 4, 'BC'), (c_clear, p, 'Clear', 4, 'BC'), (c_out, p_out, 'Out', 4, 'BC'),
    (c_legacy, p, 'Legacy', 4, 'BC');
  insert into public.workbooks(id, parent_id, child_id, number, levels, printed_revision) values (w_v1, p, c_v1, 1, '{4}', repeat('a', 28));
  insert into public.card_setups(parent_id, child_id, plan, price, workbook_welcome_enabled, card_saved_at) values (p, c_card, 'one', 79.99, false, now());

  placed := jsonb_build_object('status', 'placed', 'start', jsonb_build_object('levelId', lvl, 'topicId', 'P-7'));
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result, parent_id, child_id, claimed_at)
  select repeat('f', 64), 'completed', 4, 7, 'probe', '{}', '[]', now() + interval '1 day', now(), x.result, x.parent, x.child, now()
  from (values (placed, p, c), (placed, p, c), ('{"status":"clear","start":null}'::jsonb, p, c_clear), (placed, p, c_v1), (placed, p, c_card), (placed, p_out, c_out)) x(result, parent, child);
  select id into a1 from public.assessment_v2_attempts where child_id = c order by id limit 1;
  select id into a2 from public.assessment_v2_attempts where child_id = c and id <> a1;
  select id into a_clear from public.assessment_v2_attempts where child_id = c_clear;
  select id into a_v1 from public.assessment_v2_attempts where child_id = c_v1;
  select id into a_card from public.assessment_v2_attempts where child_id = c_card;
  select id into a_out from public.assessment_v2_attempts where child_id = c_out;
  insert into public.assessment_v2_attempts (access_token_hash, grade, seed, rules_version, rules, ladder_versions, resume_until)
  values (repeat('f', 64), 4, 7, 'probe', '{}', '[]', now() + interval '1 day') returning id into a_open;

  execute 'set local role service_role';
  -- Not ready: an unclaimed attempt in progress decides nothing.
  r := public.assessment_v2_commit_start(a_open, 'ps-7a', h1);
  if r->>'status' is distinct from 'not_ready' then raise exception 'not_ready %', r; end if;
  -- The sheet is checked under the bank lock: another snapshot's hash, a sheet that is not the topic's first, no sheet.
  r := public.assessment_v2_commit_start(a1, 'ps-7a', h2);
  if r->>'status' is distinct from 'snapshot_changed' then raise exception 'stale_hash %', r; end if;
  r := public.assessment_v2_commit_start(a1, 'ps-7b', h1);
  if r->>'status' is distinct from 'no_sheet' then raise exception 'not_first %', r; end if;
  r := public.assessment_v2_commit_start(a1, null, null);
  if r->>'status' is distinct from 'no_sheet' then raise exception 'no_sheet %', r; end if;
  if exists (select 1 from public.assessment_v2_attempts where id = a1 and start_outcome is not null) then raise exception 'refusal_decided'; end if;
  checks := array_append(checks, 'refusals decide nothing'::text);

  -- The first test writes the start and records it; the bank lock stays held to the end of the transaction.
  r := public.assessment_v2_commit_start(a1, 'ps-7a', h1);
  if r is distinct from '{"status":"decided","committed":true,"outcome":"written","already":false}'::jsonb then raise exception 'first %', r; end if;
  k := hashtext('unica.bank_freeze_level')::bigint;
  if not exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted and objsubid = 1
      and classid::bigint = (k >> 32) & 4294967295 and objid::bigint = k & 4294967295) then raise exception 'bank_lock_not_held'; end if;
  checks := array_append(checks, 'first test writes under the bank lock'::text);

  -- A retry reads the decision; a second test of the child keeps the first start.
  r := public.assessment_v2_commit_start(a1, 'ps-7a', h1);
  if r is distinct from '{"status":"decided","committed":true,"outcome":"written","already":true}'::jsonb then raise exception 'retry %', r; end if;
  r := public.assessment_v2_commit_start(a2, 'ps-7a', h1);
  if r is distinct from '{"status":"decided","committed":false,"outcome":"has-start","already":false}'::jsonb then raise exception 'second %', r; end if;
  if (select array_agg(level_id || ' ' || start_sheet_id) from public.child_bank_state where child_id = c) is distinct from array[lvl || ' ps-7a'] then
    raise exception 'rows_changed';
  end if;
  checks := array_append(checks, 'retry reads, second test keeps the first start'::text);

  -- Clear, a v1 child, a pending saved card and a family outside the test group: decided, nothing written.
  r := public.assessment_v2_commit_start(a_clear, null, null);
  if r->>'outcome' is distinct from 'clear' then raise exception 'clear %', r; end if;
  r := public.assessment_v2_commit_start(a_v1, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-child' then raise exception 'v1 %', r; end if;
  r := public.assessment_v2_commit_start(a_card, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-card' then raise exception 'card %', r; end if;
  r := public.assessment_v2_commit_start(a_out, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'not-test-family' then raise exception 'outside %', r; end if;
  if exists (select 1 from public.child_bank_state where child_id in (c_clear, c_v1, c_card, c_out)) then raise exception 'skipped_child_written'; end if;
  checks := array_append(checks, 'skips decided, nothing written'::text);
  execute 'reset role';

  -- The database guard: a second open start row of the child is refused; a passed level's row is not open.
  begin
    insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id) values (c, p, 'probe-other-level', 'ps-1');
    raise exception 'second_open_start_accepted';
  exception when unique_violation then null;
  end;
  insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state) values (c, p, 'probe-passed-level', 'ps-1', 'passed');
  -- The decision is all or nothing, and committed only for written.
  begin
    update public.assessment_v2_attempts set start_outcome = 'has-start' where id = a1;
    raise exception 'inconsistent_decision_accepted';
  exception when check_violation then null;
  end;
  checks := array_append(checks, 'one open start per child, decision check'::text);

  -- A freeze that drops the open start sheet is refused; one that keeps it is allowed.
  perform set_config('unica.in_bank_freeze_level', '1', true);
  begin
    insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl, 2, lvl || '-v2', h2, h2, 'probe', 2, 'Probe') returning id into s2;
    insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
      (s2, 'topic', 'probe-topic-7', 0, jsonb_set(topic, '{sheets}', '["ps-7b"]'), h2), (s2, 'sheet', 'ps-7b', 0, '{"id":"ps-7b"}', h2);
    raise exception 'dropping_freeze_accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state is distinct from 'PT409' then raise; end if;
  end;
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
  values (lvl, 2, lvl || '-v2', h2, h2, 'probe', 3, 'Probe') returning id into s2;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s2, 'topic', 'probe-topic-7', 0, topic, h2), (s2, 'sheet', 'ps-7a', 0, '{"id":"ps-7a"}', h2), (s2, 'sheet', 'ps-7b', 1, '{"id":"ps-7b"}', h2);
  -- A legacy open start whose sheet the current snapshot already lacks blocks no freeze: a freeze that drops nothing passes.
  insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id) values (c_legacy, p, lvl, 'ps-gone');
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
  values (lvl, 3, lvl || '-v3', h1, h1, 'probe', 3, 'Probe') returning id into s3;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s3, 'topic', 'probe-topic-7', 0, jsonb_set(topic, '{title}', '"Probe renamed"'), h1), (s3, 'sheet', 'ps-7a', 0, '{"id":"ps-7a"}', h1), (s3, 'sheet', 'ps-7b', 1, '{"id":"ps-7b"}', h1);
  perform set_config('unica.in_bank_freeze_level', '', true);
  checks := array_append(checks, 'freeze keeps open start sheets, legacy start blocks nothing'::text);

  -- A level with an open start cannot leave live through bank_write_level (to retired or to draft); once the child has
  -- passed it, it can. The probe level has no builds-on links, so the write's own checks pass and only the guard refuses.
  execute 'set local role service_role';
  foreach role_name in array array['retired', 'draft'] loop
    select * into lvl_row from public.bank_levels where id = lvl;
    begin
      perform public.bank_write_level(jsonb_build_object('level', to_jsonb(lvl_row) || jsonb_build_object('status', role_name), 'expected', lvl_row.updated_at));
      raise exception 'leave_live_with_open_start_accepted %', role_name;
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate;
      if v_state is distinct from 'PT409' then raise; end if;
    end;
    if (select status from public.bank_levels where id = lvl) is distinct from 'live' then raise exception 'level_left_live'; end if;
  end loop;
  execute 'reset role';
  update public.child_bank_state set level_test_state = 'passed' where level_id = lvl and start_sheet_id is not null;
  execute 'set local role service_role';
  select * into lvl_row from public.bank_levels where id = lvl;
  perform public.bank_write_level(jsonb_build_object('level', to_jsonb(lvl_row) || '{"status":"retired"}'::jsonb, 'expected', lvl_row.updated_at));
  if (select status from public.bank_levels where id = lvl) is distinct from 'retired' then raise exception 'passed_level_not_retired'; end if;
  execute 'reset role';
  checks := array_append(checks, 'a level with an open start stays live'::text);

  perform set_config('probe.checks', array_to_string(checks, ', '), true);
end $$;
select 'passed' as status, current_setting('probe.checks') as checks;
rollback;

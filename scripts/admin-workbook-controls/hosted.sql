-- Hosted assertions for UNI-407 (migration 20261213203436_admin_workbook_controls): void an unshipped v1 workbook, make a
-- fully frozen bank level live, and set a test child's start sheet with no assessment attempt. Every synthetic family,
-- child, workbook, attempt, level and snapshot rolls back. Run it after the migration through the Management API query
-- endpoint (or psql); it answers one row of named checks or an error. supabase/tests/admin_workbook_controls.mjs runs the
-- same file over a minimal schema with the production function bodies (scripts/admin-workbook-controls/fixture.sql).
-- One session cannot run two calls at once, so the probe checks what the locks make atomic: each action and its audit
-- row commit together, a retry answers 'already' and writes no second row, and every refusal writes nothing.
begin;
set local statement_timeout = '15s';
do $$
declare
  admin uuid := gen_random_uuid();
  p uuid := gen_random_uuid(); p_real uuid := gen_random_uuid(); p_gone uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); c_start uuid := gen_random_uuid(); c_v1 uuid := gen_random_uuid(); c_card uuid := gen_random_uuid();
  c_real uuid := gen_random_uuid(); c_gone uuid := gen_random_uuid();
  w1 uuid := gen_random_uuid(); w_printed uuid := gen_random_uuid(); w_shipped uuid := gen_random_uuid(); w_again uuid := gen_random_uuid();
  w_twice uuid := gen_random_uuid(); w_v1 uuid := gen_random_uuid(); w_real uuid := gen_random_uuid(); w_gone uuid := gen_random_uuid();
  lvl text := 'probe-uni407-' || substr(md5(random()::text), 1, 8);
  lvl_test text := 'probe-uni407t-' || substr(md5(random()::text), 1, 8);
  lvl_old text := 'probe-uni407r-' || substr(md5(random()::text), 1, 8);
  h1 text := repeat('1', 64); h2 text := repeat('2', 64); h3 text := repeat('3', 64);
  s1 uuid; s2 uuid;
  a1 uuid;
  topic jsonb;
  lvl_row public.bank_levels;
  role_name text; fn text; r jsonb; n integer; checks text[] := '{}';
begin
  -- Grants: only the service role calls the three admin functions; the audit table is service-role only.
  foreach fn in array array['public.admin_void_workbook(uuid,text,uuid,text)', 'public.admin_make_bank_level_live(text,timestamp with time zone,uuid,text)',
      'public.admin_set_child_start_sheet(uuid,text,text,text,text,uuid,text)'] loop
    foreach role_name in array array['anon', 'authenticated', 'public'] loop
      if has_function_privilege(role_name, fn, 'EXECUTE') then raise exception 'grant % %', role_name, fn; end if;
    end loop;
    if not has_function_privilege('service_role', fn, 'EXECUTE') then raise exception 'service_grant_missing %', fn; end if;
    if not (select prosecdef from pg_proc where oid = fn::regprocedure) then raise exception 'not_security_definer %', fn; end if;
  end loop;
  foreach role_name in array array['anon', 'authenticated'] loop
    if has_table_privilege(role_name, 'public.bank_level_audit', 'SELECT') then raise exception 'audit_grant %', role_name; end if;
  end loop;
  -- The gates are patched.
  if strpos(pg_get_functiondef('public.allocate_v2_workbook(jsonb)'::regprocedure),
      '(select max(number) from public.workbooks where child_id = w_child and status <> ''voided'')') = 0 then raise exception 'allocate_gate'; end if;
  if strpos(pg_get_functiondef('public.assessment_v2_commit_start(uuid,text,text)'::regprocedure),
      'where child_id = v_child and status <> ''voided'') then ''v1-child''') = 0 then raise exception 'start_gate'; end if;
  if exists (select 1 from pg_constraint where conrelid = 'public.workbooks'::regclass and conname = 'workbooks_child_number_key') then
    raise exception 'old_number_key_left';
  end if;
  checks := array_append(checks, 'grants and gates'::text);

  -- Families: a test family, a real family in the v2 group (not a test family) and a family being deleted.
  insert into auth.users(id, email) values (p, p || '@example.invalid'), (p_real, p_real || '@example.invalid'), (p_gone, p_gone || '@example.invalid');
  insert into public.parents(id, name, email) values (p, 'UNI-407 probe', p || '@example.invalid'),
    (p_real, 'UNI-407 probe real', p_real || '@example.invalid'), (p_gone, 'UNI-407 probe gone', p_gone || '@example.invalid');
  insert into public.test_accounts(parent_id, marked_by) values (p, p);
  insert into public.workbook_v2_families(parent_id, added_by) values (p_real, p_real);
  insert into public.children(id, parent_id, first_name, grade, province) values
    (c, p, 'Probe', 4, 'BC'), (c_start, p, 'Start', 4, 'BC'), (c_v1, p, 'Older', 4, 'BC'), (c_card, p, 'Card', 4, 'BC'),
    (c_real, p_real, 'Real', 4, 'BC'), (c_gone, p_gone, 'Gone', 4, 'BC');
  insert into public.workbooks(id, parent_id, child_id, number, levels, status) values
    (w1, p, c, 1, '{4}', 'approved'), (w_printed, p, c_v1, 2, '{4}', 'printed'), (w_shipped, p_real, c_real, 1, '{4}', 'shipped'),
    (w_v1, p, c_v1, 1, '{4}', 'approved'), (w_real, p_real, c_real, 2, '{4}', 'draft'), (w_gone, p_gone, c_gone, 1, '{4}', 'approved');
  insert into public.card_setups(parent_id, child_id, plan, price, workbook_welcome_enabled, card_saved_at) values (p, c_card, 'one', 79.99, false, now());
  update public.parents set deletion_requested_at = now() where id = p_gone;

  -- A live level with one full snapshot: topic P-7 holds ps-7a then ps-7b. A draft level frozen for the test only, then fully.
  insert into public.bank_levels (id, display_name, position, status) values
    (lvl, 'P', 900 + floor(random() * 30)::int, 'live'), (lvl_test, 'Q', 930 + floor(random() * 30)::int, 'draft'),
    (lvl_old, 'R', 960 + floor(random() * 30)::int, 'retired');
  topic := jsonb_build_object('id', 'probe-topic-7', 'code', 'P-7', 'title', 'Probe', 'sheets', jsonb_build_array('ps-7a', 'ps-7b'));
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl, 1, lvl || '-v1', h1, h1, 'probe', 3, 'Probe') returning id into s1;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s1, 'topic', 'probe-topic-7', 0, topic, h1), (s1, 'sheet', 'ps-7a', 0, '{"id":"ps-7a"}', h1), (s1, 'sheet', 'ps-7b', 1, '{"id":"ps-7b"}', h1);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by, scope)
    values (lvl_test, 1, lvl_test || '-v1', h2, h2, 'probe', 1, 'Probe', 'test') returning id into s2;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s2, 'topic', 'probe-topic-q', 0, '{"id":"probe-topic-q","code":"Q-1","sheets":[]}', h2);
  perform set_config('unica.in_bank_freeze_level', '', true);

  execute 'set local role service_role';

  -- 1. Void. Refusals write nothing.
  r := public.admin_void_workbook(w1, '   ', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'void_no_reason %', r; end if;
  r := public.admin_void_workbook(w_printed, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' not like '%printed%' then raise exception 'void_printed %', r; end if;
  r := public.admin_void_workbook(w_shipped, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' not like '%shipped%' then raise exception 'void_shipped %', r; end if;
  r := public.admin_void_workbook(w_gone, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' not like '%deleted%' then raise exception 'void_deleting %', r; end if;
  r := public.admin_void_workbook(gen_random_uuid(), 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'not-found' then raise exception 'void_unknown %', r; end if;
  r := public.admin_void_workbook(w1, 'Moved to v2', null, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'void_no_admin %', r; end if;
  if exists (select 1 from public.workbook_audit where action = 'workbook-voided' and parent_id in (p, p_real, p_gone)) then raise exception 'refusal_audited'; end if;
  if exists (select 1 from public.workbooks where id in (w1, w_printed, w_shipped, w_gone) and status = 'voided') then raise exception 'refusal_voided'; end if;
  checks := array_append(checks, 'void refusals write nothing'::text);

  -- A void and its audit entry, once; a retry writes nothing again.
  r := public.admin_void_workbook(w1, ' Moved to v2 ', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'voided' or (r->>'number')::int <> 1 then raise exception 'void %', r; end if;
  if (select (status, voided_by, void_reason) from public.workbooks where id = w1) is distinct from ('voided'::text, admin, 'Moved to v2'::text) then
    raise exception 'void_row';
  end if;
  select count(*) into n from public.workbook_audit where workbook_id = w1 and action = 'workbook-voided'
    and actor_id = admin and detail = '{"number":1,"from":"approved","reason":"Moved to v2"}'::jsonb;
  if n <> 1 then raise exception 'void_audit %', n; end if;
  r := public.admin_void_workbook(w1, 'Again', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'already' then raise exception 'void_retry %', r; end if;
  if (select count(*) from public.workbook_audit where workbook_id = w1 and action = 'workbook-voided') <> 1 then raise exception 'void_retry_audit'; end if;
  checks := array_append(checks, 'void writes its audit once'::text);

  -- Any family's unshipped v1 book can be voided (the incident's family was a real one).
  r := public.admin_void_workbook(w_real, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'voided' then raise exception 'void_real %', r; end if;

  -- A voided book keeps its history: it cannot be approved or marked again, and its number is free for the next book.
  r := public.mark_workbook(w1, 'printed', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'voided_marked %', r; end if;
  execute 'reset role';
  begin
    update public.workbooks set status = 'approved' where id = w1;
    raise exception 'voided_changed';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%voided%' then raise; end if;
  end;
  insert into public.workbooks(id, parent_id, child_id, number, levels, status) values (w_again, p, c, 1, '{4}', 'approved');
  begin
    insert into public.workbooks(id, parent_id, child_id, number, levels, status) values (w_twice, p, c, 1, '{4}', 'approved');
    raise exception 'second_open_number';
  exception when unique_violation then null;
  end;
  delete from public.workbooks where id = w_again;
  execute 'set local role service_role';
  checks := array_append(checks, 'a voided book is history and frees its number'::text);

  -- The start rule: a child whose only v1 book is voided gets a v2 start from its placement test.
  execute 'reset role';
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result, parent_id, child_id, claimed_at)
  values (repeat('f', 64), 'completed', 4, 7, 'probe', '{}', '[]', now() + interval '1 day', now(),
    jsonb_build_object('status', 'placed', 'start', jsonb_build_object('levelId', lvl, 'topicId', 'P-7')), p, c, now()) returning id into a1;
  execute 'set local role service_role';
  r := public.assessment_v2_commit_start(a1, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'written' then raise exception 'voided_blocks_start %', r; end if;
  checks := array_append(checks, 'a voided book does not block the v2 start'::text);

  -- 2. Make a level live. A test-only freeze, a stale read, a retired level and an unknown level are refused.
  select * into lvl_row from public.bank_levels where id = lvl_test;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' not like '%placement test only%' then raise exception 'live_test_only %', r; end if;
  execute 'reset role';
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl_test, 2, lvl_test || '-v2', h3, h3, 'probe', 2, 'Probe') returning id into s2;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s2, 'topic', 'probe-topic-q', 0, '{"id":"probe-topic-q","code":"Q-1","sheets":["qs-1a"]}', h3), (s2, 'sheet', 'qs-1a', 0, '{"id":"qs-1a"}', h3);
  perform set_config('unica.in_bank_freeze_level', '', true);
  execute 'set local role service_role';
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at - interval '1 second', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' not like '%changed%' then raise exception 'live_stale %', r; end if;
  select * into lvl_row from public.bank_levels where id = lvl_old;
  r := public.admin_make_bank_level_live(lvl_old, lvl_row.updated_at, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' not like '%retired%' then raise exception 'live_retired %', r; end if;
  r := public.admin_make_bank_level_live('probe-uni407-none', now(), admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'not-found' then raise exception 'live_unknown %', r; end if;
  if exists (select 1 from public.bank_level_audit where level_id in (lvl_test, lvl_old)) then raise exception 'live_refusal_audited'; end if;
  if (select status from public.bank_levels where id = lvl_test) <> 'draft' then raise exception 'live_refusal_changed'; end if;
  checks := array_append(checks, 'live refusals write nothing'::text);

  select * into lvl_row from public.bank_levels where id = lvl_test;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'live' or (r->>'snapshotVersion')::int <> 2 then raise exception 'live %', r; end if;
  if (select status from public.bank_levels where id = lvl_test) <> 'live' then raise exception 'live_row'; end if;
  if (select count(*) from public.bank_level_audit where level_id = lvl_test and action = 'level-made-live' and actor_id = admin
      and detail->>'snapshotVersion' = '2' and detail->>'snapshotHash' = h3) <> 1 then raise exception 'live_audit'; end if;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'already' then raise exception 'live_retry %', r; end if;
  if (select count(*) from public.bank_level_audit where level_id = lvl_test) <> 1 then raise exception 'live_retry_audit'; end if;
  checks := array_append(checks, 'a fully frozen level goes live with its audit once'::text);

  -- 3. A test child's start sheet. A real family, a child with a v1 book or a saved card, a wrong sheet or hash: refused.
  r := public.admin_set_child_start_sheet(c_real, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'code' is distinct from 'not-test-family' then raise exception 'start_real %', r; end if;
  r := public.admin_set_child_start_sheet(c_v1, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'code' is distinct from 'v1-child' then raise exception 'start_v1 %', r; end if;
  r := public.admin_set_child_start_sheet(c_card, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'code' is distinct from 'v1-card' then raise exception 'start_card %', r; end if;
  r := public.admin_set_child_start_sheet(c_start, lvl, 'P-7', 'ps-7b', h1, admin, 'probe@example.invalid');
  if r->>'code' is distinct from 'no-sheet' then raise exception 'start_not_first %', r; end if;
  r := public.admin_set_child_start_sheet(c_start, lvl, 'P-7', 'ps-7a', h2, admin, 'probe@example.invalid');
  if r->>'code' is distinct from 'snapshot-changed' then raise exception 'start_stale %', r; end if;
  r := public.admin_set_child_start_sheet(c_gone, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'start_deleting %', r; end if;
  r := public.admin_set_child_start_sheet(gen_random_uuid(), lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'not-found' then raise exception 'start_unknown %', r; end if;
  if exists (select 1 from public.child_bank_state where child_id in (c_real, c_v1, c_card, c_start, c_gone)) then raise exception 'start_refusal_written'; end if;
  if exists (select 1 from public.workbook_audit where action = 'start-sheet-set' and parent_id in (p, p_real, p_gone)) then raise exception 'start_refusal_audited'; end if;
  checks := array_append(checks, 'start sheet refusals write nothing'::text);

  r := public.admin_set_child_start_sheet(c_start, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'set' then raise exception 'start %', r; end if;
  if (select array_agg(level_id || ' ' || start_sheet_id || ' ' || level_test_state) from public.child_bank_state where child_id = c_start)
      is distinct from array[lvl || ' ps-7a not-due'] then raise exception 'start_row'; end if;
  if (select count(*) from public.workbook_audit where child_id = c_start and action = 'start-sheet-set' and actor_id = admin
      and detail->>'sheetId' = 'ps-7a' and detail->>'snapshotHash' = h1) <> 1 then raise exception 'start_audit'; end if;
  r := public.admin_set_child_start_sheet(c_start, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'already' then raise exception 'start_retry %', r; end if;
  r := public.admin_set_child_start_sheet(c, lvl, 'P-7', 'ps-7a', h1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'already' then raise exception 'start_after_placement %', r; end if;
  if (select count(*) from public.workbook_audit where action = 'start-sheet-set' and child_id in (c, c_start)) <> 1 then raise exception 'start_retry_audit'; end if;
  checks := array_append(checks, 'a test child start sheet with its audit once'::text);
  execute 'reset role';

  perform set_config('probe.checks', array_to_string(checks, ', '), true);
end $$;
select 'passed' as status, current_setting('probe.checks') as checks;
rollback;

-- Hosted assertions for UNI-407 (migration 20261213222847_admin_workbook_controls): void an unshipped v1 workbook, make a
-- fully frozen bank level live, and set a test child's start sheet with no assessment attempt. Every synthetic family,
-- child, workbook, attempt, level and snapshot rolls back. Run it after the migration through the Management API query
-- endpoint (or psql); it answers one row of named checks or an error. supabase/tests/admin_workbook_controls.mjs runs the
-- same file over a minimal schema with the production function bodies (scripts/admin-workbook-controls/fixture.sql).
-- One session cannot run two calls at once, so the probe checks what the locks make atomic: each action and its audit
-- row commit together, a retry answers 'already' and writes no second row, and every refusal writes nothing. It also
-- checks that a voided book stops counting where an open book blocks: a saved v1-child start decision is decided again
-- (only for a v2 family whose child has no open book left), report checkout, the rushed retake, the report event's
-- already-has-plan modifier and the start alert. The start alert's count covers every family, so its check is the
-- change one void makes inside this transaction, and the whole run reads one snapshot (repeatable read): a start another
-- session commits between the two counts cannot hide the change. A check run of the alert that commits while this runs
-- fails it with a serialization error: run it again.
-- A missing value never passes a check: each required value is compared with is distinct from, or must be true.
begin isolation level repeatable read;
set local statement_timeout = '15s';
do $$
declare
  admin uuid := gen_random_uuid();
  p uuid := gen_random_uuid(); p_real uuid := gen_random_uuid(); p_gone uuid := gen_random_uuid();
  c uuid := gen_random_uuid(); c_start uuid := gen_random_uuid(); c_v1 uuid := gen_random_uuid(); c_card uuid := gen_random_uuid();
  c_real uuid := gen_random_uuid(); c_gone uuid := gen_random_uuid();
  p_left uuid := gen_random_uuid(); c_old uuid := gen_random_uuid(); c_keep uuid := gen_random_uuid(); c_left uuid := gen_random_uuid();
  c_card2 uuid := gen_random_uuid(); c_elig uuid := gen_random_uuid();
  w_old uuid := gen_random_uuid(); w_keep1 uuid := gen_random_uuid(); w_keep2 uuid := gen_random_uuid(); w_left uuid := gen_random_uuid();
  w_card2 uuid := gen_random_uuid(); w_e uuid := gen_random_uuid();
  a_old uuid; a_keep uuid; a_left uuid; a_card2 uuid; a_e uuid; v_key uuid; alerts_before integer; alerts_after integer;
  w1 uuid := gen_random_uuid(); w_printed uuid := gen_random_uuid(); w_shipped uuid := gen_random_uuid(); w_again uuid := gen_random_uuid();
  w_twice uuid := gen_random_uuid(); w_v1 uuid := gen_random_uuid(); w_real uuid := gen_random_uuid(); w_gone uuid := gen_random_uuid();
  lvl text := 'probe-uni407-' || substr(md5(random()::text), 1, 8);
  lvl_test text := 'probe-uni407t-' || substr(md5(random()::text), 1, 8);
  lvl_old text := 'probe-uni407r-' || substr(md5(random()::text), 1, 8);
  h1 text := repeat('1', 64); h2 text := repeat('2', 64); h3 text := repeat('3', 64); h4 text := repeat('4', 64);
  s1 uuid; s2 uuid; s3 uuid;
  a1 uuid;
  topic jsonb;
  lvl_row public.bank_levels;
  role_name text; fn text; r jsonb; n integer; checks text[] := '{}';
begin
  -- Grants: only the service role calls the three admin functions; the audit table is service-role only.
  foreach fn in array array['public.admin_void_workbook(uuid,text,uuid,text)', 'public.admin_make_bank_level_live(text,timestamp with time zone,uuid,integer,uuid,text)',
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
  -- The start sheet holds the test-family marker while it writes: the marker cannot be deleted under it.
  if strpos(pg_get_functiondef('public.admin_set_child_start_sheet(uuid,text,text,text,text,uuid,text)'::regprocedure),
      'from public.test_accounts where parent_id = v_parent for share') = 0 then raise exception 'start_marker_lock'; end if;
  checks := array_append(checks, 'grants and gates'::text);

  -- Families: a test family, a real family in the v2 group (not a test family) and a family being deleted.
  -- p_left is in the v2 group until the probe takes it out. The test family was marked a day ago (the start alert waits
  -- 15 minutes from it).
  insert into auth.users(id, email) values (p, p || '@example.invalid'), (p_real, p_real || '@example.invalid'), (p_gone, p_gone || '@example.invalid'),
    (p_left, p_left || '@example.invalid');
  insert into public.parents(id, name, email) values (p, 'UNI-407 probe', p || '@example.invalid'),
    (p_real, 'UNI-407 probe real', p_real || '@example.invalid'), (p_gone, 'UNI-407 probe gone', p_gone || '@example.invalid'),
    (p_left, 'UNI-407 probe left', p_left || '@example.invalid');
  insert into public.test_accounts(parent_id, marked_by, marked_at) values (p, p, now() - interval '1 day');
  insert into public.workbook_v2_families(parent_id, added_by) values (p_real, p_real), (p_left, p_left);
  insert into public.children(id, parent_id, first_name, grade, province) values
    (c, p, 'Probe', 4, 'BC'), (c_start, p, 'Start', 4, 'BC'), (c_v1, p, 'Older', 4, 'BC'), (c_card, p, 'Card', 4, 'BC'),
    (c_real, p_real, 'Real', 4, 'BC'), (c_gone, p_gone, 'Gone', 4, 'BC'), (c_old, p, 'Placed', 4, 'BC'), (c_keep, p, 'Keep', 4, 'BC'),
    (c_left, p_left, 'Left', 4, 'BC'), (c_card2, p, 'Card two', 4, 'BC'), (c_elig, p, 'Eligible', 4, 'BC');
  insert into public.workbooks(id, parent_id, child_id, number, levels, status) values
    (w1, p, c, 1, '{4}', 'approved'), (w_printed, p, c_v1, 2, '{4}', 'printed'), (w_shipped, p_real, c_real, 1, '{4}', 'shipped'),
    (w_v1, p, c_v1, 1, '{4}', 'approved'), (w_real, p_real, c_real, 2, '{4}', 'draft'), (w_gone, p_gone, c_gone, 1, '{4}', 'approved'),
    (w_old, p, c_old, 1, '{4}', 'approved'), (w_keep1, p, c_keep, 1, '{4}', 'approved'), (w_keep2, p, c_keep, 2, '{4}', 'draft'),
    (w_left, p_left, c_left, 1, '{4}', 'approved'), (w_card2, p, c_card2, 1, '{4}', 'approved'), (w_e, p, c_elig, 1, '{4}', 'draft');
  insert into public.card_setups(parent_id, child_id, plan, price, workbook_welcome_enabled, card_saved_at) values
    (p, c_card, 'one', 79.99, false, now()), (p, c_card2, 'one', 79.99, false, now());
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
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%printed%') is not true then raise exception 'void_printed %', r; end if;
  r := public.admin_void_workbook(w_shipped, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%shipped%') is not true then raise exception 'void_shipped %', r; end if;
  r := public.admin_void_workbook(w_gone, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%deleted%') is not true then raise exception 'void_deleting %', r; end if;
  r := public.admin_void_workbook(gen_random_uuid(), 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'not-found' then raise exception 'void_unknown %', r; end if;
  r := public.admin_void_workbook(w1, 'Moved to v2', null, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'void_no_admin %', r; end if;
  if exists (select 1 from public.workbook_audit where action = 'workbook-voided' and parent_id in (p, p_real, p_gone)) then raise exception 'refusal_audited'; end if;
  if exists (select 1 from public.workbooks where id in (w1, w_printed, w_shipped, w_gone) and status = 'voided') then raise exception 'refusal_voided'; end if;
  checks := array_append(checks, 'void refusals write nothing'::text);

  -- A void and its audit entry, once; a retry writes nothing again.
  r := public.admin_void_workbook(w1, ' Moved to v2 ', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'voided' or (r->>'number')::int is distinct from 1 then raise exception 'void %', r; end if;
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

  -- A start decided v1-child while the child's v1 book was open is decided again once that book is voided, by the same
  -- rule: only for a v2 family whose child has no open book left. A second open v1 book, a saved card or leaving the v2
  -- group keeps the child on v1, and nothing is written for it.
  execute 'reset role';
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result, parent_id, child_id, claimed_at)
  select repeat('e', 64), 'completed', 4, 7, 'probe', '{}', '[]', now() + interval '1 day', now() - interval '1 hour',
    jsonb_build_object('status', 'placed', 'start', jsonb_build_object('levelId', lvl, 'topicId', 'P-7')), x.parent_id, x.child_id, now() - interval '1 hour'
  from (values (p, c_old, 1), (p, c_keep, 2), (p_left, c_left, 3), (p, c_card2, 4), (p, c_elig, 5)) as x(parent_id, child_id, n) order by x.n;
  select id into a_old from public.assessment_v2_attempts where child_id = c_old;
  select id into a_keep from public.assessment_v2_attempts where child_id = c_keep;
  select id into a_left from public.assessment_v2_attempts where child_id = c_left;
  select id into a_card2 from public.assessment_v2_attempts where child_id = c_card2;
  select id into a_e from public.assessment_v2_attempts where child_id = c_elig;
  execute 'set local role service_role';
  foreach fn in array array[a_old::text, a_keep::text, a_left::text, a_card2::text] loop
    r := public.assessment_v2_commit_start(fn::uuid, 'ps-7a', h1);
    if r->>'outcome' is distinct from 'v1-child' or (r->>'already')::boolean is distinct from false then raise exception 'v1_child_first %', r; end if;
  end loop;
  r := public.assessment_v2_commit_start(a_old, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-child' or (r->>'already')::boolean is distinct from true then raise exception 'v1_child_open_retry %', r; end if;
  foreach fn in array array[w_old::text, w_keep1::text, w_left::text, w_card2::text] loop
    r := public.admin_void_workbook(fn::uuid, 'Moved to v2', admin, 'probe@example.invalid');
    if r->>'status' is distinct from 'voided' then raise exception 'void_for_restart %', r; end if;
  end loop;
  execute 'reset role';
  delete from public.workbook_v2_families where parent_id = p_left;
  execute 'set local role service_role';
  r := public.assessment_v2_commit_start(a_old, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'written' or (r->>'already')::boolean is distinct from false or (r->>'committed')::boolean is distinct from true then raise exception 'v1_child_after_void %', r; end if;
  if (select start_sheet_id from public.child_bank_state where child_id = c_old) is distinct from 'ps-7a' then raise exception 'v1_child_after_void_row'; end if;
  r := public.assessment_v2_commit_start(a_old, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'written' or (r->>'already')::boolean is distinct from true then raise exception 'v1_child_after_void_retry %', r; end if;
  r := public.assessment_v2_commit_start(a_keep, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-child' or (r->>'already')::boolean is distinct from true then raise exception 'v1_child_open_book_kept %', r; end if;
  r := public.assessment_v2_commit_start(a_left, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-child' or (r->>'already')::boolean is distinct from true then raise exception 'v1_child_left_group_kept %', r; end if;
  r := public.assessment_v2_commit_start(a_card2, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-card' or (r->>'committed')::boolean is distinct from false then raise exception 'v1_child_card_kept %', r; end if;
  if exists (select 1 from public.child_bank_state where child_id in (c_keep, c_left, c_card2)) then raise exception 'v1_child_kept_written'; end if;
  checks := array_append(checks, 'a saved v1-child decision is decided again after the void'::text);

  -- Report checkout, the rushed retake, the report event and the start alert stop counting a voided book. c_elig's
  -- start is decided v1-child while its book is open, so once voided the alert counts it as a start still to write.
  execute 'reset role';
  r := public.assessment_v2_commit_start(a_e, 'ps-7a', h1);
  if r->>'outcome' is distinct from 'v1-child' then raise exception 'eligible_v1_child %', r; end if;
  if public.report_checkout_eligible(c_elig) is distinct from false then raise exception 'checkout_open_book'; end if;
  if exists (select 1 from public.assessment_v2_attempts a cross join lateral public.report_checkout_start(a) s
    where a.id = a_e and s.sheet_id = 'ps-7a' and s.snapshot_hash = h1) then raise exception 'checkout_open_book_start'; end if;
  if (public.report_retake_status(p, a_e)->>'available')::boolean is distinct from false then raise exception 'retake_open_book'; end if;
  insert into public.report_event_keys (attempt_id) values (a_e) returning report_key into v_key;
  if public.insert_report_event(p, v_key, 'report_viewed', now()) is distinct from true then raise exception 'event_open_book_written'; end if;
  if (select 'already-has-plan' = any (modifiers) from public.report_events where report_key = v_key and event = 'report_viewed') is distinct from true then
    raise exception 'event_open_book';
  end if;
  alerts_before := (public.claim_workbook_start_alerts(false)->>'count')::integer;
  r := public.admin_void_workbook(w_e, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'voided' then raise exception 'void_eligible %', r; end if;
  if public.report_checkout_eligible(c_elig) is distinct from true then raise exception 'checkout_voided_book'; end if;
  if not exists (select 1 from public.assessment_v2_attempts a cross join lateral public.report_checkout_start(a) s
    where a.id = a_e and s.sheet_id = 'ps-7a' and s.snapshot_hash = h1) then raise exception 'checkout_voided_book_start'; end if;
  if (public.report_retake_status(p, a_e)->>'available')::boolean is distinct from true then raise exception 'retake_voided_book'; end if;
  if public.insert_report_event(p, v_key, 'report_call_clicked', now()) is distinct from true then raise exception 'event_voided_book_written'; end if;
  if (select 'already-has-plan' = any (modifiers) from public.report_events where report_key = v_key and event = 'report_call_clicked') is distinct from false then
    raise exception 'event_voided_book';
  end if;
  alerts_after := (public.claim_workbook_start_alerts(false)->>'count')::integer;
  if alerts_after - alerts_before is distinct from 1 then raise exception 'alert_voided_book % %', alerts_before, alerts_after; end if;
  execute 'set local role service_role';
  checks := array_append(checks, 'a voided book does not block the report gates or the start alert'::text);

  -- 2. Make a level live. A test-only freeze, a stale read, a retired level and an unknown level are refused.
  select * into lvl_row from public.bank_levels where id = lvl_test;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, s2, 1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%placement test only%') is not true then raise exception 'live_test_only %', r; end if;
  execute 'reset role';
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl_test, 2, lvl_test || '-v2', h3, h3, 'probe', 2, 'Probe') returning id into s2;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s2, 'topic', 'probe-topic-q', 0, '{"id":"probe-topic-q","code":"Q-1","sheets":["qs-1a"]}', h3), (s2, 'sheet', 'qs-1a', 0, '{"id":"qs-1a"}', h3);
  perform set_config('unica.in_bank_freeze_level', '', true);
  execute 'set local role service_role';
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at - interval '1 second', s2, 2, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%changed%') is not true then raise exception 'live_stale %', r; end if;
  -- A freeze does not change the level's row: the version the page showed is checked too, under the freeze lock.
  execute 'reset role';
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl_test, 3, lvl_test || '-v3', h4, h4, 'probe', 2, 'Probe') returning id into s3;
  insert into public.bank_snapshot_items (snapshot_id, kind, key, position, content, hash) values
    (s3, 'topic', 'probe-topic-q', 0, '{"id":"probe-topic-q","code":"Q-1","sheets":["qs-1a"]}', h4), (s3, 'sheet', 'qs-1a', 0, '{"id":"qs-1a"}', h4);
  perform set_config('unica.in_bank_freeze_level', '', true);
  execute 'set local role service_role';
  if (select updated_at from public.bank_levels where id = lvl_test) is distinct from lvl_row.updated_at then raise exception 'freeze_moved_level'; end if;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, s2, 2, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%frozen again%') is not true then raise exception 'live_newer_freeze %', r; end if;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, s2, 3, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%frozen again%') is not true then raise exception 'live_wrong_snapshot %', r; end if;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, null, 3, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'live_no_snapshot %', r; end if;
  select * into lvl_row from public.bank_levels where id = lvl_old;
  r := public.admin_make_bank_level_live(lvl_old, lvl_row.updated_at, s1, 1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%retired%') is not true then raise exception 'live_retired %', r; end if;
  r := public.admin_make_bank_level_live('probe-uni407-none', now(), s1, 1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'not-found' then raise exception 'live_unknown %', r; end if;
  if exists (select 1 from public.bank_level_audit where level_id in (lvl_test, lvl_old)) then raise exception 'live_refusal_audited'; end if;
  if (select status from public.bank_levels where id = lvl_test) is distinct from 'draft' then raise exception 'live_refusal_changed'; end if;
  checks := array_append(checks, 'live refusals write nothing'::text);
  checks := array_append(checks, 'make live is bound to the frozen version the page read'::text);

  select * into lvl_row from public.bank_levels where id = lvl_test;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, s3, 3, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'live' or (r->>'snapshotVersion')::int is distinct from 3 then raise exception 'live %', r; end if;
  if (select status from public.bank_levels where id = lvl_test) is distinct from 'live' then raise exception 'live_row'; end if;
  if (select count(*) from public.bank_level_audit where level_id = lvl_test and action = 'level-made-live' and actor_id = admin
      and detail->>'snapshotVersion' = '3' and detail->>'snapshotHash' = h4 and detail->>'snapshotId' = s3::text) <> 1 then raise exception 'live_audit'; end if;
  r := public.admin_make_bank_level_live(lvl_test, lvl_row.updated_at, s3, 3, admin, 'probe@example.invalid');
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

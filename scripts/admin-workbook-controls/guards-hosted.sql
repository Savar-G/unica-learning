-- Hosted assertions for the UNI-407 review follow-up (migration 20261217174700_admin_workbook_control_guards). Every
-- synthetic family, child, draft, workbook, run, edit, level and snapshot rolls back. Run it after the migration through
-- the Management API query endpoint (or psql); it answers one row of named checks or an error.
-- supabase/tests/admin_workbook_control_guards.mjs runs the same file over a minimal schema with the production function
-- bodies, and runs the two races (leaving the v2 group, and void against approve) in two sessions, which one cannot show.
-- A missing value never passes a check: each required value is compared with is distinct from, or must be true.
begin;
set local statement_timeout = '15s';
do $$
declare
  admin uuid := gen_random_uuid(); p uuid := gen_random_uuid();
  c_num uuid := gen_random_uuid(); c_open uuid := gen_random_uuid(); c_stop uuid := gen_random_uuid(); c_live uuid := gen_random_uuid();
  c_past uuid := gen_random_uuid(); c_now uuid := gen_random_uuid();
  w_num uuid := gen_random_uuid(); d_new uuid := gen_random_uuid(); d_same uuid := gen_random_uuid(); w_open uuid := gen_random_uuid();
  w_stop uuid := gen_random_uuid(); w_live uuid := gen_random_uuid();
  lvl text := 'probe-uni407g-' || substr(md5(random()::text), 1, 8);
  lvl_next text := 'probe-uni407n-' || substr(md5(random()::text), 1, 8);
  h1 text := repeat('1', 64); h2 text := repeat('2', 64); s1 uuid; s2 uuid;
  lease uuid := gen_random_uuid(); batch uuid; old_change timestamptz := now() - interval '1 day';
  book jsonb; r jsonb; d uuid; checks text[] := '{}';
begin
  -- The two races need two sessions: here, only that their locks are in the live bodies.
  if strpos(pg_get_functiondef('public.assessment_v2_commit_start(uuid,text,text)'::regprocedure),
      'from public.workbook_v2_families where parent_id = v_parent for share') = 0 then raise exception 'group_lock'; end if;
  if strpos(pg_get_functiondef('public.approve_workbook_draft(uuid,integer,jsonb,smallint,uuid,text)'::regprocedure),
      'perform 1 from public.children where id = d.child_id for no key update') = 0 then raise exception 'approve_lock'; end if;
  checks := array_append(checks, 'locks'::text);

  insert into auth.users(id, email) values (p, p || '@example.invalid'), (admin, admin || '@example.invalid');
  insert into public.parents(id, name, email) values (p, 'UNI-407 guards probe', p || '@example.invalid');
  insert into public.test_accounts(parent_id, marked_by, marked_at) values (p, p, now());
  insert into public.children(id, parent_id, first_name, grade, province) values
    (c_num, p, 'Number', 4, 'BC'), (c_open, p, 'Open', 4, 'BC'), (c_stop, p, 'Stopped', 4, 'BC'), (c_live, p, 'Live', 4, 'BC'),
    (c_past, p, 'Past', 4, 'BC'), (c_now, p, 'Now', 4, 'BC');
  insert into public.workbook_drafts(id, parent_id, child_id, number, levels, model, schema_version, draft, pages, questions, failed, not_checked, failed_pages)
  select x.id, p, x.child, 1, '{4}', 'probe', 1,
    jsonb_build_object('id', x.id, 'childId', x.child, 'pages', jsonb_build_array(jsonb_build_object('number', 1, 'content', jsonb_build_object('kind', 'day', 'id', 'Probe'),
      'questions', jsonb_build_array(jsonb_build_object('number', 1, 'package', jsonb_build_object('text', 'Add 2 and 3.', 'answer', 5)))))),
    1, 1, 0, 0, 0
  from (values (w_num, c_num), (d_new, c_num), (d_same, c_num), (w_open, c_open), (w_stop, c_stop), (w_live, c_live)) as x(id, child);
  insert into public.workbook_draft_revisions(draft_id, revision, parent_id, child_id, kind, content, rendering)
  select x.id, 1, p, x.child, 'generated', null, '{"pdfPath":"probe.pdf","pages":[{"number":1,"questions":[{"number":1}]}]}'::jsonb
  from (values (w_num, c_num), (d_new, c_num), (d_same, c_num), (w_stop, c_stop), (w_live, c_live)) as x(id, child);
  insert into public.workbooks(id, parent_id, child_id, number, levels, status) values
    (w_num, p, c_num, 1, '{4}', 'approved'), (w_open, p, c_open, 1, '{4}', 'approved'), (w_stop, p, c_stop, 1, '{4}', 'approved'), (w_live, p, c_live, 1, '{4}', 'approved');
  execute 'set local role service_role';

  -- 1. v1 numbering: a voided Book 1 frees its number for the next v1 run, and an open Book 1 keeps it.
  r := public.admin_void_workbook(w_num, 'Made by mistake', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'voided' then raise exception 'void_number %', r; end if;
  r := public.start_workbook_run(c_num, admin, 'probe@example.invalid', 2, 360);
  if r->>'status' is distinct from 'started' or (select number from public.workbook_runs where id = (r->>'run')::uuid) is distinct from 1
    or (select detail from public.workbook_audit where run_id = (r->>'run')::uuid and action = 'run-started') is distinct from '{"number":1}'::jsonb then
    raise exception 'number_after_void %', r; end if;
  r := public.start_workbook_run(c_open, admin, 'probe@example.invalid', 2, 360);
  if r->>'status' is distinct from 'started' or (select number from public.workbook_runs where id = (r->>'run')::uuid) is distinct from 2 then
    raise exception 'number_after_open %', r; end if;
  checks := array_append(checks, 'a voided v1 book frees its number for the next v1 run'::text);

  -- 2. Approval: a voided book is not approved again, its replacement takes the number, a retry and a second Book 1 are refused.
  foreach d in array array[w_num, d_new, d_new, d_same] loop
    book := jsonb_build_object('id', d, 'childId', c_num, 'number', 1, 'levels', '[4]'::jsonb, 'pages', '[]'::jsonb);
    r := public.approve_workbook_draft(d, 1, book, 1::smallint, admin, 'probe@example.invalid');
    if d = d_new and (select count(*) from public.workbook_audit where draft_id = d_new and action = 'workbook-approved') = 1 and r->>'status' = 'approved' then
      continue;
    end if;
    if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from
      (case when d = d_same then 'the child already has workbook 1' else 'the workbook id is already used' end) then raise exception 'approval % %', d, r; end if;
  end loop;
  if (select array_agg(status order by status) from public.workbooks where child_id = c_num) is distinct from array['approved', 'voided'] then raise exception 'approval_rows'; end if;
  checks := array_append(checks, 'approval keeps its answers beside a voided book'::text);

  -- 3. A batch checkpointed as pending: the void fails its comment; a failed finish on an open book still returns it.
  foreach d in array array[w_stop, w_live] loop
    r := public.save_workbook_comment(d, 1, jsonb_build_object('page', 1, 'question', 1, 'x', 0.5, 'y', 0.5, 'note', 'Use apples'), admin, 'probe@example.invalid');
    if r->>'status' is distinct from 'saved' then raise exception 'pending_save %', r; end if;
    r := public.send_workbook_comments(d, 1, admin, 'probe@example.invalid', 'mac');
    if r->>'status' is distinct from 'queued' then raise exception 'pending_send %', r; end if;
    batch := (r->>'id')::uuid;
    if public.claim_workbook_edit(batch, lease, 'mac') is distinct from true then raise exception 'pending_claim'; end if;
    if public.checkpoint_workbook_edit(batch, lease, 1, '{"pending":true}') is distinct from true then raise exception 'pending_checkpoint'; end if;
    if d = w_stop then
      r := public.admin_void_workbook(d, 'Moved to v2', admin, 'probe@example.invalid');
      if r->>'status' is distinct from 'voided' then raise exception 'pending_void %', r; end if;
    else
      perform public.finish_workbook_edit(batch, lease, '{}', '{}', '[]', 'Too many tries.');
    end if;
    if (select status from public.workbook_edits where id = batch) is distinct from 'failed' then raise exception 'pending_batch'; end if;
    if (select status from public.workbook_comments where batch_id = batch) is distinct from (case when d = w_stop then 'failed' else 'pending' end) then
      raise exception 'pending_comment % %', d = w_stop, (select status from public.workbook_comments where batch_id = batch); end if;
  end loop;
  checks := array_append(checks, 'a void fails a checkpointed comment and an open book keeps its retry'::text);
  execute 'reset role';

  -- 4. A live level: the version the page read is checked before already.
  insert into public.bank_levels (id, display_name, position, status, updated_at) values
    (lvl, 'P', 900 + floor(random() * 30)::int, 'live', now()), (lvl_next, 'Q', 930 + floor(random() * 30)::int, 'live', now());
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl, 1, lvl || '-v1', h1, h1, 'probe', 1, 'Probe') returning id into s1;
  insert into public.bank_snapshots (level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by)
    values (lvl, 2, lvl || '-v2', h2, h2, 'probe', 1, 'Probe') returning id into s2;
  perform set_config('unica.in_bank_freeze_level', '', true);
  execute 'set local role service_role';
  r := public.admin_make_bank_level_live(lvl, old_change, s1, 1, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like '%frozen again%version 2%') is not true then raise exception 'live_stale_retry %', r; end if;
  r := public.admin_make_bank_level_live(lvl, old_change, s1, 2, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' then raise exception 'live_wrong_snapshot_retry %', r; end if;
  r := public.admin_make_bank_level_live(lvl, old_change, s2, 2, admin, 'probe@example.invalid');
  if r is distinct from '{"status":"already"}'::jsonb then raise exception 'live_same_retry %', r; end if;
  if exists (select 1 from public.bank_level_audit where level_id = lvl) then raise exception 'live_retry_audited'; end if;
  checks := array_append(checks, 'a live level refuses a stale version and accepts a retry of the newest'::text);
  execute 'reset role';

  -- 5. The start sheet: already only for the current start.
  insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request, created_at) values
    (c_past, p, lvl, 'ps-7a', 'passed', 'same', now() - interval '1 day'), (c_past, p, lvl_next, 'qs-1a', 'not-due', 'same', now()),
    (c_now, p, lvl, 'ps-7a', 'passed', 'same', now());
  execute 'set local role service_role';
  r := public.admin_set_child_start_sheet(c_past, lvl, 'P-7', 'ps-7a', h2, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'code' is distinct from 'has-start' then raise exception 'start_historical %', r; end if;
  r := public.admin_set_child_start_sheet(c_past, lvl_next, 'Q-1', 'qs-1a', h2, admin, 'probe@example.invalid');
  if r is distinct from '{"status":"already"}'::jsonb then raise exception 'start_current %', r; end if;
  r := public.admin_set_child_start_sheet(c_now, lvl, 'P-7', 'ps-7a', h2, admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'code' is distinct from 'has-start' then raise exception 'start_only_historical %', r; end if;
  if exists (select 1 from public.workbook_audit where child_id in (c_past, c_now)) then raise exception 'start_retry_audited'; end if;
  checks := array_append(checks, 'a start already passed is refused and the current start answers already'::text);
  execute 'reset role';

  perform set_config('probe.checks', array_to_string(checks, ', '), true);
end $$;
select 'passed' as status, current_setting('probe.checks') as checks;
rollback;

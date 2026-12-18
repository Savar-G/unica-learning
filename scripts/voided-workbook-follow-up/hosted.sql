-- Hosted assertions for the UNI-407 follow-up (migration 20261213235959_voided_workbook_follow_up, after
-- 20261213222847_admin_workbook_controls). Every synthetic family, child, draft, workbook, run, comment and edit rolls back.
-- Run it after the migration through the Management API query endpoint (or psql); it answers one row of named checks or an
-- error. supabase/tests/voided_workbook_follow_up.mjs runs the same file over a minimal schema with the production function
-- bodies (scripts/admin-workbook-controls/fixture.sql, then scripts/voided-workbook-follow-up/fixture.sql).
-- It checks:
--   * Production (Greptile P1): with v1 Books 1 and 2 voided, admin_production_books and admin_production_runs read the
--     replacement Book 1 and every earlier run with the voided books; with every book voided and no replacement, every
--     earlier run and both voided books; a child with no voided book reads from its highest book, as before.
--   * Edits (Greptile P2): an open book takes a comment and a send; voiding it stops the claimed batch in the same
--     transaction (the batch and its sent comment fail, the audit names the batch), every worker call on the stopped batch
--     is refused (finish, claim, release, frame, checkpoint, reserve), no revision is written, and a voided book refuses a
--     comment, a send, a question edit and a layout edit with its own reason. A running batch of a voided book that reaches
--     either finish function fails with its 'changed' reason instead of reaching the revision lock. A printed book keeps
--     its own refusal, and an open book's layout request passes the lock.
-- One session cannot run two calls at once, so the probe checks what the locks make atomic: the void and its stop commit
-- together, and a worker after it finds its batch stopped. A missing value never passes a check: each required value is
-- compared with is distinct from, or must be true.
begin;
set local statement_timeout = '15s';
do $$
declare
  admin uuid := gen_random_uuid(); p uuid := gen_random_uuid();
  c_rep uuid := gen_random_uuid(); c_all uuid := gen_random_uuid(); c_ctl uuid := gen_random_uuid();
  c_edit uuid := gen_random_uuid(); c_open uuid := gen_random_uuid(); c_print uuid := gen_random_uuid();
  r1 uuid := gen_random_uuid(); r2 uuid := gen_random_uuid(); r_old uuid := gen_random_uuid(); r_new uuid := gen_random_uuid();
  a1 uuid := gen_random_uuid(); a2 uuid := gen_random_uuid(); a_old uuid := gen_random_uuid();
  k1 uuid := gen_random_uuid(); k2 uuid := gen_random_uuid();
  w_edit uuid := gen_random_uuid(); w_open uuid := gen_random_uuid(); w_print uuid := gen_random_uuid();
  run_rep1 uuid := gen_random_uuid(); run_rep_old uuid := gen_random_uuid(); run_rep2 uuid := gen_random_uuid();
  run_all1 uuid := gen_random_uuid(); run_all_old uuid := gen_random_uuid(); run_all2 uuid := gen_random_uuid();
  run_ctl1 uuid := gen_random_uuid(); run_ctl2 uuid := gen_random_uuid();
  lease uuid := gen_random_uuid(); lease2 uuid := gen_random_uuid(); lease3 uuid := gen_random_uuid();
  batch uuid; batch2 uuid; comment_id uuid; ids uuid[];
  draft_of jsonb; rendering jsonb := '{"pdfPath":"probe.pdf","pages":[{"number":1,"questions":[{"number":1}]}]}';
  fn text; r jsonb; n integer; checks text[] := '{}';
begin
  -- Grants and gates.
  if not has_function_privilege('service_role', 'public.admin_void_workbook(uuid,text,uuid,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.admin_void_workbook(uuid,text,uuid,text)', 'EXECUTE') then raise exception 'void_grants'; end if;
  foreach fn in array array['public.admin_production_runs()', 'public.admin_production_books()'] loop
    if not has_function_privilege('authenticated', fn, 'EXECUTE') or has_function_privilege('anon', fn, 'EXECUTE') then raise exception 'production_grants %', fn; end if;
    if strpos(pg_get_functiondef(fn::regprocedure), 'where w.status <> ''voided'' group by w.child_id') = 0 then raise exception 'production_floor %', fn; end if;
  end loop;
  if has_function_privilege('service_role', 'public.finish_workbook_question_edit_checked(uuid,uuid,jsonb,jsonb,jsonb,text)', 'EXECUTE') then
    raise exception 'checked_finish_grant'; end if;
  foreach fn in array array['public.save_workbook_comment(uuid,integer,jsonb,uuid,text,boolean)', 'public.send_workbook_comments(uuid,integer,uuid,text,text)',
      'public.queue_workbook_edit(uuid,integer,integer,integer,text,text,jsonb,uuid,text,text)', 'public.queue_workbook_layout_edit(uuid,integer,jsonb,uuid,text)'] loop
    if strpos(pg_get_functiondef(fn::regprocedure), '''This workbook was voided. It cannot change.''') = 0 then raise exception 'edit_gate %', fn; end if;
  end loop;
  if strpos(pg_get_functiondef('public.finish_workbook_question_edit_checked(uuid,uuid,jsonb,jsonb,jsonb,text)'::regprocedure), 'v_status in (''printed'',''shipped'',''voided''))') = 0
    or strpos(pg_get_functiondef('public.finish_workbook_layout_edit(uuid,uuid,jsonb,jsonb,text)'::regprocedure), 'v_status in (''printed'',''shipped'',''voided'') then') = 0
    or strpos(pg_get_functiondef('public.admin_void_workbook(uuid,text,uuid,text)'::regprocedure), 'stoppedEdits') = 0 then raise exception 'finish_gates'; end if;
  checks := array_append(checks, 'grants and gates'::text);

  -- One test family, an admin, six children.
  insert into auth.users(id, email) values (p, p || '@example.invalid'), (admin, admin || '@example.invalid');
  insert into public.admin_users(user_id, email, name) values (admin, admin || '@example.invalid', 'UNI-407 follow-up probe');
  insert into public.parents(id, name, email) values (p, 'UNI-407 follow-up probe', p || '@example.invalid');
  insert into public.test_accounts(parent_id, marked_by, marked_at) values (p, p, now() - interval '1 day');
  insert into public.children(id, parent_id, first_name, grade, province) values
    (c_rep, p, 'Replaced', 4, 'BC'), (c_all, p, 'All voided', 4, 'BC'), (c_ctl, p, 'Control', 4, 'BC'),
    (c_edit, p, 'Edited', 4, 'BC'), (c_open, p, 'Open', 4, 'BC'), (c_print, p, 'Printed', 4, 'BC');

  -- Drafts: a v1 book keeps its draft's id. One page, one question, a day page (so a comment routes to the question writer).
  insert into public.workbook_drafts(id, parent_id, child_id, number, levels, model, schema_version, draft, pages, questions, failed, not_checked, failed_pages)
  select d.id, p, d.child, d.number, '{4}', 'probe', 1,
    jsonb_build_object('id', d.id, 'childId', d.child, 'pages', jsonb_build_array(jsonb_build_object('number', 1, 'content', jsonb_build_object('kind', 'day', 'id', 'Probe'),
      'questions', jsonb_build_array(jsonb_build_object('number', 1, 'package', jsonb_build_object('text', 'Add 2 and 3.', 'answer', 5)))))),
    1, 1, 0, 0, 0
  from (values (r1, c_rep, 1), (r2, c_rep, 2), (r_old, c_rep, 2), (a1, c_all, 1), (a2, c_all, 2), (a_old, c_all, 2), (k1, c_ctl, 1), (k2, c_ctl, 2),
    (w_edit, c_edit, 1), (w_open, c_open, 1), (w_print, c_print, 1)) as d(id, child, number);
  insert into public.workbooks(id, parent_id, child_id, number, levels, status) values
    (r1, p, c_rep, 1, '{4}', 'approved'), (r2, p, c_rep, 2, '{4}', 'approved'), (a1, p, c_all, 1, '{4}', 'approved'), (a2, p, c_all, 2, '{4}', 'draft'),
    (k1, p, c_ctl, 1, '{4}', 'approved'), (k2, p, c_ctl, 2, '{4}', 'approved'),
    (w_edit, p, c_edit, 1, '{4}', 'approved'), (w_open, p, c_open, 1, '{4}', 'approved'), (w_print, p, c_print, 1, '{4}', 'approved');
  insert into public.workbook_draft_revisions(draft_id, revision, parent_id, child_id, kind, content, rendering)
    values (w_edit, 1, p, c_edit, 'generated', null, rendering), (w_open, 1, p, c_open, 'generated', null, rendering), (w_print, 1, p, c_print, 'generated', null, rendering);
  update public.workbooks set status = 'printed', printed_at = now() where id = w_print;
  -- Done runs: each book's own run, and an earlier Book 2 draft that the stored Book 2 replaced.
  insert into public.workbook_runs(id, parent_id, child_id, number, status, max_attempts, draft_id, created_at, finished_at) values
    (run_rep1, p, c_rep, 1, 'done', 2, r1, now() - interval '9 days', now() - interval '9 days'),
    (run_rep_old, p, c_rep, 2, 'done', 2, r_old, now() - interval '8 days', now() - interval '8 days'),
    (run_rep2, p, c_rep, 2, 'done', 2, r2, now() - interval '7 days', now() - interval '7 days'),
    (run_all1, p, c_all, 1, 'done', 2, a1, now() - interval '9 days', now() - interval '9 days'),
    (run_all_old, p, c_all, 2, 'done', 2, a_old, now() - interval '8 days', now() - interval '8 days'),
    (run_all2, p, c_all, 2, 'done', 2, a2, now() - interval '7 days', now() - interval '7 days'),
    (run_ctl1, p, c_ctl, 1, 'done', 2, k1, now() - interval '9 days', now() - interval '9 days'),
    (run_ctl2, p, c_ctl, 2, 'done', 2, k2, now() - interval '7 days', now() - interval '7 days');

  execute 'set local role service_role';
  foreach fn in array array[r1::text, r2::text, a1::text, a2::text] loop
    r := public.admin_void_workbook(fn::uuid, 'Moved to v2', admin, 'probe@example.invalid');
    if r->>'status' is distinct from 'voided' then raise exception 'void_production %', r; end if;
  end loop;
  execute 'reset role';
  -- The replacement Book 1 beside the voided v1 Books 1 and 2 (a v1 draft here; the v2 book job writes a v2 one).
  insert into public.workbooks(id, parent_id, child_id, number, levels, status) values (r_new, p, c_rep, 1, '{4}', 'draft');

  -- 1. Production, read as an admin.
  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  if public.is_admin() is distinct from true then raise exception 'probe_admin_not_admin'; end if;
  select coalesce(array_agg(id order by id), '{}') into ids from public.admin_production_books() where child_id = c_rep;
  if ids is distinct from (select array_agg(x order by x) from unnest(array[r1, r2, r_new]) x) then raise exception 'replacement_books %', ids; end if;
  select coalesce(array_agg(id order by id), '{}') into ids from public.admin_production_runs() where child_id = c_rep;
  if ids is distinct from (select array_agg(x order by x) from unnest(array[run_rep1, run_rep_old, run_rep2]) x) then raise exception 'replacement_runs %', ids; end if;
  checks := array_append(checks, 'a replacement book 1 is read with the voided books and their runs'::text);
  select coalesce(array_agg(id order by id), '{}') into ids from public.admin_production_books() where child_id = c_all;
  if ids is distinct from (select array_agg(x order by x) from unnest(array[a1, a2]) x) then raise exception 'all_voided_books %', ids; end if;
  select coalesce(array_agg(id order by id), '{}') into ids from public.admin_production_runs() where child_id = c_all;
  if ids is distinct from (select array_agg(x order by x) from unnest(array[run_all1, run_all_old, run_all2]) x) then raise exception 'all_voided_runs %', ids; end if;
  checks := array_append(checks, 'a child with every book voided reads every book and run'::text);
  select coalesce(array_agg(id order by id), '{}') into ids from public.admin_production_books() where child_id = c_ctl;
  if ids is distinct from array[k2] then raise exception 'control_books %', ids; end if;
  select coalesce(array_agg(id order by id), '{}') into ids from public.admin_production_runs() where child_id = c_ctl;
  if ids is distinct from array[run_ctl2] then raise exception 'control_runs %', ids; end if;
  checks := array_append(checks, 'a child with no voided book reads from its highest book'::text);
  execute 'reset role';

  -- 2. Edits on an open book, then the void stops the claimed batch.
  execute 'set local role service_role';
  r := public.save_workbook_comment(w_edit, 1, jsonb_build_object('page', 1, 'question', 1, 'x', 0.5, 'y', 0.5, 'note', 'Use apples'), admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'saved' then raise exception 'open_save %', r; end if;
  comment_id := (r->>'id')::uuid;
  r := public.send_workbook_comments(w_edit, 1, admin, 'probe@example.invalid', 'mac');
  if r->>'status' is distinct from 'queued' then raise exception 'open_send %', r; end if;
  batch := (r->>'id')::uuid;
  if public.claim_workbook_edit(batch, lease, 'mac') is distinct from true then raise exception 'open_claim'; end if;
  if public.frame_workbook_edit(batch, lease, '{"build":"probe"}') is null then raise exception 'open_frame'; end if;
  r := public.queue_workbook_layout_edit(w_open, 1, '{}', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or (r->>'reason' like 'Review each layout result%') is not true then raise exception 'open_layout %', r; end if;
  checks := array_append(checks, 'an open book takes comments and edits'::text);

  r := public.admin_void_workbook(w_edit, 'Moved to v2', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'voided' then raise exception 'void_edit %', r; end if;
  if (select status || ' ' || error from public.workbook_edits where id = batch) is distinct from 'failed This workbook was voided. The edit stopped.' then
    raise exception 'void_batch_left %', (select status from public.workbook_edits where id = batch); end if;
  if (select status || ' ' || batch_id::text from public.workbook_comments where id = comment_id) is distinct from 'failed ' || batch::text then raise exception 'void_comment_left'; end if;
  if (select count(*) from public.workbook_audit where workbook_id = w_edit and action = 'workbook-voided' and detail->'stoppedEdits' = jsonb_build_array(batch)) <> 1 then
    raise exception 'void_audit_stopped'; end if;
  checks := array_append(checks, 'the void stops the claimed batch and names it in its audit'::text);

  r := public.finish_workbook_edit(batch, lease, '{}', '{}', '[]', null);
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This edit stopped. Reload the page.' then raise exception 'stale_finish %', r; end if;
  if public.claim_workbook_edit(batch, lease2, 'mac') is distinct from false then raise exception 'stale_claim'; end if;
  if public.release_workbook_edit(batch, lease) is distinct from false then raise exception 'stale_release'; end if;
  if public.frame_workbook_edit(batch, lease, '{"build":"probe"}') is not null then raise exception 'stale_frame'; end if;
  if public.checkpoint_workbook_edit(batch, lease, 1, '{}') is distinct from false then raise exception 'stale_checkpoint'; end if;
  r := public.reserve_workbook_edit_call(batch, lease, 1, '1', 'write', repeat('a', 64));
  if r->>'status' is distinct from 'stopped' then raise exception 'stale_reserve %', r; end if;
  if (select status from public.workbook_edits where id = batch) is distinct from 'failed' or (select max(revision) from public.workbook_draft_revisions where draft_id = w_edit) is distinct from 1
    or exists (select 1 from public.workbook_edit_calls where batch_id = batch) then raise exception 'stale_worker_wrote'; end if;
  checks := array_append(checks, 'no worker call goes on with a stopped batch'::text);

  r := public.save_workbook_comment(w_edit, 1, jsonb_build_object('page', 1, 'question', 1, 'x', 0.5, 'y', 0.5, 'note', 'Use pears'), admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook was voided. It cannot change.' then raise exception 'voided_save %', r; end if;
  r := public.save_workbook_comment(w_edit, 1, jsonb_build_object('id', comment_id, 'page', 1, 'question', 1, 'x', 0.5, 'y', 0.5, 'note', 'Use pears'), admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook was voided. It cannot change.' then raise exception 'voided_resave %', r; end if;
  r := public.send_workbook_comments(w_edit, 1, admin, 'probe@example.invalid', 'mac');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook was voided. It cannot change.' then raise exception 'voided_send %', r; end if;
  r := public.queue_workbook_edit(w_edit, 1, 1, 1, 'edit', 'Use pears', null, admin, 'probe@example.invalid', 'mac');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook was voided. It cannot change.' then raise exception 'voided_queue %', r; end if;
  r := public.queue_workbook_layout_edit(w_edit, 1, '{}', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook was voided. It cannot change.' then raise exception 'voided_layout %', r; end if;
  if (select count(*) from public.workbook_comments where draft_id = w_edit) <> 1 or (select count(*) from public.workbook_edits where draft_id = w_edit) <> 1 then
    raise exception 'voided_refusal_wrote'; end if;
  checks := array_append(checks, 'a voided book refuses every comment and edit'::text);

  r := public.save_workbook_comment(w_print, 1, jsonb_build_object('page', 1, 'question', 1, 'x', 0.5, 'y', 0.5, 'note', 'Use apples'), admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook is printed or shipped. It cannot change.' then raise exception 'printed_save %', r; end if;
  r := public.queue_workbook_layout_edit(w_print, 1, '{}', admin, 'probe@example.invalid');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook is printed or shipped. It cannot change.' then raise exception 'printed_layout %', r; end if;
  r := public.send_workbook_comments(w_print, 1, admin, 'probe@example.invalid', 'mac');
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook changed or is printed. Reload the page.' then raise exception 'printed_send %', r; end if;
  checks := array_append(checks, 'a printed book keeps its own refusals'::text);
  execute 'reset role';

  -- 3. A running batch of a voided book (as one left from before the stop) reaching either finish function fails with its
  -- 'changed' reason: the question finish never reaches the identity checks or the revision lock.
  insert into public.workbook_edits(draft_id, parent_id, child_id, base_revision, page_number, action, note, actor_id, actor_email, runner, status, lease)
    values (w_edit, p, c_edit, 1, 1, 'redo-page', 'Review comments', admin, 'probe@example.invalid', 'mac', 'running', lease2) returning id into batch2;
  r := public.finish_workbook_question_edit_checked(batch2, lease2, '{}', '{}', '[]', null);
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook changed. Reload the page.' then raise exception 'voided_question_finish %', r; end if;
  if (select status from public.workbook_edits where id = batch2) is distinct from 'failed' then raise exception 'voided_question_finish_left'; end if;
  insert into public.workbook_edits(draft_id, parent_id, child_id, base_revision, page_number, action, note, actor_id, actor_email, runner, status, lease, edit_kind)
    values (w_edit, p, c_edit, 1, 1, 'redo-page', 'Reviewed page-layout changes', admin, 'probe@example.invalid', 'mac', 'running', lease3, 'layout') returning id into batch2;
  execute 'set local role service_role';
  r := public.finish_workbook_layout_edit(batch2, lease3, rendering, '[]', null);
  execute 'reset role';
  if r->>'status' is distinct from 'refused' or r->>'reason' is distinct from 'This workbook changed or is printed. Reload the page.' then raise exception 'voided_layout_finish %', r; end if;
  if (select status from public.workbook_edits where id = batch2) is distinct from 'failed' or (select max(revision) from public.workbook_draft_revisions where draft_id = w_edit) is distinct from 1 then
    raise exception 'voided_layout_finish_wrote'; end if;
  checks := array_append(checks, 'a voided book''s running batch fails at either finish'::text);

  perform set_config('probe.checks', array_to_string(checks, ', '), true);
end $$;
select 'passed' as status, current_setting('probe.checks') as checks;
rollback;

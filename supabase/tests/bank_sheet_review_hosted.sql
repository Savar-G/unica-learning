-- Hosted assertions for UNI-268 (migration 20261205230126_bank_sheet_review). Every synthetic row rolls back: run it
-- as postgres through the Management API query endpoint, after the migration. It answers one row of named checks, or
-- an error that names the broken rule. Synthetic level id: synth-test-probe268 (invented data, no source).
-- The two-session companion bank_sheet_review_locks.mjs runs this probe and the manual edit races on local Postgres.
begin;
set local statement_timeout = '15s';
do $$
declare
  lvl constant text := 'synth-test-probe268';
  sheet constant text := 'probe268-t1-s1';
  hash constant text := repeat('ab', 32);
  tables constant text[] := array['public.bank_sheet_comments', 'public.bank_sheet_comment_resolutions', 'public.bank_sheet_decisions'];
  tbl text;
  priv text;
  checks text[] := '{}';
  c1 bigint;
  c2 bigint;
  d1 bigint;
  v_level timestamptz;
  v_after timestamptz;
  v_row jsonb;
  v_answer jsonb;
  key1 constant uuid := 'a8f0c3c2-6d4e-4b4f-9a51-2f1e0c9b7d01';
  refused boolean;
  code text;
begin
  -- Browser roles have nothing; the service role selects and inserts only, also where default privileges grant more.
  foreach tbl in array tables loop
    foreach priv in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
      if has_table_privilege('anon', tbl, priv) or has_table_privilege('authenticated', tbl, priv) then raise exception 'browser_grant: % on %', priv, tbl; end if;
      if has_table_privilege('service_role', tbl, priv) <> (priv in ('select', 'insert')) then raise exception 'service_grant: % on %', priv, tbl; end if;
    end loop;
    if not (select relrowsecurity from pg_class where oid = tbl::regclass) then raise exception 'rls_off: %', tbl; end if;
  end loop;
  if exists (select 1 from pg_policies where tablename in ('bank_sheet_comments', 'bank_sheet_comment_resolutions', 'bank_sheet_decisions')) then raise exception 'policy_present'; end if;
  if not exists (select 1 from storage.buckets where id = 'bank-sheet-renders' and not public) then raise exception 'bucket_missing'; end if;
  checks := array_append(checks, 'grants, rls and private bucket'::text);

  insert into public.bank_levels (id, display_name, position, config) values (lvl, '98', 98, '{}');
  insert into public.bank_topics (level_id, id, code, position, title) values (lvl, 'topic-1', '98-1', 0, 'Invented topic');
  insert into public.bank_sheets (sheet_id, level_id, topic_id, position, first_page, kind, content)
    values (sheet, lvl, 'topic-1', 0, 1, 'practice', '{"front": {}, "back": {}}');

  execute 'set local role service_role';
  -- A comment on the current revision is written; one on another revision or another level is refused (PT409), and a
  -- seed with no side (or a side with no seed) breaks the place check (23514).
  insert into public.bank_sheet_comments (level_id, sheet_id, revision, seed, side, author, body)
    values (lvl, sheet, 1, 2, 'back', 'Probe', 'Invented comment') returning id into c1;
  begin
    insert into public.bank_sheet_comments (level_id, sheet_id, revision, author, body) values (lvl, sheet, 2, 'Probe', 'Too new');
    raise exception 'other_revision_written';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    insert into public.bank_sheet_comments (level_id, sheet_id, revision, author, body) values ('level-3', sheet, 1, 'Probe', 'Wrong level');
    raise exception 'other_level_written';
  exception when sqlstate 'PT409' or foreign_key_violation then null;
  end;
  foreach code in array array['2, null', 'null, ''front'''] loop
    begin
      execute format('insert into public.bank_sheet_comments (level_id, sheet_id, revision, seed, side, author, body) values (%L, %L, 1, %s, %L, %L)', lvl, sheet, code, 'Probe', 'Half a place');
      raise exception 'half_place_written: %', code;
    exception when check_violation then null;
    end;
  end loop;
  checks := array_append(checks, 'comment only on the current revision of its level, with seed and side together'::text);

  -- A changes_requested review is taken, and the freeze still counts only an approval.
  insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision) values (lvl, 'sheet', sheet, 1, 'Probe', 'changes_requested');
  if not exists (select 1 from public.bank_reviews where item_key = sheet and decision = 'changes_requested') then raise exception 'decision_missing'; end if;
  checks := array_append(checks, 'changes_requested review'::text);

  -- A page decision writes its review in the same statement and keeps its id; one on another revision, with no valid
  -- hash, checked against another level version, or with a request key used already writes nothing.
  execute 'reset role';
  select updated_at into v_level from public.bank_levels where id = lvl;
  execute 'set local role service_role';
  insert into public.bank_sheet_decisions (level_id, sheet_id, revision, reviewer, decision, comment, inputs_hash, level_version, request_key)
    values (lvl, sheet, 1, 'Probe', 'approved', 'Seen', hash, v_level, key1) returning review_id into d1;
  if not exists (select 1 from public.bank_reviews where id = d1 and item_kind = 'sheet' and item_key = sheet and revision = 1 and decision = 'approved' and comment = 'Seen') then
    raise exception 'decision_review_missing';
  end if;
  begin
    insert into public.bank_sheet_decisions (level_id, sheet_id, revision, reviewer, decision, inputs_hash, level_version, request_key)
      values (lvl, sheet, 2, 'Probe', 'approved', hash, v_level, gen_random_uuid());
    raise exception 'decision_other_revision_written';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    insert into public.bank_sheet_decisions (level_id, sheet_id, revision, reviewer, decision, inputs_hash, level_version, request_key)
      values (lvl, sheet, 1, 'Probe', 'approved', 'not-a-hash', v_level, gen_random_uuid());
    raise exception 'decision_bad_hash_written';
  exception when check_violation then null;
  end;
  begin
    insert into public.bank_sheet_decisions (level_id, sheet_id, revision, reviewer, decision, inputs_hash, level_version, request_key)
      values (lvl, sheet, 1, 'Probe', 'approved', hash, v_level - interval '1 second', gen_random_uuid());
    raise exception 'decision_old_level_written';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    insert into public.bank_sheet_decisions (level_id, sheet_id, revision, reviewer, decision, inputs_hash, level_version, request_key)
      values (lvl, sheet, 1, 'Probe', 'rejected', hash, v_level, key1);
    raise exception 'decision_same_request_written';
  exception when unique_violation then null;
  end;
  if (select count(*) from public.bank_reviews where item_key = sheet) <> 2 or (select count(*) from public.bank_sheet_decisions where sheet_id = sheet) <> 1 then
    raise exception 'refused_decision_left_rows';
  end if;
  checks := array_append(checks, 'page decision with its review and hash, on the level version checked, once per request key'::text);

  -- A direct edit of the level row (here its name, a page input) moves the level version forward, so a decision checked
  -- before it is refused. An update that changes nothing keeps the version; a direct edit cannot set it back; and
  -- bank_write_level still answers the version it wrote.
  execute 'reset role';
  update public.bank_levels set display_name = '97' where id = lvl;
  select updated_at into v_after from public.bank_levels where id = lvl;
  if v_after <= v_level then raise exception 'level_edit_kept_version'; end if;
  execute 'set local role service_role';
  begin
    insert into public.bank_sheet_decisions (level_id, sheet_id, revision, reviewer, decision, inputs_hash, level_version, request_key)
      values (lvl, sheet, 1, 'Probe', 'approved', hash, v_level, gen_random_uuid());
    raise exception 'decision_before_level_edit_written';
  exception when sqlstate 'PT409' then null;
  end;
  execute 'reset role';
  update public.bank_levels set display_name = display_name where id = lvl;
  if (select updated_at from public.bank_levels where id = lvl) <> v_after then raise exception 'no_change_moved_version'; end if;
  update public.bank_levels set updated_at = v_level where id = lvl;
  if (select updated_at from public.bank_levels where id = lvl) <= v_after then raise exception 'version_set_back'; end if;
  select to_jsonb(l) into v_row from public.bank_levels l where id = lvl;
  v_answer := public.bank_write_level(jsonb_build_object('level', v_row || '{"display_name": "96"}', 'expected', v_row->>'updated_at'));
  if (v_answer->>'version')::timestamptz is distinct from (select updated_at from public.bank_levels where id = lvl and display_name = '96') then
    raise exception 'write_level_version_changed';
  end if;
  execute 'set local role service_role';
  checks := array_append(checks, 'a direct level edit gives a new level version, and bank_write_level keeps its own'::text);

  -- Resolve once; a second resolve is 23505.
  insert into public.bank_sheet_comment_resolutions (comment_id, resolved_by) values (c1, 'Probe');
  begin
    insert into public.bank_sheet_comment_resolutions (comment_id, resolved_by) values (c1, 'Probe');
    raise exception 'second_resolve_written';
  exception when unique_violation then null;
  end;
  execute 'reset role';

  -- Insert only: as the table owner, who has every privilege, an update, delete (also of no row) or truncate of any of
  -- the three tables is refused by the trigger (55000).
  foreach code in array array['update public.bank_sheet_comments set body = ''x'' where id = ' || c1, 'delete from public.bank_sheet_comments where id = -1',
      'truncate public.bank_sheet_comments cascade',
      'delete from public.bank_sheet_comment_resolutions where comment_id = ' || c1, 'update public.bank_sheet_comment_resolutions set resolved_by = ''x'' where comment_id = -1',
      'truncate public.bank_sheet_comment_resolutions',
      'update public.bank_sheet_decisions set inputs_hash = repeat(''cd'', 32) where review_id = ' || d1, 'delete from public.bank_sheet_decisions where id = -1',
      'truncate public.bank_sheet_decisions'] loop
    refused := false;
    begin
      execute code;
    exception when sqlstate '55000' then refused := true;
    end;
    if not refused then raise exception 'changed: %', code; end if;
  end loop;
  checks := array_append(checks, 'resolve once, insert only'::text);

  -- KEY SHARE is compatible with content-only updates. Even SET sheet_id = sheet_id can conflict with it.
  -- Lock the level first for manual edits (see migrations/LOCK_ORDER.md).
  if pg_get_functiondef('public.bank_sheet_comment_current_revision()'::regprocedure) not like '%where s.sheet_id = new.sheet_id for key share;%' then
    raise exception 'comment_sheet_lock_not_key_share';
  end if;
  -- After an edit (revision 2), the old comment stays and a new one is taken on revision 2 only.
  update public.bank_sheets set revision = 2, content = '{"front": {"instruction": "x"}, "back": {}}' where sheet_id = sheet;
  execute 'set local role service_role';
  insert into public.bank_sheet_comments (level_id, sheet_id, revision, author, body) values (lvl, sheet, 2, 'Probe', 'On the edit') returning id into c2;
  if (select array_agg(revision order by id) from public.bank_sheet_comments where sheet_id = sheet) is distinct from array[1, 2] then raise exception 'comments_lost'; end if;
  execute 'reset role';
  update public.bank_sheets set status = 'retired', revision = 3 where sheet_id = sheet;
  execute 'set local role service_role';
  begin
    insert into public.bank_sheet_comments (level_id, sheet_id, revision, author, body) values (lvl, sheet, 3, 'Probe', 'Retired');
    raise exception 'retired_written';
  exception when sqlstate 'PT409' then null;
  end;
  execute 'reset role';
  checks := array_append(checks, 'comments stay across revisions, none on a retired sheet'::text);
  perform set_config('probe.checks', array_to_string(checks, ', '), true);
end $$;
select 'passed' as status, current_setting('probe.checks') as checks;
rollback;

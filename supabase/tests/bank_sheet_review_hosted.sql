-- Hosted assertions for UNI-268 (migration 20261205200000_bank_sheet_review). Every synthetic row rolls back: run it
-- as postgres through the Management API query endpoint, after the migration. It answers one row of named checks, or
-- an error that names the broken rule. Synthetic level id: synth-test-probe268 (invented data, no source).
begin;
set local statement_timeout = '15s';
do $$
declare
  lvl constant text := 'synth-test-probe268';
  sheet constant text := 'probe268-t1-s1';
  checks text[] := '{}';
  c1 bigint;
  c2 bigint;
  refused boolean;
  code text;
begin
  -- Browser roles have nothing; the service role reads and inserts only.
  if has_table_privilege('anon', 'public.bank_sheet_comments', 'select') or has_table_privilege('authenticated', 'public.bank_sheet_comments', 'insert')
     or has_table_privilege('authenticated', 'public.bank_sheet_comment_resolutions', 'select') then raise exception 'browser_grant'; end if;
  if not has_table_privilege('service_role', 'public.bank_sheet_comments', 'insert') or has_table_privilege('service_role', 'public.bank_sheet_comments', 'update')
     or has_table_privilege('service_role', 'public.bank_sheet_comment_resolutions', 'delete') then raise exception 'service_grant'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.bank_sheet_comments'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.bank_sheet_comment_resolutions'::regclass) then raise exception 'rls_off'; end if;
  if exists (select 1 from pg_policies where tablename in ('bank_sheet_comments', 'bank_sheet_comment_resolutions')) then raise exception 'policy_present'; end if;
  if not exists (select 1 from storage.buckets where id = 'bank-sheet-renders' and not public) then raise exception 'bucket_missing'; end if;
  checks := array_append(checks, 'grants, rls and private bucket'::text);

  insert into public.bank_levels (id, display_name, position, config) values (lvl, '98', 98, '{}');
  insert into public.bank_topics (level_id, id, code, position, title) values (lvl, 'topic-1', '98-1', 0, 'Invented topic');
  insert into public.bank_sheets (sheet_id, level_id, topic_id, position, first_page, kind, content)
    values (sheet, lvl, 'topic-1', 0, 1, 'practice', '{"front": {}, "back": {}}');

  execute 'set local role service_role';
  -- A comment on the current revision is written; one on another revision or another level is refused (PT409).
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
  checks := array_append(checks, 'comment only on the current revision of its level'::text);

  -- A changes_requested review is taken, and the freeze still counts only an approval.
  insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision) values (lvl, 'sheet', sheet, 1, 'Probe', 'changes_requested');
  if not exists (select 1 from public.bank_reviews where item_key = sheet and decision = 'changes_requested') then raise exception 'decision_missing'; end if;
  checks := array_append(checks, 'changes_requested review'::text);

  -- Resolve once; a second resolve is 23505. Updates and deletes of either table are refused (55000), also of no row.
  insert into public.bank_sheet_comment_resolutions (comment_id, resolved_by) values (c1, 'Probe');
  begin
    insert into public.bank_sheet_comment_resolutions (comment_id, resolved_by) values (c1, 'Probe');
    raise exception 'second_resolve_written';
  exception when unique_violation then null;
  end;
  foreach code in array array['update public.bank_sheet_comments set body = ''x'' where id = ' || c1, 'delete from public.bank_sheet_comments where id = -1',
      'delete from public.bank_sheet_comment_resolutions where comment_id = ' || c1, 'update public.bank_sheet_comment_resolutions set resolved_by = ''x'' where comment_id = -1'] loop
    refused := false;
    begin
      execute code;
    exception when sqlstate '55000' then refused := true;
    end;
    if not refused then raise exception 'changed: %', code; end if;
  end loop;
  checks := array_append(checks, 'resolve once, insert only'::text);
  execute 'reset role';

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

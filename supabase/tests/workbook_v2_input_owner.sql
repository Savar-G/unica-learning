-- Local rollback probe. Insert only synthetic Storage metadata into a disposable database.
begin;
set local statement_timeout = '15s';
set local lock_timeout = '2s';

do $$
declare
  p uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  w uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  root text := p || '/' || w;
  old_path text := root || '/' || repeat('a', 64) || '.json';
  new_path text := root || '/' || repeat('b', 64) || '.json';
  lost_path text := p || '/' || other || '/' || repeat('c', 64) || '.json';
  allocation jsonb;
  candidate jsonb;
  first jsonb;
  replaced jsonb;
  retry jsonb;
  deletion_folders jsonb;
begin
  if has_function_privilege('anon', 'public.fence_v2_workbook_input()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.fence_v2_workbook_input()', 'EXECUTE')
    or has_function_privilege('service_role', 'public.fence_v2_workbook_input()', 'EXECUTE') then
    raise exception 'the Storage fence is exposed';
  end if;
  insert into auth.users(id,email) values(p,p||'@example.invalid');
  insert into public.parents(id,name,email,postal) values(p,'Input ownership probe',p||'@example.invalid','V6D 1D1');
  insert into public.test_accounts(parent_id,marked_by) values(p,p);
  insert into public.children(id,parent_id,first_name,grade,province) values(c,p,'Probe',3,'BC');

  begin
    insert into storage.objects(bucket_id,name) values('workbook-pages',lost_path);
    raise exception 'a losing path accepted a file';
  exception when sqlstate '55000' then
    if sqlerrm <> 'v2_input_path_not_reserved' then raise; end if;
  end;

  allocation := jsonb_build_object('format',1,'snapshotHash',repeat('d',64),'pagesPerDay',2,
    'qrTokens',jsonb_build_array('probe-token-front','probe-token-back'),'days',jsonb_build_array(1),
    'book',jsonb_build_object('bookId',w,'childId',c,'sheets',jsonb_build_array(jsonb_build_object('sheetId','owned-attempt','attempt',1))));
  candidate := jsonb_build_object('childId',c,'workbookId',w,'requestKey','probe-owned-input',
    'inputHash',repeat('a',64),'inputPath',old_path,'allocation',allocation,'allocatedAt','2026-12-02T10:00:00.000Z');
  first := public.allocate_v2_workbook(candidate);
  if first->>'status' is distinct from 'allocated' then raise exception 'legacy reservation %',first; end if;
  if not exists (select 1 from public.child_delete_roots(p,c) r where r.bucket='workbook-pages' and r.prefix=root) then
    raise exception 'the reservation does not own its deletion root before upload';
  end if;
  insert into storage.objects(bucket_id,name) values('workbook-pages',old_path);
  retry := public.allocate_v2_workbook(candidate);
  if retry->>'status' is distinct from 'existing' or retry->>'inputPath' is distinct from old_path then raise exception 'legacy retry %',retry; end if;

  candidate := candidate || jsonb_build_object('inputHash',repeat('b',64),'inputPath',new_path,'allocation',
    allocation || jsonb_build_object('historyVersion',public.workbook_v2_history_version(c,p),'inputDigest',repeat('b',64)));
  replaced := public.allocate_v2_workbook(candidate);
  if replaced->>'status' is distinct from 'allocated' or replaced->>'workbookNumber' is distinct from first->>'workbookNumber' then
    raise exception 'replacement did not retain the reservation %',replaced;
  end if;
  retry := public.allocate_v2_workbook(candidate);
  if retry->>'status' is distinct from 'existing' or retry->>'inputPath' is distinct from new_path then raise exception 'compact retry %',retry; end if;
  begin
    update storage.objects set name=old_path where bucket_id='workbook-pages' and name=old_path;
    raise exception 'a superseded input path accepted a write';
  exception when sqlstate '55000' then
    if sqlerrm <> 'v2_input_path_not_reserved' then raise; end if;
  end;
  insert into storage.objects(bucket_id,name) values('workbook-pages',new_path);

  insert into public.child_deletions(child_id,parent_id) values(c,p) returning folders into deletion_folders;
  if deletion_folders is distinct from jsonb_build_array(jsonb_build_object('bucket','workbook-pages','prefix',root))
    or (select count(*) from storage.objects where bucket_id='workbook-pages' and starts_with(name,root || '/')) <> 2 then
    raise exception 'child deletion did not capture the current and superseded files in one root %',deletion_folders;
  end if;
  begin
    update storage.objects set name=new_path where bucket_id='workbook-pages' and name=new_path;
    raise exception 'a deleting child accepted a retry upload';
  exception when sqlstate '55000' then
    if sqlerrm <> 'child_unavailable' then raise; end if;
  end;
  raise notice 'owner before upload, legacy and compact retries, superseded path denial, and deletion root passed';
end $$;
rollback;

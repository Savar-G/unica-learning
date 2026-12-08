-- Rollback-only probe. Use synthetic accounts, workbook rows and Storage metadata.
begin isolation level read committed;
set local statement_timeout = '20s';
set local lock_timeout = '3s';

create function pg_temp.reservation(p uuid, c uuid, w uuid, k text, sheet text, version text default null)
returns jsonb language sql as $$
  select jsonb_build_object('childId',c,'workbookId',w,'requestKey',k,'inputHash',h,
    'inputPath',p || '/' || w || '/' || h || '.json','allocatedAt','2026-10-01T10:00:00.000Z','allocation',
    jsonb_build_object('format',1,'snapshotHash',repeat('a',64),'pagesPerDay',2,
      'qrTokens',jsonb_build_array(left(md5(w||'/front'),24),left(md5(w||'/back'),24)),'days',jsonb_build_array(1),
      'book',jsonb_build_object('bookId',w,'childId',c,'sheets',jsonb_build_array(jsonb_build_object('sheetId',sheet,'attempt',1))))
    || case when version is null then '{}'::jsonb else jsonb_build_object('historyVersion',version,'inputDigest',h) end)
  from (select encode(sha256(convert_to(w::text || coalesce(version,''),'UTF8')),'hex') h) hash
$$;

create function pg_temp.publish_identity(a jsonb) returns jsonb language sql as $$
  select public.publish_v2_workbook(jsonb_build_object('workbook',jsonb_build_object(
    'id',a->>'workbookId','childId',a->>'childId','number',a->'workbookNumber','inputHash',a->>'inputHash','inputPath',a->>'inputPath')))
$$;

do $$
declare
  p uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  sibling uuid := gen_random_uuid();
  wa uuid := gen_random_uuid();
  wb uuid := gen_random_uuid();
  wc uuid := gen_random_uuid();
  ws uuid := gen_random_uuid();
  wi uuid := gen_random_uuid();
  a jsonb;
  b jsonb;
  next_a jsonb;
  next_b jsonb;
  issued jsonb;
  got jsonb;
  row_a public.workbook_v2_allocations;
  row_b public.workbook_v2_allocations;
  row_issued public.workbook_v2_allocations;
  folder text := p || '/' || wb;
  deletion_folders jsonb;
  allocation_tuple tid;
  child_tuple tid;
  v text;
  path text;
  overlap text := 'a sheet attempt was already issued or reserved';
  retired text := 'the workbook reservation was retired';
begin
  insert into auth.users(id,email) values(p,p||'@example.invalid');
  insert into public.parents(id,name,email,postal) values(p,'Retirement probe',p||'@example.invalid','V6D 1D1');
  insert into public.test_accounts(parent_id,marked_by) values(p,p);
  insert into public.children(id,parent_id,first_name,grade,province) values(c,p,'Probe',3,'BC'),(sibling,p,'Sibling',3,'BC');
  v := public.workbook_v2_history_version(c,p);
  a := public.allocate_v2_workbook(pg_temp.reservation(p,c,wa,'retire-a-'||wa,'shared-sheet'));
  if a->>'status' is distinct from 'allocated' then raise exception 'expected the first reservation: %',a; end if;
  got := public.allocate_v2_workbook(pg_temp.reservation(p,c,wc,'retire-c-'||wc,'shared-sheet',v));
  if got->>'reason' is distinct from overlap then raise exception 'an old unpublished reservation did not exclude its attempt: %',got; end if;

  -- Seed the overlap that an older allocator could create before the pending-attempt check.
  b := pg_temp.reservation(p,c,wb,'retire-b-'||wb,'shared-sheet',v);
  insert into public.workbook_v2_allocations(parent_id,child_id,workbook_id,workbook_number,request_key,input_hash,input_path,allocated_at,allocation)
  values(p,c,wb,(a->>'workbookNumber')::integer+1,b->>'requestKey',b->>'inputHash',b->>'inputPath',(b->>'allocatedAt')::timestamptz,b->'allocation')
  returning * into row_b;
  select * into strict row_a from public.workbook_v2_allocations where workbook_id=wa;
  select ctid into strict allocation_tuple from public.workbook_v2_allocations where id=row_b.id;
  select ctid into strict child_tuple from public.children where id=c;
  insert into storage.objects(bucket_id,name) values('workbook-pages',b->>'inputPath'),('workbook-pages',folder||'/old.pdf');

  issued := public.allocate_v2_workbook(pg_temp.reservation(p,c,wi,'retire-issued-'||wi,'issued-sheet'));
  if issued->>'status' is distinct from 'allocated' then raise exception 'expected a disjoint reservation: %',issued; end if;
  select * into strict row_issued from public.workbook_v2_allocations where workbook_id=wi;
  -- Advance the history version and test the completed-key checks with a synthetic issued row.
  insert into public.workbooks(id,parent_id,child_id,number,levels,generator,bank_snapshot_id,bank_snapshot_hash,
    engine_version,renderer_version,font_hashes,input_hash,input_path,pages_per_day,printed_revision)
  values(wi,p,c,row_issued.workbook_number,'{3}','v2','probe',repeat('a',64),'probe','probe','{}',
    row_issued.input_hash,row_issued.input_path,2,repeat('c',28));
  insert into public.workbook_sheets(workbook_id,parent_id,child_id,sheet_id,attempt,day,front_page_number,back_page_number,snapshot_id,starts_day)
  values(wi,p,c,'issued-sheet',1,1,1,2,'probe',true);
  v := public.workbook_v2_history_version(c,p);
  next_a := pg_temp.reservation(p,c,wa,a->>'requestKey','shared-sheet',v);
  next_b := pg_temp.reservation(p,c,wb,b->>'requestKey','shared-sheet',v);
  if (public.allocate_v2_workbook(next_a)->>'reason') is distinct from overlap
    or (public.allocate_v2_workbook(next_b)->>'reason') is distinct from overlap then
    raise exception 'each of the old overlapping reservations must block replacement of the other';
  end if;
  raise notice 'old unpublished rows exclude new keys and both stale replacements';

  if has_schema_privilege('anon','workbook_ops','USAGE')
    or has_schema_privilege('authenticated','workbook_ops','USAGE')
    or has_schema_privilege('service_role','workbook_ops','USAGE')
    or has_function_privilege('service_role','workbook_ops.retire_v2_workbook_allocation(uuid,text)','EXECUTE')
    or has_table_privilege('service_role','workbook_ops.v2_allocation_state','INSERT')
    or has_table_privilege('service_role','workbook_ops.v2_allocation_state','UPDATE') then
    raise exception 'retirement is exposed to an application role';
  end if;
  if not has_function_privilege('service_role','public.allocate_v2_workbook(jsonb)','EXECUTE')
    or not has_function_privilege('service_role','public.publish_v2_workbook(jsonb)','EXECUTE')
    or has_function_privilege('anon','public.allocate_v2_workbook(jsonb)','EXECUTE')
    or has_function_privilege('authenticated','public.publish_v2_workbook(jsonb)','EXECUTE') then
    raise exception 'the publish or allocate grants changed';
  end if;
  if (workbook_ops.retire_v2_workbook_allocation(row_b.id,repeat('0',64))->>'reason') is distinct from 'the workbook reservation changed'
    or (workbook_ops.retire_v2_workbook_allocation(row_issued.id,row_issued.input_hash)->>'reason') is distinct from 'the workbook was already issued'
    or (pg_temp.publish_identity(issued)->>'status') is distinct from 'existing' then
    raise exception 'retirement did not check identity and completed replay';
  end if;

  if (workbook_ops.retire_v2_workbook_allocation(row_b.id,row_b.input_hash)->>'status') is distinct from 'retired'
    or (workbook_ops.retire_v2_workbook_allocation(row_b.id,row_b.input_hash)->>'status') is distinct from 'existing'
    or (public.allocate_v2_workbook(next_b)->>'reason') is distinct from retired
    or (public.allocate_v2_workbook(b || jsonb_build_object('requestKey','old-hash-'||wb))->>'reason') is distinct from retired
    or (pg_temp.publish_identity(b || jsonb_build_object('workbookNumber',row_b.workbook_number))->>'reason') is distinct from retired then
    raise exception 'a retired reservation was reusable';
  end if;
  if (select ctid from public.children where id=c) is distinct from child_tuple
    or (select ctid from public.workbook_v2_allocations where id=row_b.id) is distinct from allocation_tuple
    or not exists (select 1 from workbook_ops.v2_allocation_state s where s.allocation_id=row_b.id and s.retired_at is not null) then
    raise exception 'retirement changed a child or the immutable reservation';
  end if;
  got := public.allocate_v2_workbook(next_a);
  if got->>'status' is distinct from 'allocated' or got->'workbookNumber' is distinct from a->'workbookNumber'
    or (workbook_ops.retire_v2_workbook_allocation(row_a.id,row_a.input_hash)->>'reason') is distinct from 'the workbook reservation changed'
    or (public.allocate_v2_workbook(pg_temp.reservation(p,c,wc,'retire-c-'||wc,'shared-sheet'))->>'reason') is distinct from overlap
    or (public.allocate_v2_workbook(pg_temp.reservation(p,c,wc,'retire-c-'||wc,'issued-sheet'))->>'reason') is distinct from overlap
    or (public.allocate_v2_workbook(pg_temp.reservation(p,sibling,ws,'retire-s-'||ws,'shared-sheet'))->>'status') is distinct from 'allocated' then
    raise exception 'release did not isolate the retired attempt and revision: %',got;
  end if;

  foreach path in array array[b->>'inputPath',folder||'/late.png',folder||'/late.pdf'] loop
    begin
      insert into storage.objects(bucket_id,name) values('workbook-pages',path);
      raise exception 'a retired folder accepted a write';
    exception when sqlstate '55000' then
      if sqlerrm <> 'v2_reservation_retired' then raise; end if;
    end;
  end loop;
  begin
    update storage.objects set name=p||'/'||gen_random_uuid()||'/moved.pdf'
      where bucket_id='workbook-pages' and name=folder||'/old.pdf';
    raise exception 'an update moved a retired file';
  exception when sqlstate '55000' then
    if sqlerrm <> 'v2_reservation_retired' then raise; end if;
  end;
  if (select count(*) from storage.objects where bucket_id='workbook-pages' and starts_with(name,folder||'/')) <> 2
    or not exists (select 1 from public.child_delete_roots(p,c) r where r.bucket='workbook-pages' and r.prefix=folder) then
    raise exception 'retirement lost files or their deletion root';
  end if;
  insert into public.child_deletions(child_id,parent_id) values(c,p) returning folders into deletion_folders;
  if not (deletion_folders @> jsonb_build_array(jsonb_build_object('bucket','workbook-pages','prefix',folder))) then
    raise exception 'child deletion did not record the retired folder';
  end if;
  delete from public.children where id=c;
  if not exists (select 1 from workbook_ops.v2_allocation_state
      where workbook_id=wb and parent_id=p and allocation_id is null and retired_at is not null)
    or exists (select 1 from workbook_ops.v2_allocation_state where workbook_id in (wa,wi)) then
    raise exception 'child deletion did not keep only the retired folder key';
  end if;
  delete from public.parents where id=p;
  if exists (select 1 from workbook_ops.v2_allocation_state where parent_id=p) then
    raise exception 'family deletion did not remove the folder keys';
  end if;
  raise notice 'one exact retirement released the stale overlap, preserved both other scopes and left existing files owned';
end $$;

rollback;

-- Rollback probe for stale pace reservations. Use only synthetic accounts and Storage metadata.
begin;
set local statement_timeout = '15s';
set local lock_timeout = '2s';

do $$
declare
  p uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  w uuid;
  issued uuid;
  profile text;
  folder text;
  old_hash text;
  new_hash text;
  saved_pace_hash text := repeat('a', 64);
  offered_hash jsonb;
  original jsonb;
  replacement jsonb;
  allocated jsonb;
  before_row jsonb;
  got jsonb;
begin
  if has_function_privilege('anon', 'public.allocate_v2_workbook(jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.allocate_v2_workbook(jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.allocate_v2_workbook(jsonb)', 'EXECUTE') then
    raise exception 'the workbook allocator grants changed';
  end if;

  insert into auth.users(id,email) values(p,p||'@example.invalid');
  insert into public.parents(id,name,email,postal) values(p,'Pace identity probe',p||'@example.invalid','V6D 1D1');
  insert into public.test_accounts(parent_id,marked_by) values(p,p);
  insert into public.children(id,parent_id,first_name,grade,province) values(c,p,'Probe',3,'BC');

  foreach profile in array array['paced-older-writer','paced-current-writer','compact-preplanned','legacy-preplanned'] loop
    w := gen_random_uuid();
    issued := gen_random_uuid();
    folder := p || '/' || w || '/';
    old_hash := encode(sha256(convert_to(w || '/old', 'UTF8')), 'hex');
    new_hash := encode(sha256(convert_to(w || '/new', 'UTF8')), 'hex');
    original := jsonb_build_object('format',1,'snapshotHash',repeat('d',64),'pagesPerDay',2,
      'qrTokens',jsonb_build_array('probe-front','probe-back'),'days',jsonb_build_array(1),'reasons',jsonb_build_array('new'),
      'book',jsonb_build_object('bookId',w,'childId',c,'sheets',jsonb_build_array(jsonb_build_object('sheetId',profile,'attempt',1))));
    if profile <> 'legacy-preplanned' then
      original := original || jsonb_build_object('historyVersion',public.workbook_v2_history_version(c,p),'inputDigest',old_hash);
    end if;
    if starts_with(profile,'paced-') then
      original := original || jsonb_build_object('paceRequestHash',saved_pace_hash);
    end if;
    original := jsonb_build_object('childId',c,'workbookId',w,'requestKey','pace-probe-'||w,'inputHash',old_hash,
      'inputPath',folder||old_hash||'.json','allocatedAt','2026-12-02T10:00:00.000Z','allocation',original);
    allocated := public.allocate_v2_workbook(original);
    if allocated->>'status' is distinct from 'allocated' then raise exception 'initial %: %',profile,allocated; end if;
    select to_jsonb(a) into strict before_row from public.workbook_v2_allocations a where a.workbook_id = w;

    -- Advance issued history with another synthetic book. The public job tests also exercise publication.
    insert into public.workbooks(id,parent_id,child_id,number,levels,generator,bank_snapshot_id,bank_snapshot_hash,
      engine_version,renderer_version,font_hashes,input_hash,input_path,pages_per_day,printed_revision)
    values (issued,p,c,(allocated->>'workbookNumber')::int+1,'{3}','v2','probe',repeat('d',64),
      'probe','probe','{}',encode(sha256(convert_to(issued::text,'UTF8')), 'hex'),p||'/'||issued||'/probe.json',2,repeat('d',28));

    replacement := original || jsonb_build_object('inputHash',new_hash,'inputPath',folder||new_hash||'.json','allocation',
      ((original->'allocation') - 'paceRequestHash') ||
        jsonb_build_object('historyVersion',public.workbook_v2_history_version(c,p),'inputDigest',new_hash));
    foreach offered_hash in array array[to_jsonb(repeat('b',64)), 'null'::jsonb] loop
      got := public.allocate_v2_workbook(jsonb_set(replacement, '{allocation,paceRequestHash}', offered_hash));
      if got is distinct from '{"status":"refused","reason":"the request key was used for another book"}'::jsonb
        or (select to_jsonb(a) from public.workbook_v2_allocations a where a.workbook_id = w) is distinct from before_row then
        raise exception 'conflicting hash changed the % reservation: %', profile, got;
      end if;
    end loop;

    if profile = 'paced-current-writer' then
      replacement := jsonb_set(replacement, '{allocation,paceRequestHash}', to_jsonb(saved_pace_hash));
    end if;
    got := public.allocate_v2_workbook(replacement);
    if got->>'status' is distinct from 'allocated'
      or ((got->'allocation') - 'paceRequestHash') is distinct from ((replacement->'allocation') - 'paceRequestHash')
      or got#>'{allocation,paceRequestHash}' is distinct from allocated#>'{allocation,paceRequestHash}'
      or got->>'workbookId' is distinct from w::text
      or got->'workbookNumber' is distinct from allocated->'workbookNumber'
      or got->>'inputPath' is distinct from replacement->>'inputPath' then
      raise exception 'the % replacement changed the reservation: %', profile, got;
    end if;

    if public.allocate_v2_workbook(replacement) is distinct from jsonb_set(got,'{status}','"existing"') then
      raise exception 'the % retry lost its reservation', profile;
    end if;
    insert into storage.objects(bucket_id,name) values('workbook-pages',replacement->>'inputPath');
    begin
      insert into storage.objects(bucket_id,name) values('workbook-pages',original->>'inputPath');
      raise exception 'the superseded input path accepted a file';
    exception when sqlstate '55000' then
      if sqlerrm <> 'v2_input_path_not_reserved' then raise; end if;
    end;
    raise notice '% kept pace identity, schedule and input ownership', profile;
  end loop;
end $$;


-- Both volumes of a split book are reserved together, or neither is.
create function pg_temp.pair_volume(p uuid, c uuid, k text, sheet text) returns jsonb language sql as $$
  select jsonb_build_object('childId',c,'workbookId',w,'requestKey',k,'inputHash',h,
    'inputPath',p || '/' || w || '/' || h || '.json','allocatedAt','2026-12-03T10:00:00.000Z','allocation',
    jsonb_build_object('format',1,'snapshotHash',repeat('a',64),'pagesPerDay',2,'paceRequestHash',repeat('e',64),
      'historyVersion',public.workbook_v2_history_version(c,p),'inputDigest',h,
      'qrTokens',jsonb_build_array(left(md5(w||'/front'),24),left(md5(w||'/back'),24)),'days',jsonb_build_array(1),
      'book',jsonb_build_object('bookId',w,'childId',c,'sheets',jsonb_build_array(jsonb_build_object('sheetId',sheet,'attempt',1)))))
  from (select gen_random_uuid() w) id cross join lateral (select encode(sha256(convert_to(id.w::text,'UTF8')),'hex') h) hash
$$;

do $$
declare
  p uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  real_p uuid := gen_random_uuid();
  real_c uuid := gen_random_uuid();
  v_first jsonb;
  v_second jsonb;
  got jsonb;
  held jsonb;
  rows_before int;
  test record;
begin
  if has_function_privilege('anon', 'public.allocate_v2_workbook_pair(jsonb,jsonb)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.allocate_v2_workbook_pair(jsonb,jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.allocate_v2_workbook_pair(jsonb,jsonb)', 'EXECUTE') then
    raise exception 'the pair allocator grants changed';
  end if;

  insert into auth.users(id,email) values(p,p||'@example.invalid'),(real_p,real_p||'@example.invalid');
  insert into public.parents(id,name,email,postal) values(p,'Pair probe',p||'@example.invalid','V6D 1D1'),
    (real_p,'Pair probe real',real_p||'@example.invalid','V6D 1D1');
  insert into public.test_accounts(parent_id,marked_by) values(p,p);
  insert into public.children(id,parent_id,first_name,grade,province) values(c,p,'Probe',3,'BC'),(real_c,real_p,'Probe',3,'BC');

  -- One held book and one retired reservation that the refused pairs below collide with.
  held := public.allocate_v2_workbook(pg_temp.pair_volume(p,c,'pair-probe-held','pair-held-sheet'));
  got := public.allocate_v2_workbook(pg_temp.pair_volume(p,c,'pair-probe-retired','pair-retired-sheet'));
  if held->>'status' <> 'allocated' or got->>'status' <> 'allocated' then raise exception 'setup: % %', held, got; end if;
  if workbook_ops.retire_v2_workbook_allocation(
      (select id from public.workbook_v2_allocations where request_key = 'pair-probe-retired'), got->>'inputHash')->>'status' <> 'retired' then
    raise exception 'setup: the reservation was not retired';
  end if;

  for test in select * from (values
    ('second key bound to another book', 'pair-probe-held', 'pair-sheet-a', 'pair-sheet-b', c, 'the second request key was used for another book'),
    ('second slice already reserved', 'pair-probe-second-1', 'pair-sheet-a', 'pair-held-sheet', c, 'a sheet attempt was already issued or reserved'),
    ('volumes overlap each other', 'pair-probe-second-2', 'pair-sheet-a', 'pair-sheet-a', c, 'a sheet attempt was already issued or reserved'),
    ('second key retired', 'pair-probe-retired', 'pair-sheet-a', 'pair-sheet-b', c, 'the workbook reservation was retired'),
    ('family is not a test family', 'pair-probe-second-3', 'pair-sheet-a', 'pair-sheet-b', real_c, 'v2 books are only for test families')
  ) as t(name, second_key, first_sheet, second_sheet, child, reason) loop
    select count(*) into rows_before from public.workbook_v2_allocations where child_id in (c, real_c);
    v_first := pg_temp.pair_volume(case when test.child = c then p else real_p end, test.child, 'pair-probe-first', test.first_sheet);
    v_second := pg_temp.pair_volume(case when test.child = c then p else real_p end, test.child, test.second_key, test.second_sheet);
    got := public.allocate_v2_workbook_pair(v_first, v_second);
    if got is distinct from jsonb_build_object('status','refused','reason',test.reason)
      or (select count(*) from public.workbook_v2_allocations where child_id in (c, real_c)) <> rows_before
      or exists (select 1 from public.workbook_v2_allocations where request_key = 'pair-probe-first') then
      raise exception 'pair probe "%" reserved a volume or gave %', test.name, got;
    end if;
  end loop;

  -- A stale second plan refuses the pair and leaves the first unreserved.
  v_first := pg_temp.pair_volume(p,c,'pair-probe-first','pair-sheet-a');
  v_second := jsonb_set(pg_temp.pair_volume(p,c,'pair-probe-second','pair-sheet-b'), '{allocation,historyVersion}', to_jsonb(repeat('f',64)));
  got := public.allocate_v2_workbook_pair(v_first, v_second);
  if got is distinct from '{"status":"refused","reason":"the issued workbook history changed"}'::jsonb
    or exists (select 1 from public.workbook_v2_allocations where request_key = 'pair-probe-first') then
    raise exception 'a stale second volume gave %', got;
  end if;
  if public.allocate_v2_workbook_pair(v_first, v_first)->>'status' <> 'refused'
    or public.allocate_v2_workbook_pair(v_first, pg_temp.pair_volume(real_p,real_c,'pair-probe-second','pair-sheet-b'))->>'status' <> 'refused' then
    raise exception 'the pair accepted one key twice or two children';
  end if;

  v_second := pg_temp.pair_volume(p,c,'pair-probe-second','pair-sheet-b');
  got := public.allocate_v2_workbook_pair(v_first, v_second);
  if got->>'status' <> 'allocated' or got#>>'{first,status}' <> 'allocated' or got#>>'{second,status}' <> 'allocated'
    or (got#>>'{second,workbookNumber}')::int <> (got#>>'{first,workbookNumber}')::int + 1
    or got#>>'{first,workbookId}' <> v_first->>'workbookId' or got#>>'{second,workbookId}' <> v_second->>'workbookId'
    or got#>'{second,allocation,paceRequestHash}' is distinct from v_second#>'{allocation,paceRequestHash}' then
    raise exception 'the pair was not reserved in order: %', got;
  end if;
  -- A retry of the same first key gives back its reservation alone and writes nothing.
  select count(*) into rows_before from public.workbook_v2_allocations where child_id = c;
  held := public.allocate_v2_workbook_pair(pg_temp.pair_volume(p,c,'pair-probe-first','pair-sheet-a'), pg_temp.pair_volume(p,c,'pair-probe-other','pair-sheet-c'));
  if held is distinct from jsonb_build_object('status','existing','first',jsonb_set(got->'first','{status}','"existing"'))
    or (select count(*) from public.workbook_v2_allocations where child_id = c) <> rows_before then
    raise exception 'a pair retry changed the reservations: %', held;
  end if;
  -- Another request cannot take the reserved second key or its slice.
  if public.allocate_v2_workbook(pg_temp.pair_volume(p,c,'pair-probe-thief','pair-sheet-b'))
      is distinct from '{"status":"refused","reason":"a sheet attempt was already issued or reserved"}'::jsonb
    or public.allocate_v2_workbook(pg_temp.pair_volume(p,c,'pair-probe-second','pair-sheet-d'))->>'workbookId' <> v_second->>'workbookId' then
    raise exception 'another request reached the reserved second volume';
  end if;
  raise notice 'the pair allocator reserved both volumes or neither';
end $$;

rollback;

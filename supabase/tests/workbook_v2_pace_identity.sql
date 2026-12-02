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

rollback;

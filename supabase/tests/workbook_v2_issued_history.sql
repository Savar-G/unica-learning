-- Rollback probe for the allocation and publish functions. Use synthetic families only.
begin;
set local statement_timeout = '30s';
set local lock_timeout = '2s';

create function pg_temp.candidate(p uuid, c uuid, w uuid, requested text, count_items int, version text)
returns jsonb language sql as $$
  select jsonb_build_object(
    'childId', c, 'workbookId', w, 'requestKey', requested,
    'inputHash', h, 'inputPath', p || '/' || w || '/' || h || '.json', 'allocatedAt', '2026-12-02T09:00:00.000Z',
    'allocation', jsonb_build_object(
      'format', 1, 'snapshotId', 'probe', 'snapshotHash', repeat('a',64), 'pagesPerDay', 2,
      'maxItems', 2000, 'itemCount', count_items, 'levels', jsonb_build_array(3),
      'historyVersion', version, 'inputDigest', h, 'book', jsonb_build_object('bookId',w,'childId',c),
      'days', (select jsonb_agg(1) from generate_series(1,n/2)),
      'qrTokens', (select jsonb_agg(left(md5(w::text || i),24) order by i) from generate_series(1,n) i)
    )
  )
  from (select encode(sha256(convert_to(w::text || version,'UTF8')),'hex') h, case when count_items = 1306 then 108 else 2 end n) ids
$$;

create function pg_temp.payload(a jsonb, count_items int)
returns jsonb language sql as $$
  with pages as (
    select i as n, (i+1)/2 as sheet, folder, a->'allocation'->'qrTokens'->>(i-1) token
    from generate_series(1,jsonb_array_length(a->'allocation'->'qrTokens')) i,
      lateral (select a->>'parentId' || '/' || (a->>'workbookId') || '/' folder) d
  ), items as (
    select p.n, p.sheet, i, 'probe-' || n || '-' || i as id
    from pages p
    cross join lateral generate_series(1, case when count_items = 1306 then (case when p.n <= 10 then 13 else 12 end)
      when p.n = 1 then count_items else 0 end) i
  )
  select jsonb_build_object(
    'schemaVersion', 1,
    'workbook', jsonb_build_object('id',a->>'workbookId','childId',a->>'childId','number',a->'workbookNumber',
      'levels',jsonb_build_array(3),'pdfPath',(select folder from pages limit 1)||'probe.pdf','pdfSha256',repeat('a',64),
      'printManifest','{}'::jsonb,'printedRevision',left(a->>'inputHash',28),'bankSnapshotId','probe',
      'bankSnapshotHash',repeat('a',64),'engineVersion','probe','rendererVersion','probe','fontHashes','{}'::jsonb,
      'inputHash',a->>'inputHash','inputPath',a->>'inputPath','pagesPerDay',2),
    'pages', (select jsonb_agg(jsonb_build_object('number',n,'type','practice','dayLabel','Day 1','qrToken',token,
      'image',jsonb_build_object('path',folder||n||'.png','width',100,'height',100),'printContract','{}'::jsonb) order by n) from pages),
    'questions', (select jsonb_agg(jsonb_build_object('pageNumber',n,'number',i,'package',jsonb_build_object('id',id),
      'box',jsonb_build_object('x',1,'y',1,'width',2,'height',2),'regions','[]'::jsonb)) from items),
    'itemAnswers', (select jsonb_agg(jsonb_build_object('pageNumber',n,'questionNumber',i,'itemId',id,
      'snapshotId','probe','sheetId','probe-' || (a->>'workbookNumber') || '-' || sheet,'rowId','probe','attempt',1,
      'engineVersion','probe','shape','fact.add','shapeVersion',1,'params','{"a":1,"b":1}'::jsonb,'prompt','1 + 1',
      'answerKind','whole-number','answerValue','2','acceptedForms','[]'::jsonb,'parts','[{"value":"2"}]'::jsonb,
      'workedSteps','[{"text":"2"}]'::jsonb,'difficulty',1,'itemHash',repeat('b',64))) from items),
    'sheets', (select jsonb_agg(jsonb_build_object('sheetId','probe-' || (a->>'workbookNumber') || '-' || sheet,'attempt',1,'day',1,
      'frontPageNumber',n,'backPageNumber',n+1,'snapshotId','probe','startsDay',n=1,'reason','new')) from pages where n%2=1),
    'timeLogs', jsonb_build_array(jsonb_build_object('day',1,'firstSheetId','probe-' || (a->>'workbookNumber') || '-1','pageNumber',1))
  )
$$;

do $$
declare
  p uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  sibling uuid := gen_random_uuid();
  real_parent uuid := gen_random_uuid();
  real_child uuid := gen_random_uuid();
  low uuid := gen_random_uuid();
  high uuid := gen_random_uuid();
  third uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  v_empty text;
  v_high text;
  a jsonb;
  b jsonb;
  pending jsonb;
  fresh jsonb;
  got jsonb;
  sizes integer[];
  n integer;
  old_request jsonb;
  old_allocation jsonb;
begin
  if has_function_privilege('authenticated','public.publish_v2_workbook(jsonb)','EXECUTE')
    or has_function_privilege('anon','public.allocate_v2_workbook(jsonb)','EXECUTE')
    or not has_function_privilege('service_role','public.allocate_v2_workbook(jsonb)','EXECUTE')
    or not has_function_privilege('service_role','public.publish_v2_workbook(jsonb)','EXECUTE') then
    raise exception 'the publish grants changed';
  end if;
  insert into auth.users(id,email) values(p,p||'@example.invalid'),(real_parent,real_parent||'@example.invalid');
  insert into public.parents(id,name,email,postal) values(p,'UNI 258 probe',p||'@example.invalid','V6D 1D1'),
    (real_parent,'UNI 258 control',real_parent||'@example.invalid',null);
  insert into public.test_accounts(parent_id,marked_by) values(p,p);
  insert into public.children(id,parent_id,first_name,grade,province)
    values(c,p,'Probe',3,'BC'),(sibling,p,'Sibling',3,'BC'),(real_child,real_parent,'Control',3,'BC');
  v_empty := public.workbook_v2_history_version(c,p);
  if v_empty <> 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' then
    raise exception 'the initial history version differs %', v_empty;
  end if;

  got := public.allocate_v2_workbook(pg_temp.candidate(real_parent,real_child,gen_random_uuid(),'non-test-probe',1,v_empty));
  if got->>'reason' is distinct from 'v2 books are only for test families' then raise exception 'test family check %',got; end if;

  a := public.allocate_v2_workbook(pg_temp.candidate(p,c,low,'history-low',1306,v_empty));
  b := public.allocate_v2_workbook(pg_temp.candidate(p,c,high,'history-high',1306,v_empty));
  if a->>'workbookNumber' is distinct from '1' or b->>'workbookNumber' is distinct from '2' then
    raise exception 'reservation order % %',a->>'reason',b->>'reason';
  end if;
  got := public.publish_v2_workbook(pg_temp.payload(b,1306));
  if got->>'status' is distinct from 'published' then raise exception 'higher reservation did not publish %',got; end if;
  v_high := public.workbook_v2_history_version(c,p);
  pending := public.allocate_v2_workbook(pg_temp.candidate(p,c,third,'history-third',1306,v_high));
  got := public.publish_v2_workbook(pg_temp.payload(a,1306));
  if got->>'reason' is distinct from 'the issued workbook history changed' then raise exception 'low stale publish %',got; end if;
  if exists (select 1 from public.workbooks where id = low) then raise exception 'the stale book wrote rows'; end if;
  a := public.allocate_v2_workbook(pg_temp.candidate(p,c,low,'history-low',1306,v_high));
  got := public.publish_v2_workbook(pg_temp.payload(a,1306));
  if a->>'workbookNumber' is distinct from '1' or got->>'status' is distinct from 'published' then
    raise exception 'the lower reservation did not publish late %', got;
  end if;
  if public.workbook_v2_history_version(sibling,p) <> v_empty then raise exception 'sibling history changed'; end if;

  got := public.publish_v2_workbook(pg_temp.payload(pending,1306));
  if got->>'reason' is distinct from 'the issued workbook history changed' then raise exception 'a late lower book did not invalidate history %',got; end if;
  fresh := pg_temp.candidate(p,c,third,'history-third',1306,public.workbook_v2_history_version(c,p));
  got := public.allocate_v2_workbook(jsonb_set(fresh,'{allocation,snapshotHash}',to_jsonb(repeat('c',64))));
  if got->>'reason' is distinct from 'the request key was used for another book' then raise exception 'same key changed its request %',got; end if;
  a := public.allocate_v2_workbook(fresh);
  b := public.allocate_v2_workbook(fresh);
  if a->>'status' is distinct from 'allocated' or b->>'status' is distinct from 'existing'
    or (a-'status') is distinct from (b-'status') or a->>'inputHash' = pending->>'inputHash'
    or a->>'workbookNumber' is distinct from pending->>'workbookNumber'
    or a->'allocation'->'qrTokens' is distinct from pending->'allocation'->'qrTokens' then
    raise exception 'the same key did not converge on one fresh allocation';
  end if;
  got := public.publish_v2_workbook(pg_temp.payload(a,1306));
  if got->>'status' is distinct from 'published' then raise exception 'third full book did not publish %',got; end if;
  got := public.publish_v2_workbook(pg_temp.payload(b,1306));
  if got->>'status' is distinct from 'existing' then raise exception 'lost response was not idempotent %',got; end if;

  select array_agg(pg_column_size(allocation) order by workbook_number) into sizes
    from public.workbook_v2_allocations where child_id=c;
  if array_length(sizes,1) is distinct from 3 or 500000 <= any(sizes)
    or (select count(*) from public.workbook_item_answers where child_id=c) <> 3918 then raise exception 'full book allocation sizes %',sizes; end if;
  raise notice 'three 1306-item books have allocation sizes % bytes',sizes;

  for n in 4..202 loop
    fresh := pg_temp.candidate(p,c,gen_random_uuid(),'history-long-' || n,1,public.workbook_v2_history_version(c,p));
    a := public.allocate_v2_workbook(fresh);
    got := public.publish_v2_workbook(pg_temp.payload(a,1));
    if a->>'workbookNumber' is distinct from n::text or got->>'status' is distinct from 'published' then
      raise exception 'book % failed after long history % %',n,a->>'reason',got;
    end if;
  end loop;
  select pg_column_size(allocation) into n from public.workbook_v2_allocations where child_id=c and workbook_number=202;
  if n >= 500000 or (select count(*) from public.workbooks where child_id=c) <> 202 then raise exception 'long history allocation size %',n; end if;
  raise notice 'book 202 has an allocation of % bytes',n;

  old_request := pg_temp.candidate(p,sibling,gen_random_uuid(),'history-legacy-fresh',1,'legacy');
  old_request := old_request || jsonb_build_object('allocation', (old_request->'allocation') - 'historyVersion' - 'inputDigest');
  old_allocation := public.allocate_v2_workbook(old_request);
  if old_allocation->>'status' is distinct from 'allocated' or old_allocation->>'workbookNumber' is distinct from '1'
    or old_allocation->'allocation' is distinct from old_request->'allocation' then
    raise exception 'the old caller could not reserve a fresh book %',old_allocation;
  end if;
  a := public.allocate_v2_workbook(pg_temp.candidate(p,sibling,gen_random_uuid(),'history-versioned-fresh',1,v_empty));
  if a->>'status' is distinct from 'allocated' or a->>'workbookNumber' is distinct from '2' then
    raise exception 'the new caller could not reserve after the old caller %',a;
  end if;
  got := public.allocate_v2_workbook(old_request);
  if got->>'status' is distinct from 'existing' or (got-'status') is distinct from (old_allocation-'status') then
    raise exception 'the old caller could not resume its allocation %',got;
  end if;
  got := public.publish_v2_workbook(pg_temp.payload(old_allocation,1));
  if got->>'status' is distinct from 'published' then raise exception 'the old caller could not publish %',got; end if;
  got := public.publish_v2_workbook(pg_temp.payload(old_allocation,1));
  if got->>'status' is distinct from 'existing' then raise exception 'the old publish was not idempotent %',got; end if;
  got := public.publish_v2_workbook(pg_temp.payload(a,1));
  if got->>'reason' is distinct from 'the issued workbook history changed'
    or exists (select 1 from public.workbooks where id=(a->>'workbookId')::uuid) then
    raise exception 'an old publish did not invalidate the versioned reservation %',got;
  end if;
  fresh := pg_temp.candidate(p,sibling,(a->>'workbookId')::uuid,a->>'requestKey',1,public.workbook_v2_history_version(sibling,p));
  got := public.allocate_v2_workbook(fresh || jsonb_build_object('allocation', (fresh->'allocation') - 'historyVersion'));
  if got->>'reason' is distinct from 'the issued workbook history changed' then
    raise exception 'a compact request without a version was accepted %',got;
  end if;
  b := public.allocate_v2_workbook(fresh);
  got := public.publish_v2_workbook(pg_temp.payload(b,1));
  if b->>'workbookNumber' is distinct from '2' or b->>'inputHash' = a->>'inputHash' or got->>'status' is distinct from 'published' then
    raise exception 'the versioned retry did not publish fresh history %',got;
  end if;
  raise notice 'old allocation, resume, publish and retry passed; old publish invalidated the new reservation';

  old_request := pg_temp.candidate(p,c,legacy,'history-legacy-pending',1,'legacy');
  insert into public.workbook_v2_allocations (parent_id,child_id,workbook_id,workbook_number,request_key,input_hash,input_path,allocated_at,allocation)
  values (p,c,legacy,203,old_request->>'requestKey',old_request->>'inputHash',old_request->>'inputPath',(old_request->>'allocatedAt')::timestamptz,
    (old_request->'allocation') - 'historyVersion' - 'inputDigest');
  fresh := pg_temp.candidate(p,c,legacy,'history-legacy-pending',1,public.workbook_v2_history_version(c,p));
  a := public.allocate_v2_workbook(fresh);
  got := public.publish_v2_workbook(pg_temp.payload(old_request || jsonb_build_object('workbookNumber',203,'parentId',p),1));
  if got->>'reason' is distinct from 'the book does not match its allocation' then raise exception 'superseded legacy publish %',got; end if;
  got := public.publish_v2_workbook(pg_temp.payload(a,1));
  if a->>'workbookNumber' is distinct from '203' or got->>'status' is distinct from 'published' then
    raise exception 'legacy plan did not upgrade %',got;
  end if;

  fresh := pg_temp.candidate(p,c,gen_random_uuid(),'history-size-control',1,public.workbook_v2_history_version(c,p));
  got := public.allocate_v2_workbook(jsonb_set(fresh,'{allocation,filler}',(
    select to_jsonb(string_agg(md5(i::text),'')) from generate_series(1,20000) i)));
  if got->>'status' is distinct from 'refused' then raise exception 'the allocation size limit was lost %',got->>'status'; end if;
  fresh := pg_temp.candidate(p,c,gen_random_uuid(),'history-count-control',2,public.workbook_v2_history_version(c,p));
  a := public.allocate_v2_workbook(jsonb_set(fresh,'{allocation,maxItems}','1'));
  got := public.publish_v2_workbook(pg_temp.payload(a,2));
  if got->>'reason' is distinct from 'the item count does not match the allocation or exceeds its limit' then raise exception 'the item limit was lost %',got; end if;
end $$;
rollback;

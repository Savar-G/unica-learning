-- Rollback probe for UNI-143. It uses an invented family, no image files, no model and no spend admission.
begin isolation level repeatable read;
set local statement_timeout = '15s';
do $$
declare
  p uuid := gen_random_uuid(); c uuid := gen_random_uuid(); w uuid := gen_random_uuid(); pg uuid := gen_random_uuid();
  cap_book uuid := gen_random_uuid(); cap_path text;
  legacy_book uuid := gen_random_uuid(); legacy_page uuid := gen_random_uuid();
  ph uuid; tok uuid; rev text := repeat('a',28);
  item text := 'probe-sheet/2/front/1';
  eid jsonb; ctx jsonb := '{"version":2,"sheetId":"probe-sheet","attempt":2}';
  e jsonb; o jsonb; args jsonb; reply jsonb; duration jsonb;
  before_spend bigint; n integer; want_state text; want_minutes integer;
begin
  if has_function_privilege('anon','public.scan_marking_command(text,uuid,uuid,uuid,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','public.scan_marking_command(text,uuid,uuid,uuid,jsonb)','EXECUTE')
    or not has_function_privilege('service_role','public.scan_marking_command(text,uuid,uuid,uuid,jsonb)','EXECUTE')
  then raise exception 'marking_grant_regressed'; end if;
  insert into auth.users(id,email) values(p,p||'@example.invalid');
  insert into public.parents(id,name,email) values(p,'Synthetic UNI-143 probe',p||'@example.invalid');
  insert into public.test_accounts(parent_id,marked_by) values(p,p);
  insert into public.children(id,parent_id,first_name,grade,province) values(c,p,'Probe',3,'BC');
  cap_path := p||'/'||cap_book||'/cap.json';
  insert into public.workbook_v2_allocations(parent_id,child_id,workbook_id,workbook_number,request_key,input_hash,input_path,allocated_at,allocation)
    values(p,c,cap_book,3,'cap-'||cap_book,replace(cap_book::text,'-','')||replace(cap_book::text,'-',''),
      cap_path,now(),'{"maxItems":1,"itemCount":1,"qrTokens":["a","b"]}');
  execute 'set local role service_role';
  reply := public.publish_v2_workbook(jsonb_build_object(
    'workbook',jsonb_build_object('id',cap_book,'childId',c,'number',3,'inputPath',cap_path,'inputHash',replace(cap_book::text,'-','')||replace(cap_book::text,'-','')),
    'pages','[{},{}]'::jsonb,'questions','[{},{}]'::jsonb,'itemAnswers','[{},{}]'::jsonb,'sheets','[{}]'::jsonb,'timeLogs','[{}]'::jsonb));
  if reply->>'reason' is distinct from 'the item count does not match the allocation or exceeds its limit' then raise exception 'allocation_limit_ignored %',reply; end if;
  execute 'reset role';

  -- The old RPC request can still claim a v1 item as defined by the package.
  insert into public.workbooks(id,parent_id,child_id,number,levels,printed_revision) values(legacy_book,p,c,1,'{3}',rev);
  insert into public.workbook_pages(id,parent_id,workbook_id,page_number,page_type,qr_token,image_path,image_width,image_height,print_contract)
    values(legacy_page,p,legacy_book,1,'practice',replace(gen_random_uuid()::text,'-',''),p||'/'||legacy_book||'/probe.png',1000,1400,'{}');
  insert into public.workbook_questions(parent_id,workbook_id,page_id,question_number,question_key,schema_version,package,box_x,box_y,box_width,box_height)
    values(p,legacy_book,legacy_page,1,'legacy-item',1,'{"id":"legacy-item"}',1,1,20,20);
  update public.workbooks set status='shipped',shipped_at=now() where id=legacy_book;
  ph := gen_random_uuid(); tok := gen_random_uuid();
  insert into public.scan_photos(id,parent_id,child_id,page_id,workbook_id,printed_revision,state,reserved_bytes,width,height,sent_at)
    values(ph,p,c,legacy_page,legacy_book,rev,'saved',0,1000,1400,now());
  insert into public.scan_calibrations(photo_id,parent_id,printed_revision,state,lease_token,lease_until,result)
    values(ph,p,rev,'ready',gen_random_uuid(),now(),'{"parts":["straight"],"sheetCheck":1}');
  eid := jsonb_build_object('workbookId',legacy_book,'printedRevision',rev,'pageId',legacy_page,'itemId','legacy-item');
  e := jsonb_build_object('identity',eid,'number',1,'method','code');
  o := jsonb_build_object('identity',eid,'state','pending','resultVersion',1);
  args := jsonb_build_object('hash','uni143-v1','items',jsonb_build_array(jsonb_build_object('expected',e,'observation',o)));
  execute 'set local role service_role';
  if jsonb_typeof(public.scan_marking_command('frame',p,ph,null,'{}')) is distinct from 'object'
    or public.scan_marking_command('claim',p,ph,tok,args)->>'token' is distinct from tok::text
    or public.scan_marking_command('finish',p,ph,tok) is distinct from 'true'::jsonb then raise exception 'v1_claim_regressed'; end if;
  execute 'reset role';

  insert into public.workbooks(id,parent_id,child_id,number,levels,printed_revision,generator,bank_snapshot_id,bank_snapshot_hash,
      engine_version,renderer_version,font_hashes,input_hash,input_path,pages_per_day)
    values(w,p,c,2,'{3}',rev,'v2','probe-snapshot',repeat('a',64),'probe','probe','{}',
      replace(w::text,'-','')||replace(w::text,'-',''),p||'/'||w||'/input.json',2);
  insert into public.workbook_pages(id,parent_id,workbook_id,page_number,page_type,qr_token,image_path,image_width,image_height,print_contract)
    values(pg,p,w,1,'practice',replace(gen_random_uuid()::text,'-',''),p||'/'||w||'/probe.png',1000,1400,'{}');
  insert into public.workbook_questions(parent_id,workbook_id,page_id,question_number,question_key,schema_version,package,box_x,box_y,box_width,box_height)
    values(p,w,pg,1,'v2:'||item,1,jsonb_build_object('id','v2:'||item,'answer',99),1,1,20,20);
  insert into public.workbook_sheets(workbook_id,parent_id,child_id,sheet_id,attempt,day,front_page_number,back_page_number,snapshot_id,starts_day,queue_reason)
    values(w,p,c,'probe-sheet',2,1,1,2,'probe-snapshot',true,'repeat');
  insert into public.workbook_item_answers(workbook_id,parent_id,child_id,printed_revision,page_id,page_number,item_id,question_number,snapshot_id,
      sheet_id,row_id,attempt,engine_version,shape,shape_version,params,prompt,answer_kind,answer_value,accepted_forms,parts,worked_steps,difficulty,item_hash)
    values(w,p,c,rev,pg,1,item,1,'probe-snapshot','probe-sheet','row',2,'probe','fact.add',1,'{}','1 + 1','whole-number','2',
      '["2"]','[{"kind":"whole-number","name":"answer","value":"2"}]','[{"text":"2","marks":[]}]',1,repeat('a',64));
  insert into public.workbook_time_logs(workbook_id,parent_id,child_id,day,first_sheet_id,page_id) values(w,p,c,1,'probe-sheet',pg);
  update public.workbooks set status='shipped',shipped_at=now() where id=w;
  eid := jsonb_build_object('workbookId',w,'printedRevision',rev,'pageId',pg,'itemId','v2:'||item);
  e := jsonb_build_object('identity',eid,'number',1,'method','code','scoredRegions',jsonb_build_array('answer'),
    'mastery','{"eligible":false,"reason":"no-item-step"}'::jsonb,'teaching',ctx);
  select count(*) into before_spend from public.scan_marking_spend;
  for n in 1..6 loop
    ph := gen_random_uuid(); tok := gen_random_uuid();
    insert into public.scan_photos(id,parent_id,child_id,page_id,workbook_id,printed_revision,state,reserved_bytes,width,height,sent_at)
      values(ph,p,c,pg,w,rev,'saved',0,1000,1400,now());
    insert into public.scan_calibrations(photo_id,parent_id,printed_revision,state,lease_token,lease_until,result)
      values(ph,p,rev,'ready',gen_random_uuid(),now(),'{"parts":["straight"],"sheetCheck":1}');
    o := jsonb_build_object('version',1,'identity',eid,'evidence',jsonb_build_object('photoRevision',ph),'readAnswerText',null,
      'regions','[]'::jsonb,'certainty','not-read','state','pending','method','code','result',null,'teaching',ctx,
      'mastery',e->'mastery','help','unknown','actor','system','resultVersion',1);
    args := jsonb_build_object('v2',true,'hash','uni143-'||n,'items',jsonb_build_array(jsonb_build_object('expected',e,'observation',o)));
    execute 'set local role service_role';
    if n=1 then
      if public.scan_marking_command('frame',p,ph,null,'{}') is distinct from '"unavailable"'::jsonb
        or public.scan_marking_command('claim',p,ph,tok,args-'v2') is distinct from '"unavailable"'::jsonb then raise exception 'old_worker_admitted'; end if;
      if public.scan_marking_command('frame',p,ph,null,'{"v2":true}')->>'generator' is distinct from 'v2' then raise exception 'v2_frame_missing'; end if;
      if public.scan_marking_command('claim',p,ph,tok,jsonb_set(args,'{items,0,expected,teaching,attempt}','1')) is distinct from '"unavailable"'::jsonb
        or public.scan_marking_command('claim',p,ph,tok,jsonb_set(args,'{items,0,expected,identity,printedRevision}','"stale"')) is distinct from '"unavailable"'::jsonb
        or public.scan_marking_command('claim',p,ph,tok,jsonb_set(args,'{items,0,expected,identity,itemId}','"v2:foreign"')) is distinct from '"unavailable"'::jsonb
      then raise exception 'foreign_or_stale_attempt_admitted'; end if;
    end if;
    reply := public.scan_marking_command('claim',p,ph,tok,args);
    if reply->>'token' is distinct from tok::text then raise exception 'v2_claim_failed %',reply; end if;
    duration := case n when 1 then '{"state":"blank","start":null,"finish":null,"minutes":null}'::jsonb
      when 2 then '{"state":"unclear","start":"9:05","finish":null,"minutes":null}'::jsonb
      when 3 then '{"state":"read","start":"9:05","finish":"9:23","minutes":9999}'::jsonb
      when 4 then null
      when 5 then '{"state":"read","start":"9:05","finish":"9:23","minutes":18}'::jsonb
      else '{"state":"blank","start":null,"finish":null,"minutes":null}'::jsonb end;
    o := o||'{"state":"scored","result":"right","readAnswerText":"2","certainty":"certain","regions":[{"regionId":"answer","text":"2","value":"2","certainty":"certain","result":"right"}]}';
    args := jsonb_build_object('v2',true,'observations',jsonb_build_array(o),'model','synthetic','prompt','uni143','timeLog',duration);
    if public.scan_marking_command('extract',p,ph,gen_random_uuid(),args) = 'true'::jsonb then raise exception 'lost_lease_extracted'; end if;
    if public.scan_marking_command('extract',p,ph,tok,args-'v2') = 'true'::jsonb then raise exception 'old_worker_extracted'; end if;
    if public.scan_marking_command('extract',p,ph,tok,args) is distinct from 'true'::jsonb then raise exception 'capture_held_extraction %',n; end if;
    if public.scan_marking_command('apply',p,ph,tok,jsonb_build_object('v2',true,'events','[]'::jsonb,'at',now())) is distinct from 'true'::jsonb
      or public.scan_marking_command('finish',p,ph,tok) is distinct from 'true'::jsonb then raise exception 'answer_apply_failed %',n; end if;
    execute 'reset role';
    want_state := case n when 1 then 'blank' when 2 then 'unclear' when 3 then 'pending' when 4 then 'pending' else 'read' end;
    want_minutes := case when n>=5 then 18 else null end;
    if not exists(select 1 from public.workbook_time_logs where workbook_id=w and reading_state=want_state and minutes is not distinct from want_minutes)
      then raise exception 'wrong_time_state_case_%',n; end if;
    if (select count(*) from public.scan_marking_items where workbook_id=w and observation->>'result'='right' and original_event is null) <> 1
      then raise exception 'capture_created_mark_or_answer_lost %',n; end if;
    if n<5 then
      update public.workbook_time_logs set reading_state='pending',start_time=null,end_time=null,minutes=null where workbook_id=w;
      delete from public.scan_marking_items where workbook_id=w;
    end if;
    if n<6 then
      update public.scan_photos set state='deleted',terminal_at=now() where id=ph and parent_id=p;
    end if;
  end loop;
  if (select count(*) from public.scan_marking_dispatches where parent_id=p)<>0
    or (select count(*) from public.scan_marking_spend)<>before_spend then raise exception 'probe_dispatched'; end if;
end $$;
rollback;
select 'WORKBOOK_V2_SCAN_MARKING_PROBE_OK' as result;

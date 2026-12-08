-- Keep the service RPC, the existing leases and v1 behavior. Bind v2 claims to the issued item and
-- save the optional time log under the same lease as the answer extraction.
do $migration$
declare
  definition text := pg_get_functiondef('public.scan_marking_automatic_command(text,uuid,uuid,uuid,jsonb)'::regprocedure);
  previous text[];
  revised text[];
  i integer;
begin
  previous := array[
    $old$select w.printed_revision,p.print_contract,p.page_number,p.image_width,p.image_height,p.image_path into b$old$,
    $old$  if p_action='frame' then
    return jsonb_build_object('photo',to_jsonb(s),'page',to_jsonb(b),'calibration',to_jsonb(c),'questions',$old$,
    $old$  if p_action='claim' then
    select * into lim from public.scan_limits where singleton;$old$,
    $old$and coalesce(q.package->>'id','question-'||q.question_number::text)=e->'expected'->'identity'->>'itemId'$old$,
    $old$        where photo_id=p_photo;
    end if;
    return 'true';
  elsif p_action='apply' then$old$
  ];
  revised := array[
    $new$select w.printed_revision,p.print_contract,p.page_number,p.image_width,p.image_height,p.image_path,w.generator into b$new$,
    $new$  if b.generator='v2' and p_data->'v2' is distinct from 'true'::jsonb then
    -- An older worker can still mark v1 and reconcile spend. It cannot use a v2 compatibility answer.
    if p_action in ('frame','claim') then return '"unavailable"'; end if;
    if p_action='admit' then return '"terminal"'; end if;
    if p_action in ('extract','apply') then return 'false'; end if;
  end if;
  if p_action='frame' then
    return jsonb_build_object('generator',b.generator,'photo',to_jsonb(s),'page',to_jsonb(b)-'generator','calibration',to_jsonb(c),'questions',$new$,
    $new$  if p_action='claim' then
    if b.generator='v2' then
      if jsonb_typeof(p_data->'items') is distinct from 'array' then return '"unavailable"'; end if;
      if jsonb_array_length(p_data->'items') <> (
        select count(*) from public.workbook_item_answers a where a.workbook_id=s.workbook_id
          and a.parent_id=p_parent and a.child_id=s.child_id and a.page_id=s.page_id and a.printed_revision=s.printed_revision
      ) or (select count(distinct x->'expected'->>'number') from jsonb_array_elements(p_data->'items') x) <> jsonb_array_length(p_data->'items')
      then return '"unavailable"'; end if;
      if exists (
        select 1 from jsonb_array_elements(p_data->'items') x
        where not exists (
          select 1 from public.workbook_item_answers a
          join public.workbook_sheets ws on ws.workbook_id=a.workbook_id and ws.parent_id=a.parent_id and ws.child_id=a.child_id
            and ws.sheet_id=a.sheet_id and ws.attempt=a.attempt and ws.snapshot_id=a.snapshot_id
            and a.page_number in (ws.front_page_number,ws.back_page_number)
          where a.workbook_id=s.workbook_id and a.parent_id=p_parent and a.child_id=s.child_id
            and a.page_id=s.page_id and a.page_number=b.page_number and a.printed_revision=s.printed_revision
            and a.question_number::text=x->'expected'->>'number'
            and x->'expected'->'identity'=jsonb_build_object('workbookId',s.workbook_id,'printedRevision',s.printed_revision,'pageId',s.page_id,'itemId','v2:'||a.item_id)
            and x->'expected'->'teaching'->'version'='2'::jsonb and x->'expected'->'teaching'->>'sheetId'=a.sheet_id
            and x->'expected'->'teaching'->'attempt'=to_jsonb(a.attempt)
        )
      ) then return '"unavailable"'; end if;
    end if;
    select * into lim from public.scan_limits where singleton;$new$,
    $new$and (case when b.generator='v2' then q.question_key else coalesce(q.package->>'id','question-'||q.question_number::text) end)=e->'expected'->'identity'->>'itemId'$new$,
    $new$        where photo_id=p_photo;
      if b.generator='v2' and jsonb_typeof(p_data->'timeLog')='object' then
        begin
          -- A busy or invalid capture cannot stop the answer extraction. Read beats blank and unclear.
          with reading as (
            select p_data->'timeLog'->>'state' as state, p_data->'timeLog'->>'start' as start_time,
              p_data->'timeLog'->>'finish' as end_time, p_data->'timeLog'->>'minutes' as minutes
          ), target as (
            select tl.id
            from public.workbook_time_logs tl join public.workbook_sheets ws on ws.workbook_id=tl.workbook_id
              and ws.parent_id=tl.parent_id and ws.child_id=tl.child_id and ws.day=tl.day
              and ws.sheet_id=tl.first_sheet_id and ws.starts_day and ws.front_page_number=b.page_number
            where tl.workbook_id=s.workbook_id and tl.parent_id=p_parent and tl.child_id=s.child_id and tl.page_id=s.page_id
              and tl.reading_state<>'read' and s.expires_at>clock_timestamp()
            for update of tl nowait
          )
          update public.workbook_time_logs tl set reading_state=r.state, start_time=r.start_time, end_time=r.end_time,
            minutes=case when r.state='read' then r.minutes::smallint else null end
          from target t cross join reading r where tl.id=t.id
            and (r.state='read' or tl.reading_state='pending' or (r.state='blank' and tl.reading_state='unclear'))
            and ((r.state='read' and r.start_time is not null and r.end_time is not null and r.minutes ~ '^[0-9]{1,4}$')
              or (r.state='blank' and r.start_time is null and r.end_time is null and r.minutes is null)
              or (r.state='unclear' and r.minutes is null));
        exception when others then
          raise warning 'Scan time log could not be saved (SQLSTATE %)', sqlstate;
        end;
      end if;
    end if;
    return 'true';
  elsif p_action='apply' then$new$
  ];
  for i in 1..cardinality(previous) loop
    if strpos(definition,revised[i]) > 0 then continue; end if;
    if strpos(definition,previous[i])=0 or strpos(substr(definition,strpos(definition,previous[i])+length(previous[i])),previous[i])>0 then
      raise exception 'Expected one scan marking clause for v2 patch %',i;
    end if;
    definition := replace(definition,previous[i],revised[i]);
  end loop;
  execute definition;
end
$migration$;

-- The stored allocation sets the count and configured limit for new books. Earlier allocations have neither field.
do $migration$
declare
  definition text := pg_get_functiondef('public.publish_v2_workbook(jsonb)'::regprocedure);
  previous text := $old$  if jsonb_typeof(w_alloc.allocation->'qrTokens') is distinct from 'array'$old$;
  revised text := $new$  if w_alloc.allocation ? 'maxItems' or w_alloc.allocation ? 'itemCount' then
    if coalesce(w_alloc.allocation->>'maxItems','') !~ '^[1-9][0-9]{0,3}$'
      or coalesce(w_alloc.allocation->>'itemCount','') !~ '^[1-9][0-9]{0,3}$' then
      return jsonb_build_object('status','refused','reason','the allocation has an invalid item limit or count');
    end if;
    if v_questions <> (w_alloc.allocation->>'itemCount')::integer
      or v_questions > least((w_alloc.allocation->>'maxItems')::integer, 4000) then
      return jsonb_build_object('status','refused','reason','the item count does not match the allocation or exceeds its limit');
    end if;
  end if;
  if jsonb_typeof(w_alloc.allocation->'qrTokens') is distinct from 'array'$new$;
begin
  if strpos(definition,revised)>0 then return; end if;
  if strpos(definition,previous)=0 or strpos(substr(definition,strpos(definition,previous)+length(previous)),previous)>0 then
    raise exception 'Expected one workbook publish clause for the allocated item count';
  end if;
  execute replace(definition,previous,revised);
end
$migration$;

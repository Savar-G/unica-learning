-- Keep pending data on the existing job, with its ownership fences and cascade deletes.
alter table public.scan_marking_jobs
  add column pending_time_log jsonb,
  add column time_log_retry_at timestamptz;
create index scan_marking_jobs_time_log_retry on public.scan_marking_jobs (time_log_retry_at, photo_id)
  where pending_time_log is not null;

-- Only the normalized reading crosses the extraction boundary. Ignore invalid optional payloads.
create function public.normalized_scan_time_log(p_reading jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  state text := p_reading->>'state';
  start_time text := p_reading->>'start';
  end_time text := p_reading->>'finish';
  minutes text := p_reading->>'minutes';
begin
  if jsonb_typeof(p_reading) is distinct from 'object'
    or not p_reading ?& array['state','start','finish','minutes']
    or jsonb_typeof(p_reading->'start') not in ('string','null')
    or jsonb_typeof(p_reading->'finish') not in ('string','null')
    or char_length(start_time) not between 1 and 20 or char_length(end_time) not between 1 and 20
  then return null; end if;

  if state='read' and start_time is not null and end_time is not null
    and jsonb_typeof(p_reading->'minutes')='number' and minutes ~ '^[0-9]{1,4}$'
  then
    if minutes::integer between 0 and 1440 then
      return jsonb_build_object('state',state,'start',start_time,'finish',end_time,'minutes',minutes::integer);
    end if;
  elsif minutes is null and (state='unclear' or (state='blank' and start_time is null and end_time is null)) then
    return jsonb_build_object('state',state,'start',start_time,'finish',end_time,'minutes',null);
  end if;
  return null;
end $$;
revoke all on function public.normalized_scan_time_log(jsonb) from public, anon, authenticated, service_role;

-- This is also the immediate save after extraction. It never reads a photo or changes an answer or a charge.
create function public.recover_scan_time_log(p_parent uuid, p_photo uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  s public.scan_photos;
  j public.scan_marking_jobs;
  page record;
  saved boolean := false;
begin
  -- The family row orders both deletion fences before scan, photo, job and time-log locks.
  perform 1 from public.parents where id=p_parent and deletion_requested_at is null for share nowait;
  if not found or not pg_try_advisory_xact_lock(hashtextextended('scan:'||p_parent::text,0)) then return false; end if;
  select * into s from public.scan_photos where id=p_photo and parent_id=p_parent for share nowait;
  if not found then return false; end if;
  select * into j from public.scan_marking_jobs where photo_id=p_photo and parent_id=p_parent for update nowait;
  if not found or j.pending_time_log is null
    or not exists(select 1 from public.children c where c.id=j.child_id and c.parent_id=p_parent)
    or exists(select 1 from public.child_deletions d where d.child_id=j.child_id)
  then return false; end if;

  if jsonb_typeof(j.extraction)='array' and j.state in ('extracted','finished')
    and s.sent_at is not null and s.state='saved' and s.expires_at>clock_timestamp()
    and (s.child_id,s.workbook_id,s.page_id,s.printed_revision)=(j.child_id,j.workbook_id,j.page_id,j.printed_revision)
  then
    begin
      select p.page_number,p.print_contract into page
        from public.workbook_pages p join public.workbooks w on w.id=p.workbook_id and w.parent_id=p.parent_id
        where p.id=j.page_id and p.workbook_id=j.workbook_id and p.parent_id=p_parent and w.child_id=j.child_id
          and w.status='shipped' and w.generator='v2' and w.printed_revision=j.printed_revision
        for share of w,p nowait;
      if found and page.print_contract->'pageOfDay'='1'::jsonb
        and (case when page.print_contract ? 'layout'
          then jsonb_path_exists(page.print_contract,
            '$ ? (@.layout.version == 2 && @.layout.side == "front" && @.captures.type() == "array" && @.captures.size() == 1
              && @.captures[0].kind == "time-log" && @.captures[0].fields.type() == "array" && @.captures[0].fields.size() == 2
              && @.captures[0].fields[0].name == "start" && @.captures[0].fields[1].name == "finish")')
          else page.page_number%2=1 and nullif(page.print_contract->>'label','') is not null end)
      then
        with target as (
          select tl.id
          from public.workbook_time_logs tl join public.workbook_sheets ws on ws.workbook_id=tl.workbook_id
            and ws.parent_id=tl.parent_id and ws.child_id=tl.child_id and ws.day=tl.day
            and ws.sheet_id=tl.first_sheet_id and ws.starts_day and ws.front_page_number=page.page_number
          where tl.workbook_id=j.workbook_id and tl.parent_id=p_parent and tl.child_id=j.child_id and tl.page_id=j.page_id
            and to_jsonb(tl.day)=page.print_contract->'day'
            and (tl.reading_state='pending'
              or (tl.reading_state in ('blank','unclear') and j.pending_time_log->>'state'='read')
              or (tl.reading_state='unclear' and j.pending_time_log->>'state'='blank'))
          for update of tl nowait
        )
        update public.workbook_time_logs tl
          set reading_state=j.pending_time_log->>'state', start_time=j.pending_time_log->>'start',
              end_time=j.pending_time_log->>'finish', minutes=(j.pending_time_log->>'minutes')::smallint
          from target where tl.id=target.id;
        saved := found;
      end if;
    exception when others then
      -- A failure of this optional write leaves the extracted data available to the next recovery run.
      update public.scan_marking_jobs set time_log_retry_at=clock_timestamp()+interval '1 minute' where photo_id=p_photo;
      raise warning 'Scan time log could not be saved (SQLSTATE %)', sqlstate;
      return false;
    end;
  end if;

  update public.scan_marking_jobs set pending_time_log=null,time_log_retry_at=null where photo_id=p_photo;
  return saved;
exception when lock_not_available then
  return false;
end $$;
revoke all on function public.recover_scan_time_log(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.recover_scan_time_log(uuid,uuid) to service_role;

do $migration$
declare
  definition text := pg_get_functiondef('public.scan_marking_automatic_command(text,uuid,uuid,uuid,jsonb)'::regprocedure);
  prior_detail text := $old$select to_jsonb(x) from public.scan_marking_jobs x where photo_id=p_photo$old$;
  prior_capture text := $old$      if b.generator='v2' and jsonb_typeof(p_data->'timeLog')='object' then$old$;
  prior_end text := $old$    end if;
    return 'true';
  elsif p_action='apply' then$old$;
  prior_update text := $old$        where photo_id=p_photo;$old$;
  replacement text := $new$        ,pending_time_log=case when b.generator='v2' then public.normalized_scan_time_log(p_data->'timeLog') end,
        time_log_retry_at=case when b.generator='v2' and public.normalized_scan_time_log(p_data->'timeLog') is not null
          then clock_timestamp() end
        where photo_id=p_photo
        returning pending_time_log into j.pending_time_log;
      if j.pending_time_log is not null then perform public.recover_scan_time_log(p_parent,p_photo); end if;
$new$;
  start_at integer := strpos(definition,prior_capture);
  end_at integer := strpos(definition,prior_end);
begin
  if start_at=0 or end_at<start_at
    or right(rtrim(left(definition,start_at-1),E'\n'),length(prior_update))<>prior_update
    or strpos(substr(definition,start_at+length(prior_capture)),prior_capture)>0
    or strpos(substr(definition,end_at+length(prior_end)),prior_end)>0
  then raise exception 'Expected the existing optional time log write in the extraction clause'; end if;
  definition := left(definition,start_at-length(prior_update)-2)||replacement||substr(definition,end_at);
  if strpos(definition,prior_detail)=0 or strpos(substr(definition,strpos(definition,prior_detail)+length(prior_detail)),prior_detail)>0
  then raise exception 'Expected the existing job detail projection'; end if;
  execute replace(definition,prior_detail,
    $new$select to_jsonb(x)-'pending_time_log'-'time_log_retry_at' from public.scan_marking_jobs x where photo_id=p_photo$new$);
end
$migration$;

-- Sweep committed extractions even when their answer jobs finished. The answer queue still returns its existing shape.
do $migration$
declare
  definition text := pg_get_functiondef('public.recover_scan_marking_oldest(integer)'::regprocedure);
  prior text := $old$  return answer;$old$;
  revised text := $new$  perform public.recover_scan_time_log(pending.parent_id,pending.photo_id)
    from (
      select j.parent_id,j.photo_id
        from public.scan_marking_jobs j join public.parents f on f.id=j.parent_id and f.deletion_requested_at is null
        where j.pending_time_log is not null and j.time_log_retry_at<=statement_timestamp()
          and not exists(select 1 from public.child_deletions d where d.child_id=j.child_id)
        order by j.time_log_retry_at,j.photo_id limit 4
    ) pending;
  return answer;$new$;
begin
  if strpos(definition,prior)=0 or strpos(substr(definition,strpos(definition,prior)+length(prior)),prior)>0
  then raise exception 'Expected one scan marking queue result'; end if;
  execute replace(definition,prior,revised);
end
$migration$;

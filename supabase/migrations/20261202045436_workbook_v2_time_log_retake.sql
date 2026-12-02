-- UNI-246: each book day keeps one time-log row (workbook_time_logs_day_key). A good reading is kept: only a later
-- read replaces a read day. A later blank or unclear never replaces a read. Blank and unclear keep their earlier
-- rules: a read replaces either, a blank replaces an unclear, and an unclear fills only a pending day.
-- Only the newest photo can write: scan_one_active_page allows one active photo per page, and recovery needs
-- state='saved', so the capture of a replaced photo is cleared without a write.
-- The same checks, locks and retry as 20261129024811 and 20261129033302. Only the target rule differs: a read row
-- now accepts a later read.
create or replace function public.recover_scan_time_log(p_parent uuid, p_photo uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '100ms' as $$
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
              or j.pending_time_log->>'state'='read'
              or (tl.reading_state='unclear' and j.pending_time_log->>'state'='blank'))
          for update of tl nowait
        )
        update public.workbook_time_logs tl
          set reading_state=j.pending_time_log->>'state', start_time=j.pending_time_log->>'start',
              end_time=j.pending_time_log->>'finish', minutes=(j.pending_time_log->>'minutes')::smallint
          from target where tl.id=target.id;
        saved := found;
      end if;
    exception when query_canceled or others then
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

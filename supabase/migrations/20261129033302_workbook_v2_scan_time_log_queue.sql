-- Commit the answer extraction and its pending time log before any time-log table work.
-- Restore the answer queue to its previous selection behavior.
do $migration$
declare
  signatures text[] := array[
    'public.scan_marking_automatic_command(text,uuid,uuid,uuid,jsonb)',
    'public.recover_scan_marking_oldest(integer)',
    'public.recover_scan_time_log(uuid,uuid)'
  ];
  prior text[] := array[
    $old$        where photo_id=p_photo
        returning pending_time_log into j.pending_time_log;
      if j.pending_time_log is not null then perform public.recover_scan_time_log(p_parent,p_photo); end if;$old$,
    $old$  perform public.recover_scan_time_log(pending.parent_id,pending.photo_id)
    from (
      select j.parent_id,j.photo_id
        from public.scan_marking_jobs j join public.parents f on f.id=j.parent_id and f.deletion_requested_at is null
        where j.pending_time_log is not null and j.time_log_retry_at<=statement_timestamp()
          and not exists(select 1 from public.child_deletions d where d.child_id=j.child_id)
        order by j.time_log_retry_at,j.photo_id limit 4
    ) pending;$old$,
    $old$    exception when others then
      -- A failure of this optional write leaves the extracted data available to the next recovery run.$old$
  ];
  revised text[] := array[
    '        where photo_id=p_photo;',
    '',
    $new$    exception when query_canceled or others then
      -- A failure of this optional write leaves the extracted data available to the next recovery run.$new$
  ];
  definition text;
begin
  for i in 1..cardinality(signatures) loop
    definition := pg_get_functiondef(signatures[i]::regprocedure);
    if strpos(definition,prior[i])=0
      or strpos(substr(definition,strpos(definition,prior[i])+length(prior[i])),prior[i])>0
    then raise exception 'Expected one time-log clause in %',signatures[i]; end if;
    execute replace(definition,prior[i],revised[i]);
  end loop;
end
$migration$;

-- NOWAIT handles row locks. Bound relation and trigger lock waits as well.
alter function public.recover_scan_time_log(uuid,uuid) set lock_timeout = '100ms';

-- Give the optional sweep its own lock so it cannot hold the answer queue cursor.
create table public.scan_time_log_queue_cursor (
  singleton boolean primary key default true check (singleton),
  after_retry_at timestamptz,
  after_photo_id uuid
);
insert into public.scan_time_log_queue_cursor default values;
alter table public.scan_time_log_queue_cursor enable row level security;
revoke all on table public.scan_time_log_queue_cursor from public, anon, authenticated, service_role;

create function public.recover_scan_time_logs() returns integer
language plpgsql security definer set search_path = '' set lock_timeout = '100ms' as $$
declare
  cursor_row public.scan_time_log_queue_cursor;
  capture record;
  attempted integer := 0;
begin
  select * into cursor_row from public.scan_time_log_queue_cursor where singleton for update nowait;

  -- Start after the previous attempt. Wrap within the same sweep if fewer than four are ahead.
  for capture in
    with due as not materialized (
      select j.parent_id,j.photo_id,j.time_log_retry_at
        from public.scan_marking_jobs j
        join public.parents f on f.id=j.parent_id and f.deletion_requested_at is null
        where j.pending_time_log is not null and j.time_log_retry_at<=statement_timestamp()
          and not exists(select 1 from public.child_deletions d where d.child_id=j.child_id)
    ), ahead as (
      select 0 as segment, * from due
        where cursor_row.after_photo_id is null
          or (time_log_retry_at,photo_id)>(cursor_row.after_retry_at,cursor_row.after_photo_id)
        order by time_log_retry_at,photo_id limit 4
    ), wrapped as (
      select 1 as segment, * from due
        where (time_log_retry_at,photo_id)<=(cursor_row.after_retry_at,cursor_row.after_photo_id)
        order by time_log_retry_at,photo_id limit 4
    )
    select * from (select * from ahead union all select * from wrapped) ordered
      order by segment,time_log_retry_at,photo_id limit 4
  loop
    perform public.recover_scan_time_log(capture.parent_id,capture.photo_id);
    cursor_row.after_retry_at := capture.time_log_retry_at;
    cursor_row.after_photo_id := capture.photo_id;
    attempted := attempted+1;
  end loop;

  if attempted>0 then
    update public.scan_time_log_queue_cursor
      set after_retry_at=cursor_row.after_retry_at,after_photo_id=cursor_row.after_photo_id
      where singleton;
  end if;
  return attempted;
exception when lock_not_available then
  return 0;
end $$;
revoke all on function public.recover_scan_time_logs() from public, anon, authenticated, service_role;
grant execute on function public.recover_scan_time_logs() to service_role;

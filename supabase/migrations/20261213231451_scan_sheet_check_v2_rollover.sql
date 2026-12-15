-- Version two is required on a new Send. Keep history and already-sent marking's version-one floor.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- compat: same UUID array, including recoverable already-sent previews. Stale unsent pages still behave as not ready.
create or replace function public.send_scan_photos(p_parent uuid, p_child uuid, p_ids uuid[]) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare sent uuid[];
begin
  perform public.assert_family_writable(p_parent);
  if p_ids is null or cardinality(p_ids) = 0 then return '{}'; end if;
  if cardinality(p_ids) > 200 then raise exception 'too_many_pages'; end if;
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text, 0));
  perform 1 from public.scan_photos where parent_id = p_parent and id = any(p_ids) order by id for update;
  update public.scan_photos s set sent_at = now()
    from public.scan_calibrations c
    where s.parent_id = p_parent and s.child_id = p_child and s.id = any(p_ids) and s.sent_at is null and s.state = 'saved'
      and public.scan_photo_is_active(s.state, s.created_at, s.expires_at)
      and c.photo_id = s.id and c.parent_id = s.parent_id and c.state = 'ready' and c.printed_revision = s.printed_revision
      and jsonb_typeof(c.result->'sheetCheck') = 'number' and (c.result->>'sheetCheck')::numeric >= 2;
  select coalesce(array_agg(s.id order by s.id), '{}') into sent
    from public.scan_photos s join public.scan_calibrations c on c.photo_id = s.id and c.parent_id = s.parent_id
    where s.parent_id = p_parent and s.child_id = p_child and s.id = any(p_ids) and s.sent_at is not null and s.state = 'saved'
      and public.scan_photo_is_active(s.state, s.created_at, s.expires_at)
      and c.state = 'ready' and c.printed_revision = s.printed_revision
      and jsonb_typeof(c.result->'sheetCheck') = 'number' and (c.result->>'sheetCheck')::numeric >= 1;
  return sent;
end $$;

-- compat: same due rows and ordering. Stale unsent pages re-enter the queue when their preview is current.
create or replace function public.due_scan_sends(p_parent uuid, p_limit integer)
 returns table(id uuid, parent_id uuid, child_id uuid)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select s.id, s.parent_id, s.child_id
    from public.scan_photos s
    join public.scan_calibrations c on c.photo_id = s.id and c.parent_id = s.parent_id
    where s.send_after is not null and s.sent_at is null and s.send_after <= now() and s.send_undone_at is null
      and (p_parent is null or s.parent_id = p_parent)
      and s.state = 'saved' and public.scan_photo_is_active(s.state, s.created_at, s.expires_at)
      and c.state = 'ready' and c.printed_revision = s.printed_revision
      and jsonb_typeof(c.result->'sheetCheck') = 'number' and (c.result->>'sheetCheck')::numeric >= 2
      and coalesce(s.photo_check->>'state', '') <> 'pending'
      and not (coalesce(s.photo_check->>'state', '') = 'done' and coalesce(s.photo_check->>'problem', '') <> '')
    order by s.send_after, s.id
    limit greatest(1, least(coalesce(p_limit, 100), 200));
$function$;

-- The server's send of held pages: under the family lock, only rows of this child that still match the due rule.
-- Returns the ids it sent now.
-- compat: held sends still return only IDs sent now. A stale unsent calibration is not ready.
create or replace function public.send_due_scan_photos(p_parent uuid, p_child uuid, p_ids uuid[])
 returns uuid[]
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare sent uuid[];
begin
  perform public.assert_family_writable(p_parent);
  if p_ids is null or cardinality(p_ids) = 0 then return '{}'; end if;
  if cardinality(p_ids) > 200 then raise exception 'too_many_pages'; end if;
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text, 0));
  perform 1 from public.scan_photos where parent_id = p_parent and id = any(p_ids) order by id for update;
  with u as (
    update public.scan_photos s set sent_at = now()
      from public.scan_calibrations c
      where s.parent_id = p_parent and s.child_id = p_child and s.id = any(p_ids)
        and s.sent_at is null and s.send_after is not null and s.send_after <= now() and s.send_undone_at is null
        and s.state = 'saved' and public.scan_photo_is_active(s.state, s.created_at, s.expires_at)
        and c.photo_id = s.id and c.parent_id = s.parent_id and c.state = 'ready' and c.printed_revision = s.printed_revision
        and jsonb_typeof(c.result->'sheetCheck') = 'number' and (c.result->>'sheetCheck')::numeric >= 2
        and coalesce(s.photo_check->>'state', '') <> 'pending'
        and not (coalesce(s.photo_check->>'state', '') = 'done' and coalesce(s.photo_check->>'problem', '') <> '')
      returning s.id)
  select coalesce(array_agg(id order by id), '{}') into sent from u;
  return sent;
end $function$;

-- Versioned entry point keeps the legacy RPC available during the application rollout.
create function public.reopen_scan_calibration_v2(p_parent uuid,p_id uuid,p_token uuid,p_sheet_check int,p_lease_seconds int default 90) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.scan_photos; c public.scan_calibrations; l public.scan_limits;
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:'||p_parent::text,0));
  select * into r from public.scan_photos where id=p_id and parent_id=p_parent for update;
  if not found then return jsonb_build_object('status','unknown'); end if;
  if r.expires_at<=clock_timestamp() or not public.scan_photo_is_active(r.state,r.created_at,r.expires_at) then return jsonb_build_object('status','terminal'); end if;
  select * into c from public.scan_calibrations where photo_id=p_id for update;
  -- Share Send's lock. For an existing ready result, begin returns ready without replacing its lease or files.
  if not found or c.state<>'ready' or r.sent_at is not null or coalesce(case when jsonb_typeof(c.result->'sheetCheck')='number' then (c.result->>'sheetCheck')::numeric end,0)>=p_sheet_check then
    return public.begin_scan_calibration(p_parent,p_id,p_token,p_lease_seconds);
  end if;
  select * into l from public.scan_limits where singleton;
  if public.scan_active_jobs(p_parent)>=l.active_jobs then return jsonb_build_object('status','busy'); end if;
  update public.scan_calibrations set state='running',result=null,finished_at=null,lease_token=p_token,
    lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds),attempts=1 where photo_id=p_id;
  return jsonb_build_object('status','started','previous',c.lease_token);
end $$;
revoke all on function public.reopen_scan_calibration_v2(uuid,uuid,uuid,int,int) from public,anon,authenticated;
grant execute on function public.reopen_scan_calibration_v2(uuid,uuid,uuid,int,int) to service_role;

commit;

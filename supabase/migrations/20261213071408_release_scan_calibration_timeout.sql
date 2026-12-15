begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Keep the refund budget on the photo, even when a refund removes its calibration row.
alter table public.scan_photos
  add column timeout_refunds smallint not null default 0
    constraint scan_photos_timeout_refunds_check check (timeout_refunds between 0 and 3);

-- Use the same lock order as begin and reopen: parent, scan-family lock, photo, calibration.
create function public.release_scan_calibration_timeout(p_parent uuid, p_id uuid, p_token uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  r public.scan_photos;
  c public.scan_calibrations;
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_parent::text, 0));
  select * into r from public.scan_photos where id = p_id and parent_id = p_parent for update;
  if not found or r.expires_at <= clock_timestamp()
    or not public.scan_photo_is_active(r.state, r.created_at, r.expires_at) then return false; end if;
  if r.timeout_refunds >= 3 then return false; end if;

  select * into c from public.scan_calibrations
    where photo_id = p_id and parent_id = p_parent and state = 'running' and lease_token = p_token
    for update;
  if not found or c.lease_until <= clock_timestamp() then return false; end if;

  update public.scan_photos set timeout_refunds = timeout_refunds + 1 where id = r.id;

  -- The table requires attempts >= 1. No calibration row represents zero attempts.
  if c.attempts = 1 then
    delete from public.scan_calibrations where photo_id = c.photo_id;
  else
    -- Expired even for a finish call whose transaction started before this release.
    update public.scan_calibrations set attempts = attempts - 1, lease_until = '-infinity'
      where photo_id = c.photo_id;
  end if;
  return true;
end $$;
revoke all on function public.release_scan_calibration_timeout(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_scan_calibration_timeout(uuid, uuid, uuid) to service_role;
commit;

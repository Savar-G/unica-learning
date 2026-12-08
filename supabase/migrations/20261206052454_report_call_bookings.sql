-- UNI-377. Keep the signed booking receipt and its report event together.
set local lock_timeout = '3s';

alter table public.report_events
  drop constraint report_events_event_check,
  add constraint report_events_event_check check (event in ('report_viewed', 'report_call_clicked', 'report_call_booked'));

create table public.report_call_bookings (
  booking_hash bytea primary key check (octet_length(booking_hash) = 32),
  report_key uuid not null references public.report_event_keys(report_key) on delete cascade
);
create index report_call_bookings_report_idx on public.report_call_bookings(report_key);

alter table public.report_call_bookings enable row level security;
revoke all on public.report_call_bookings from public, anon, authenticated, service_role;

create function public.record_report_call_booking(p_key uuid, p_booking_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_hash bytea;
  v_parent uuid;
begin
  if p_booking_hash is null or p_booking_hash !~ '^[0-9a-fA-F]{64}$' then return 'unmatched'; end if;
  v_hash := decode(p_booking_hash, 'hex');

  select a.parent_id into v_parent
  from public.report_event_keys k
  join public.assessment_v2_attempts a on a.id = k.attempt_id
  where k.report_key = p_key;
  if v_parent is null then return 'unmatched'; end if;

  insert into public.report_call_bookings(booking_hash, report_key)
  values (v_hash, p_key)
  on conflict (booking_hash) do nothing;
  if not found then return 'duplicate'; end if;

  if public.insert_report_event(v_parent, p_key, 'report_call_booked', clock_timestamp()) then return 'recorded'; end if;
  -- The owner may have left the tracking cohort since opening the call link.
  delete from public.report_call_bookings where booking_hash = v_hash;
  return 'unmatched';
end $$;

revoke all on function public.record_report_call_booking(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.record_report_call_booking(uuid, text) to service_role;

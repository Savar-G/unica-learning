-- UNI-377. Keep the signed booking receipt and its report event together.
set local lock_timeout = '3s';

alter table public.report_events drop constraint report_events_event_check;
alter table public.report_events add constraint report_events_event_check check (event in (
  'report_viewed', 'report_plan_started', 'report_call_clicked', 'report_call_booked',
  'report_plan_failed', 'report_text_missing', 'report_start_mismatch'
));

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
  v_hash bytea := decode(p_booking_hash, 'hex');
begin
  insert into public.report_call_bookings(booking_hash, report_key)
  select v_hash, k.report_key from public.report_event_keys k where k.report_key = p_key
  on conflict (booking_hash) do nothing;
  if not found then
    if exists (select 1 from public.report_call_bookings where booking_hash = v_hash) then return 'duplicate'; end if;
    return 'unmatched';
  end if;

  if public.insert_report_event(p_key, 'report_call_booked', clock_timestamp()) then return 'recorded'; end if;
  -- A report owner can become staff after the booking link was opened.
  delete from public.report_call_bookings where booking_hash = v_hash;
  return 'unmatched';
end $$;

revoke all on function public.record_report_call_booking(uuid, text) from public, anon, authenticated;
grant execute on function public.record_report_call_booking(uuid, text) to service_role;

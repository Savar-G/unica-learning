-- UNI-369. The report key is shared with external analytics; the attempt id is not.
set local lock_timeout = '3s';

create table public.report_event_keys (
  attempt_id uuid primary key references public.assessment_v2_attempts(id) on delete cascade,
  report_key uuid not null unique default gen_random_uuid()
);

create table public.report_events (
  id bigint generated always as identity primary key,
  report_key uuid not null references public.report_event_keys(report_key) on delete cascade,
  event text not null check (event in ('report_viewed', 'report_call_clicked')),
  status text not null check (status in ('placed', 'early-sign', 'clear')),
  modifiers text[] not null check (modifiers <@ array['already-has-plan', 'start-written']),
  created_at timestamptz not null default clock_timestamp()
);

create index report_events_key_event_time on public.report_events(report_key, event, created_at);
create unique index report_views_once_per_utc_day
  on public.report_events(report_key, ((created_at at time zone 'UTC')::date))
  where event = 'report_viewed';

alter table public.report_event_keys enable row level security;
alter table public.report_events enable row level security;
revoke all on public.report_event_keys, public.report_events from public, anon, authenticated, service_role;
revoke all on sequence public.report_events_id_seq from public, anon, authenticated, service_role;
grant select on public.report_events to service_role;

-- Validate the owner before allocating or looking up a key. A detached,
-- unfinished, non-test or staff-owned attempt cannot feed the report funnel.
create function public.report_event_key_for(p_parent uuid, p_attempt uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_key uuid;
begin
  perform 1
  from public.assessment_v2_attempts a
  where a.id = p_attempt and a.parent_id = p_parent and a.child_id is not null
    and a.status = 'completed'
    and exists (select 1 from public.test_accounts where parent_id = a.parent_id)
    and not exists (select 1 from public.admin_users where user_id = p_parent);
  if not found then return null; end if;

  insert into public.report_event_keys(attempt_id) values (p_attempt)
    on conflict (attempt_id) do nothing returning report_key into v_key;
  if v_key is null then
    select report_key into v_key from public.report_event_keys where attempt_id = p_attempt;
  end if;
  return v_key;
end $$;

-- Status and modifiers come from the attempt and the child's current state.
-- No names, raw identifiers, free text or provider payloads enter the ledger.
create function public.insert_report_event(p_parent uuid, p_key uuid, p_event text, p_time timestamptz)
returns boolean language sql set search_path = '' as $$
  with written as (
    insert into public.report_events(report_key, event, status, modifiers, created_at)
    select k.report_key, p_event,
      case when a.result->>'status' in ('placed', 'early-sign')
        and a.result->'start'->>'levelId' is not null
        and a.result->'start'->>'topicId' is not null
        then a.result->>'status' else 'clear' end,
      array_remove(array[
        case when exists (select 1 from public.workbooks where child_id = a.child_id and parent_id = a.parent_id)
          or exists (select 1 from public.child_plan_states where child_id = a.child_id and parent_id = a.parent_id and kind not in ('not_started', 'ended'))
          or exists (select 1 from public.card_setups where child_id = a.child_id
            and parent_id = a.parent_id and card_saved_at is not null)
          then 'already-has-plan' end,
        case when a.committed_start is not true and exists (
          select 1 from public.child_bank_state where child_id = a.child_id
            and parent_id = a.parent_id and start_sheet_id is not null
        ) then 'start-written' end
      ], null),
      p_time
    from public.report_event_keys k
    join public.assessment_v2_attempts a on a.id = k.attempt_id
    where k.report_key = p_key and a.parent_id = p_parent
      and a.status = 'completed' and a.child_id is not null
      and exists (select 1 from public.test_accounts where parent_id = a.parent_id)
      and not exists (select 1 from public.admin_users where user_id = a.parent_id)
    on conflict do nothing
    returning 1
  )
  select exists (select 1 from written);
$$;

create function public.record_report_event(p_parent uuid, p_key uuid, p_event text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_event is null or p_event not in ('report_viewed', 'report_call_clicked') then return false; end if;
  return public.insert_report_event(p_parent, p_key, p_event, clock_timestamp());
end $$;

revoke all on function public.insert_report_event(uuid, uuid, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.report_event_key_for(uuid, uuid), public.record_report_event(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.report_event_key_for(uuid, uuid), public.record_report_event(uuid, uuid, text)
  to service_role;

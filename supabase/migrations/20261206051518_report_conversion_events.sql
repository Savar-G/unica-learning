-- UNI-369. The report key is shared with external analytics; the attempt id is not.
set local lock_timeout = '3s';

create table public.report_event_keys (
  attempt_id uuid primary key references public.assessment_v2_attempts(id) on delete cascade,
  report_key uuid not null unique default gen_random_uuid()
);

create table public.report_events (
  id bigint generated always as identity primary key,
  report_key uuid not null references public.report_event_keys(report_key) on delete cascade,
  event text not null check (event in (
    'report_viewed', 'report_plan_started', 'report_call_clicked',
    'report_plan_failed', 'report_text_missing', 'report_start_mismatch'
  )),
  status text not null check (status in ('placed', 'early-sign', 'clear')),
  modifiers text[] not null check (modifiers <@ array['already-has-plan', 'start-written', 'rushed']),
  created_at timestamptz not null default clock_timestamp()
);

create index report_events_key_event_time on public.report_events(report_key, event, created_at);
create unique index report_views_once_per_utc_day
  on public.report_events(report_key, ((created_at at time zone 'UTC')::date))
  where event = 'report_viewed';
create unique index report_plan_started_once
  on public.report_events(report_key) where event = 'report_plan_started';

alter table public.report_event_keys enable row level security;
alter table public.report_events enable row level security;
revoke all on public.report_event_keys, public.report_events from public, anon, authenticated, service_role;
grant select on public.report_events to service_role;

-- Validate the owner before allocating or looking up a key. A detached,
-- unfinished or staff-owned attempt cannot feed the report funnel.
create function public.report_event_key_for(p_parent uuid, p_attempt uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_key uuid;
begin
  perform 1
  from public.assessment_v2_attempts a
  where a.id = p_attempt and a.parent_id = p_parent and a.child_id is not null
    and a.status = 'completed'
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
create function public.insert_report_event(p_key uuid, p_event text, p_time timestamptz)
returns boolean language sql set search_path = '' as $$
  with written as (
    insert into public.report_events(report_key, event, status, modifiers, created_at)
    select k.report_key, p_event,
      case when public.report_checkout_placement(a) then a.result->>'status' else 'clear' end,
      array_remove(array[
        case when exists (select 1 from public.workbooks where child_id = a.child_id)
          or exists (select 1 from public.child_plan_states where child_id = a.child_id and kind not in ('not_started', 'ended'))
          or exists (select 1 from public.card_setups where child_id = a.child_id
            and card_saved_at is not null and checkout_version is distinct from 'v2')
          then 'already-has-plan' end,
        case when a.committed_start is not true and exists (
          select 1 from public.child_bank_state where child_id = a.child_id and start_sheet_id is not null
        ) then 'start-written' end
      ], null),
      p_time
    from public.report_event_keys k
    join public.assessment_v2_attempts a on a.id = k.attempt_id
    where k.report_key = p_key and a.status = 'completed'
      and not exists (select 1 from public.admin_users where user_id = a.parent_id)
    on conflict do nothing
    returning 1
  )
  select exists (select 1 from written);
$$;

create function public.record_report_event(p_parent uuid, p_key uuid, p_event text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_event not in ('report_viewed', 'report_call_clicked', 'report_plan_failed', 'report_text_missing', 'report_start_mismatch')
    or not exists (
      select 1 from public.report_event_keys k
      join public.assessment_v2_attempts a on a.id = k.attempt_id
      where k.report_key = p_key and a.parent_id = p_parent
    )
  then return false; end if;
  return public.insert_report_event(p_key, p_event, clock_timestamp());
end $$;

-- Keep R7's acceptance and use only its verified card/session to attribute
-- conversion. Older registered Checkout sessions may have no analytics key.
-- A supplied key must match the accepted attempt; a wrong key never falls back.
create function public.record_report_checkout_with_events(
  p_card uuid, p_customer text, p_session text, p_metadata jsonb, p_payment_method text,
  p_saved_at timestamptz, p_plan text, p_price numeric
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  outcome jsonb;
  accepted public.report_checkout_acceptance;
  v_key uuid;
  v_parent uuid;
  v_window constant interval := interval '14 days';
begin
  outcome := public.record_report_checkout(
    p_card, p_customer, p_session, p_metadata, p_payment_method, p_saved_at, p_plan, p_price
  );

  -- This exception block is a savepoint: a telemetry failure must not roll
  -- back the saved card or change the response to the parent or Stripe.
  begin
    if outcome->>'status' = 'saved' then
      select * into accepted from public.report_checkout_acceptance
      where session_id = p_session and card_setup_id = p_card and voided_at is null;
      if found then
        if p_metadata ? 'report_event_key' then
          select report_key into v_key from public.report_event_keys
          where attempt_id = accepted.attempt_id and report_key::text = p_metadata->>'report_event_key';
        else
          select k.report_key into v_key
          from public.report_event_keys k
          join public.assessment_v2_attempts a on a.id = k.attempt_id
          join public.report_events e on e.report_key = k.report_key
          where a.child_id = accepted.child_id and e.event = 'report_viewed'
            and e.created_at between accepted.accepted_at - v_window and accepted.accepted_at
          order by e.created_at desc, e.report_key limit 1;
        end if;
        perform public.insert_report_event(v_key, 'report_plan_started', accepted.accepted_at);
        -- Compare the sheet the report's pinned topic would start on with the
        -- committed live start. An earlier attempt's start is meant to differ.
        if outcome->>'recorded' = 'true' and exists (
          select 1
          from public.assessment_v2_attempts a
          cross join lateral jsonb_array_elements(a.ladder_versions) pin
          join public.bank_snapshot_items topic on topic.snapshot_id::text = pin->>'snapshotId'
            and topic.kind = 'topic'
          join public.child_bank_state b on b.child_id = a.child_id
            and b.level_id = a.result->'start'->>'levelId'
            and b.start_sheet_id is not null and b.level_test_state <> 'passed'
          where a.id = accepted.attempt_id and a.committed_start
            and pin->>'levelId' = a.result->'start'->>'levelId'
            and topic.content->>'code' = a.result->'start'->>'topicId'
            and topic.content->'sheets'->>0 <> b.start_sheet_id
        ) then
          select report_key into v_key from public.report_event_keys where attempt_id = accepted.attempt_id;
          perform public.insert_report_event(v_key, 'report_start_mismatch', accepted.accepted_at);
        end if;
      end if;
    elsif outcome->>'status' = 'rejected' then
      -- A verified v2 session was refused by the acceptance rules (for
      -- example, a newer result landed after it was opened).
      select c.parent_id, k.report_key into v_parent, v_key
      from public.report_checkout_sessions s
      join public.card_setups c on c.id = s.card_setup_id
      join public.report_event_keys k on k.attempt_id = s.report_key
      where s.session_id = p_session and c.id = p_card and s.version = 'v2';
      if found then
        perform public.record_report_event(v_parent, v_key, 'report_plan_failed');
      end if;
    end if;
  exception when others then
    raise warning 'report checkout event write failed (%)', sqlstate;
  end;
  return outcome;
end $$;

revoke all on function public.insert_report_event(uuid, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.report_event_key_for(uuid, uuid), public.record_report_event(uuid, uuid, text),
  public.record_report_checkout_with_events(uuid, text, text, jsonb, text, timestamptz, text, numeric)
  from public, anon, authenticated;
grant execute on function public.report_event_key_for(uuid, uuid), public.record_report_event(uuid, uuid, text),
  public.record_report_checkout_with_events(uuid, text, text, jsonb, text, timestamptz, text, numeric)
  to service_role;

-- UNI-369 checkout follow-up. R7 remains the authority for acceptance.
set local lock_timeout = '3s';

alter table public.report_events
  drop constraint report_events_event_check,
  add constraint report_events_event_check check (event in (
    'report_viewed', 'report_call_clicked', 'report_call_booked',
    'report_plan_started', 'report_plan_failed', 'report_start_mismatch'
  ));

-- A later acceptance can credit the same report after an earlier one was
-- voided. Deduplicate the accepted timestamp, not the report across all time.
create unique index report_plan_started_once_per_acceptance
  on public.report_events(report_key, created_at) where event = 'report_plan_started';

create function public.record_report_checkout_failure(p_parent uuid, p_key uuid)
returns boolean language sql security definer set search_path = '' as $$
  select public.insert_report_event(p_parent, p_key, 'report_plan_failed', clock_timestamp());
$$;

create function public.record_report_checkout_with_events(
  p_card uuid, p_customer text, p_session text, p_metadata jsonb, p_payment_method text,
  p_saved_at timestamptz, p_plan text, p_price numeric, p_setup_intent text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  outcome jsonb;
  accepted public.report_checkout_acceptance;
  v_parent uuid;
  v_key uuid;
begin
  outcome := public.record_report_checkout(
    p_card, p_customer, p_session, p_metadata, p_payment_method, p_saved_at, p_plan, p_price, p_setup_intent
  );

  -- Telemetry is best effort. A ledger error cannot undo acceptance.
  begin
    if outcome->>'status' = 'saved' and outcome->>'recorded' = 'true' then
      select * into accepted from public.report_checkout_acceptance
      where session_id = p_session and card_setup_id = p_card and voided_at is null;
      if not found then return outcome; end if;

      select a.parent_id into v_parent
      from public.assessment_v2_attempts a
      join public.card_setups c on c.id = accepted.card_setup_id
        and c.parent_id = a.parent_id and c.child_id = a.child_id
      where a.id = accepted.attempt_id and a.child_id = accepted.child_id;
      if not found then return outcome; end if;

      -- A supplied key must match the accepted attempt. Only absent metadata
      -- on an older session can use another report for this child. Match the
      -- conversion query's first-view cohort and elapsed UTC window.
      if p_metadata ? 'report_event_key' then
        select report_key into v_key from public.report_event_keys
        where attempt_id = accepted.attempt_id and report_key::text = p_metadata->>'report_event_key';
      else
        select k.report_key into v_key
        from public.report_event_keys k
        join public.assessment_v2_attempts a on a.id = k.attempt_id
        cross join lateral (
          select e.id, e.created_at, e.status, e.modifiers
          from public.report_events e
          where e.report_key = k.report_key and e.event = 'report_viewed'
          order by e.created_at, e.id limit 1
        ) first_view
        where a.child_id = accepted.child_id and a.parent_id = v_parent and a.status = 'completed'
          and first_view.status <> 'clear' and not ('already-has-plan' = any(first_view.modifiers))
          and accepted.accepted_at between first_view.created_at and first_view.created_at + interval '336 hours'
        order by first_view.created_at desc, first_view.id desc limit 1;
      end if;
      perform public.insert_report_event(v_parent, v_key, 'report_plan_started', accepted.accepted_at);

      -- Diagnose a different committed sheet using the accepted attempt's own key.
      if exists (
        select 1
        from public.assessment_v2_attempts a
        cross join lateral jsonb_array_elements(a.ladder_versions) pin
        join public.bank_snapshot_items topic on topic.snapshot_id::text = pin->>'snapshotId'
          and topic.kind = 'topic'
        join public.child_bank_state b on b.child_id = a.child_id and b.parent_id = a.parent_id
          and b.level_id = a.result->'start'->>'levelId'
          and b.start_sheet_id is not null and b.level_test_state <> 'passed'
        where a.id = accepted.attempt_id and a.committed_start
          and pin->>'levelId' = a.result->'start'->>'levelId'
          and topic.content->>'code' = a.result->'start'->>'topicId'
          and topic.content->'sheets'->>0 <> b.start_sheet_id
      ) then
        select report_key into v_key from public.report_event_keys where attempt_id = accepted.attempt_id;
        perform public.insert_report_event(v_parent, v_key, 'report_start_mismatch', accepted.accepted_at);
      end if;
    elsif outcome->>'status' = 'refused' and outcome->>'alerted' = 'true' then
      -- Only R7's first durable refusal can emit this diagnostic.
      select a.parent_id, k.report_key into v_parent, v_key
      from public.card_setup_alerts a
      join public.report_event_keys k on k.attempt_id = a.v2_attempt_id
      where a.checkout_session_id = p_session and a.card_setup_id = p_card
        and (not (p_metadata ? 'report_event_key') or p_metadata->>'report_event_key' = k.report_key::text);
      if found then
        perform public.record_report_checkout_failure(v_parent, v_key);
      end if;
    end if;
  exception when others then
    raise warning 'report checkout event write failed (%)', sqlstate;
  end;
  return outcome;
end $$;

revoke all on function public.record_report_checkout_failure(uuid, uuid),
  public.record_report_checkout_with_events(uuid, text, text, jsonb, text, timestamptz, text, numeric, text)
  from public, anon, authenticated;
grant execute on function public.record_report_checkout_failure(uuid, uuid),
  public.record_report_checkout_with_events(uuid, text, text, jsonb, text, timestamptz, text, numeric, text)
  to service_role;

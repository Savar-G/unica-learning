-- UNI-360: a card Stripe saved from a report is recorded only while that report still offers the plan, and the check
-- holds the same locks as the write.
--
-- The purchase decision stays in the app (src/lib/assessment-v2-report/purchase.ts, the one source). The app reads the
-- decision's inputs (the child's country and province, the v2 attempt's state), decides, and then calls
-- record_report_card_v1 with those inputs and its answer. The function locks, in the order of LOCK_ORDER.md:
--   1. public.parents FOR SHARE (rank 3), as update_child_region and the v2 claim do;
--   2. public.assessment_v2_attempts FOR SHARE (rank 5), the attempt the decision read, when there is one;
--   3. public.children FOR NO KEY UPDATE (rank 6), the child whose region the decision read;
--   4. the card_setups row (after rank 6; nothing locks card_setups and then a child).
-- Under those locks it compares the inputs with the rows. A difference answers 'changed' and writes nothing: the app reads
-- again and decides again. Otherwise it writes the app's answer: the saved mark when the plan is offered, or one
-- card_setup_alerts row when it is not. A region write (update_child_region, the v2 claim, Add child) waits on the child
-- lock, so the region cannot change between the compare and the write.
--
-- A refused card is not kept: Stripe attached it to the customer before this check, so the app then detaches it from the
-- customer (unless a plan uses it; report_card_methods_in_use_v1 names the cards the site recorded for a plan). A refused
-- session therefore stays refused: it is never recorded later, even when the report offers the plan again.
--
-- Additive only: one new table, one new nullable column (card_setups.card_saved_session) and new functions.
-- admin_health_v1 stays as it is for the live page until it moves to v2.

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- A card Stripe saved that the site refused to record because the report no longer offered the plan. One row per
-- Checkout Session: the thank-you page, the report's check, the plan click and the welcome sweep can all meet the same
-- session, and only the first writes. Service-only: only the security definer functions below read or write it.
create table public.card_setup_alerts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  parent_id uuid not null references public.parents (id) on delete cascade,
  child_id uuid not null references public.children (id) on delete cascade,
  card_setup_id uuid not null references public.card_setups (id) on delete cascade,
  checkout_session_id text not null unique check (char_length(checkout_session_id) between 1 and 200),
  setup_intent_id text check (setup_intent_id is null or char_length(setup_intent_id) <= 200),
  v2_attempt_id uuid,
  reason text not null check (reason in ('offer_ended')),
  detail text check (detail is null or char_length(detail) <= 40),
  resolved_at timestamptz,
  resolved_by uuid
);
create index card_setup_alerts_open_idx on public.card_setup_alerts (created_at) where resolved_at is null;
create index card_setup_alerts_parent_idx on public.card_setup_alerts (parent_id);
create index card_setup_alerts_child_idx on public.card_setup_alerts (child_id);
create index card_setup_alerts_card_idx on public.card_setup_alerts (card_setup_id);
alter table public.card_setup_alerts enable row level security;
revoke all on table public.card_setup_alerts from public, anon, authenticated, service_role;

-- The Checkout Session whose card record_report_card_v1 recorded. A second session for the same row is a different card:
-- it is checked against the report on its own, and refused with an alert when the report no longer offers the plan. Null
-- on rows saved before this migration: their session is not known, so a session is checked but never changes the row.
-- A nullable column with no default changes only the catalog.
alter table public.card_setups add column card_saved_session text
  check (card_saved_session is null or char_length(card_saved_session) between 1 and 200);

-- The one way a card from a report is marked saved (UNI-360). Answers jsonb:
--   {status: 'no_match'}                       no row has this ref and customer;
--   {status: 'unavailable'}                    the family or child is being deleted;
--   {status: 'changed'}                        an input of the decision differs now: nothing written, decide again;
--   {status: 'saved', recorded, plan, price,   the row is saved (recorded: by this call; legacy_unverified: a row saved
--    legacy_unverified}                        before card_saved_session existed, and this session is not offered now);
--   {status: 'refused', alerted, saved_before} not offered: nothing recorded (alerted: this call wrote the alert;
--                                              saved_before: the row was saved before by another session's card).
-- A row saved before stays saved whatever the decision: the first record wins. The session that saved it answers 'saved'
-- again at once. Another session is checked as a new card: offered answers 'saved' (recorded false), not offered writes
-- that session's alert and answers 'refused'. A session refused before (it has an alert) answers 'refused' again even
-- when the report offers the plan now: the app removed its card from the customer.
-- A row saved before card_saved_session existed (legacy, null session) is never changed here, and the app removes nothing
-- for it: which session saved it is not known. Its sessions are checked all the same: offered answers 'saved'; not
-- offered writes that session's alert for the team and answers 'saved' with legacy_unverified.
-- p_attempt null: no v2 attempt was read (a v1 report's stored call to action, which never changes).
-- p_check_region false: the decision did not read the child's region (v1), so it is not compared.
create function public.record_report_card_v1(
  p_card uuid, p_customer text, p_saved_at timestamptz, p_plan text, p_price numeric,
  p_session text, p_setup_intent text, p_offered boolean, p_detail text,
  p_attempt uuid, p_report_only boolean, p_check_region boolean, p_country text, p_province text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_parent uuid;
  v_child uuid;
  v_deleting timestamptz;
  v_status text;
  v_attempt_parent uuid;
  v_attempt_child uuid;
  v_report_only boolean;
  v_country text;
  v_province text;
  v_saved timestamptz;
  v_saved_session text;
  v_plan text;
  v_price numeric;
begin
  if p_card is null or p_customer is null or p_saved_at is null or p_session is null or p_offered is null or p_check_region is null
    or (p_attempt is not null and p_report_only is null) then
    raise exception 'invalid_card_record' using errcode = '22023';
  end if;
  -- Which family and child the card belongs to. Both columns never change, so this read takes no lock.
  select parent_id, child_id into v_parent, v_child from public.card_setups where id = p_card and stripe_customer_id = p_customer;
  if v_parent is null then return jsonb_build_object('status', 'no_match'); end if;

  -- Rank 3.
  select deletion_requested_at into v_deleting from public.parents where id = v_parent for share;
  if not found or v_deleting is not null or exists (select 1 from public.family_deletions where parent_id = v_parent) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  -- Rank 5: the attempt the decision read. A missing attempt reads as changed, so the app decides again.
  if p_attempt is not null then
    select status, parent_id, child_id, report_only into v_status, v_attempt_parent, v_attempt_child, v_report_only
    from public.assessment_v2_attempts where id = p_attempt for share;
  end if;

  -- Rank 6: the child whose region the decision read. Region writes wait here until this transaction ends.
  select country, province into v_country, v_province
  from public.children where id = v_child and parent_id = v_parent for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = v_child) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  -- The card row, under the child lock.
  select card_saved_at, card_saved_session, plan, price into v_saved, v_saved_session, v_plan, v_price
  from public.card_setups where id = p_card and stripe_customer_id = p_customer for no key update;
  if v_plan is null then return jsonb_build_object('status', 'no_match'); end if;
  if v_saved is not null and v_saved_session = p_session then
    return jsonb_build_object('status', 'saved', 'recorded', false, 'plan', v_plan, 'price', v_price);
  end if;

  -- The decision's inputs, as the app read them.
  if p_attempt is not null and (v_status is distinct from 'completed' or v_attempt_parent is distinct from v_parent
    or v_attempt_child is distinct from v_child or v_report_only is distinct from p_report_only) then
    return jsonb_build_object('status', 'changed');
  end if;
  if p_check_region and (v_country is distinct from p_country or v_province is distinct from p_province) then
    return jsonb_build_object('status', 'changed');
  end if;

  -- A legacy saved row (no session kept): the row stays as it is, and a session the report does not offer gets its alert.
  if v_saved is not null and v_saved_session is null then
    if not p_offered then
      insert into public.card_setup_alerts (parent_id, child_id, card_setup_id, checkout_session_id, setup_intent_id, v2_attempt_id, reason, detail)
      values (v_parent, v_child, p_card, p_session, p_setup_intent, p_attempt, 'offer_ended', left(p_detail, 40))
      on conflict (checkout_session_id) do nothing;
    end if;
    return jsonb_build_object('status', 'saved', 'recorded', false, 'plan', v_plan, 'price', v_price, 'legacy_unverified', not p_offered);
  end if;

  -- Not offered, or refused before (its card was removed from the customer): refused, with one alert per session.
  if not p_offered or exists (select 1 from public.card_setup_alerts where checkout_session_id = p_session) then
    insert into public.card_setup_alerts (parent_id, child_id, card_setup_id, checkout_session_id, setup_intent_id, v2_attempt_id, reason, detail)
    values (v_parent, v_child, p_card, p_session, p_setup_intent, p_attempt, 'offer_ended', left(p_detail, 40))
    on conflict (checkout_session_id) do nothing;
    return jsonb_build_object('status', 'refused', 'alerted', found, 'saved_before', v_saved is not null);
  end if;
  -- Another session's card on a saved row, and the report offers the plan: the row and its plan stay as they are.
  if v_saved is not null then
    return jsonb_build_object('status', 'saved', 'recorded', false, 'plan', v_plan, 'price', v_price);
  end if;

  update public.card_setups
  set card_saved_at = p_saved_at, card_saved_session = p_session, plan = coalesce(p_plan, plan), price = coalesce(p_price, price),
    updated_at = now()
  where id = p_card and card_saved_at is null
  returning plan, price into v_plan, v_price;
  return jsonb_build_object('status', 'saved', 'recorded', true, 'plan', v_plan, 'price', v_price);
end $$;
revoke all on function public.record_report_card_v1(uuid, text, timestamptz, text, numeric, text, text, boolean, text, uuid, boolean, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.record_report_card_v1(uuid, text, timestamptz, text, numeric, text, text, boolean, text, uuid, boolean, boolean, text, text)
  to service_role;

-- The payment methods the site recorded for a plan on this customer's card rows: each plan start's card (plan_starts) and
-- each card update's card (child_card_updates). The app never removes one of these from the customer when it removes a
-- refused card. Read only; service-only.
create function public.report_card_methods_in_use_v1(p_customer text) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct m.id), '{}'::text[]) from (
    select s.payment_method_id as id from public.plan_starts s
    join public.card_setups c on c.id = s.card_setup_id where c.stripe_customer_id = p_customer
    union all
    select u.payment_method_id from public.child_card_updates u
    join public.card_setups c on c.child_id = u.child_id where c.stripe_customer_id = p_customer and u.payment_method_id is not null
  ) m;
$$;
revoke all on function public.report_card_methods_in_use_v1(text) from public, anon, authenticated;
grant execute on function public.report_card_methods_in_use_v1(text) to service_role;

-- The alerts for /admin/card-alerts: every open alert (no limit, so each one Health counts has its Resolve button), and
-- the newest 200 resolved in the last 30 days. Test families (marked tests and admin accounts) follow the "Show test
-- families" switch: left out unless p_with_tests.
create function public.admin_card_setup_alerts(p_with_tests boolean default false)
returns table (
  alert_id uuid, alert_at timestamptz, alert_parent uuid, alert_child uuid, alert_card uuid, parent_name text, child_name text,
  session_id text, setup_intent text, alert_reason text, alert_detail text, alert_resolved_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_with_tests is null then raise exception 'alerts_tests'; end if;
  return query
  with shown as (
    select a.* from public.card_setup_alerts a
    where p_with_tests or (
      not exists (select 1 from public.test_accounts t where t.parent_id = a.parent_id)
      and not exists (select 1 from public.admin_team_ids() as team(id) where team.id = a.parent_id)
    )
  ), picked as (
    (select * from shown where resolved_at is null)
    union all
    (select * from shown where resolved_at >= now() - interval '30 days' order by resolved_at desc limit 200)
  )
  select a.id, a.created_at, a.parent_id, a.child_id, a.card_setup_id, p.name, c.first_name,
    a.checkout_session_id, a.setup_intent_id, a.reason, a.detail, a.resolved_at
  from picked a
  join public.parents p on p.id = a.parent_id
  join public.children c on c.id = a.child_id
  order by (a.resolved_at is null) desc, a.created_at desc;
end $$;
revoke all on function public.admin_card_setup_alerts(boolean) from public, anon;
grant execute on function public.admin_card_setup_alerts(boolean) to authenticated;

-- An admin marks an alert resolved after their own follow-up. False when it is not an open alert.
create function public.admin_resolve_card_setup_alert(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  update public.card_setup_alerts set resolved_at = now(), resolved_by = auth.uid() where id = p_id and resolved_at is null;
  return found;
end $$;
revoke all on function public.admin_resolve_card_setup_alert(uuid) from public, anon;
grant execute on function public.admin_resolve_card_setup_alert(uuid) to authenticated;

-- "What to fix" with one more measure: card_refused, the open card alerts (a waiting measure, like feedback_new: n7 and
-- n30 are the alerts open now, d7 and d30 the alerts written in each window, `at` the oldest open one). Same test family
-- rule as admin_health_v1. admin_health_v1 is unchanged, so the live page keeps working until it calls this one.
create function public.admin_health_v2(p_with_tests boolean default false)
returns table (key text, n7 bigint, d7 bigint, n30 bigint, d30 bigint, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  t7 timestamptz := now() - interval '7 days';
  t30 timestamptz := now() - interval '30 days';
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_with_tests is null then raise exception 'health_tests'; end if;
  return query
  select h.key, h.n7, h.d7, h.n30, h.d30, h.at from public.admin_health_v1(p_with_tests) h
  union all
  select 'card_refused'::text,
    count(*) filter (where a.resolved_at is null),
    count(*) filter (where a.created_at >= t7),
    count(*) filter (where a.resolved_at is null),
    count(*) filter (where a.created_at >= t30),
    min(a.created_at) filter (where a.resolved_at is null)
  from public.card_setup_alerts a
  where (a.resolved_at is null or a.created_at >= t30)
    and (p_with_tests or (
      not exists (select 1 from public.test_accounts t where t.parent_id = a.parent_id)
      and not exists (select 1 from public.admin_team_ids() as team(id) where team.id = a.parent_id)
    ));
end $$;
revoke all on function public.admin_health_v2(boolean) from public, anon;
grant execute on function public.admin_health_v2(boolean) to authenticated;

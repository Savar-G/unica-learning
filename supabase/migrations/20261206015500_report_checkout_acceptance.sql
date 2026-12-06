-- UNI-367. Checkout is setup-only. The card, acceptance and (if needed) R2's
-- start commit together. A subscription still waits for confirmed delivery.
set local lock_timeout = '3s';

alter table public.card_setups add column checkout_version text;
-- The new completion transaction sets the version. Older saves can be v1 or v2.

create table public.report_checkout_sessions (
  session_id text primary key,
  card_setup_id uuid not null references public.card_setups(id) on delete cascade,
  version text not null check (version in ('v1', 'v2')),
  report_key uuid not null,
  created_at timestamptz not null default now()
);
create index report_checkout_sessions_card_idx on public.report_checkout_sessions(card_setup_id);
alter table public.report_checkout_sessions enable row level security;
revoke all on public.report_checkout_sessions from public, anon, authenticated, service_role;

create table public.report_checkout_acceptance (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.children(id) on delete cascade,
  attempt_id uuid not null,
  report_key uuid not null,
  card_setup_id uuid not null references public.card_setups(id) on delete cascade,
  session_id text not null unique references public.report_checkout_sessions(session_id) on delete cascade,
  payment_method_id text not null,
  plan_inputs_hash text not null,
  accepted_at timestamptz not null default now(),
  voided_at timestamptz,
  finalized_at timestamptz,
  check (voided_at is null or finalized_at is null)
);
create unique index report_checkout_one_active on public.report_checkout_acceptance(child_id) where voided_at is null;
create index report_checkout_acceptance_card_idx on public.report_checkout_acceptance(card_setup_id);
alter table public.report_checkout_acceptance enable row level security;
revoke all on public.report_checkout_acceptance from public, anon, authenticated, service_role;

create index assessment_v2_latest_finished_checkout on public.assessment_v2_attempts
  (child_id, completed_at desc nulls last, id desc) where status = 'completed' and child_id is not null;

-- These facts are used at the report, at acceptance, and again at book creation.
-- report_only can also mean there is already a committed start, which is reusable
-- until Workbook 1 is made. The current book/plan rows determine eligibility.
create function public.report_checkout_eligible(p_child uuid)
returns boolean language sql set search_path = '' as $$
  select exists (
    select 1 from public.children c join public.parents p on p.id = c.parent_id
    where c.id = p_child and p.deletion_requested_at is null
      and (c.country = 'CA' or (c.country is null and c.province in ('BC','AB','SK','MB','ON')))
      -- Pre-launch limit. Lift this with the R2 start write and publish_v2_workbook.
      and exists (select 1 from public.test_accounts t where t.parent_id = p.id)
  )
  and not exists (select 1 from public.child_deletions where child_id = p_child)
  and not exists (select 1 from public.workbooks where child_id = p_child)
  and not exists (select 1 from public.child_plan_states where child_id = p_child and kind not in ('not_started','ended'))
  and not exists (
    select 1 from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
    where c.child_id = p_child and s.state = 'open'
  )
  and not exists (
    select 1 from public.card_setups where child_id = p_child and card_saved_at is not null
      and checkout_version is distinct from 'v2'
  );
$$;

create function public.report_checkout_latest(p_child uuid)
returns public.assessment_v2_attempts language sql set search_path = '' as $$
  select a from public.assessment_v2_attempts a
  where a.child_id = p_child and a.status = 'completed'
  order by a.completed_at desc nulls last, a.id desc limit 1;
$$;

create function public.report_checkout_placement(p_attempt public.assessment_v2_attempts)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_attempt.result->>'status' in ('placed', 'early-sign')
    and p_attempt.result->'start'->>'levelId' is not null
    and p_attempt.result->'start'->>'topicId' is not null, false);
$$;

-- Resolve the committed start first. Otherwise resolve the first sheet of
-- this result's start topic in the current live snapshot only when R2 can
-- still decide the attempt. Marking a family as test never reopens a decision.
create function public.report_checkout_start(p_attempt public.assessment_v2_attempts)
returns table(level_id text, sheet_id text, snapshot_hash text)
language sql set search_path = '' as $$
  select l.id, sheet.key, s.content_hash
  from (select 1) seed
  left join public.child_bank_state b on b.child_id = p_attempt.child_id
    and b.start_sheet_id is not null and b.level_test_state <> 'passed'
  join public.bank_levels l on l.id = coalesce(b.level_id, p_attempt.result->'start'->>'levelId') and l.status = 'live'
  cross join lateral (
    select id, content_hash from public.bank_snapshots where bank_snapshots.level_id = l.id order by version desc limit 1
  ) s
  left join public.bank_snapshot_items topic on b.start_sheet_id is null and topic.snapshot_id = s.id
    and topic.kind = 'topic' and topic.content->>'code' = p_attempt.result->'start'->>'topicId'
  join public.bank_snapshot_items sheet on sheet.snapshot_id = s.id and sheet.kind = 'sheet'
    and sheet.key = coalesce(b.start_sheet_id, topic.content->'sheets'->>0)
  where b.start_sheet_id is not null or p_attempt.start_outcome is null;
$$;

create function public.report_checkout_status(p_parent uuid, p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.assessment_v2_attempts;
  latest public.assessment_v2_attempts;
begin
  select * into a from public.assessment_v2_attempts where id = p_attempt and parent_id = p_parent and status = 'completed';
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  latest := public.report_checkout_latest(a.child_id);
  if latest.id is distinct from a.id or not public.report_checkout_placement(a)
    or not public.report_checkout_eligible(a.child_id) then
    return jsonb_build_object('status', 'redirect', 'reportId', latest.id);
  end if;
  if exists (select 1 from public.report_checkout_acceptance where child_id = a.child_id and voided_at is null) then
    return jsonb_build_object('status', 'saved');
  end if;
  if not exists (select 1 from public.report_checkout_start(a)) then
    return jsonb_build_object('status', 'redirect', 'reportId', latest.id);
  end if;
  return jsonb_build_object('status', 'eligible');
end $$;

-- Attach the session before handing its URL to the parent. The version belongs
-- to the session, since both versions can share the same unsaved card row.
create function public.register_report_checkout(p_card uuid, p_customer text, p_session text, p_version text, p_report uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.card_setups;
  decision jsonb;
begin
  select * into c from public.card_setups where id = p_card and stripe_customer_id = p_customer;
  if not found then raise exception 'checkout customer mismatch'; end if;
  if p_version = 'v2' then
    perform 1 from public.parents where id = c.parent_id and deletion_requested_at is null for share;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    perform 1 from public.children where id = c.child_id and parent_id = c.parent_id for no key update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || c.child_id::text, 0));
    decision := public.report_checkout_status(c.parent_id, p_report);
    if decision->>'status' <> 'eligible' then return decision; end if;
    if not exists (select 1 from public.assessment_v2_attempts where id = p_report and child_id = c.child_id) then
      raise exception 'checkout attempt mismatch';
    end if;
  elsif not exists (select 1 from public.reports where id = p_report and child_id = c.child_id and parent_id = c.parent_id) then
    raise exception 'checkout report mismatch';
  end if;
  insert into public.report_checkout_sessions(session_id, card_setup_id, version, report_key)
  values (p_session, p_card, p_version, p_report);
  return jsonb_build_object('status', 'eligible');
end $$;

create function public.record_report_checkout(
  p_card uuid, p_customer text, p_session text, p_metadata jsonb, p_payment_method text,
  p_saved_at timestamptz, p_plan text, p_price numeric
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.card_setups;
  session public.report_checkout_sessions;
  a public.assessment_v2_attempts;
  latest public.assessment_v2_attempts;
  acceptance public.report_checkout_acceptance;
  start record;
  committed jsonb;
  result jsonb;
  version text := coalesce(p_metadata->>'checkout_version', case when p_metadata ? 'v2_attempt_id' then 'v2' else 'v1' end);
begin
  select * into c from public.card_setups where id = p_card and stripe_customer_id = p_customer;
  if not found then return jsonb_build_object('status', 'ignored'); end if;
  perform 1 from public.parents where id = c.parent_id and deletion_requested_at is null for share;
  if not found then return jsonb_build_object('status', 'ignored'); end if;

  select * into session from public.report_checkout_sessions where session_id = p_session;
  if found and (session.card_setup_id <> p_card or session.version <> version
    or session.report_key::text is distinct from p_metadata->>'report_key')
  then return jsonb_build_object('status', 'ignored'); end if;
  if version = 'v2' then
    -- R2 and attempt completion take the attempt before the child.
    if session.session_id is not null then
      select * into a from public.assessment_v2_attempts
        where id = session.report_key and parent_id = c.parent_id and child_id = c.child_id and status = 'completed' for update;
    end if;
  elsif version <> 'v1' or p_metadata ? 'v2_attempt_id'
    or (p_metadata ? 'checkout_version' and session.session_id is null)
  then return jsonb_build_object('status', 'ignored'); end if;

  perform 1 from public.children where id = c.child_id and parent_id = c.parent_id for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = c.child_id) then
    return jsonb_build_object('status', 'ignored');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || c.child_id::text, 0));
  select * into c from public.card_setups where id = p_card and stripe_customer_id = p_customer for update;
  if not found then return jsonb_build_object('status', 'ignored'); end if;

  if version = 'v2' then
    latest := public.report_checkout_latest(c.child_id);
    result := jsonb_build_object('status', 'rejected', 'reportId', latest.id);
    select * into acceptance from public.report_checkout_acceptance where child_id = c.child_id and voided_at is null;
    if acceptance.session_id = p_session and c.card_saved_at is not null then
      -- A return from an older report's Checkout, after a newer one was placed: keep the accepted card, open the current report.
      if session.report_key is distinct from latest.id then return result; end if;
      return jsonb_build_object('status', 'saved', 'plan', c.plan, 'recorded', false);
    end if;
    if a.id is null or a.id is distinct from latest.id or not public.report_checkout_placement(a)
      or not public.report_checkout_eligible(c.child_id) or c.card_saved_at is not null
      or p_metadata->>'v2_attempt_id' is distinct from a.id::text or p_metadata->>'source' is distinct from 'report'
      or p_metadata->>'parent_id' is distinct from c.parent_id::text or p_metadata->>'child_id' is distinct from c.child_id::text
      or nullif(p_payment_method, '') is null or (p_plan is null or p_plan not in ('one','both')) or coalesce(p_price, 0) <= 0
      or exists (select 1 from public.report_checkout_acceptance where session_id = p_session)
    then return result; end if;

    -- Same advisory order as R2. Hold the bank while resolving the live sheet
    -- and committing it. A snapshot-only change can use the current sheet.
    perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || c.child_id::text, 0));
    perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
    select * into start from public.report_checkout_start(a);
    if not found then return result; end if;
    if not exists (select 1 from public.child_bank_state where child_id = c.child_id
      and start_sheet_id is not null and level_test_state <> 'passed') then
      committed := public.assessment_v2_commit_start(a.id, start.sheet_id, start.snapshot_hash);
      if committed->>'outcome' is distinct from 'written' or committed->>'already' is distinct from 'false' then return result; end if;
    end if;

    insert into public.report_checkout_acceptance(child_id, attempt_id, report_key, card_setup_id, session_id, payment_method_id, plan_inputs_hash)
    values (c.child_id, a.id, session.report_key, c.id, session.session_id, p_payment_method,
      encode(sha256(convert_to(jsonb_build_array(start.level_id, start.sheet_id, start.snapshot_hash)::text, 'UTF8')), 'hex'));
    -- The accepted card is now the child's newest card. A card from an earlier signed-in update must not win the card
    -- comparison (#554) after the plan starts, in the start, the webhook or the sweep. Same cut-off as report_checkout_billing:
    -- only an update that began at or after the acceptance replaces it. The comparison then brings Stripe to this card.
    -- A child with no row yet gets one, so the start, the webhook and the sweep can repair a different Stripe default too.
    insert into public.child_card_updates as u (child_id, parent_id, session_id, session_created_at, payment_method_id, applied_at, needs_repair)
    values (c.child_id, c.parent_id, p_session,
      -- Whole seconds, as Stripe stamps a Checkout Session, and just below the acceptance's own second: an update created at
      -- or after the acceptance (the comparison above and record_card_update use that second) always wins the row check.
      least(date_trunc('second', coalesce(p_saved_at, clock_timestamp())), date_trunc('second', now()) - interval '1 microsecond'),
      p_payment_method, null, true)
    on conflict (child_id) do update set session_id = excluded.session_id, session_created_at = excluded.session_created_at,
      payment_method_id = excluded.payment_method_id, applied_at = null, needs_repair = true, updated_at = now()
    where u.session_created_at is null or u.session_created_at < date_trunc('second', now());
  elsif c.card_saved_at is not null then
    return jsonb_build_object('status', 'saved', 'plan', c.plan, 'recorded', false);
  end if;

  update public.card_setups
  set card_saved_at = p_saved_at, checkout_version = version,
    report_id = case when version = 'v2' then null
      else coalesce((select id from public.reports where child_id = c.child_id and parent_id = c.parent_id
        and id::text = coalesce(session.report_key::text, p_metadata->>'report_id')), c.report_id) end,
    plan = coalesce(nullif(p_plan, ''), c.plan), price = coalesce(nullif(p_price, 0), c.price), updated_at = now()
  where id = c.id returning plan into c.plan;
  return jsonb_build_object('status', 'saved', 'plan', c.plan, 'recorded', true);
end $$;

-- An old deployment may still see a new Session during version skew. It cannot
-- turn its evidence into a v1 saved card on the shared row.
create function public.guard_report_card_saved()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.card_saved_at is null and new.card_saved_at is not null and new.checkout_version is not distinct from old.checkout_version
    and exists (select 1 from public.report_checkout_sessions where card_setup_id = new.id and version = 'v2')
    and not exists (select 1 from public.report_checkout_acceptance where card_setup_id = new.id and voided_at is null)
  then raise exception 'report_checkout_record_required'; end if;
  return new;
end $$;
create trigger guard_report_card_saved before update of card_saved_at on public.card_setups
for each row execute function public.guard_report_card_saved();

create function public.void_report_checkout(p_child uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  card uuid;
  voided text;
begin
  update public.report_checkout_acceptance set voided_at = now()
  where child_id = p_child and voided_at is null and finalized_at is null returning card_setup_id, session_id into card, voided;
  if found then
    update public.card_setups set card_saved_at = null, updated_at = now() where id = card;
    -- The acceptance wrote its card as the child's newest card. Once voided, that card must not return through the card
    -- comparison (the sweep or a later start). Remove the row only while it still holds the voided session: a signed-in
    -- update made after the acceptance replaced it and stays.
    delete from public.child_card_updates where child_id = p_child and session_id = voided;
  end if;
end $$;

-- Serialize assessment completion with checkout and book creation. This
-- trigger takes only the checkout lock after the family and the attempt:
-- the owned-attempt start route can already hold the child while expiring
-- an old attempt. No child lock is needed to void the acceptance.
create function public.recheck_report_checkout_after_attempt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  latest public.assessment_v2_attempts;
begin
  if new.status <> 'completed' or new.child_id is null then return new; end if;
  perform 1 from public.parents where id = new.parent_id for share;
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || new.child_id::text, 0));
  latest := public.report_checkout_latest(new.child_id);
  if not public.report_checkout_placement(latest) or not public.report_checkout_eligible(new.child_id) then
    perform public.void_report_checkout(new.child_id);
  end if;
  return new;
end $$;
create trigger recheck_report_checkout_after_attempt
after insert or update of status, child_id on public.assessment_v2_attempts
for each row execute function public.recheck_report_checkout_after_attempt();

-- A region change or an independently activated plan also makes a pending
-- checkout ineligible. Final acceptance is unaffected.
create function public.recheck_report_checkout_after_eligibility_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  child uuid := case when tg_table_name = 'children' then (to_jsonb(new)->>'id')::uuid
    else (to_jsonb(new)->>'child_id')::uuid end;
  parent uuid := (to_jsonb(new)->>'parent_id')::uuid;
begin
  if tg_table_name = 'child_plan_states' then
    perform 1 from public.parents where id = parent for share;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || child::text, 0));
  if not public.report_checkout_eligible(child) then perform public.void_report_checkout(child); end if;
  return new;
end $$;
create trigger recheck_report_checkout_after_region_change after update of province, country on public.children
for each row when (old.province is distinct from new.province or old.country is distinct from new.country)
execute function public.recheck_report_checkout_after_eligibility_change();
create trigger recheck_report_checkout_after_active_plan after insert or update of kind on public.child_plan_states
for each row when (new.kind not in ('not_started', 'ended'))
execute function public.recheck_report_checkout_after_eligibility_change();

-- Removing the test-family marker is a loss of eligibility too (until the launch migration lifts the limit). Void a pending
-- acceptance, under the family lock and the checkout lock like the other rechecks; a finalized one is unchanged.
create function public.recheck_report_checkout_after_test_unmark()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  kid uuid;
begin
  perform 1 from public.parents where id = old.parent_id for share;
  for kid in select id from public.children where parent_id = old.parent_id order by id loop
    perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || kid::text, 0));
    if not public.report_checkout_eligible(kid) then perform public.void_report_checkout(kid); end if;
  end loop;
  return old;
end $$;
create trigger recheck_report_checkout_after_test_unmark after delete on public.test_accounts
for each row execute function public.recheck_report_checkout_after_test_unmark();

-- V1 book creation invalidates pending consent. V2 Workbook 1 produced for
-- the report finalizes it in the same transaction. Existing test-book tools
-- can still make a book for children who have never used report checkout.
create function public.finalize_report_checkout_with_book()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  latest public.assessment_v2_attempts;
begin
  perform 1 from public.parents where id = new.parent_id for share;
  perform 1 from public.children where id = new.child_id for no key update;
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || new.child_id::text, 0));
  if new.generator <> 'v2' then
    perform public.void_report_checkout(new.child_id);
  elsif new.number = 1 and exists (
    select 1 from public.card_setups c join public.report_checkout_sessions s on s.card_setup_id = c.id
    where c.child_id = new.child_id and s.version = 'v2'
  ) then
    latest := public.report_checkout_latest(new.child_id);
    if not public.report_checkout_placement(latest) or not public.report_checkout_eligible(new.child_id) then
      raise exception 'report_checkout_ineligible' using errcode = 'PT409';
    end if;
    update public.report_checkout_acceptance set finalized_at = now()
    where child_id = new.child_id and voided_at is null and finalized_at is null;
    if not found then raise exception 'report_checkout_acceptance_required' using errcode = 'PT409'; end if;
  end if;
  return new;
end $$;
create trigger finalize_report_checkout_with_book before insert on public.workbooks
for each row execute function public.finalize_report_checkout_with_book();

create function public.report_checkout_billing(p_card uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select case
    -- A registered v2 session is enough to require acceptance for an unversioned row.
    -- The admin route checks Stripe for older saves with no registered session. A recorded v1 version is authoritative
    -- (explicit): a refused v2 attempt can leave its marker on the shared Stripe customer, and that proves nothing.
    when c.checkout_version is distinct from 'v2' and not (
      c.checkout_version is null and exists (
        select 1 from public.report_checkout_sessions s where s.card_setup_id = c.id and s.version = 'v2'
      )
    ) then case when c.checkout_version = 'v1' then jsonb_build_object('status', 'legacy', 'explicit', true)
      else jsonb_build_object('status', 'legacy') end
    when a.id is null then jsonb_build_object('status', 'refused')
    -- The accepted method, unless a signed-in card update began at or after the acceptance.
    -- A saved row from before it never overrides the parent's choice. Whole seconds, like Stripe's session times.
    else jsonb_build_object('status', 'final', 'id', a.id, 'paymentMethod', coalesce(
      (select u.payment_method_id from public.child_card_updates u
        where u.child_id = c.child_id and u.payment_method_id is not null
          and u.session_created_at >= date_trunc('second', a.accepted_at)),
      a.payment_method_id)) end
  from public.card_setups c
  left join public.report_checkout_acceptance a on a.card_setup_id = c.id and a.child_id = c.child_id
    and a.voided_at is null and a.finalized_at is not null
  where c.id = p_card;
$$;

-- Also guard admission at the database boundary (including older deployments).
-- An already admitted generation keeps its immutable key and payment method.
create function public.guard_report_checkout_billing()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  billing jsonb := public.report_checkout_billing(new.card_setup_id);
begin
  if billing->>'status' = 'refused' then raise exception 'report_checkout_acceptance_required' using errcode = 'PT409'; end if;
  if billing->>'status' = 'final' and new.purpose = 'initial' then
    -- One rule for the start and this guard: the method report_checkout_billing names.
    if new.payment_method_id is distinct from billing->>'paymentMethod'
      or new.start_key is distinct from ('report-plan-' || (billing->>'id') || '-' || new.generation)
    then raise exception 'report_checkout_payment_method_changed' using errcode = 'PT409'; end if;
  end if;
  return new;
end $$;
create trigger guard_report_checkout_billing before insert on public.plan_starts
for each row execute function public.guard_report_checkout_billing();

revoke all on function public.report_checkout_eligible(uuid), public.report_checkout_latest(uuid),
  public.report_checkout_placement(public.assessment_v2_attempts), public.report_checkout_start(public.assessment_v2_attempts),
  public.void_report_checkout(uuid), public.recheck_report_checkout_after_attempt(),
  public.recheck_report_checkout_after_eligibility_change(), public.recheck_report_checkout_after_test_unmark(),
  public.finalize_report_checkout_with_book(), public.guard_report_card_saved(), public.guard_report_checkout_billing()
from public, anon, authenticated, service_role;
revoke all on function public.report_checkout_status(uuid,uuid), public.register_report_checkout(uuid,text,text,text,uuid),
  public.record_report_checkout(uuid,text,text,jsonb,text,timestamptz,text,numeric), public.report_checkout_billing(uuid)
from public, anon, authenticated;
grant execute on function public.report_checkout_status(uuid,uuid), public.register_report_checkout(uuid,text,text,text,uuid),
  public.record_report_checkout(uuid,text,text,jsonb,text,timestamptz,text,numeric), public.report_checkout_billing(uuid)
to service_role;

-- Fair recovery for v2 sessions, including test families. The welcome job's
-- v1 email exclusions still apply to email delivery.
create function public.due_report_checkouts(p_limit integer)
returns table(id uuid, stripe_customer_id text) language sql security definer set search_path = '' as $$
  select c.id, c.stripe_customer_id from public.card_setups c
  join public.parents p on p.id = c.parent_id and p.deletion_requested_at is null
  where c.card_saved_at is null and c.stripe_customer_id is not null
    and exists (select 1 from public.report_checkout_sessions s where s.card_setup_id = c.id
      and s.version = 'v2' and s.report_key = (public.report_checkout_latest(c.child_id)).id)
  order by c.workbook_email_checked_at nulls first, c.id limit least(p_limit, 2);
$$;
revoke all on function public.due_report_checkouts(integer) from public, anon, authenticated;
grant execute on function public.due_report_checkouts(integer) to service_role;

-- A signed-in card update records only when it began at or after a live acceptance. One that began earlier, whenever it
-- returns, cannot replace the accepted card; it answers as not recorded. Otherwise as before (migration card_row_reconcile).
create or replace function public.record_card_update(
  p_parent uuid,
  p_card uuid,
  p_session text,
  p_session_created_at timestamptz,
  p_payment_method text
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_child uuid;
  v_row public.child_card_updates;
  v_recorded boolean := false;
begin
  select c.child_id into v_child from public.card_setups c where c.id = p_card and c.parent_id = p_parent;
  if not found then
    return jsonb_build_object('state', 'no_match');
  end if;
  -- The family and child locks come first, in the order family deletion, the fence triggers and the foreign keys of the
  -- card row take them (parents, then children): a deletion that holds the parent and waits for the checkout lock cannot
  -- meet an update that holds the checkout lock and waits for the parent. A missing parent or child answers no_match.
  perform 1 from public.parents where id = p_parent for share;
  if not found then return jsonb_build_object('state', 'no_match'); end if;
  perform 1 from public.children where id = v_child and parent_id = p_parent for key share;
  if not found then return jsonb_build_object('state', 'no_match'); end if;
  -- Report acceptance holds this lock from its check to its card-row write. Take it before the acceptance check, so an
  -- acceptance cannot commit between this check and the write below. An update that began at or after it still replaces it.
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || v_child::text, 0));
  if exists (
    select 1 from public.report_checkout_acceptance a
    where a.child_id = v_child and a.voided_at is null and p_session_created_at < date_trunc('second', a.accepted_at)
  ) then
    select * into v_row from public.child_card_updates s where s.child_id = v_child;
    return jsonb_build_object(
      'state', 'row', 'session', v_row.session_id, 'payment_method', v_row.payment_method_id,
      'needs_repair', false, 'recorded', false
    );
  end if;
  insert into public.child_card_updates (child_id, parent_id) values (v_child, p_parent) on conflict (child_id) do nothing;
  select * into strict v_row from public.child_card_updates s where s.child_id = v_child for update;
  if v_row.session_id is null
    or p_session_created_at > v_row.session_created_at
    or (p_session_created_at = v_row.session_created_at and p_session collate "C" > v_row.session_id collate "C") then
    update public.child_card_updates s set
      session_id = p_session, session_created_at = p_session_created_at, payment_method_id = p_payment_method,
      applied_at = null, needs_repair = true, updated_at = now()
      where s.child_id = v_child returning * into v_row;
    v_recorded := true;
  elsif v_row.session_id = p_session and v_row.payment_method_id is null then
    -- A row from before migration card_update_lock: its session is known, its card only now.
    update public.child_card_updates s set
      payment_method_id = p_payment_method, needs_repair = (s.applied_at is null), updated_at = now()
      where s.child_id = v_child returning * into v_row;
  end if;
  return jsonb_build_object(
    'state', 'row', 'session', v_row.session_id, 'payment_method', v_row.payment_method_id,
    'needs_repair', v_row.needs_repair, 'recorded', v_recorded
  );
end $$;

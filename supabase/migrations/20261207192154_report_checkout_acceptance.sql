-- UNI-367. Checkout is setup-only. The card, acceptance and (if needed) R2's
-- start commit together. A subscription still waits for confirmed delivery.
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- UNI-360 landed first. Its refused-session ledger must exist before Checkout uses it.
do $$
begin
  if to_regclass('public.card_setup_alerts') is null or not exists (
    select 1 from pg_attribute where attrelid = 'public.card_setups'::regclass
      and attname = 'card_saved_session' and not attisdropped
  ) then raise exception 'apply UNI-360 card_offer_recheck before report checkout'; end if;
end $$;

-- Lock order: parent, attempt (when applicable), child (when applicable), per-child
-- checkout lock, then R2's child-bank-state and bank-freeze locks. See LOCK_ORDER.md.

alter table public.card_setups add column checkout_version text;
-- The new completion transaction sets the version. Older saves can be v1 or v2.

create table public.report_checkout_sessions (
  session_id text primary key,
  card_setup_id uuid not null references public.card_setups(id) on delete cascade,
  version text not null check (version in ('v1', 'v2')),
  report_key uuid not null,
  refused_payment_method_id text,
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

-- These facts are used at the report, at acceptance, and again at book creation.
-- The current book and plan rows determine the child's eligibility. The
-- report-only flag is checked separately before offering or accepting Checkout.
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

-- Use the existing parent/child index to restrict the sort to this child's attempts.
create function public.report_checkout_latest(p_parent uuid, p_child uuid)
returns public.assessment_v2_attempts language sql set search_path = '' as $$
  select a from public.assessment_v2_attempts a
  where a.parent_id = p_parent and a.child_id = p_child and a.status = 'completed'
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
  latest := public.report_checkout_latest(a.parent_id, a.child_id);
  if latest.id is distinct from a.id or a.report_only or not public.report_checkout_placement(a)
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
  -- lock-order: verified. report-checkout is the per-child rank 7 lock in LOCK_ORDER.md.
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
  values (p_session, p_card, p_version, p_report)
  on conflict (session_id) do nothing;
  if not found and not exists (
    select 1 from public.report_checkout_sessions
    where session_id = p_session and card_setup_id = p_card and version = p_version and report_key = p_report
  ) then
    raise exception 'checkout session mismatch';
  end if;
  return jsonb_build_object('status', 'eligible');
end $$;

create function public.record_report_checkout(
  p_card uuid, p_customer text, p_session text, p_metadata jsonb, p_payment_method text,
  p_saved_at timestamptz, p_plan text, p_price numeric, p_setup_intent text default null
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
  offer_available boolean;
  accepted_time timestamptz;
  result jsonb;
  version text := coalesce(p_metadata->>'checkout_version', case when p_metadata ? 'v2_attempt_id' then 'v2' else 'v1' end);
begin
  -- lock-order: verified. report-checkout is the per-child rank 7 lock in LOCK_ORDER.md.
  select * into c from public.card_setups where id = p_card and stripe_customer_id = p_customer;
  if not found then return jsonb_build_object('status', 'ignored'); end if;
  perform 1 from public.parents where id = c.parent_id and deletion_requested_at is null for share;
  if not found or exists (select 1 from public.family_deletions where parent_id = c.parent_id) then
    return jsonb_build_object('status', 'unavailable');
  end if;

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
    return jsonb_build_object('status', 'unavailable');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || c.child_id::text, 0));
  select * into c from public.card_setups where id = p_card and stripe_customer_id = p_customer for update;
  if not found then return jsonb_build_object('status', 'ignored'); end if;

  if version = 'v2' then
    latest := public.report_checkout_latest(c.parent_id, c.child_id);
    result := jsonb_build_object('status', 'rejected', 'reportId', latest.id);
    select * into acceptance from public.report_checkout_acceptance where child_id = c.child_id and voided_at is null;
    if acceptance.session_id = p_session and c.card_saved_at is not null then
      -- A return from an older report's Checkout, after a newer one was placed: keep the accepted card, open the current report.
      if session.report_key is distinct from latest.id then return result; end if;
      return jsonb_build_object('status', 'saved', 'plan', c.plan, 'recorded', false);
    end if;
    -- Only a proven, registered report session can trigger an alert or card removal.
    if a.id is null or p_metadata->>'v2_attempt_id' is distinct from a.id::text or p_metadata->>'source' is distinct from 'report'
      or p_metadata->>'parent_id' is distinct from c.parent_id::text or p_metadata->>'child_id' is distinct from c.child_id::text
      or nullif(p_payment_method, '') is null or (p_plan is null or p_plan not in ('one','both')) or coalesce(p_price, 0) <= 0
      or exists (select 1 from public.report_checkout_acceptance where session_id = p_session)
    then return result; end if;
    -- UNI-360 refusals are permanent for the session. Never accept a card another
    -- completion path could already have detached. A winning session was handled above.
    offer_available := a.id is not distinct from latest.id and not a.report_only and public.report_checkout_placement(a)
      and public.report_checkout_eligible(c.child_id) and c.card_saved_at is null
      and session.refused_payment_method_id is null
      and not exists (select 1 from public.card_setup_alerts where checkout_session_id = p_session);
    if offer_available then
      -- Same advisory order as R2. Hold the bank while resolving the live sheet
      -- and committing it. A snapshot-only change can use the current sheet.
      perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || c.child_id::text, 0));
      perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
      select * into start from public.report_checkout_start(a);
      offer_available := found;
    end if;
    if offer_available and not exists (select 1 from public.child_bank_state where child_id = c.child_id
      and start_sheet_id is not null and level_test_state <> 'passed') then
      committed := public.assessment_v2_commit_start(a.id, start.sheet_id, start.snapshot_hash);
      -- A non-write under the held locks cannot accept this session. Record the same durable refusal as an ended offer.
      offer_available := committed->>'outcome' is not distinct from 'written'
        and committed->>'already' is not distinct from 'false';
    end if;
    if not offer_available then
      -- Save trusted refusal evidence before returning to the app to detach the method.
      update public.report_checkout_sessions set refused_payment_method_id = p_payment_method
      where session_id = p_session and refused_payment_method_id is null;
      insert into public.card_setup_alerts (parent_id, child_id, card_setup_id, checkout_session_id, setup_intent_id, v2_attempt_id, reason, detail)
      values (c.parent_id, c.child_id, c.id, p_session, p_setup_intent, a.id, 'offer_ended', 'checkout-ineligible')
      on conflict (checkout_session_id) do nothing;
      return jsonb_build_object('status', 'refused', 'reportId', latest.id, 'alerted', found, 'saved_before', c.card_saved_at is not null);
    end if;

    accepted_time := clock_timestamp();
    insert into public.report_checkout_acceptance(child_id, attempt_id, report_key, card_setup_id, session_id, payment_method_id, plan_inputs_hash, accepted_at)
    values (c.child_id, a.id, session.report_key, c.id, session.session_id, p_payment_method,
      encode(sha256(convert_to(jsonb_build_array(start.level_id, start.sheet_id, start.snapshot_hash)::text, 'UTF8')), 'hex'), accepted_time);
    -- A signed-in update ordered after the acceptance keeps its payment method.
    -- Store the acceptance decision time with its card so the sweep sees the same ordering as billing.
    insert into public.child_card_updates as u (child_id, parent_id, session_id, session_created_at, payment_method_id, applied_at, needs_repair)
    values (c.child_id, c.parent_id, p_session, accepted_time, p_payment_method, null, true)
    on conflict (child_id) do update set session_id = excluded.session_id, session_created_at = excluded.session_created_at,
      payment_method_id = excluded.payment_method_id, applied_at = null, needs_repair = true, updated_at = now()
    where u.session_created_at is null or u.session_created_at <= accepted_time;
  elsif c.card_saved_at is not null then
    return jsonb_build_object('status', 'saved', 'plan', c.plan, 'recorded', false);
  end if;

  update public.card_setups
  set card_saved_at = p_saved_at, card_saved_session = p_session, checkout_version = version,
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
  if old.card_saved_at is null and new.card_saved_at is not null and new.checkout_version is not distinct from old.checkout_version then
    -- UNI-360 still records v1. The registered session proves the version in the
    -- same row write, even when the card also has a registered v2 session.
    if exists (select 1 from public.report_checkout_sessions where session_id = new.card_saved_session
      and card_setup_id = new.id and version = 'v1')
    then new.checkout_version := 'v1';
    elsif exists (select 1 from public.report_checkout_sessions where card_setup_id = new.id and version = 'v2')
      and not exists (select 1 from public.report_checkout_acceptance where card_setup_id = new.id and voided_at is null)
    then raise exception 'report_checkout_record_required'; end if;
  end if;
  return new;
end $$;
create trigger guard_report_card_saved before update of card_saved_at on public.card_setups
for each row execute function public.guard_report_card_saved();

-- The welcome claim shares the parent before locking the card the deletion trigger may clear.
-- The other email kinds use the same claim and lock order.
create or replace function public.claim_workbook_email(p_card_setup_id uuid, p_kind text, p_workbook_number integer,
  p_delivery jsonb, p_message jsonb, p_token uuid)
returns table(id uuid, claim_token uuid) language plpgsql security definer set search_path = '' as $$
declare c public.card_setups; e public.workbook_emails; family_owner uuid;
begin
  -- Family deletion locks the parent before clearing the saved card.
  select parent_id into family_owner from public.card_setups where card_setups.id = p_card_setup_id;
  if not found then raise exception 'card_not_saved'; end if;
  perform public.assert_family_writable(family_owner);
  select * into c from public.card_setups
    where card_setups.id = p_card_setup_id and parent_id = family_owner for update;
  if not found or c.card_saved_at is null then raise exception 'card_not_saved'; end if;
  if p_kind not in ('welcome', 'ready', 'dispatch', 'plan_start') or p_kind is null then raise exception 'invalid_kind'; end if;
  if p_workbook_number is null or not (
    (p_kind in ('welcome', 'plan_start') and p_workbook_number = 0)
    or (p_kind in ('ready', 'dispatch') and p_workbook_number between 1 and 10000)
  ) then raise check_violation using message = 'invalid_workbook_number'; end if;

  if p_kind = 'welcome' and exists (select 1 from public.workbook_emails where card_setup_id = c.id and kind in ('ready', 'dispatch')) then
    update public.workbook_emails set status = 'skipped', updated_at = now()
      where card_setup_id = c.id and kind = 'welcome' and status in ('pending', 'failed');
    return;
  end if;
  if p_kind = 'ready' and exists (select 1 from public.workbook_emails where card_setup_id = c.id and kind = 'dispatch' and workbook_number = p_workbook_number) then
    update public.workbook_emails set status = 'skipped', updated_at = now()
      where card_setup_id = c.id and kind = 'ready' and workbook_number = p_workbook_number and status in ('pending', 'failed');
    return;
  end if;

  if p_kind in ('ready', 'dispatch') then
    update public.workbook_emails set status = 'unknown', error = 'The welcome send stopped without a confirmed outcome.', updated_at = now()
      where card_setup_id = c.id and kind = 'welcome' and status = 'sending' and claimed_at < now() - interval '10 minutes';
    if exists (select 1 from public.workbook_emails where card_setup_id = c.id and kind = 'welcome' and status = 'sending') then
      raise exception 'welcome_sending';
    end if;
    update public.workbook_emails set status = 'skipped', updated_at = now()
      where card_setup_id = c.id and kind = 'welcome' and status in ('pending', 'failed');
  end if;
  if p_kind = 'dispatch' then
    update public.workbook_emails set status = 'unknown', error = 'The ready send stopped without a confirmed outcome.', updated_at = now()
      where card_setup_id = c.id and kind = 'ready' and workbook_number = p_workbook_number and status = 'sending' and claimed_at < now() - interval '10 minutes';
    if exists (select 1 from public.workbook_emails where card_setup_id = c.id and kind = 'ready' and workbook_number = p_workbook_number and status = 'sending') then
      raise exception 'ready_sending';
    end if;
    if p_delivery->>'method' = 'mail' then
      if coalesce(length(trim(p_delivery->>'carrier')), 0) = 0 or coalesce(length(trim(p_delivery->>'trackingNumber')), 0) = 0 then
        raise exception 'tracking_required';
      end if;
    elsif p_delivery->>'method' is distinct from 'hand' then raise exception 'invalid_delivery';
    end if;
    update public.workbook_emails set status = 'skipped', updated_at = now()
      where card_setup_id = c.id and kind = 'ready' and workbook_number = p_workbook_number and status in ('pending', 'failed');
  end if;
  if p_kind = 'ready' then p_delivery := '{}'::jsonb; end if;
  insert into public.workbook_emails(card_setup_id, parent_id, child_id, kind, workbook_number)
    values (c.id, c.parent_id, c.child_id, p_kind, p_workbook_number) on conflict do nothing;
  select * into e from public.workbook_emails where card_setup_id = c.id and kind = p_kind and workbook_number = p_workbook_number for update;
  if e.status not in ('pending', 'failed') then return; end if;
  update public.workbook_emails set status = 'sending', claim_token = p_token, claimed_at = now(),
    attempts = attempts + 1, error = null, delivery = p_delivery, to_address = p_message->>'to',
    subject = p_message->>'subject', text_body = p_message->>'text', html_body = p_message->>'html', updated_at = now()
    where workbook_emails.id = e.id;
  return query select e.id, p_token;
end;
$$;
revoke all on function public.claim_workbook_email(uuid, text, integer, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.claim_workbook_email(uuid, text, integer, jsonb, jsonb, uuid) to service_role;

create function public.void_report_checkout(p_child uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  card uuid;
  voided text;
begin
  update public.report_checkout_acceptance set voided_at = now()
  where child_id = p_child and voided_at is null and finalized_at is null returning card_setup_id, session_id into card, voided;
  if found then
    -- The deletion worker owns a card row already behind the child write fence.
    if not exists (select 1 from public.child_deletions where child_id = p_child) then
      update public.card_setups set card_saved_at = null, card_saved_session = null, updated_at = now() where id = card;
    end if;
    -- The acceptance wrote its card as the child's newest card. Once voided, that card must not return through the card
    -- comparison (the sweep or a later start). Remove the row only while it still holds the voided session: a signed-in
    -- update made after the acceptance replaced it and stays.
    delete from public.child_card_updates where child_id = p_child and session_id = voided;
  end if;
end $$;

-- Invalidate pending checkout before the deletion request's write fence takes effect.
-- The parent update already holds the exclusive family lock. Take checkout locks in child order.
create function public.void_pending_report_checkout_on_family_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  child uuid;
begin
  for child in
    select a.child_id from public.report_checkout_acceptance a
    join public.children c on c.id = a.child_id
    where c.parent_id = old.id and a.voided_at is null and a.finalized_at is null
    order by a.child_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || child::text, 0));
    perform public.void_report_checkout(child);
  end loop;
  return new;
end $$;
create trigger void_pending_report_checkout_on_family_deletion before update of deletion_requested_at on public.parents
for each row when (old.deletion_requested_at is null and new.deletion_requested_at is not null)
execute function public.void_pending_report_checkout_on_family_deletion();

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
  latest := public.report_checkout_latest(new.parent_id, new.child_id);
  if latest.report_only or not public.report_checkout_placement(latest) or not public.report_checkout_eligible(new.child_id) then
    perform public.void_report_checkout(new.child_id);
  end if;
  return new;
end $$;
create trigger recheck_report_checkout_after_attempt
after insert or update of status, child_id, report_only on public.assessment_v2_attempts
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
  -- lock-order: verified. report-checkout is the per-child rank 7 lock in LOCK_ORDER.md.
  perform 1 from public.parents where id = new.parent_id for share;
  perform 1 from public.children where id = new.child_id for no key update;
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || new.child_id::text, 0));
  if new.generator <> 'v2' then
    perform public.void_report_checkout(new.child_id);
  elsif new.number = 1 and exists (
    select 1 from public.card_setups c join public.report_checkout_sessions s on s.card_setup_id = c.id
    where c.child_id = new.child_id and s.version = 'v2'
      -- A recorded v1 win can use the v2 book generator without becoming a v2 purchase.
      and (c.checkout_version is distinct from 'v1' or c.card_saved_at is null)
  ) then
    latest := public.report_checkout_latest(new.parent_id, new.child_id);
    if latest.report_only or not public.report_checkout_placement(latest) or not public.report_checkout_eligible(new.child_id) then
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
    -- The app checks Stripe for older saves with no registered session. A recorded v1 version is authoritative
    -- (explicit): a refused v2 attempt can leave its marker on the shared Stripe customer, and that proves nothing.
    when c.checkout_version is distinct from 'v2' and not (
      c.checkout_version is null and exists (
        select 1 from public.report_checkout_sessions s where s.card_setup_id = c.id and s.version = 'v2'
      )
    ) then (case when c.checkout_version = 'v1' then jsonb_build_object('status', 'legacy', 'explicit', true)
      else jsonb_build_object('status', 'legacy') end)
      || coalesce((select jsonb_build_object('excludedMethods', jsonb_agg(distinct v.payment_method_id))
        from (
          select payment_method_id from public.report_checkout_acceptance
          where child_id = c.child_id and voided_at is not null
          union all
          select refused_payment_method_id from public.report_checkout_sessions
          where card_setup_id = c.id and refused_payment_method_id is not null
        ) v
        where not exists (select 1 from public.child_card_updates u
          where u.child_id = c.child_id and u.payment_method_id = v.payment_method_id)
        having count(*) > 0), '{}'::jsonb)
    when a.id is null then jsonb_build_object('status', 'refused')
    -- The accepted method, unless a signed-in card update began after the acceptance.
    -- A saved row from before it never overrides the parent's choice.
    else jsonb_build_object('status', 'final', 'id', a.id, 'paymentMethod', coalesce(
      (select u.payment_method_id from public.child_card_updates u
        where u.child_id = c.child_id and u.payment_method_id is not null
          and u.session_created_at > a.accepted_at),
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
  if billing->>'status' = 'final' and (
    new.payment_method_id is distinct from billing->>'paymentMethod'
    or (new.purpose = 'initial' and new.start_key is distinct from ('report-plan-' || (billing->>'id') || '-' || new.generation))
  ) then raise exception 'report_checkout_payment_method_changed' using errcode = 'PT409'; end if;
  if billing->>'status' = 'legacy' and (
    coalesce((billing->'excludedMethods') ? new.payment_method_id, false) or exists (
      select 1 from public.card_setups c join public.child_card_updates u on u.child_id = c.child_id
      where c.id = new.card_setup_id and u.payment_method_id is not null
        and u.payment_method_id is distinct from new.payment_method_id
    )
  ) then raise exception 'report_checkout_payment_method_changed' using errcode = 'PT409'; end if;
  return new;
end $$;
create trigger guard_report_checkout_billing before insert on public.plan_starts
for each row execute function public.guard_report_checkout_billing();

revoke all on function public.report_checkout_eligible(uuid), public.report_checkout_latest(uuid, uuid),
  public.report_checkout_placement(public.assessment_v2_attempts), public.report_checkout_start(public.assessment_v2_attempts),
  public.void_report_checkout(uuid), public.void_pending_report_checkout_on_family_deletion(), public.recheck_report_checkout_after_attempt(),
  public.recheck_report_checkout_after_eligibility_change(), public.recheck_report_checkout_after_test_unmark(),
  public.finalize_report_checkout_with_book(), public.guard_report_card_saved(), public.guard_report_checkout_billing()
from public, anon, authenticated, service_role;
revoke all on function public.report_checkout_status(uuid,uuid), public.register_report_checkout(uuid,text,text,text,uuid),
  public.record_report_checkout(uuid,text,text,jsonb,text,timestamptz,text,numeric,text), public.report_checkout_billing(uuid)
from public, anon, authenticated;
grant execute on function public.report_checkout_status(uuid,uuid), public.register_report_checkout(uuid,text,text,text,uuid),
  public.record_report_checkout(uuid,text,text,jsonb,text,timestamptz,text,numeric,text), public.report_checkout_billing(uuid)
to service_role;

-- Fair recovery for v2 sessions, including test families. The welcome job's
-- v1 email exclusions still apply to email delivery.
create function public.due_report_checkouts(p_limit integer)
returns table(id uuid, stripe_customer_id text) language sql security definer set search_path = '' as $$
  select c.id, c.stripe_customer_id from public.card_setups c
  join public.parents p on p.id = c.parent_id and p.deletion_requested_at is null
  where c.card_saved_at is null and c.stripe_customer_id is not null
    and exists (select 1 from public.report_checkout_sessions s where s.card_setup_id = c.id
      and s.version = 'v2' and s.refused_payment_method_id is null
      and s.report_key = (public.report_checkout_latest(c.parent_id, c.child_id)).id)
  order by c.workbook_email_checked_at nulls first, c.id limit least(p_limit, 2);
$$;
revoke all on function public.due_report_checkouts(integer) from public, anon, authenticated;
grant execute on function public.due_report_checkouts(integer) to service_role;

-- Stripe rounds creation to whole seconds. Stamp new updates before issuing Checkout so the acceptance
-- and signed-in update can be ordered by the same database clock, even within the same second.
create function public.card_update_issued_at(p_parent uuid, p_card uuid)
returns timestamptz language sql security definer set search_path = '' as $$
  select clock_timestamp() from public.card_setups c
  join public.parents p on p.id = c.parent_id
  where c.id = p_card and c.parent_id = p_parent and p.deletion_requested_at is null
    and not exists (select 1 from public.child_deletions d where d.child_id = c.child_id);
$$;
revoke all on function public.card_update_issued_at(uuid, uuid) from public, anon, authenticated;
grant execute on function public.card_update_issued_at(uuid, uuid) to service_role;

-- A signed-in card update records only when it began after a live acceptance. One that began earlier, whenever it
-- returns, cannot replace the accepted card; it answers as not recorded.
-- compat: Keep the existing JSON answers. A conflicting new card during any open start uses the existing
-- RPC error path (nothing recorded). The same signed-in return can retry after the generation settles.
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
  -- lock-order: verified. report-checkout is the per-child rank 7 lock in LOCK_ORDER.md.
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
  -- acceptance cannot commit between this check and the write below. A pre-R7 update carries only Stripe’s lower-bound
  -- whole second, so an overlapping second cannot prove it began later.
  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || v_child::text, 0));
  if exists (
    select 1 from public.report_checkout_acceptance a
    where a.child_id = v_child and a.voided_at is null and p_session_created_at <= a.accepted_at
  ) then
    select * into v_row from public.child_card_updates s where s.child_id = v_child;
    return jsonb_build_object(
      'state', 'row', 'session', v_row.session_id, 'payment_method', v_row.payment_method_id,
      'needs_repair', false, 'recorded', false
    );
  end if;
  insert into public.child_card_updates (child_id, parent_id) values (v_child, p_parent) on conflict (child_id) do nothing;
  select * into strict v_row from public.child_card_updates s where s.child_id = v_child for update;
  v_recorded := coalesce(v_row.session_id is null
    or p_session_created_at > v_row.session_created_at
    or (p_session_created_at = v_row.session_created_at and p_session collate "C" > v_row.session_id collate "C"), false);
  -- Admission takes the parent FOR UPDATE, so either this write wins before admission checks the method, or the open
  -- generation is visible here. Keep its method stable through Stripe dispatch and lost-response recovery.
  if (v_recorded or (v_row.session_id = p_session and v_row.payment_method_id is null)) and exists (
    select 1 from public.plan_starts s
    where s.card_setup_id = p_card and s.state = 'open'
      and s.payment_method_id is distinct from p_payment_method
  ) then raise exception 'report_checkout_plan_start_pending' using errcode = 'PT409'; end if;

  if v_recorded then
    update public.child_card_updates s set
      session_id = p_session, session_created_at = p_session_created_at, payment_method_id = p_payment_method,
      applied_at = null, needs_repair = true, updated_at = now()
      where s.child_id = v_child returning * into v_row;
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

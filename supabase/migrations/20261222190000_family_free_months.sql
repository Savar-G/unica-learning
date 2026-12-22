begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- One row for each time a family got the free month: who gave it, when a parent was first told, and who took it back.
-- A family has the month while it has a row that nobody took back. A row a parent was told about cannot be taken back.
create table public.family_free_months (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.parents(id) on delete cascade,
  source text not null check (source in ('founder', 'earlier_offer', 'checkout')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  promised_at timestamptz,
  revoked_by uuid,
  revoked_at timestamptz,
  check ((source = 'founder') = (granted_by is not null)),
  check ((revoked_at is null) = (revoked_by is null)),
  check (promised_at is null or revoked_at is null)
);
create unique index family_free_months_current_idx on public.family_free_months(parent_id) where revoked_at is null;
create index family_free_months_parent_idx on public.family_free_months(parent_id, granted_at);
alter table public.family_free_months enable row level security;
revoke all on public.family_free_months from public, anon, authenticated, service_role;
grant select on public.family_free_months to service_role;

-- What one payment page told the parent. A page with no row was opened by the site that promised every family a free month.
create table public.plan_checkout_terms (
  session_id text primary key check (char_length(session_id) between 1 and 200),
  card_setup_id uuid not null references public.card_setups(id) on delete cascade,
  plan_window text not null check (plan_window in ('new', 'own', 'none', 'open', 'ended')),
  monthly_cents integer not null check (monthly_cents > 0),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  check ((plan_window = 'open') = (ends_at is not null))
);
create index plan_checkout_terms_card_idx on public.plan_checkout_terms(card_setup_id);
alter table public.plan_checkout_terms enable row level security;
revoke all on public.plan_checkout_terms from public, anon, authenticated, service_role;
grant select on public.plan_checkout_terms to service_role;

create function public.has_family_free_month(p_parent uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.family_free_months where parent_id = p_parent and revoked_at is null);
$$;
revoke all on function public.has_family_free_month(uuid) from public, anon, authenticated, service_role;

create function public.promise_family_free_month(p_parent uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.family_free_months as g (parent_id, source, promised_at) values (p_parent, 'checkout', now())
  on conflict (parent_id) where revoked_at is null do update set promised_at = excluded.promised_at where g.promised_at is null;
$$;
revoke all on function public.promise_family_free_month(uuid) from public, anon, authenticated, service_role;

-- The promise one child's own finished payment page made: 30 free days from the day that child's plan starts. What a
-- sibling did in between never shortens it. The family's month in the table above is used up by the family's first plan.
create table public.child_free_months (
  child_id uuid primary key references public.children(id) on delete cascade,
  parent_id uuid not null references public.parents(id) on delete cascade,
  session_id text,
  promised_at timestamptz not null default now()
);
create index child_free_months_parent_idx on public.child_free_months(parent_id);
alter table public.child_free_months enable row level security;
revoke all on public.child_free_months from public, anon, authenticated, service_role;
grant select on public.child_free_months to service_role;

-- A page with no terms row came from the earlier site. It promised 30 days unless the family's first plan had already
-- started when it was opened, and a payment page stays open for at most 24 hours.
create function public.earlier_page_promised(p_parent uuid, p_saved timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.plan_starts where parent_id = p_parent and state in ('started', 'other')
      and started_at < p_saved - interval '24 hours')
    and not exists (select 1 from public.child_plan_states where parent_id = p_parent and kind <> 'not_started'
      and event_at < p_saved - interval '24 hours');
$$;
revoke all on function public.earlier_page_promised(uuid, timestamptz) from public, anon, authenticated, service_role;

-- A finished payment page that showed the free month promises it, also when another page saved the card first.
create function public.keep_checkout_free_month(p_parent uuid, p_child uuid, p_session text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  told text;
begin
  select plan_window into told from public.plan_checkout_terms where session_id = p_session;
  if found then
    if told not in ('new', 'own') then return; end if;
  elsif not public.earlier_page_promised(p_parent, now()) then
    return;
  end if;
  insert into public.child_free_months(child_id, parent_id, session_id) values (p_child, p_parent, p_session)
  on conflict (child_id) do nothing;
  perform public.promise_family_free_month(p_parent);
end $$;
revoke all on function public.keep_checkout_free_month(uuid, uuid, text) from public, anon, authenticated, service_role;

create function public.keep_promised_free_month() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.card_saved_at is not null then return new; end if;
  perform public.keep_checkout_free_month(new.parent_id, new.child_id, new.card_saved_session);
  return new;
end $$;
revoke all on function public.keep_promised_free_month() from public, anon, authenticated, service_role;
create trigger keep_promised_free_month after insert or update of card_saved_at on public.card_setups
  for each row when (new.card_saved_at is not null) execute function public.keep_promised_free_month();

-- The trigger above holds card writes until this commits, so no card is saved between the backfill and the trigger.
insert into public.family_free_months(parent_id, source, promised_at)
select parent_id, 'earlier_offer', now() from (
  select parent_id from public.card_setups where card_saved_at is not null
  union select parent_id from public.plan_starts
  union select parent_id from public.child_plan_states where kind <> 'not_started'
  union select parent_id from public.family_plan_windows where not released
) earlier
where exists (select 1 from public.parents p where p.id = earlier.parent_id);
insert into public.child_free_months(child_id, parent_id, session_id, promised_at)
select c.child_id, c.parent_id, c.card_saved_session, c.card_saved_at from public.card_setups c
where c.card_saved_at is not null and public.earlier_page_promised(c.parent_id, c.card_saved_at)
  and not exists (select 1 from public.child_plan_states s where s.child_id = c.child_id and s.kind <> 'not_started');

-- compat: the signature, permissions, locks and every answer stay the same. An accepted page that does not write the card
-- row, because another page saved the card first, now also keeps its promise. A refused page still promises nothing.
do $migration$
declare
  definition text := pg_get_functiondef('public.record_report_card_v1(uuid,text,timestamptz,text,numeric,text,text,boolean,text,uuid,boolean,boolean,text,text)'::regprocedure);
  edits constant text[] := array[
    $sql$if v_saved is not null and v_saved_session is null then$sql$,
    $sql$if v_saved is not null and v_saved_session is null then
    if p_offered then perform public.keep_checkout_free_month(v_parent, v_child, p_session); end if;$sql$,
    $sql$if v_saved is not null then
    return$sql$,
    $sql$if v_saved is not null then
    perform public.keep_checkout_free_month(v_parent, v_child, p_session);
    return$sql$
  ];
begin
  for i in 1 .. array_length(edits, 1) by 2 loop
    if (length(definition) - length(replace(definition, edits[i], ''))) <> length(edits[i]) then
      raise exception 'Expected one "%" in record_report_card_v1', edits[i];
    end if;
    definition := replace(definition, edits[i], edits[i + 1]);
  end loop;
  execute definition;
end
$migration$;

create trigger fence_family_write before insert or update on public.family_free_months
  for each row execute function public.fence_family_write();
create trigger fence_family_write before insert or update on public.child_free_months
  for each row execute function public.fence_family_write();

-- The only way free days reach a start is a dated window. A new start gets one only with a free month on record,
-- and a start that Stripe charged at once never becomes a window later.
create function public.guard_family_free_window() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s record;
begin
  if new.ends_at is null then return new; end if;
  select family_terms, trial_end into s from public.plan_starts
    where parent_id = new.parent_id and start_key = new.start_key limit 1;
  if found then
    if s.family_terms and s.trial_end is null then new.started_at := null; new.ends_at := null; end if;
  elsif not public.has_family_free_month(new.parent_id) then
    new.started_at := null;
    new.ends_at := null;
  end if;
  return new;
end $$;
revoke all on function public.guard_family_free_window() from public, anon, authenticated, service_role;
create trigger guard_family_free_window before insert or update on public.family_plan_windows
  for each row execute function public.guard_family_free_window();

create function public.child_free_month_owed(p_child uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.child_free_months where child_id = p_child)
    and not exists (select 1 from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
      where c.child_id = p_child and s.state in ('started', 'other'));
$$;
revoke all on function public.child_free_month_owed(uuid) from public, anon, authenticated, service_role;

create function public.start_with_promised_free_month() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.purpose = 'initial' and new.family_terms
    and public.child_free_month_owed((select child_id from public.card_setups where id = new.card_setup_id)) then
    new.trial_end := greatest(new.trial_end, new.started_at + interval '720 hours');
  end if;
  return new;
end $$;
revoke all on function public.start_with_promised_free_month() from public, anon, authenticated, service_role;
create trigger start_with_promised_free_month before insert on public.plan_starts
  for each row execute function public.start_with_promised_free_month();

-- The offer behind every parent screen, payment page and email. Reading it tells a parent nothing. window: 'new' (the family's free month starts with
-- the plan), 'own' (this child's promised 30 days start with its plan), 'open' (the family's month ends at ends_at), 'none' and 'ended' (charged when the plan starts), 'unknown' (a start is not settled yet).
create function public.family_plan_offer_v2(p_parent uuid, p_child uuid, p_agreed_cents integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with history as (
    select c.child_id, s.started_at,
      case when s.purpose = 'initial' and not (s.family_terms and s.trial_end is null)
        then coalesce(s.first_charge_at, s.started_at + interval '720 hours') end ends_at,
      s.state in ('started', 'other') confirmed
    from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
    where s.parent_id = p_parent and s.state in ('open', 'started', 'other')
    union all
    select s.child_id, s.event_at, null, true from public.child_plan_states s
    where s.parent_id = p_parent and s.kind <> 'not_started'
      and not exists (select 1 from public.plan_starts x join public.card_setups c on c.id = x.card_setup_id
        where x.parent_id = p_parent and c.child_id = s.child_id and x.state in ('open', 'started', 'other'))
  ), first_history as (
    select * from history order by started_at, child_id limit 1
  ), windows as (
    select w.first_child_id child_id, w.started_at,
      case when w.ends_at is not null and s.state = 'started' and s.purpose = 'initial' and s.first_charge_at is not null
        and not (s.family_terms and s.trial_end is null)
        and not exists (select 1 from public.plan_starts x join public.card_setups k on k.id = x.card_setup_id
          where x.parent_id = p_parent and x.family_terms and k.child_id <> w.first_child_id and x.state in ('open', 'started', 'other'))
        then s.first_charge_at else w.ends_at end ends_at,
      w.confirmed or coalesce(s.state in ('started', 'other'), false) confirmed, 0 priority
    from public.family_plan_windows w
    left join (public.plan_starts s join public.card_setups c on c.id = s.card_setup_id)
      on s.parent_id = w.parent_id and s.start_key = w.start_key and c.child_id = w.first_child_id
    where w.parent_id = p_parent and not w.released and coalesce(s.state not in ('refused', 'team_ended'), true)
    union all select child_id, started_at, ends_at, confirmed, 1 from first_history
  ), chosen as (
    select * from windows order by priority limit 1
  ), answer as (
    select case
      when not exists (select 1 from chosen) then case when public.has_family_free_month(p_parent) then 'new' else 'none' end
      when not (select confirmed from chosen) then 'unknown'
      when public.child_free_month_owed(p_child) then 'own'
      when (select ends_at from chosen) > now() then 'open' else 'ended' end plan_window
  )
  select jsonb_build_object('monthly_cents', least(p_agreed_cents,
    coalesce((select round(price * 100)::integer from public.card_setups where parent_id = p_parent and child_id = p_child), p_agreed_cents),
    coalesce((select monthly_cents from public.child_plan_prices where parent_id = p_parent and child_id = p_child and not released), p_agreed_cents),
    coalesce((select min(s.monthly_cents) from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
      where s.parent_id = p_parent and c.child_id = p_child and s.state in ('open', 'started', 'other')), p_agreed_cents),
    case when exists (select 1 from chosen where child_id <> p_child) then 5999 else 7999 end),
    'window', answer.plan_window,
    'ends_at', case when answer.plan_window = 'open' then (select ends_at from chosen) end)
  from answer
  where p_agreed_cents > 0 and exists (select 1 from public.children where id = p_child and parent_id = p_parent);
$$;
revoke all on function public.family_plan_offer_v2(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.family_plan_offer_v2(uuid, uuid, integer) to service_role;

-- The offer, read to be shown to a parent. The promise is on record before the words leave the server, so nobody can take
-- the month back afterwards. The lock makes this and a founder's change wait for each other.
create function public.tell_family_plan_offer(p_parent uuid, p_child uuid, p_agreed_cents integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  offer jsonb;
begin
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('family_free_month:' || p_parent::text, 0));
  offer := public.family_plan_offer_v2(p_parent, p_child, p_agreed_cents);
  if offer->>'window' = 'new' then perform public.promise_family_free_month(p_parent); end if;
  return offer;
end $$;
revoke all on function public.tell_family_plan_offer(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.tell_family_plan_offer(uuid, uuid, integer) to service_role;

-- Written before a payment page is handed out. false: the offer is no longer the one the page shows, so the page is closed.
create function public.record_plan_checkout_terms(p_card uuid, p_session text, p_agreed_cents integer, p_monthly_cents integer, p_window text, p_ends_at timestamptz default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c record;
  offer jsonb;
begin
  select parent_id, child_id into c from public.card_setups where id = p_card;
  if not found then raise exception 'checkout_terms_no_card' using errcode = 'P0002'; end if;
  offer := public.tell_family_plan_offer(c.parent_id, c.child_id, p_agreed_cents);
  if (offer->>'monthly_cents')::integer is distinct from p_monthly_cents or offer->>'window' is distinct from p_window
    or (offer->>'ends_at')::timestamptz is distinct from p_ends_at then
    return false;
  end if;
  insert into public.plan_checkout_terms(session_id, card_setup_id, plan_window, monthly_cents, ends_at)
  values (p_session, p_card, p_window, p_monthly_cents, p_ends_at)
  on conflict (session_id) do nothing;
  return found or exists (select 1 from public.plan_checkout_terms where session_id = p_session and card_setup_id = p_card
    and plan_window = p_window and monthly_cents = p_monthly_cents and ends_at is not distinct from p_ends_at);
end $$;
revoke all on function public.record_plan_checkout_terms(uuid, text, integer, integer, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_plan_checkout_terms(uuid, text, integer, integer, text, timestamptz) to service_role;

-- The discount code a family signed up with, from its account or from the waiting list under the same email address.
create function public.family_signup_promo(p_parent uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    case when p.source ->> 'signup_promo_code' = 'STMATTHEWS' then 'STMATTHEWS' end,
    (select w.promo_code from public.assessment_waitlist w where w.email = lower(btrim(p.email)) and w.promo_code is not null limit 1))
  from public.parents p where p.id = p_parent;
$$;
revoke all on function public.family_signup_promo(uuid) from public, anon, authenticated;
grant execute on function public.family_signup_promo(uuid) to service_role;

create function public.family_plan_begun(p_parent uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.family_plan_windows where parent_id = p_parent and not released)
    or exists (select 1 from public.plan_starts where parent_id = p_parent and state in ('open', 'started', 'other'))
    or exists (select 1 from public.child_plan_states where parent_id = p_parent and kind <> 'not_started');
$$;
revoke all on function public.family_plan_begun(uuid) from public, anon, authenticated, service_role;

create function public.admin_family_free_month(p_parent uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'admin_required' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'given', g.parent_id is not null and g.revoked_at is null,
    'source', g.source, 'given_at', g.granted_at, 'given_by', giver.name,
    'promised', g.promised_at is not null, 'taken_back_at', g.revoked_at, 'taken_back_by', taker.name,
    'plan_started', public.family_plan_begun(p.id))
  from public.parents p
  left join lateral (select * from public.family_free_months where parent_id = p.id
    order by revoked_at is null desc, granted_at desc limit 1) g on true
  left join public.admin_users giver on giver.user_id = g.granted_by
  left join public.admin_users taker on taker.user_id = g.revoked_by
  where p.id = p_parent);
end $$;
revoke all on function public.admin_family_free_month(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_family_free_month(uuid) to authenticated;

-- A plan start holds the parent row, so the parent lock here makes a start and a founder's change wait for each other.
create function public.admin_set_family_free_month(p_parent uuid, p_on boolean) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'admin_required' using errcode = '42501'; end if;
  if p_parent is null or p_on is null then raise exception 'free_month_invalid' using errcode = '22023'; end if;
  perform 1 from public.parents where id = p_parent for share;
  if not found then return 'not_found'; end if;
  perform public.assert_family_writable(p_parent);
  perform pg_advisory_xact_lock(hashtextextended('family_free_month:' || p_parent::text, 0));
  if p_on and public.has_family_free_month(p_parent) then return 'saved'; end if;
  if not p_on and not public.has_family_free_month(p_parent) then return 'saved'; end if;
  if public.family_plan_begun(p_parent) then return 'plan_started'; end if;
  if p_on then
    insert into public.family_free_months(parent_id, source, granted_by) values (p_parent, 'founder', auth.uid())
    on conflict (parent_id) where revoked_at is null do nothing;
    return 'saved';
  end if;
  update public.family_free_months set revoked_at = now(), revoked_by = auth.uid()
    where parent_id = p_parent and revoked_at is null and promised_at is null;
  if found or not public.has_family_free_month(p_parent) then return 'saved'; end if;
  return 'promised';
end $$;
revoke all on function public.admin_set_family_free_month(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_family_free_month(uuid, boolean) to authenticated;

-- Who may settle a plan start. claim is the one request that holds it now. sent_claim is the request that first handed it
-- to Stripe, and is empty until then. A row with no claim comes from the site before this migration and counts as sent.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
alter table public.plan_starts
  add column claim uuid,
  add column claimed_at timestamptz,
  add column sent_claim uuid,
  add constraint plan_starts_claim_whole check ((claim is null) = (claimed_at is null) and (sent_claim is null or claim is not null));

-- The admission of the site before this migration, unchanged, under the name that only the functions below call.
do $migration$
declare
  definition text := pg_get_functiondef('public.admit_family_plan_start(uuid,integer,text,text,text,integer,text)'::regprocedure);
  named constant text := 'FUNCTION public.admit_family_plan_start(';
begin
  if (length(definition) - length(replace(definition, named, ''))) <> length(named) then raise exception 'Expected one admit_family_plan_start'; end if;
  execute replace(definition, named, 'FUNCTION public.family_plan_start_step(');
end
$migration$;
revoke all on function public.family_plan_start_step(uuid, integer, text, text, text, integer, text) from public, anon, authenticated, service_role;

-- compat: the signature, permissions, locks, answers and errors stay the same for the site before this migration. When it
-- reads the key of a start that a newer request holds, that start counts as sent from then on, so nobody can withdraw it.
create or replace function public.admit_family_plan_start(p_card uuid, p_generation integer, p_key text, p_payment_method text, p_purpose text, p_monthly_cents integer, p_revision text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  answer jsonb;
begin
  answer := public.family_plan_start_step(p_card, p_generation, p_key, p_payment_method, p_purpose, p_monthly_cents, p_revision);
  update public.plan_starts set sent_claim = gen_random_uuid()
    where card_setup_id = p_card and generation = (answer ->> 'generation')::integer and state = 'open'
      and claim is not null and sent_claim is null;
  return answer;
end $$;
revoke all on function public.admit_family_plan_start(uuid, integer, text, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.admit_family_plan_start(uuid, integer, text, text, text, integer, text) to service_role;

-- Refused by the request that sent it, or withdrawn before anyone sent it. One statement checks and changes the row.
create function public.refuse_plan_start(p_card uuid, p_generation integer, p_claim uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p uuid;
  k text;
begin
  select parent_id into p from public.plan_starts where card_setup_id = p_card and generation = p_generation;
  if not found then return false; end if;
  perform 1 from public.parents where id = p for share;
  update public.plan_starts set state = 'refused', finished_at = clock_timestamp()
    where card_setup_id = p_card and generation = p_generation and state = 'open' and claim = p_claim
      and (sent_claim is null or sent_claim = p_claim)
    returning start_key into k;
  if not found then return false; end if;
  update public.family_plan_windows set released = true where parent_id = p and start_key = k and not confirmed;
  update public.child_plan_prices set released = true where parent_id = p and start_key = k and not confirmed;
  return true;
end $$;
revoke all on function public.refuse_plan_start(uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.refuse_plan_start(uuid, integer, uuid) to service_role;

-- Written right before the only request that creates the subscription. false: this request no longer holds the start.
create function public.send_plan_start(p_card uuid, p_generation integer, p_claim uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p uuid;
begin
  select parent_id into p from public.plan_starts where card_setup_id = p_card and generation = p_generation;
  if not found then return false; end if;
  perform 1 from public.parents where id = p for share;
  update public.plan_starts set sent_claim = coalesce(sent_claim, p_claim)
    where card_setup_id = p_card and generation = p_generation and state = 'open' and claim = p_claim
      and started_at > clock_timestamp() - interval '23 hours';
  return found;
end $$;
revoke all on function public.send_plan_start(uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.send_plan_start(uuid, integer, uuid) to service_role;

-- Every start of the current site. The step locks the parent, so one family's claims run one at a time. claim in the
-- answer: 'held' (this request may send), 'busy' (another request holds it or it is settled) or 'withdrawn' (the last
-- holder never sent it, so it is closed and the next generation is free). A price above p_max_cents, a free month that is
-- gone, or one that p_paid does not allow rolls the whole start back.
create function public.claim_plan_start(p_card uuid, p_generation integer, p_key text, p_payment_method text, p_purpose text, p_monthly_cents integer,
  p_revision text, p_claim uuid, p_max_cents integer default null, p_free boolean default false, p_paid boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  answer jsonb;
  s public.plan_starts;
begin
  if p_claim is null then raise exception 'plan_start_no_claim' using errcode = '22023'; end if;
  answer := public.family_plan_start_step(p_card, p_generation, p_key, p_payment_method, p_purpose, p_monthly_cents, p_revision);
  if (answer ->> 'admitted')::boolean then
    if (answer ->> 'monthly_cents')::integer > p_max_cents or (p_free and answer ->> 'trial_end' is null) then
      raise exception 'plan_start_offer_changed' using errcode = '55000';
    end if;
    if p_paid and answer ->> 'trial_end' is not null then raise exception 'plan_start_free_month' using errcode = '55000'; end if;
    update public.plan_starts set claim = p_claim, claimed_at = clock_timestamp()
      where card_setup_id = p_card and generation = p_generation;
    return answer || jsonb_build_object('claim', 'held');
  end if;
  select * into s from public.plan_starts where card_setup_id = p_card and generation = p_generation;
  if not found or s.state <> 'open' or s.family_terms is not true
    or coalesce(s.claimed_at, s.started_at) > clock_timestamp() - interval '60 seconds' then
    return answer || jsonb_build_object('claim', 'busy');
  end if;
  if s.claim is not null and s.sent_claim is null then
    if not public.refuse_plan_start(p_card, p_generation, s.claim) then return answer || jsonb_build_object('claim', 'busy'); end if;
    return answer || jsonb_build_object('claim', 'withdrawn', 'state', 'refused');
  end if;
  update public.plan_starts set claim = p_claim, claimed_at = clock_timestamp(), sent_claim = coalesce(sent_claim, gen_random_uuid())
    where card_setup_id = p_card and generation = p_generation and state = 'open';
  return answer || jsonb_build_object('claim', case when found then 'held' else 'busy' end);
end $$;
revoke all on function public.claim_plan_start(uuid, integer, text, text, text, integer, text, uuid, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_plan_start(uuid, integer, text, text, text, integer, text, uuid, integer, boolean, boolean) to service_role;

-- compat: the signatures, permissions, locks and answers stay the same. The earlier site can no longer refuse a start that
-- a newer request holds, and a start the team ended gives back its unconfirmed family window and price as a refused one does.
do $migration$
declare
  edits constant text[] := array[
    'public.finish_family_plan_start(uuid,integer,text,text,timestamptz,boolean)',
    $sql$and generation=p_generation and state='open'$sql$,
    $sql$and generation=p_generation and state='open' and (p_state<>'refused' or claim is null)$sql$,
    'public.reconcile_family_plan_reservations(uuid)',
    $sql$released=s.state='refused'$sql$,
    $sql$released=s.state in ('refused','team_ended')$sql$,
    'public.reconcile_family_plan_reservations(uuid)',
    $sql$s.state in ('started','other','refused')$sql$,
    $sql$s.state in ('started','other','refused','team_ended')$sql$
  ];
  expected constant integer[] := array[1, 2, 2];
  definition text;
begin
  for i in 1 .. array_length(expected, 1) loop
    definition := pg_get_functiondef(edits[i * 3 - 2]::regprocedure);
    if (length(definition) - length(replace(definition, edits[i * 3 - 1], ''))) <> length(edits[i * 3 - 1]) * expected[i] then
      raise exception 'Expected "%" in %', edits[i * 3 - 1], edits[i * 3 - 2];
    end if;
    execute replace(definition, edits[i * 3 - 1], edits[i * 3]);
  end loop;
end
$migration$;

commit;

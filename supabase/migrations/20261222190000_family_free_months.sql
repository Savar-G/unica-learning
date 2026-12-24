begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- A start that is not settled was admitted under the earlier offer and could still be sent with it. So this migration changes
-- nothing until every one is settled by Stripe's answer or the team. The lock keeps new ones out until the commit.
lock table public.plan_starts in access exclusive mode;
do $check$
declare
  n integer := (select count(*) from public.plan_starts where state = 'open');
begin
  if n > 0 then
    raise exception '% plan starts are not settled yet. Nothing was changed. Settle them, then apply this migration again', n using errcode = '55000';
  end if;
end
$check$;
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

create function public.promise_family_free_month(p_parent uuid, p_told_at timestamptz) returns void
language sql security definer set search_path = '' as $$
  insert into public.family_free_months as g (parent_id, source, promised_at) values (p_parent, 'checkout', p_told_at)
  on conflict (parent_id) where revoked_at is null do update set promised_at = excluded.promised_at where g.promised_at is null;
$$;
revoke all on function public.promise_family_free_month(uuid, timestamptz) from public, anon, authenticated, service_role;

-- When the family's first plan started. It stays when that child is deleted. A plan older than our start records has only
-- the time its state was first recorded, or '-infinity' when nothing dates it.
create table public.family_first_starts (
  parent_id uuid primary key references public.parents(id) on delete cascade,
  started_at timestamptz not null
);
alter table public.family_first_starts enable row level security;
revoke all on public.family_first_starts from public, anon, authenticated, service_role;
grant select on public.family_first_starts to service_role;

create function public.note_family_first_start(p_parent uuid, p_at timestamptz) returns void
language sql security definer set search_path = '' as $$
  insert into public.family_first_starts as f (parent_id, started_at) values (p_parent, coalesce(p_at, '-infinity'))
  on conflict (parent_id) do update set started_at = excluded.started_at where excluded.started_at < f.started_at;
$$;
revoke all on function public.note_family_first_start(uuid, timestamptz) from public, anon, authenticated, service_role;

create function public.note_started_plan() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.note_family_first_start(new.parent_id, new.started_at);
  return new;
end $$;
revoke all on function public.note_started_plan() from public, anon, authenticated, service_role;
create trigger note_started_plan after insert or update of state on public.plan_starts
  for each row when (new.state in ('started', 'other')) execute function public.note_started_plan();

create function public.note_plan_without_start() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
      where c.child_id = new.child_id and s.state in ('open', 'started', 'other')) then
    perform public.note_family_first_start(new.parent_id, least(new.event_at, new.next_charge_at - interval '720 hours'));
  end if;
  return new;
end $$;
revoke all on function public.note_plan_without_start() from public, anon, authenticated, service_role;
create trigger note_plan_without_start after insert or update of kind on public.child_plan_states
  for each row when (new.kind <> 'not_started') execute function public.note_plan_without_start();

select public.note_family_first_start(parent_id, at) from (
  select parent_id, started_at at from public.plan_starts where state in ('started', 'other')
  union all
  select s.parent_id, least(s.event_at, s.next_charge_at - interval '720 hours') from public.child_plan_states s
    where s.kind <> 'not_started' and not exists (select 1 from public.plan_starts x join public.card_setups c on c.id = x.card_setup_id
      where c.child_id = s.child_id and x.state in ('open', 'started', 'other'))
  union all
  select w.parent_id, w.started_at from public.family_plan_windows w
    where w.confirmed and not w.released and not exists (select 1 from public.children c where c.id = w.first_child_id)
) known;

-- What one child's finished payment page told the parent, and when that page was opened. 'own': 30 free days from the day
-- this child's plan starts, whatever a sibling does. 'family': the family's one free month, which gives this child 30 days
-- only when the page was opened before the family's first plan started. A page opened later showed the shared window.
create table public.child_free_months (
  child_id uuid primary key references public.children(id) on delete cascade,
  parent_id uuid not null references public.parents(id) on delete cascade,
  session_id text,
  shown text not null check (shown in ('own', 'family')),
  opened_at timestamptz not null
);
create index child_free_months_parent_idx on public.child_free_months(parent_id);
alter table public.child_free_months enable row level security;
revoke all on public.child_free_months from public, anon, authenticated, service_role;
grant select on public.child_free_months to service_role;

-- Starts are recorded in whole seconds, so a page opened in the same second as the first start counts as opened before it.
create function public.child_free_month_owed(p_child uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.child_free_months m left join public.family_first_starts f on f.parent_id = m.parent_id
      where m.child_id = p_child and (m.shown = 'own' or f.parent_id is null or date_trunc('second', m.opened_at) <= f.started_at))
    and not exists (select 1 from public.plan_starts s join public.card_setups c on c.id = s.card_setup_id
      where c.child_id = p_child and s.state in ('started', 'other'))
    and not exists (select 1 from public.child_plan_states where child_id = p_child and kind <> 'not_started');
$$;
revoke all on function public.child_free_month_owed(uuid) from public, anon, authenticated, service_role;

-- A finished payment page keeps its promise, also when another page saved the card first. Only recorded times count: a page
-- processed late gets the answer it would have got at once. A page with no terms row came from the earlier site. That site
-- registered each page when it opened, and p_saved_at is the oldest time known for a page it did not register. Until its
-- shared family window went live on 2026-11-09, its pages promised every child a free month of its own.
create function public.keep_checkout_free_month(p_parent uuid, p_child uuid, p_session text, p_saved_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  told text;
  opened timestamptz;
begin
  select plan_window, created_at into told, opened from public.plan_checkout_terms where session_id = p_session;
  if found then
    if told not in ('new', 'own') then return; end if;
    told := 'own';
  else
    opened := least(p_saved_at, (select created_at from public.report_checkout_sessions where session_id = p_session));
    told := case when opened < '2026-11-09 17:45:48+00' then 'own' else 'family' end;
  end if;
  insert into public.child_free_months as m (child_id, parent_id, session_id, shown, opened_at) values (p_child, p_parent, p_session, told, opened)
  on conflict (child_id) do update set session_id = excluded.session_id, shown = excluded.shown, opened_at = excluded.opened_at
    where m.shown = 'family' and (excluded.shown = 'own' or excluded.opened_at < m.opened_at);
  if public.child_free_month_owed(p_child) then perform public.promise_family_free_month(p_parent, opened); end if;
end $$;
revoke all on function public.keep_checkout_free_month(uuid, uuid, text, timestamptz) from public, anon, authenticated, service_role;

create function public.keep_promised_free_month() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.card_saved_at is not null then return new; end if;
  perform public.keep_checkout_free_month(new.parent_id, new.child_id, new.card_saved_session, new.card_saved_at);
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
select public.keep_checkout_free_month(parent_id, child_id, card_saved_session, card_saved_at)
from public.card_setups where card_saved_at is not null;

-- compat: the signature, permissions, locks and every answer stay the same. An accepted page that does not write the card
-- row, because another page saved the card first, now also keeps its promise. A refused page still promises nothing.
do $migration$
declare
  definition text := pg_get_functiondef('public.record_report_card_v1(uuid,text,timestamptz,text,numeric,text,text,boolean,text,uuid,boolean,boolean,text,text)'::regprocedure);
  edits constant text[] := array[
    $sql$if v_saved is not null and v_saved_session is null then$sql$,
    $sql$if v_saved is not null and v_saved_session is null then
    if p_offered then perform public.keep_checkout_free_month(v_parent, v_child, p_session, p_saved_at); end if;$sql$,
    $sql$if v_saved is not null then
    return$sql$,
    $sql$if v_saved is not null then
    perform public.keep_checkout_free_month(v_parent, v_child, p_session, p_saved_at);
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
  if offer->>'window' = 'new' then perform public.promise_family_free_month(p_parent, now()); end if;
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

-- The one start of a family that has its St. Matthew's discount. Empty until a start is about to be sent with it.
alter table public.referral_accounts add column signup_start_key text;

-- The invoice whose reading took the reward back. Only such a reward can come back, so one that a person took back stays so.
alter table public.referral_rewards add column revoked_invoice text,
  add constraint referral_rewards_revoked_invoice_check check (revoked_invoice is null or risk = 'revoke');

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

-- A referral discount is reserved for one exact start, so only a start that is still open can reserve one.
create function public.guard_start_referral() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.plan_starts where start_key = new.start_key and state = 'open') then
    raise exception 'plan_start_not_open' using errcode = '55000';
  end if;
  return new;
end $$;
revoke all on function public.guard_start_referral() from public, anon, authenticated, service_role;
create trigger guard_start_referral before insert on public.referral_operations
  for each row when (new.start_key is not null) execute function public.guard_start_referral();

-- A referral reward belongs to the family until a payment with it succeeds. When no child has used it and no payment or open
-- start holds it, it waits again for the family's next payment, whichever child makes it. Every event that can complete these
-- facts ends here, after its parent lock: a payment's answer, a start that made a plan and a start that closed. So their order
-- does not matter. The lock makes two events at the same moment take turns, so the last one sees what the other let go.
create function public.return_unused_referral_reward(p_reward uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.referral_rewards where id = p_reward for no key update;
  update public.referral_rewards set started_at = null where id = p_reward and started_at is not null
    and not exists (select 1 from public.referral_entitlements e left join public.referral_operations o on o.entitlement_id = e.id
      where e.reward_id = p_reward and (e.used_at is not null or o.state <> 'absent'
        or exists (select 1 from public.plan_starts s where s.start_key = o.start_key and s.state = 'open')));
end $$;
revoke all on function public.return_unused_referral_reward(uuid) from public, anon, authenticated, service_role;

create function public.return_absent_referral() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.return_unused_referral_reward((select reward_id from public.referral_entitlements where id = new.entitlement_id));
  return new;
end $$;
revoke all on function public.return_absent_referral() from public, anon, authenticated, service_role;
create trigger return_absent_referral after update of state on public.referral_operations
  for each row when (new.state = 'absent') execute function public.return_absent_referral();

-- A payment with the discount can succeed after its start was closed and its reward was returned. It still used the reward: the
-- family gets it back as it was, with this child's part used. When the child's next payment already holds that part, only the
-- part is marked.
create function public.use_closed_referral(p_operation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.referral_operations;
  reward uuid;
begin
  select * into strict o from public.referral_operations where id = p_operation;
  select reward_id into strict reward from public.referral_entitlements where id = o.entitlement_id;
  update public.referral_rewards set started_at = coalesce(started_at, clock_timestamp()) where id = reward;
  update public.referral_entitlements set used_at = coalesce(used_at, clock_timestamp())
    where reward_id = reward and (id = o.entitlement_id or child_id = o.child_id);
  update public.referral_operations set state = 'used' where id = o.id
    and not exists (select 1 from public.referral_operations n where n.entitlement_id = o.entitlement_id and n.id <> o.id and n.state <> 'absent');
end $$;
revoke all on function public.use_closed_referral(uuid) from public, anon, authenticated, service_role;

-- The earlier starts whose answer decides whether this child's payment gets the family's reward. While there is one, no start
-- of this child may fix its price. A reward is used when a payment above zero carries its discount. A free month uses nothing:
-- its zero-dollar invoice has no discount, and only a start that charges at once can hold a reward. A start holds one while it
-- is open or while its first invoice is not known. A discount on a later month belongs to that month's invoice, so it does not
-- hold up a sibling. A reward that this child can take at once does not wait for another one.
create function public.undecided_reward_starts(p_parent uuid, p_child uuid) returns setof public.referral_operations
language sql stable security definer set search_path = '' as $$
  with rewards as (
    select r.id, r.started_at is null or exists (select 1 from public.referral_entitlements e where e.reward_id = r.id
        and e.child_id = p_child and e.used_at is null and not exists (select 1 from public.referral_operations o
          where o.entitlement_id = e.id and o.state <> 'absent')) free,
      exists (select 1 from public.referral_entitlements e where e.reward_id = r.id and e.used_at is not null) used
    from public.referral_rewards r join public.referral_accounts a on a.id = r.account_id
    where a.parent_id = p_parent and r.risk = 'clear'
  )
  select o.* from rewards r join public.referral_entitlements e on e.reward_id = r.id
    join public.referral_operations o on o.entitlement_id = e.id
    left join public.plan_starts s on s.start_key = o.start_key
  where not r.used and o.start_key is not null and (o.state in ('reserved', 'applied') or s.state = 'open')
    and not exists (select 1 from rewards where free)
  order by o.created_at, o.id;
$$;
revoke all on function public.undecided_reward_starts(uuid, uuid) from public, anon, authenticated, service_role;

create function public.reward_starts_to_settle(p_card uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('card', s.card_setup_id, 'purpose', s.purpose, 'open', coalesce(s.state = 'open', false),
    'operation', public.referral_operation_json(o))), '[]')
  from public.card_setups c cross join lateral public.undecided_reward_starts(c.parent_id, c.child_id) o
  left join public.plan_starts s on s.start_key = o.start_key
  where c.id = p_card;
$$;
revoke all on function public.reward_starts_to_settle(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reward_starts_to_settle(uuid) to service_role;

-- The assessment receipts of one family are payments that its referral must know, too. Only their Stripe ids leave the schema.
create function public.assessment_receipt_invoices(p_parent uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(r.invoice order by r.invoice), '{}') from assessment_metrics.receipts r
    join public.assessment_v2_attempts a on a.id = r.attempt_id where a.parent_id = p_parent;
$$;
revoke all on function public.assessment_receipt_invoices(uuid) from public, anon, authenticated;
grant execute on function public.assessment_receipt_invoices(uuid) to service_role;

-- compat: the signature, permissions, locks and answers stay the same. A returned reward keeps its children until the next
-- payment takes it, and a closed operation still learns its invoice and a payment that succeeded. A start of the current site
-- never fixes a full price while the reward is undecided. A correction no longer counts the children of a returned reward.
-- "settled" says that the payment comes from a complete answer that agrees with itself. It replaces the first payment on
-- record, unless a newer reading is there, and gives back what an earlier reading took. Without it nothing is given back.
-- A revocation takes its read number when it is saved, not when its read began. So only a read that began after that can give
-- the reward back, and of two reads that overlap, the one that saw the refund counts, whichever is saved first.
do $migration$
declare
  definition text := pg_get_functiondef('public.referral_command(jsonb)'::regprocedure);
  change text[];
begin
  foreach change slice 1 in array array[
    [$sql$rr.risk='clear' and re.child_id=child and re.used_at is null$sql$, $sql$rr.risk='clear' and rr.started_at is not null and re.child_id=child and re.used_at is null$sql$],
    [$sql$insert into public.referral_entitlements(reward_id,child_id)$sql$, $sql$update public.referral_entitlements set child_id=null where reward_id=r.id;
        insert into public.referral_entitlements(reward_id,child_id)$sql$],
    [$sql$if o.state in ('used','absent') then return jsonb_build_object('ok',true); end if;$sql$, $sql$if o.state='absent' then
      update public.referral_operations set invoice=coalesce(invoice,i) where id=o.id;
      if p_command->>'result'='used' then perform public.use_closed_referral(o.id); end if;
    end if;
    if o.state in ('used','absent') then return jsonb_build_object('ok',true); end if;$sql$],
    [$sql$if cmd='start' then insert into public.referral_start_choices(start_key,parent_id,cents,customer) values$sql$, $sql$if cmd='start' and exists(select 1 from public.plan_starts where start_key=p_command->>'key' and claim is not null)
        and exists(select 1 from public.undecided_reward_starts(p,child)) then return jsonb_build_object('ok',false,'error','unavailable'); end if;
      if cmd='start' then insert into public.referral_start_choices(start_key,parent_id,cents,customer) values$sql$],
    [$sql$where rr.source_id=a.id and re.used_at is null));$sql$, $sql$where rr.source_id=a.id and rr.started_at is not null and re.child_id is not null and re.used_at is null));$sql$],
    [$sql$stamp bigint := $sql$, $sql$change text; settled boolean := cmd='paid' and (p_command->>'paid')::boolean and coalesce((p_command->>'settled')::boolean,false);
  stamp bigint := $sql$],
    [$sql$raise exception 'referral_paid_receipt'; end if;$sql$, $sql$raise exception 'referral_paid_receipt'; end if;
    if settled then
      if exists(select 1 from public.referral_invoice_risk where invoice=i and account_id<>a.id)
        or exists(select 1 from public.referral_operations where invoice=i and parent_id is distinct from p)
        or exists(select 1 from assessment_metrics.receipts ar join public.assessment_v2_attempts t on t.id=ar.attempt_id where ar.invoice=i and t.parent_id<>p) then raise exception 'referral_invoice_scope'; end if;
      if exists(select 1 from public.referral_invoice_risk where read_order>(p_command->>'readOrder')::bigint
        and (invoice in (i,a.first_invoice) or invoice in (select revoked_invoice from public.referral_rewards where source_id=a.id))) then
        return case when p_command->>'risk'='revoke' then public.referral_command(p_command || jsonb_build_object('action','risk')) else jsonb_build_object('ok',true,'change','late') end;
      end if;
      update public.referral_accounts set first_payment_at=(p_command->>'firstPaymentAt')::bigint,first_invoice=null,first_paid_at=null where id=a.id;
    end if;$sql$],
    [$sql$set risk='revoke',risk_revision=risk_revision+1 where source_id=a.id and risk<>'revoke';$sql$, $sql$set risk='revoke',revoked_invoice=i,risk_revision=risk_revision+1 where source_id=a.id and risk<>'revoke';
      if found then change:='revoked'; p_command:=p_command || jsonb_build_object('readOrder',nextval('public.referral_read_order')); end if;$sql$],
    [$sql$perform public.referral_command(p_command || jsonb_build_object('action','risk'));$sql$, $sql$if settled and p_command->>'risk'<>'revoke' then
      update public.referral_invoice_risk set risk=p_command->>'risk' where invoice=i and risk='revoke';
      update public.referral_rewards set risk=p_command->>'risk',revoked_invoice=null,risk_revision=risk_revision+1 where source_id=a.id and revoked_invoice is not null
        and (a.first_payment_at<a.applied_at and not exists(select 1 from public.referral_operations ro where ro.invoice=a.first_invoice and ro.parent_id=p)) is not true;
      if found then change:='restored'; end if;
    end if;
    return jsonb_strip_nulls(jsonb_build_object('change',change,'withdrawn',case when change='restored' then (select jsonb_agg(jsonb_build_object('family',ro.parent_id,'invoice',ro.invoice,'reward',rr.id))
      from public.referral_operations ro join public.referral_entitlements re on re.id=ro.entitlement_id join public.referral_rewards rr on rr.id=re.reward_id
      where rr.source_id=a.id and ro.state='absent' and ro.invoice is not null) end) || public.referral_command(p_command || jsonb_build_object('action','risk')));$sql$],
    [$sql$values(i,a.id,(p_command->>'readOrder')::bigint,p_command->>'risk')$sql$,
      $sql$values(i,a.id,case when p_command->>'risk'='revoke' then nextval('public.referral_read_order') else (p_command->>'readOrder')::bigint end,p_command->>'risk')$sql$],
    [$sql$select risk into risk_value from public.referral_invoice_risk where invoice=i;$sql$, $sql$select risk into risk_value from public.referral_invoice_risk where invoice=i;
      if risk_value='revoke' and exists(select 1 from public.referral_rewards where source_id=a.id and risk<>'revoke') then change:='revoked'; end if;$sql$],
    [$sql$risk=case when risk='revoke' then 'revoke' else risk_value end where source_id=a.id;$sql$, $sql$risk=case when risk='revoke' then 'revoke' else risk_value end,
        revoked_invoice=case when risk<>'revoke' and risk_value='revoke' then i else revoked_invoice end where source_id=a.id;
      if change is not null then return jsonb_build_object('ok',true,'change',change); end if;$sql$],
    [$sql$insert into public.referral_rewards(account_id,source_id,kind,risk) values(correction.after_id,a.id,'earned',coalesce((select risk from public.referral_invoice_risk where invoice=a.first_invoice),'clear'))$sql$,
      $sql$insert into public.referral_rewards(account_id,source_id,kind,risk,revoked_invoice)
        select correction.after_id,a.id,'earned',coalesce(max(risk),'clear'),max(invoice) filter(where risk='revoke') from public.referral_invoice_risk where invoice=a.first_invoice$sql$]
  ] loop
    if (length(definition) - length(replace(definition, change[1], ''))) <> length(change[1]) then raise exception 'Expected one "%"', change[1]; end if;
    definition := replace(definition, change[1], change[2]);
  end loop;
  execute definition;
end
$migration$;

-- A start that ends without a plan gives back everything it held in the same step, whoever ended it: the family window, the
-- child's price, the sign-up discount and the referral discount. A discount with an invoice belongs to Stripe's answer and stays.
create function public.release_plan_start(p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  operation public.referral_operations;
begin
  update public.family_plan_windows set released = true where start_key = p_key and not confirmed and not released;
  update public.child_plan_prices set released = true where start_key = p_key and not confirmed and not released;
  update public.referral_accounts set signup_start_key = null where signup_start_key = p_key;
  update public.referral_operations set state = 'absent' where start_key = p_key and (state = 'absent' or (state = 'reserved' and invoice is null))
    returning * into operation;
  if found then perform public.end_family_card_operation(operation.id); end if;
end $$;
revoke all on function public.release_plan_start(text) from public, anon, authenticated, service_role;

create function public.release_ended_plan_start() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.state in ('refused', 'team_ended') then perform public.release_plan_start(new.start_key); end if;
  perform public.return_unused_referral_reward((select e.reward_id from public.referral_operations o
    join public.referral_entitlements e on e.id = o.entitlement_id where o.start_key = new.start_key));
  return new;
end $$;
revoke all on function public.release_ended_plan_start() from public, anon, authenticated, service_role;
create trigger release_ended_plan_start after update of state on public.plan_starts
  for each row when (old.state = 'open' and new.state <> 'open') execute function public.release_ended_plan_start();
select public.release_plan_start(start_key) from public.plan_starts where state in ('refused', 'team_ended');
select public.return_unused_referral_reward(id) from public.referral_rewards where started_at is not null;

-- Refused by Stripe's answer to the request that sent it, or withdrawn before anyone sent it. p_final: the answer is the
-- one Stripe keeps for this start's key, or Stripe has no plan with that key, so it settles the start for every request.
create function public.refuse_plan_start(p_card uuid, p_generation integer, p_claim uuid, p_final boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p uuid;
begin
  select parent_id into p from public.plan_starts where card_setup_id = p_card and generation = p_generation;
  if not found then return false; end if;
  perform 1 from public.parents where id = p for share;
  update public.plan_starts set state = 'refused', finished_at = clock_timestamp()
    where card_setup_id = p_card and generation = p_generation and state = 'open' and claim = p_claim
      and (sent_claim is null or sent_claim = p_claim or p_final);
  return found;
end $$;
revoke all on function public.refuse_plan_start(uuid, integer, uuid, boolean) from public, anon, authenticated;
grant execute on function public.refuse_plan_start(uuid, integer, uuid, boolean) to service_role;

-- Written right before every request that creates the subscription. false: nothing may go out, because this request no longer
-- holds the start, held it too long, would send fewer free days than promised, or another start of the family has the sign-up
-- discount. A promised month, the child's own or the one this start begins for the family, is 30 days from the request that
-- sends it, also when an earlier request for the same start got no answer. A request leaves within 30 seconds of its claim,
-- so Stripe has answered it before the next claim.
create function public.send_plan_start(p_card uuid, p_generation integer, p_claim uuid, p_signup boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p uuid;
  k text;
  account uuid;
begin
  select parent_id, start_key into p, k from public.plan_starts where card_setup_id = p_card and generation = p_generation;
  if not found then return false; end if;
  perform 1 from public.parents where id = p for share;
  update public.plan_starts set sent_claim = coalesce(sent_claim, p_claim)
    where card_setup_id = p_card and generation = p_generation and state = 'open' and claim = p_claim
      and started_at > clock_timestamp() - interval '23 hours' and claimed_at > clock_timestamp() - interval '30 seconds'
      and (purpose <> 'initial' or coalesce(trial_end > claimed_at + interval '720 hours' - interval '30 seconds', false)
        or not (public.child_free_month_owed((select child_id from public.card_setups where id = p_card))
          or exists (select 1 from public.family_plan_windows w where w.parent_id = p and w.start_key = k and w.ends_at is not null)));
  if not found then return false; end if;
  if p_signup then
    account := public.referral_account(p);
    update public.referral_accounts set signup_start_key = k
      where id = account and not had_paid and coalesce(signup_start_key, k) = k;
  end if;
  return found;
end $$;
revoke all on function public.send_plan_start(uuid, integer, uuid, boolean) from public, anon, authenticated;
grant execute on function public.send_plan_start(uuid, integer, uuid, boolean) to service_role;

-- Every start of the current site. The step locks the parent, so one family's claims run one at a time. claim in the
-- answer: 'held' (this request may send), 'busy' (another request holds it or it is settled) or 'withdrawn' (the last
-- holder never sent it, so it is closed and the next generation is free). A price above p_max_cents, a free month that is
-- gone, one that p_paid does not allow, or a charge while the family's reward is undecided rolls the whole start back.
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
    if not p_paid and answer ->> 'trial_end' is null and exists (select 1 from public.card_setups c
        cross join lateral public.undecided_reward_starts(c.parent_id, c.child_id) where c.id = p_card) then
      raise exception 'plan_start_reward_undecided' using errcode = '55000';
    end if;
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

-- compat: the signature, permissions, locks and answers stay the same. The earlier site can no longer refuse a start that
-- a newer request holds.
do $migration$
declare
  definition text := pg_get_functiondef('public.finish_family_plan_start(uuid,integer,text,text,timestamptz,boolean)'::regprocedure);
  held constant text := $sql$and generation=p_generation and state='open'$sql$;
begin
  if (length(definition) - length(replace(definition, held, ''))) <> length(held) then raise exception 'Expected one "%"', held; end if;
  execute replace(definition, held, held || $sql$ and (p_state<>'refused' or claim is null)$sql$);
end
$migration$;

commit;

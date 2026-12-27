-- Why a family's Maya notice counts as settled. 'agreed': the parent pressed I agree. 'plan_start': the parent chose to start
-- or restart a plan next to the agreement sentence, and that plan started. 'carried_over': the family was on a plan when the
-- notice changed, so no parent agreed and accepted_by stays empty. carried_at stays when a parent agrees later.
-- Defining carry_over_maya_notice adds nobody: it runs as its own step.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- A start that is not settled can still reach Stripe for the first time, and it names no agreement. So this migration changes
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
set local statement_timeout = '30s';

-- accepted_at is the last time the parent pressed a button next to this notice, never the time we processed or saved it.
alter table public.maya_notice_acceptances
  add column basis text not null default 'agreed' check (basis in ('agreed', 'plan_start', 'carried_over')),
  add column carried_at timestamptz,
  alter column accepted_by drop not null,
  alter column accepted_at drop default,
  add constraint maya_notice_acceptances_accepted_by check ((basis = 'carried_over') = (accepted_by is null)),
  add constraint maya_notice_acceptances_carried check (basis <> 'carried_over' or carried_at is not null);

-- accept_maya_notice with the time of the press is the only way to record a parent's choice. The app that is live before this
-- change writes the table itself, without that time: its I agree button saves nothing until the new code is live.
revoke insert, update on table public.maya_notice_acceptances from public, anon, authenticated, service_role;

-- A child whose memory is off only because no parent agreed to it yet. A parent's own choice always ends the wait.
alter table maya_memory.settings add column waiting boolean not null default false,
  add constraint settings_waiting_is_off check (not (waiting and enabled));

-- The last time a family asked us to turn Maya off. The time stays when the parent agrees again, so a plan that the parent
-- chose before it still cannot turn Maya on. The parent's latest own choice decides: own_maya_agreements and maya_notice_turned_off.
create table public.maya_notice_withdrawals (
  parent_id uuid primary key references public.parents (id) on delete cascade,
  withdrawn_at timestamptz not null default now()
);
alter table public.maya_notice_withdrawals enable row level security;
revoke all on table public.maya_notice_withdrawals from public, anon, authenticated, service_role;
grant select on table public.maya_notice_withdrawals to service_role;
create trigger fence_family_write before insert or update on public.maya_notice_withdrawals
  for each row execute function public.fence_family_write();

-- The parent's own agreements that no later withdrawal ended. Every rule that asks what a parent agreed to reads this.
-- p_asked is a withdrawal that is not recorded yet.
create function public.own_maya_agreements(p_parent uuid, p_asked timestamptz default null) returns setof text
language sql stable security definer set search_path = '' as $$
  select a.notice_version from public.maya_notice_acceptances a
  where a.parent_id = p_parent and a.basis <> 'carried_over'
    and a.accepted_at > greatest('-infinity', p_asked,
      (select w.withdrawn_at from public.maya_notice_withdrawals w where w.parent_id = a.parent_id));
$$;
revoke all on function public.own_maya_agreements(uuid, timestamptz) from public, anon, authenticated, service_role;

create function public.maya_notice_turned_off(p_parent uuid, p_asked timestamptz default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select (p_asked is not null or exists (select 1 from public.maya_notice_withdrawals where parent_id = p_parent))
    and not exists (select 1 from public.own_maya_agreements(p_parent, p_asked));
$$;
revoke all on function public.maya_notice_turned_off(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Before this change a withdrawal left a trace only on a child with memory settings. cleared_at is the time of it.
-- Pages from before this change recorded no notice, so no start can rest on one that is older than these marks.
insert into public.maya_notice_withdrawals (parent_id, withdrawn_at)
  select s.parent_id, max(coalesce(s.cleared_at, now())) from maya_memory.settings s
  join public.parents p on p.id = s.parent_id and p.deletion_requested_at is null
  where s.notice is null group by s.parent_id
on conflict (parent_id) do nothing;

create function public.mark_maya_notice_withdrawal() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.maya_notice_withdrawals (parent_id, withdrawn_at)
    select p.id, clock_timestamp() from public.parents p where p.id = old.parent_id and p.deletion_requested_at is null
  on conflict (parent_id) do update set withdrawn_at = excluded.withdrawn_at;
  return null;
end $$;
revoke all on function public.mark_maya_notice_withdrawal() from public, anon, authenticated, service_role;
create trigger mark_maya_notice_withdrawal after delete on public.maya_notice_acceptances
  for each row execute function public.mark_maya_notice_withdrawal();

-- Saves what the parent did. p_accepted_at is when the parent's press reached us, not when this call runs, and every caller
-- must name it. A later time than now counts as now. Each notice keeps only the latest press, so the order in which presses and withdrawals arrive here does not matter. An agreement
-- to a notice that describes memory starts it for a waiting child.
create function public.accept_maya_notice(p_parent uuid, p_version text, p_by uuid, p_basis text, p_accepted_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare
  accepted timestamptz := least(p_accepted_at, clock_timestamp());
begin
  if p_by is null or p_accepted_at is null or p_basis is null or p_basis not in ('agreed', 'plan_start') then
    raise exception 'A parent agreement needs the parent, the basis and the time' using errcode = '22023';
  end if;
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return 'unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || p_parent::text, 0));
  if exists (select 1 from public.maya_notice_withdrawals where parent_id = p_parent and withdrawn_at >= accepted) then return 'withdrawn'; end if;
  insert into public.maya_notice_acceptances as saved (parent_id, notice_version, accepted_by, accepted_at, basis)
    values (p_parent, p_version, p_by, accepted, p_basis)
  on conflict (parent_id, notice_version) do update
    set accepted_by = excluded.accepted_by, accepted_at = excluded.accepted_at, basis = excluded.basis
    where saved.basis = 'carried_over' or saved.accepted_at < excluded.accepted_at;
  if p_version >= '2026-12-20' then
    update maya_memory.settings set enabled = true, waiting = false, agreed_at = clock_timestamp(),
      revision = nextval('maya_memory.revisions') where parent_id = p_parent and waiting;
  end if;
  return 'saved';
end $$;
revoke all on function public.accept_maya_notice(uuid, text, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.accept_maya_notice(uuid, text, uuid, text, timestamptz) to service_role;

-- What one payment page said about the notice, written before the page is handed out. It is not an agreement by itself.
create table public.maya_notice_checkouts (
  session_id text primary key references public.plan_checkout_terms (session_id) on delete cascade,
  notice_version text not null check (char_length(notice_version) between 1 and 40),
  shown_at timestamptz not null default clock_timestamp()
);
alter table public.maya_notice_checkouts enable row level security;
revoke all on table public.maya_notice_checkouts from public, anon, authenticated, service_role;
grant select on table public.maya_notice_checkouts to service_role;

create function public.record_plan_checkout_notice(p_session text, p_version text) returns void
language sql security definer set search_path = '' as $$
  insert into public.maya_notice_checkouts (session_id, notice_version) values (p_session, p_version)
  on conflict (session_id) do nothing;
$$;
revoke all on function public.record_plan_checkout_notice(text, text) from public, anon, authenticated;
grant execute on function public.record_plan_checkout_notice(text, text) to service_role;

-- What one restart screen said, and when the parent last pressed Confirm restart on it. It is good for one plan start: the
-- generation it names.
create table public.maya_notice_restarts (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.parents (id) on delete cascade,
  card_setup_id uuid not null references public.card_setups (id) on delete cascade,
  generation integer not null check (generation >= 1),
  notice_version text not null check (char_length(notice_version) between 1 and 40),
  shown_at timestamptz not null default clock_timestamp(),
  pressed_at timestamptz
);
create index maya_notice_restarts_card_idx on public.maya_notice_restarts (card_setup_id, generation);
create index maya_notice_restarts_parent_idx on public.maya_notice_restarts (parent_id);
alter table public.maya_notice_restarts enable row level security;
revoke all on table public.maya_notice_restarts from public, anon, authenticated, service_role;
create trigger fence_family_write before insert or update on public.maya_notice_restarts
  for each row execute function public.fence_family_write();

create function public.preview_plan_restart(p_parent uuid, p_card uuid, p_generation integer, p_version text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare preview uuid;
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found or not exists (select 1 from public.card_setups where id = p_card and parent_id = p_parent) then return null; end if;
  insert into public.maya_notice_restarts (parent_id, card_setup_id, generation, notice_version)
    values (p_parent, p_card, p_generation, p_version) returning id into preview;
  return preview;
end $$;
revoke all on function public.preview_plan_restart(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.preview_plan_restart(uuid, uuid, integer, text) to service_role;

-- The parent pressed Confirm restart. Written before anything else, so the press counts whichever request starts the plan.
create function public.press_plan_restart(p_parent uuid, p_preview uuid, p_pressed_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_pressed_at is null then raise exception 'A press needs its time' using errcode = '22023'; end if;
  update public.maya_notice_restarts set pressed_at = greatest(pressed_at, shown_at, least(p_pressed_at, clock_timestamp()))
    where id = p_preview and parent_id = p_parent;
  return found;
end $$;
revoke all on function public.press_plan_restart(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.press_plan_restart(uuid, uuid, timestamptz) to service_role;

-- A parent's own agreement to this version that covers a first start: the payment page that saved the card, or an agreement
-- by the parent for the family. A carried-over family did not agree.
create function public.first_start_agreement(p_card uuid, p_version text) returns table (shown_at timestamptz, agreed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.shown_at, x.agreed_at from (
    select n.shown_at, greatest(c.card_saved_at, n.shown_at) as agreed_at, 0 as rank from public.card_setups c
      join public.plan_checkout_terms t on t.session_id = c.card_saved_session and t.card_setup_id = c.id
      join public.maya_notice_checkouts n on n.session_id = t.session_id and n.notice_version = p_version
      where c.id = p_card and c.card_saved_at is not null
    union all
    select a.accepted_at, a.accepted_at, 1 from public.card_setups c
      join public.maya_notice_acceptances a on a.parent_id = c.parent_id and a.notice_version = p_version
        and p_version in (select public.own_maya_agreements(c.parent_id))
      where c.id = p_card
  ) x order by x.rank limit 1;
$$;
revoke all on function public.first_start_agreement(uuid, text) from public, anon, authenticated, service_role;

-- The saved cards whose first plan cannot start until the parent agrees to this version.
create function public.cards_waiting_for_notice(p_parent uuid, p_version text) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c.id order by c.id), '{}') from public.card_setups c
  where c.parent_id = p_parent and c.card_saved_at is not null
    and not exists (select 1 from public.plan_starts s where s.card_setup_id = c.id and s.state in ('open', 'started', 'other'))
    and not exists (select 1 from public.child_plan_states s where s.child_id = c.child_id and s.kind <> 'not_started')
    and not exists (select 1 from public.first_start_agreement(c.id, p_version));
$$;
revoke all on function public.cards_waiting_for_notice(uuid, text) from public, anon, authenticated;
grant execute on function public.cards_waiting_for_notice(uuid, text) to service_role;

-- A plan start carries the agreement it was made with, from the statement that creates it. Starts settled before this migration
-- have none and are marked so. An open start always has one, so no start can be sent to Stripe or become started without one.
set local lock_timeout = '5s';
set local statement_timeout = '30s';
alter table public.plan_starts
  add column notice_version text,
  add column notice_shown_at timestamptz,
  add column notice_agreed_at timestamptz,
  add column before_agreements boolean not null default true,
  add constraint plan_starts_agreed check ((before_agreements and state <> 'open')
    or (notice_version is not null and notice_shown_at is not null and notice_agreed_at is not null));
alter table public.plan_starts alter column before_agreements set default false;

create function public.bind_plan_start_agreement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  version constant text := nullif(current_setting('unica.plan_start_notice', true), '');
  preview constant uuid := nullif(current_setting('unica.plan_start_preview', true), '')::uuid;
begin
  new.before_agreements := false;
  if new.purpose = 'restart' then
    select r.shown_at, r.pressed_at into new.notice_shown_at, new.notice_agreed_at from public.maya_notice_restarts r
      where r.id = preview and r.parent_id = new.parent_id and r.card_setup_id = new.card_setup_id
        and r.generation = new.generation and r.notice_version = version;
  else
    select a.shown_at, a.agreed_at into new.notice_shown_at, new.notice_agreed_at from public.first_start_agreement(new.card_setup_id, version) a;
  end if;
  if new.notice_agreed_at is null then raise exception 'plan_start_not_agreed' using errcode = '55000'; end if;
  new.notice_version := version;
  return new;
end $$;
revoke all on function public.bind_plan_start_agreement() from public, anon, authenticated, service_role;
create trigger bind_plan_start_agreement before insert on public.plan_starts
  for each row execute function public.bind_plan_start_agreement();

-- The one way to claim a plan start from now on. p_notice is the notice the site shows today and p_preview the restart screen
-- the parent confirmed. Without a matching agreement nothing is written and nothing may be charged. The functions of the site
-- before this migration name no notice, so they can no longer create a start. A start that may already be at Stripe under
-- another notice is not handed out again: only the answer from Stripe or the team settles it.
create function public.claim_agreed_plan_start(p_card uuid, p_generation integer, p_key text, p_payment_method text, p_purpose text,
  p_monthly_cents integer, p_revision text, p_claim uuid, p_notice text, p_preview uuid default null, p_max_cents integer default null,
  p_free boolean default false, p_paid boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  answer jsonb;
begin
  perform set_config('unica.plan_start_notice', coalesce(p_notice, ''), true), set_config('unica.plan_start_preview', coalesce(p_preview::text, ''), true);
  answer := public.claim_plan_start(p_card, p_generation, p_key, p_payment_method, p_purpose, p_monthly_cents, p_revision, p_claim,
    p_max_cents, p_free, p_paid);
  perform set_config('unica.plan_start_notice', '', true), set_config('unica.plan_start_preview', '', true);
  if answer ->> 'claim' = 'held' and not exists (select 1 from public.plan_starts
    where card_setup_id = p_card and generation = p_generation and notice_version = p_notice) then
    raise exception 'plan_start_agreed_earlier' using errcode = '55000';
  end if;
  return answer;
end $$;
revoke all on function public.claim_agreed_plan_start(uuid, integer, text, text, text, integer, text, uuid, text, uuid, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_agreed_plan_start(uuid, integer, text, text, text, integer, text, uuid, text, uuid, integer, boolean, boolean) to service_role;

-- The one place where choosing a plan becomes the family's agreement: the plan started. Every path that records a start comes
-- here, with the last time the parent pressed for this start. 'other' and 'refused' started nothing for the parent. If the
-- agreement cannot be saved, the start stays open and the next check tries both again.
create function public.count_plan_start_agreement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.notice_version is not null then
    perform public.accept_maya_notice(new.parent_id, new.notice_version, new.parent_id, 'plan_start', greatest(new.notice_agreed_at,
      (select max(r.pressed_at) from public.maya_notice_restarts r where new.purpose = 'restart' and r.card_setup_id = new.card_setup_id
        and r.generation = new.generation and r.notice_version = new.notice_version)));
  end if;
  return null;
end $$;
revoke all on function public.count_plan_start_agreement() from public, anon, authenticated, service_role;
create trigger count_plan_start_agreement after update of state on public.plan_starts
  for each row when (new.state = 'started' and old.state <> 'started') execute function public.count_plan_start_agreement();

-- The operator step when a family asks us to turn Maya off. It leaves the mark even when there was no agreement to remove.
-- p_asked is when the parent asked, now if empty. An agreement the parent made after that stays.
create function public.withdraw_maya_notice(p_parent uuid, p_asked timestamptz default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  asked timestamptz := coalesce(p_asked, clock_timestamp());
begin
  if p_asked > clock_timestamp() then raise exception 'A parent cannot have asked in the future' using errcode = '22023'; end if;
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || p_parent::text, 0));
  select greatest(max(withdrawn_at), asked) into asked from public.maya_notice_withdrawals where parent_id = p_parent;
  delete from public.maya_notice_acceptances a where a.parent_id = p_parent
    and a.notice_version not in (select public.own_maya_agreements(p_parent, asked))
    and (a.basis <> 'carried_over' or public.maya_notice_turned_off(p_parent, asked));
  insert into public.maya_notice_withdrawals (parent_id, withdrawn_at) values (p_parent, asked)
    on conflict (parent_id) do update set withdrawn_at = excluded.withdrawn_at;
  return true;
end $$;
revoke all on function public.withdraw_maya_notice(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.withdraw_maya_notice(uuid, timestamptz) to service_role;

-- One family that is on a plan now, by the clock at the moment of the call: carry-over asks again after it waited for a lock.
-- A child or family waiting for deletion does not count.
create function public.maya_notice_plan_kinds(p_parent uuid) returns text[]
language sql volatile security definer set search_path = '' as $$
  select coalesce(array_agg(distinct s.kind), '{}') from public.child_plan_states s
  join public.parents p on p.id = s.parent_id and p.deletion_requested_at is null
  where s.parent_id = p_parent
    and (s.kind in ('free_month', 'paying', 'paused', 'payment_failed') or (s.kind = 'ending' and s.ends_at > clock_timestamp()))
    and not exists (select 1 from public.child_deletions d where d.child_id = s.child_id)
    and not exists (select 1 from public.family_deletions d where d.parent_id = s.parent_id);
$$;
revoke all on function public.maya_notice_plan_kinds(uuid) from public, anon, authenticated, service_role;

-- Counts first. p_apply writes only when p_expect equals the number the counts gave and p_live, the version the live site
-- answers, is the version this step writes. A family whose latest own choice was to turn Maya off is skipped. p_off lists
-- families that asked us that before the time was kept: [{"parent": id, "asked_at": time}]. The time counts like every other
-- withdrawal, so an agreement the parent made after it wins. Applying records it. Each family is checked again under its locks.
create function public.carry_over_maya_notice(p_off jsonb, p_live text default null, p_apply boolean default false, p_expect integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  version constant text := '2026-12-22';
  first_memory_notice constant text := '2026-12-20';
  family uuid;
  due uuid[];
  counts jsonb;
  added integer := 0;
  n integer;
begin
  if p_off is null or jsonb_typeof(p_off) <> 'array' then
    raise exception 'List the families that turned Maya off, or an empty list' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_off) o(parent uuid, asked_at timestamptz)
    where o.parent is null or o.asked_at is null or o.asked_at > clock_timestamp()) then
    raise exception 'Every listed family needs its ID and the time the parent asked, which cannot be in the future' using errcode = '22023';
  end if;
  with asked as materialized (
    select o.parent, max(o.asked_at) as at from jsonb_to_recordset(p_off) o(parent uuid, asked_at timestamptz) group by o.parent
  ), plans as materialized (
    select p.id, public.maya_notice_plan_kinds(p.id) as kinds, a.at as asked,
      public.maya_notice_turned_off(p.id, a.at) as turned_off from public.parents p left join asked a on a.parent = p.id
    where p.deletion_requested_at is null and exists (select 1 from public.child_plan_states s where s.parent_id = p.id)
  ), families as (
    select p.id,
      p.turned_off, version in (select public.own_maya_agreements(p.id, p.asked)) or (not p.turned_off
        and exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.notice_version = version and a.basis = 'carried_over')) as settled,
      exists (select 1 from public.own_maya_agreements(p.id, p.asked) o(agreed) where o.agreed < version) as earlier,
      exists (select 1 from public.own_maya_agreements(p.id, p.asked)) as ever,
      exists (select 1 from public.own_maya_agreements(p.id, p.asked) o(agreed) where o.agreed >= first_memory_notice) as memory,
      exists (select 1 from public.test_accounts t where t.parent_id = p.id)
        or exists (select 1 from public.admin_users u where u.user_id = p.id) as test,
      not p.kinds && array['free_month', 'paying', 'ending', 'payment_failed'] as paused,
      not p.kinds && array['free_month', 'paying', 'ending'] and 'payment_failed' = any (p.kinds) as failed
    from plans p where cardinality(p.kinds) > 0
  )
  select jsonb_build_object(
      'on_plan', count(*),
      'on_plan_test', count(*) filter (where test),
      'on_plan_only_paused', count(*) filter (where paused),
      'on_plan_payment_failed', count(*) filter (where failed),
      'agreed_earlier', count(*) filter (where earlier),
      'never_agreed', count(*) filter (where not ever),
      'already_settled', count(*) filter (where settled),
      'turned_off', count(*) filter (where turned_off),
      'to_add', count(*) filter (where not settled and not turned_off),
      'to_add_test', count(*) filter (where not settled and not turned_off and test),
      'to_add_only_paused', count(*) filter (where not settled and not turned_off and paused),
      'to_add_payment_failed', count(*) filter (where not settled and not turned_off and failed),
      'to_add_memory_starts_off', count(*) filter (where not settled and not turned_off and not memory)),
    coalesce(array_agg(id order by id) filter (where not settled and not turned_off), '{}')
    into counts, due from families;
  select count(distinct o.parent) into n from jsonb_to_recordset(p_off) o(parent uuid) where not exists (select 1 from public.parents p where p.id = o.parent);
  counts := counts || jsonb_build_object('unknown_ids_in_list', n);
  if not coalesce(p_apply, false) then return counts || jsonb_build_object('added', 0, 'skipped', 0); end if;
  if p_live is distinct from version then
    raise exception 'The live site uses notice %, and this step writes %', coalesce(p_live, 'unknown'), version using errcode = '22023';
  end if;
  if n > 0 then raise exception 'The list has % ids that are not families', n using errcode = '22023'; end if;
  if p_expect is distinct from cardinality(due) then
    raise exception 'Expected % families, found %', p_expect, cardinality(due) using errcode = '22023';
  end if;
  perform public.withdraw_maya_notice(o.parent, o.at) from (select parent, max(asked_at) as at
    from jsonb_to_recordset(p_off) x(parent uuid, asked_at timestamptz) group by parent order by parent) o;
  foreach family in array due loop
    perform 1 from public.parents where id = family and deletion_requested_at is null for share;
    continue when not found;
    perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || family::text, 0));
    perform 1 from public.children where parent_id = family order by id for key share;
    perform 1 from public.child_plan_states where parent_id = family order by child_id for share;
    insert into public.maya_notice_acceptances (parent_id, notice_version, accepted_by, accepted_at, basis, carried_at)
      select family, version, null, now(), 'carried_over', clock_timestamp()
      where cardinality(public.maya_notice_plan_kinds(family)) > 0
        and not public.maya_notice_turned_off(family)
    on conflict (parent_id, notice_version) do nothing;
    get diagnostics n = row_count;
    added := added + n;
  end loop;
  return counts || jsonb_build_object('added', added, 'skipped', cardinality(due) - added);
end $$;
revoke all on function public.carry_over_maya_notice(jsonb, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.carry_over_maya_notice(jsonb, text, boolean, integer) to service_role;

-- compat: the one rule for memory when the notice changes. A child whose memory follows an earlier notice that is still in force
-- keeps its choice, history and preference, whatever brought the new notice: I agree, a plan start, a restart or carry-over.
-- A withdrawal empties settings.notice, so memory starts again after it, as before. Then, and for a child without settings,
-- memory is on only if an agreement of the parent that is in force describes memory, and waits otherwise. The family lock makes a first read and an
-- agreement wait for each other. The signature, permissions and result stay the same, the lock order is parent, family lock,
-- child, and the replaced parts do not overlap the change for the notice of 2026-12-22.
do $migration$
declare
  definition text := pg_get_functiondef('public.read_maya_memory(uuid,uuid,text,text,jsonb)'::regprocedure);
  edits constant text[] := array[
    $sql$accepted timestamptz;$sql$,
    $sql$accepted timestamptz;
  memory_on boolean;$sql$,
    $sql$perform 1 from public.children where id = p_child and parent_id = p_parent and grade >= 3 for no key update;$sql$,
    $sql$perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || p_parent::text, 0));
    perform 1 from public.children where id = p_child and parent_id = p_parent and grade >= 3 for no key update;$sql$,
    $sql$insert into maya_memory.settings as saved (child_id,parent_id,notice,version,enabled,agreed_at,preference)$sql$,
    $sql$memory_on := exists (select 1 from public.own_maya_agreements(p_parent) o(agreed) where o.agreed >= '2026-12-20');
    insert into maya_memory.settings as saved (child_id,parent_id,notice,version,enabled,waiting,agreed_at,preference)$sql$,
    $sql$values (p_child,p_parent,p_notice,p_version,true,accepted,'auto')$sql$,
    $sql$values (p_child,p_parent,p_notice,p_version,memory_on,not memory_on,accepted,'auto')$sql$,
    $sql$agreed_at = excluded.agreed_at, cleared_at = clock_timestamp(),$sql$,
    $sql$enabled = case when saved.notice is null then (saved.enabled or saved.waiting) and memory_on else saved.enabled end,
      waiting = case when saved.notice is null then (saved.enabled or saved.waiting) and not memory_on else saved.waiting end,
      agreed_at = case when saved.notice is null then excluded.agreed_at else saved.agreed_at end,
      cleared_at = case when saved.notice is null then clock_timestamp() else saved.cleared_at end,$sql$
  ];
begin
  for i in 1 .. array_length(edits, 1) by 2 loop
    if (length(definition) - length(replace(definition, edits[i], ''))) <> length(edits[i]) then
      raise exception 'Expected one "%" in read_maya_memory', edits[i];
    end if;
    definition := replace(definition, edits[i], edits[i + 1]);
  end loop;
  execute definition;
  -- compat: only the new column changes. A parent's own choice ends the wait, so a later agreement never overrides it.
  definition := pg_get_functiondef('public.save_maya_memory(uuid,uuid,text,text,bigint,text,text)'::regprocedure);
  if (length(definition) - length(replace(definition, $sql$set enabled = p_action <> 'disable',$sql$, ''))) <> length($sql$set enabled = p_action <> 'disable',$sql$) then
    raise exception 'Expected one choice in save_maya_memory';
  end if;
  execute replace(definition, $sql$set enabled = p_action <> 'disable',$sql$, $sql$set enabled = p_action <> 'disable', waiting = false,$sql$);
end
$migration$;

commit;

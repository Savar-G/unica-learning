-- Why a family's Maya notice counts as settled. 'agreed': the parent pressed I agree. 'plan_start': the parent chose to start
-- or restart a plan next to the agreement sentence, and that plan started. 'carried_over': the family was on a plan when the
-- notice changed, so no parent agreed and accepted_by stays empty. carried_at stays when a parent agrees later.
-- Defining carry_over_maya_notice adds nobody: it runs as its own step.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.maya_notice_acceptances
  add column basis text not null default 'agreed' check (basis in ('agreed', 'plan_start', 'carried_over')),
  add column carried_at timestamptz,
  alter column accepted_by drop not null,
  add constraint maya_notice_acceptances_accepted_by check ((basis = 'carried_over') = (accepted_by is null)),
  add constraint maya_notice_acceptances_carried check (basis <> 'carried_over' or carried_at is not null);

-- A child whose memory is off only because no parent agreed to it yet. A parent's own choice always ends the wait.
alter table maya_memory.settings add column waiting boolean not null default false,
  add constraint settings_waiting_is_off check (not (waiting and enabled));

-- A lasting mark for a family that asked us to turn Maya off. It never blocks a later agreement by the parent.
create table public.maya_notice_withdrawals (
  parent_id uuid primary key references public.parents (id) on delete cascade,
  withdrawn_at timestamptz not null default now()
);
alter table public.maya_notice_withdrawals enable row level security;
revoke all on table public.maya_notice_withdrawals from public, anon, authenticated, service_role;
grant select on table public.maya_notice_withdrawals to service_role;
create trigger fence_family_write before insert or update on public.maya_notice_withdrawals
  for each row execute function public.fence_family_write();

-- Before this change a withdrawal left a trace only on a child with memory settings.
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

-- Saves what the parent did. p_shown_at is when the parent saw the sentence: a plan that starts after a withdrawal cannot turn
-- Maya on again from a page opened before it. An agreement to a notice that describes memory starts it for a waiting child.
create function public.accept_maya_notice(p_parent uuid, p_version text, p_by uuid, p_basis text default 'agreed',
  p_shown_at timestamptz default null, p_accepted_at timestamptz default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_by is null or p_basis is null or p_basis not in ('agreed', 'plan_start')
    or (p_basis = 'plan_start' and (p_shown_at is null or p_accepted_at is null)) then
    raise exception 'A parent agreement needs the parent, the basis and the times' using errcode = '22023';
  end if;
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return 'unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || p_parent::text, 0));
  if p_basis = 'plan_start' and exists (select 1 from public.maya_notice_withdrawals
    where parent_id = p_parent and withdrawn_at >= p_shown_at) then return 'withdrawn'; end if;
  insert into public.maya_notice_acceptances as saved (parent_id, notice_version, accepted_by, accepted_at, basis)
    values (p_parent, p_version, p_by, least(coalesce(p_accepted_at, clock_timestamp()), clock_timestamp()), p_basis)
  on conflict (parent_id, notice_version) do update
    set accepted_by = excluded.accepted_by, accepted_at = excluded.accepted_at, basis = excluded.basis
    where saved.basis = 'carried_over';
  if p_version >= '2026-12-20' then
    update maya_memory.settings set enabled = true, waiting = false, agreed_at = clock_timestamp(),
      revision = nextval('maya_memory.revisions') where parent_id = p_parent and waiting;
  end if;
  return 'saved';
end $$;
revoke all on function public.accept_maya_notice(uuid, text, uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.accept_maya_notice(uuid, text, uuid, text, timestamptz, timestamptz) to service_role;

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

-- What the restart screen said, and when the parent pressed Confirm restart. generation is the plan start it belongs to.
create table public.maya_notice_restarts (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.parents (id) on delete cascade,
  card_setup_id uuid not null references public.card_setups (id) on delete cascade,
  generation integer not null check (generation >= 1),
  notice_version text not null check (char_length(notice_version) between 1 and 40),
  shown_at timestamptz not null default clock_timestamp(),
  agreed_at timestamptz
);
create index maya_notice_restarts_card_idx on public.maya_notice_restarts (card_setup_id, generation);
create index maya_notice_restarts_parent_idx on public.maya_notice_restarts (parent_id);
alter table public.maya_notice_restarts enable row level security;
revoke all on table public.maya_notice_restarts from public, anon, authenticated, service_role;
grant select on table public.maya_notice_restarts to service_role;
create trigger fence_family_write before insert or update on public.maya_notice_restarts
  for each row execute function public.fence_family_write();

create function public.preview_plan_restart(p_parent uuid, p_card uuid, p_generation integer, p_version text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare preview uuid;
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found or not exists (select 1 from public.card_setups where id = p_card and parent_id = p_parent) then return null; end if;
  delete from public.maya_notice_restarts where card_setup_id = p_card and agreed_at is null and shown_at < now() - interval '1 day';
  insert into public.maya_notice_restarts (parent_id, card_setup_id, generation, notice_version)
    values (p_parent, p_card, p_generation, p_version) returning id into preview;
  return preview;
end $$;
revoke all on function public.preview_plan_restart(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.preview_plan_restart(uuid, uuid, integer, text) to service_role;

-- Called before Stripe. 'stale': the parent did not see the current notice next to this restart, so nothing is charged.
-- A start that already exists keeps what was agreed for it.
create function public.agree_plan_restart(p_parent uuid, p_card uuid, p_generation integer, p_version text, p_preview uuid default null) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return 'stale'; end if;
  if exists (select 1 from public.plan_starts where card_setup_id = p_card and parent_id = p_parent and generation = p_generation) then return 'agreed'; end if;
  update public.maya_notice_restarts set agreed_at = coalesce(agreed_at, clock_timestamp())
    where id = p_preview and parent_id = p_parent and card_setup_id = p_card and generation = p_generation and notice_version = p_version;
  return case when found then 'agreed' else 'stale' end;
end $$;
revoke all on function public.agree_plan_restart(uuid, uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.agree_plan_restart(uuid, uuid, integer, text, uuid) to service_role;

-- The one place where choosing a plan becomes an agreement: the plan started. Every path that records a start comes here.
-- 'other' and 'refused' started nothing for the parent. The payment page that saved the card is the only one that counts.
-- A lock conflict sends the whole record back to be tried again. Any other error must not hide a plan that Stripe started.
create function public.count_plan_start_agreement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare seen record;
begin
  if tg_op = 'UPDATE' and old.state = 'started' then return null; end if;
  if new.purpose = 'restart' then
    select notice_version, shown_at, agreed_at into seen from public.maya_notice_restarts
      where card_setup_id = new.card_setup_id and parent_id = new.parent_id and generation = new.generation and agreed_at is not null
      order by agreed_at desc, shown_at desc limit 1;
  else
    select n.notice_version, n.shown_at, c.card_saved_at as agreed_at into seen from public.card_setups c
      join public.plan_checkout_terms t on t.session_id = c.card_saved_session and t.card_setup_id = c.id
      join public.maya_notice_checkouts n on n.session_id = t.session_id
      where c.id = new.card_setup_id and c.parent_id = new.parent_id and c.card_saved_at is not null;
  end if;
  if found then
    perform public.accept_maya_notice(new.parent_id, seen.notice_version, new.parent_id, 'plan_start', seen.shown_at, seen.agreed_at);
  end if;
  return null;
exception
  when serialization_failure or deadlock_detected or lock_not_available then raise;
  when others then
    raise warning 'The Maya agreement for plan start % % was not saved: %', new.card_setup_id, new.generation, sqlstate;
    return null;
end $$;
revoke all on function public.count_plan_start_agreement() from public, anon, authenticated, service_role;
create trigger count_plan_start_agreement after insert or update of state on public.plan_starts
  for each row when (new.state = 'started') execute function public.count_plan_start_agreement();

-- The operator step when a family asks us to turn Maya off. It leaves the mark even when there was no agreement to remove.
create function public.withdraw_maya_notice(p_parent uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || p_parent::text, 0));
  delete from public.maya_notice_acceptances where parent_id = p_parent;
  insert into public.maya_notice_withdrawals (parent_id, withdrawn_at) values (p_parent, clock_timestamp())
    on conflict (parent_id) do update set withdrawn_at = excluded.withdrawn_at;
  return true;
end $$;
revoke all on function public.withdraw_maya_notice(uuid) from public, anon, authenticated;
grant execute on function public.withdraw_maya_notice(uuid) to service_role;

-- One family that is on a plan now. A child or family waiting for deletion does not count.
create function public.maya_notice_plan_kinds(p_parent uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct s.kind), '{}') from public.child_plan_states s
  join public.parents p on p.id = s.parent_id and p.deletion_requested_at is null
  where s.parent_id = p_parent
    and (s.kind in ('free_month', 'paying', 'paused', 'payment_failed') or (s.kind = 'ending' and s.ends_at > now()))
    and not exists (select 1 from public.child_deletions d where d.child_id = s.child_id)
    and not exists (select 1 from public.family_deletions d where d.parent_id = s.parent_id);
$$;
revoke all on function public.maya_notice_plan_kinds(uuid) from public, anon, authenticated, service_role;

-- Counts first. p_apply writes only when p_expect equals the number the counts gave and p_live, the version the live site
-- answers, is the version this step writes. p_off lists families that asked us to turn Maya off before the mark existed.
-- Applying marks them too, so a later run without the list still skips them. Each family is checked again under its locks.
create function public.carry_over_maya_notice(p_off uuid[], p_live text default null, p_apply boolean default false, p_expect integer default null)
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
  if p_off is null then raise exception 'List the families that turned Maya off, or an empty list' using errcode = '22023'; end if;
  with plans as materialized (
    select p.id, public.maya_notice_plan_kinds(p.id) as kinds from public.parents p
    where p.deletion_requested_at is null and exists (select 1 from public.child_plan_states s where s.parent_id = p.id)
  ), families as (
    select p.id,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.notice_version = version) as settled,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.notice_version < version and a.basis <> 'carried_over') as earlier,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.basis <> 'carried_over') as ever,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.basis <> 'carried_over'
        and a.notice_version >= first_memory_notice) as memory,
      p.id = any (p_off) or exists (select 1 from public.maya_notice_withdrawals w where w.parent_id = p.id) as turned_off,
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
      'turned_off', count(*) filter (where turned_off and not settled),
      'to_add', count(*) filter (where not settled and not turned_off),
      'to_add_test', count(*) filter (where not settled and not turned_off and test),
      'to_add_only_paused', count(*) filter (where not settled and not turned_off and paused),
      'to_add_payment_failed', count(*) filter (where not settled and not turned_off and failed),
      'to_add_memory_starts_off', count(*) filter (where not settled and not turned_off and not memory)),
    coalesce(array_agg(id order by id) filter (where not settled and not turned_off), '{}')
    into counts, due from families;
  select count(distinct o.id) into n from unnest(p_off) o(id) where not exists (select 1 from public.parents p where p.id = o.id);
  counts := counts || jsonb_build_object('unknown_ids_in_list', n);
  if not coalesce(p_apply, false) then return counts || jsonb_build_object('added', 0, 'skipped', 0); end if;
  if p_live is distinct from version then
    raise exception 'The live site uses notice %, and this step writes %', coalesce(p_live, 'unknown'), version using errcode = '22023';
  end if;
  if n > 0 then raise exception 'The list has % ids that are not families', n using errcode = '22023'; end if;
  if p_expect is distinct from cardinality(due) then
    raise exception 'Expected % families, found %', p_expect, cardinality(due) using errcode = '22023';
  end if;
  insert into public.maya_notice_withdrawals (parent_id)
    select p.id from public.parents p where p.id = any (p_off) and p.deletion_requested_at is null order by p.id
  on conflict (parent_id) do nothing;
  foreach family in array due loop
    perform 1 from public.parents where id = family and deletion_requested_at is null for share;
    continue when not found;
    perform pg_advisory_xact_lock(hashtextextended('maya_notice:' || family::text, 0));
    perform 1 from public.children where parent_id = family order by id for key share;
    perform 1 from public.child_plan_states where parent_id = family order by child_id for share;
    insert into public.maya_notice_acceptances (parent_id, notice_version, accepted_by, basis, carried_at)
      select family, version, null, 'carried_over', clock_timestamp()
      where cardinality(public.maya_notice_plan_kinds(family)) > 0
        and not exists (select 1 from public.maya_notice_withdrawals w where w.parent_id = family)
    on conflict (parent_id, notice_version) do nothing;
    get diagnostics n = row_count;
    added := added + n;
  end loop;
  return counts || jsonb_build_object('added', added, 'skipped', cardinality(due) - added);
end $$;
revoke all on function public.carry_over_maya_notice(uuid[], text, boolean, integer) from public, anon, authenticated;
grant execute on function public.carry_over_maya_notice(uuid[], text, boolean, integer) to service_role;

-- compat: a carried-over family keeps each child's choice, history and preference, also when a parent agrees before the first
-- read. Memory waits unless a parent once agreed to a notice that described it. Any other row behaves as before. The read now
-- holds the agreement row, so an agreement in progress and a first read cannot miss each other. The signature, permissions,
-- lock order and result stay the same, and the replaced parts do not overlap the change for the notice of 2026-12-22.
do $migration$
declare
  definition text := pg_get_functiondef('public.read_maya_memory(uuid,uuid,text,text,jsonb)'::regprocedure);
  edits constant text[] := array[
    $sql$accepted timestamptz;$sql$,
    $sql$accepted timestamptz;
  carried boolean := false;
  memory_on boolean := true;$sql$,
    $sql$select accepted_at into accepted from public.maya_notice_acceptances$sql$,
    $sql$select accepted_at, carried_at is not null into accepted, carried from public.maya_notice_acceptances$sql$,
    $sql$and notice_version = p_notice for key share;$sql$,
    $sql$and notice_version = p_notice for share;$sql$,
    $sql$insert into maya_memory.settings as saved (child_id,parent_id,notice,version,enabled,agreed_at,preference)$sql$,
    $sql$memory_on := not carried or exists (select 1 from public.maya_notice_acceptances a
      where a.parent_id = p_parent and a.basis <> 'carried_over' and a.notice_version >= '2026-12-20');
    insert into maya_memory.settings as saved (child_id,parent_id,notice,version,enabled,waiting,agreed_at,preference)$sql$,
    $sql$values (p_child,p_parent,p_notice,p_version,true,accepted,'auto')$sql$,
    $sql$values (p_child,p_parent,p_notice,p_version,memory_on,not memory_on,accepted,'auto')$sql$,
    $sql$agreed_at = excluded.agreed_at, cleared_at = clock_timestamp(),$sql$,
    $sql$agreed_at = case when carried and saved.notice is not null then saved.agreed_at else excluded.agreed_at end,
      cleared_at = case when carried and saved.notice is not null then saved.cleared_at else clock_timestamp() end,$sql$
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

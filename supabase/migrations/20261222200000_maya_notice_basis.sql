-- Why a family's Maya notice counts as settled. 'agreed': the parent pressed I agree. 'plan_start': the parent started or
-- restarted a plan next to the agreement sentence. 'carried_over': the family was on a plan when the notice changed, so no
-- parent agreed and accepted_by stays empty. Defining carry_over_maya_notice adds nobody: it runs as its own step.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.maya_notice_acceptances
  add column basis text not null default 'agreed' check (basis in ('agreed', 'plan_start', 'carried_over')),
  alter column accepted_by drop not null,
  add constraint maya_notice_acceptances_accepted_by check ((basis = 'carried_over') = (accepted_by is null));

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

-- Saves what the parent did. p_shown_at is when the plan page with the sentence opened: a repeated Stripe message about a
-- page from before a withdrawal cannot turn Maya on again.
create function public.accept_maya_notice(p_parent uuid, p_version text, p_by uuid, p_basis text default 'agreed',
  p_shown_at timestamptz default null, p_accepted_at timestamptz default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_by is null or p_basis is null or p_basis not in ('agreed', 'plan_start') or (p_basis = 'plan_start' and p_shown_at is null) then
    raise exception 'A parent agreement needs the parent, the basis and the time' using errcode = '22023';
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
  return 'saved';
end $$;
revoke all on function public.accept_maya_notice(uuid, text, uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.accept_maya_notice(uuid, text, uuid, text, timestamptz, timestamptz) to service_role;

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

-- Counts first. p_apply writes only when p_expect equals the number the counts gave. p_off lists families that asked us to
-- turn Maya off before the mark existed; applying marks them too, so a later run without the list still skips them.
create function public.carry_over_maya_notice(p_off uuid[], p_apply boolean default false, p_expect integer default null)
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
  with families as (
    select p.id,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.notice_version = version) as settled,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.notice_version < version and a.basis <> 'carried_over') as earlier,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.basis <> 'carried_over') as ever,
      exists (select 1 from public.maya_notice_acceptances a where a.parent_id = p.id and a.basis <> 'carried_over'
        and a.notice_version >= first_memory_notice) as memory,
      p.id = any (p_off) or exists (select 1 from public.maya_notice_withdrawals w where w.parent_id = p.id) as turned_off
    from public.parents p
    where p.deletion_requested_at is null and exists (select 1 from public.child_plan_states s where s.parent_id = p.id
      and (s.kind in ('free_month', 'paying', 'paused', 'payment_failed') or (s.kind = 'ending' and s.ends_at > now())))
  )
  select jsonb_build_object(
      'on_plan', count(*),
      'agreed_earlier', count(*) filter (where earlier),
      'never_agreed', count(*) filter (where not ever),
      'already_settled', count(*) filter (where settled),
      'turned_off', count(*) filter (where turned_off and not settled),
      'to_add', count(*) filter (where not settled and not turned_off),
      'to_add_memory_starts_off', count(*) filter (where not settled and not turned_off and not memory)),
    coalesce(array_agg(id order by id) filter (where not settled and not turned_off), '{}')
    into counts, due from families;
  select count(distinct o.id) into n from unnest(p_off) o(id) where not exists (select 1 from public.parents p where p.id = o.id);
  counts := counts || jsonb_build_object('unknown_ids_in_list', n);
  if not coalesce(p_apply, false) then return counts || jsonb_build_object('added', 0); end if;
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
    insert into public.maya_notice_acceptances (parent_id, notice_version, accepted_by, basis)
      select family, version, null, 'carried_over'
      where not exists (select 1 from public.maya_notice_withdrawals w where w.parent_id = family)
    on conflict (parent_id, notice_version) do nothing;
    get diagnostics n = row_count;
    added := added + n;
  end loop;
  return counts || jsonb_build_object('added', added);
end $$;
revoke all on function public.carry_over_maya_notice(uuid[], boolean, integer) from public, anon, authenticated;
grant execute on function public.carry_over_maya_notice(uuid[], boolean, integer) to service_role;

-- compat: a carried-over family keeps each child's choice, history and preference. Memory starts off unless a parent once
-- agreed to a notice that described it. An agreed or plan_start row behaves as before. The signature, permissions, lock
-- order and result stay the same, and the replaced parts do not overlap the change for the notice of 2026-12-22.
do $migration$
declare
  definition text := pg_get_functiondef('public.read_maya_memory(uuid,uuid,text,text,jsonb)'::regprocedure);
  edits constant text[] := array[
    $sql$accepted timestamptz;$sql$,
    $sql$accepted timestamptz;
  carried boolean := false;
  memory_on boolean := true;$sql$,
    $sql$select accepted_at into accepted from public.maya_notice_acceptances$sql$,
    $sql$select accepted_at, basis = 'carried_over' into accepted, carried from public.maya_notice_acceptances$sql$,
    $sql$insert into maya_memory.settings as saved ($sql$,
    $sql$memory_on := not carried or exists (select 1 from public.maya_notice_acceptances a
      where a.parent_id = p_parent and a.basis <> 'carried_over' and a.notice_version >= '2026-12-20');
    insert into maya_memory.settings as saved ($sql$,
    $sql$values (p_child,p_parent,p_notice,p_version,true,accepted,'auto')$sql$,
    $sql$values (p_child,p_parent,p_notice,p_version,memory_on,accepted,'auto')$sql$,
    $sql$agreed_at = excluded.agreed_at, cleared_at = clock_timestamp(),$sql$,
    $sql$enabled = saved.enabled and memory_on,
      agreed_at = case when carried and saved.notice is not null then saved.agreed_at else excluded.agreed_at end,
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
end
$migration$;

commit;

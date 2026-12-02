-- UNI-247. Allow ordinary writes to separate objects in an unregistered folder.
begin;

-- Drain transactions that registered using the previous trigger body before
-- any writer can rely on a guard row. Keep new registrations out until commit.
lock table public.workbook_v2_allocations in share row exclusive mode;

create table workbook_ops.v2_workbook_guards (
  bucket integer primary key,
  revision bigint not null default 0
);
alter table workbook_ops.v2_workbook_guards enable row level security;
revoke all on workbook_ops.v2_workbook_guards from public, anon, authenticated, service_role;
insert into workbook_ops.v2_workbook_guards(bucket) select generate_series(0, 4095);

create function workbook_ops.v2_workbook_guard_bucket(p_workbook_id uuid) returns integer
language sql immutable strict set search_path = '' as $$
  select (hashtextextended(p_workbook_id::text, 0) & 4095)::integer
$$;
revoke all on function workbook_ops.v2_workbook_guard_bucket(uuid) from public, anon, authenticated, service_role;

create or replace function workbook_ops.register_v2_allocation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Change the row version so a snapshot that missed this registration must retry.
  update workbook_ops.v2_workbook_guards set revision = revision + 1
    where bucket = workbook_ops.v2_workbook_guard_bucket(new.workbook_id);
  if not found then
    raise exception 'v2_allocation_state_changed' using errcode = '40001';
  end if;
  insert into workbook_ops.v2_allocation_state(workbook_id, parent_id, allocation_id)
    values (new.workbook_id, new.parent_id, new.id);
  return new;
end $$;

create or replace function workbook_ops.lock_v2_workbook(p_workbook_id uuid) returns timestamptz
language plpgsql set search_path = '' as $$
declare
  retirement timestamptz;
begin
  select retired_at into retirement from workbook_ops.v2_allocation_state
    where workbook_id = p_workbook_id for share;
  if found then return retirement; end if;

  -- Ordinary writers take compatible locks and leave the guard row unchanged.
  -- A hash collision can make an unrelated registration wait or require retry.
  perform 1 from workbook_ops.v2_workbook_guards
    where bucket = workbook_ops.v2_workbook_guard_bucket(p_workbook_id) for share;
  if not found then
    raise exception 'v2_allocation_state_changed' using errcode = '40001';
  end if;
  select retired_at into retirement from workbook_ops.v2_allocation_state
    where workbook_id = p_workbook_id for share;
  return retirement;
end $$;

commit;

-- UNI-247. Keep retired reservations for key safety and file ownership.
begin;

create schema workbook_ops;
revoke all on schema workbook_ops from public, anon, authenticated, service_role;

create table workbook_ops.v2_allocation_state (
  workbook_id uuid primary key,
  parent_id uuid references public.parents(id) on delete cascade,
  allocation_id uuid unique references public.workbook_v2_allocations(id) on delete set null,
  retired_at timestamptz,
  check (parent_id is not null or (allocation_id is null and retired_at is null))
);
create index v2_allocation_state_parent_idx on workbook_ops.v2_allocation_state(parent_id);
alter table workbook_ops.v2_allocation_state enable row level security;
revoke all on workbook_ops.v2_allocation_state from public, anon, authenticated, service_role;

create function workbook_ops.register_v2_allocation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into workbook_ops.v2_allocation_state(workbook_id, parent_id, allocation_id)
    values (new.workbook_id, new.parent_id, new.id);
  return new;
end $$;
revoke all on function workbook_ops.register_v2_allocation() from public, anon, authenticated, service_role;
-- Hold the trigger's table lock through backfill so an allocation always has a state row.
create trigger register_v2_allocation after insert on public.workbook_v2_allocations
  for each row execute function workbook_ops.register_v2_allocation();
insert into workbook_ops.v2_allocation_state(workbook_id, parent_id, allocation_id)
  select workbook_id, parent_id, id from public.workbook_v2_allocations;

-- A refresh removes the prior active state. Keep a retired folder key until
-- the parent is deleted so a snapshot older than child deletion still sees a conflict.
create function workbook_ops.remove_active_v2_allocation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from workbook_ops.v2_allocation_state where workbook_id = old.workbook_id and retired_at is null;
  return old;
end $$;
revoke all on function workbook_ops.remove_active_v2_allocation() from public, anon, authenticated, service_role;
create trigger remove_active_v2_allocation after delete on public.workbook_v2_allocations
  for each row execute function workbook_ops.remove_active_v2_allocation();

create function workbook_ops.lock_v2_allocation(p_allocation_id uuid) returns timestamptz
language plpgsql set search_path = '' as $$
declare
  retirement timestamptz;
begin
  select retired_at into retirement from workbook_ops.v2_allocation_state
    where allocation_id = p_allocation_id for share;
  if not found then
    raise exception 'v2_allocation_state_changed' using errcode = '40001';
  end if;
  return retirement;
end $$;
revoke all on function workbook_ops.lock_v2_allocation(uuid) from public, anon, authenticated, service_role;

-- A writer with a snapshot older than the allocation cannot see its state row.
-- Check the unique key before treating the folder as unreserved. If there is no
-- reservation, release the key at transaction end without retaining a probe row.
create function workbook_ops.lock_v2_workbook(p_workbook_id uuid) returns timestamptz
language plpgsql set search_path = '' as $$
declare
  retirement timestamptz;
begin
  select retired_at into retirement from workbook_ops.v2_allocation_state
    where workbook_id = p_workbook_id for share;
  if found then return retirement; end if;

  insert into workbook_ops.v2_allocation_state(workbook_id) values (p_workbook_id)
    on conflict (workbook_id) do nothing;
  if found then
    delete from workbook_ops.v2_allocation_state where workbook_id = p_workbook_id;
    return null;
  end if;

  select retired_at into retirement from workbook_ops.v2_allocation_state
    where workbook_id = p_workbook_id for share;
  if not found then
    raise exception 'v2_allocation_state_changed' using errcode = '40001';
  end if;
  return retirement;
end $$;
revoke all on function workbook_ops.lock_v2_workbook(uuid) from public, anon, authenticated, service_role;

create function workbook_ops.retire_v2_workbook_allocation(p_allocation_id uuid, p_input_hash text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  a public.workbook_v2_allocations;
  retirement timestamptz;
begin
  -- The checks after the child lock must see a publisher or replacement that just committed.
  if current_setting('transaction_isolation') <> 'read committed' then
    return jsonb_build_object('status', 'refused', 'reason', 'retirement requires a read committed transaction');
  end if;
  select * into a from public.workbook_v2_allocations where id = p_allocation_id;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation changed'); end if;

  perform public.assert_family_writable(a.parent_id);
  perform 1 from public.children where id = a.child_id and parent_id = a.parent_id for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = a.child_id and parent_id = a.parent_id) then
    return jsonb_build_object('status', 'refused', 'reason', 'the child is unavailable');
  end if;
  -- A replacement has a new row ID. Compare the expected row and input after taking the child lock.
  if not exists (select 1 from public.workbook_v2_allocations current_row
      where current_row.id = p_allocation_id and current_row.input_hash = p_input_hash
        and current_row.parent_id = a.parent_id and current_row.child_id = a.child_id) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation changed');
  end if;
  select retired_at into strict retirement from workbook_ops.v2_allocation_state
    where allocation_id = p_allocation_id for no key update;
  if exists (select 1 from public.workbooks where id = a.workbook_id) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook was already issued');
  end if;
  if retirement is not null then return jsonb_build_object('status', 'existing'); end if;
  update workbook_ops.v2_allocation_state set retired_at = clock_timestamp()
    where allocation_id = p_allocation_id;
  return jsonb_build_object('status', 'retired');
end $$;
revoke all on function workbook_ops.retire_v2_workbook_allocation(uuid,text) from public, anon, authenticated, service_role;

-- Granted writers lock the parent, then the child if known, then the reservation.
create function workbook_ops.check_v2_workbook_folder(p_bucket text, p_name text) returns void
language plpgsql set search_path = '' as $$
declare
  p uuid;
  w uuid;
  c uuid;
begin
  if p_bucket is distinct from 'workbook-pages' or p_name !~* '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/){2}' then
    return;
  end if;
  p := split_part(p_name, '/', 1)::uuid;
  w := split_part(p_name, '/', 2)::uuid;

  perform public.assert_family_writable(p);
  select a.child_id into c from public.workbook_v2_allocations a where a.parent_id = p and a.workbook_id = w;
  if found then
    perform 1 from public.children where id = c and parent_id = p for share;
    if not found or exists (select 1 from public.child_deletions where child_id = c and parent_id = p) then
      raise exception 'child_unavailable' using errcode = '55000';
    end if;
  end if;
  if workbook_ops.lock_v2_workbook(w) is not null then
    raise exception 'v2_reservation_retired' using errcode = '55000';
  end if;
end $$;
revoke all on function workbook_ops.check_v2_workbook_folder(text,text) from public, anon, authenticated, service_role;

-- This runs after exact input-path validation. Share locks let output uploads run together.
create function workbook_ops.fence_retired_v2_workbook_upload() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  old_folder text;
  new_folder text := lower(split_part(new.name, '/', 1) || '/' || split_part(new.name, '/', 2));
begin
  if tg_op = 'UPDATE' then
    old_folder := lower(split_part(old.name, '/', 1) || '/' || split_part(old.name, '/', 2));
    if (old.bucket_id, old_folder) is distinct from (new.bucket_id, new_folder) then
      -- Take private folder keys in the same order for moves in either direction.
      if old_folder < new_folder then
        perform workbook_ops.check_v2_workbook_folder(old.bucket_id, old.name);
        perform workbook_ops.check_v2_workbook_folder(new.bucket_id, new.name);
      else
        perform workbook_ops.check_v2_workbook_folder(new.bucket_id, new.name);
        perform workbook_ops.check_v2_workbook_folder(old.bucket_id, old.name);
      end if;
      return new;
    end if;
  end if;
  perform workbook_ops.check_v2_workbook_folder(new.bucket_id, new.name);
  return new;
end $$;
revoke all on function workbook_ops.fence_retired_v2_workbook_upload() from public, anon, authenticated, service_role;
create trigger fence_v2_workbook_retirement before insert or update on storage.objects
  for each row execute function workbook_ops.fence_retired_v2_workbook_upload();

-- The table guard also covers a writer that tries to issue the same UUID through another path.
create function workbook_ops.fence_retired_v2_workbook_issue() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if workbook_ops.lock_v2_workbook(new.id) is not null then
    raise exception 'v2_reservation_retired' using errcode = '55000';
  end if;
  return new;
end $$;
revoke all on function workbook_ops.fence_retired_v2_workbook_issue() from public, anon, authenticated, service_role;
create trigger fence_v2_workbook_retirement before insert or update of id on public.workbooks
  for each row execute function workbook_ops.fence_retired_v2_workbook_issue();

-- Add the guards under the locks that the installed RPCs already take.
do $migration$
declare
  definition text := pg_get_functiondef('public.allocate_v2_workbook(jsonb)'::regprocedure);
  key_anchor text := '  -- Old callers send neither field. A compact plan must carry its version.';
  overlap_anchor text := $old$      union all
      select 1
      from public.workbook_v2_allocations pending$old$;
  overlap_end text := '        and not exists (select 1 from public.workbooks issued where issued.id = pending.workbook_id)';
  publish_anchor text := $old$  if jsonb_typeof(p_payload->'pages') is distinct from 'array'$old$;
begin
  if strpos(definition, key_anchor) = 0 or strpos(substr(definition, strpos(definition, key_anchor) + length(key_anchor)), key_anchor) > 0
    or strpos(definition, overlap_anchor) = 0 or strpos(substr(definition, strpos(definition, overlap_anchor) + length(overlap_anchor)), overlap_anchor) > 0
    or strpos(definition, overlap_end) = 0 or strpos(substr(definition, strpos(definition, overlap_end) + length(overlap_end)), overlap_end) > 0 then
    raise exception 'Expected one key check and one pending-attempt check in the workbook allocator';
  end if;
  definition := replace(definition, key_anchor, $new$  if w_existing and (
    workbook_ops.lock_v2_allocation(w_row.id) is not null
    or exists (select 1 from public.workbook_v2_allocations a
      where a.parent_id = w_parent and a.child_id = w_child and a.id <> w_row.id
        and (a.request_key = p_allocation->>'requestKey' or a.input_hash = p_allocation->>'inputHash')
        and workbook_ops.lock_v2_allocation(a.id) is not null)
  ) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation was retired');
  end if;
$new$ || key_anchor);
  definition := replace(definition, overlap_anchor, $new$      union all
      select 1 from (
        select distinct pending.id
        from public.workbook_v2_allocations pending$new$);
  execute replace(definition, overlap_end, overlap_end || $new$
      ) overlapping
      where workbook_ops.lock_v2_allocation(overlapping.id) is null$new$);

  definition := pg_get_functiondef('public.publish_v2_workbook(jsonb)'::regprocedure);
  if strpos(definition, publish_anchor) = 0 or strpos(substr(definition, strpos(definition, publish_anchor) + length(publish_anchor)), publish_anchor) > 0 then
    raise exception 'Expected one payload check in the workbook publisher';
  end if;
  execute replace(definition, publish_anchor, $new$  if workbook_ops.lock_v2_allocation(w_alloc.id) is not null then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation was retired');
  end if;

$new$ || publish_anchor);
end
$migration$;

commit;

-- UNI-247. Keep retired reservations for key safety and file ownership.
begin;

create schema workbook_ops;
revoke all on schema workbook_ops from public, anon, authenticated, service_role;

create table workbook_ops.retired_v2_allocations (
  allocation_id uuid primary key references public.workbook_v2_allocations(id) on delete cascade,
  retired_at timestamptz not null default now()
);
alter table workbook_ops.retired_v2_allocations enable row level security;
revoke all on workbook_ops.retired_v2_allocations from public, anon, authenticated, service_role;

create function workbook_ops.retire_v2_workbook_allocation(p_allocation_id uuid, p_input_hash text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  a public.workbook_v2_allocations;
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
  if exists (select 1 from public.workbooks where id = a.workbook_id) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook was already issued');
  end if;
  insert into workbook_ops.retired_v2_allocations(allocation_id) values (p_allocation_id) on conflict do nothing;
  return jsonb_build_object('status', case when found then 'retired' else 'existing' end);
end $$;
revoke all on function workbook_ops.retire_v2_workbook_allocation(uuid,text) from public, anon, authenticated, service_role;

-- This trigger runs after the exact input-path check. Share locks let output uploads run together
-- and make retirement wait for writes that already hold the child lock.
create function workbook_ops.fence_retired_v2_workbook_upload() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  p uuid;
  w uuid;
  c uuid;
begin
  if new.bucket_id <> 'workbook-pages' or new.name !~* '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/){2}' then
    return new;
  end if;
  p := split_part(new.name, '/', 1)::uuid;
  w := split_part(new.name, '/', 2)::uuid;
  select a.child_id into c from public.workbook_v2_allocations a where a.parent_id = p and a.workbook_id = w;
  if not found then return new; end if;

  perform public.assert_family_writable(p);
  perform 1 from public.children where id = c and parent_id = p for share;
  if not found or exists (select 1 from public.child_deletions where child_id = c and parent_id = p) then
    raise exception 'child_unavailable' using errcode = '55000';
  end if;
  if exists (select 1 from public.workbook_v2_allocations a
      join workbook_ops.retired_v2_allocations r on r.allocation_id = a.id
      where a.parent_id = p and a.child_id = c and a.workbook_id = w) then
    raise exception 'v2_reservation_retired' using errcode = '55000';
  end if;
  return new;
end $$;
revoke all on function workbook_ops.fence_retired_v2_workbook_upload() from public, anon, authenticated, service_role;
create trigger fence_v2_workbook_retirement before insert or update on storage.objects
  for each row execute function workbook_ops.fence_retired_v2_workbook_upload();

-- Add the guards under the locks that the installed RPCs already take.
do $migration$
declare
  definition text := pg_get_functiondef('public.allocate_v2_workbook(jsonb)'::regprocedure);
  key_anchor text := '  -- Old callers send neither field. A compact plan must carry its version.';
  overlap_anchor text := '        and pending.id is distinct from w_row.id';
  publish_anchor text := $old$  if jsonb_typeof(p_payload->'pages') is distinct from 'array'$old$;
begin
  if strpos(definition, key_anchor) = 0 or strpos(substr(definition, strpos(definition, key_anchor) + length(key_anchor)), key_anchor) > 0
    or strpos(definition, overlap_anchor) = 0 or strpos(substr(definition, strpos(definition, overlap_anchor) + length(overlap_anchor)), overlap_anchor) > 0 then
    raise exception 'Expected one key check and one pending-attempt check in the workbook allocator';
  end if;
  definition := replace(definition, key_anchor, $new$  if w_existing and exists (
    select 1 from public.workbook_v2_allocations a
    join workbook_ops.retired_v2_allocations r on r.allocation_id = a.id
    where a.parent_id = w_parent and a.child_id = w_child
      and (a.request_key = p_allocation->>'requestKey' or a.input_hash = p_allocation->>'inputHash')
  ) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation was retired');
  end if;
$new$ || key_anchor);
  execute replace(definition, overlap_anchor, overlap_anchor || $new$
        and not exists (select 1 from workbook_ops.retired_v2_allocations r where r.allocation_id = pending.id)$new$);

  definition := pg_get_functiondef('public.publish_v2_workbook(jsonb)'::regprocedure);
  if strpos(definition, publish_anchor) = 0 or strpos(substr(definition, strpos(definition, publish_anchor) + length(publish_anchor)), publish_anchor) > 0 then
    raise exception 'Expected one payload check in the workbook publisher';
  end if;
  execute replace(definition, publish_anchor, $new$  if exists (select 1 from workbook_ops.retired_v2_allocations r where r.allocation_id = w_alloc.id) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook reservation was retired');
  end if;

$new$ || publish_anchor);
end
$migration$;

commit;

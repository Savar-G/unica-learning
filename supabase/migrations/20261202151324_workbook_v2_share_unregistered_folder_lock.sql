-- UNI-247. Allow ordinary writes to separate objects in an unregistered folder.
begin;

create function workbook_ops.v2_workbook_lock_key(p_workbook_id uuid) returns bigint
language sql immutable strict set search_path = '' as $$
  select hashtextextended('workbook-v2-folder:' || p_workbook_id::text, 0)
$$;
revoke all on function workbook_ops.v2_workbook_lock_key(uuid) from public, anon, authenticated, service_role;

create or replace function workbook_ops.register_v2_allocation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- A writer can hold a shared lock while the workbook has no state row.
  perform pg_advisory_xact_lock(workbook_ops.v2_workbook_lock_key(new.workbook_id));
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

  -- Share the absent folder key with other object writers. Registration takes
  -- the exclusive lock, so recheck after acquiring it.
  perform pg_advisory_xact_lock_shared(workbook_ops.v2_workbook_lock_key(p_workbook_id));
  select retired_at into retirement from workbook_ops.v2_allocation_state
    where workbook_id = p_workbook_id for share;
  if found then return retirement; end if;

  if current_setting('transaction_isolation') in ('repeatable read', 'serializable') then
    -- A transaction snapshot can still miss a committed state row. The unique
    -- index checks visibility. Roll back the probe before returning so its
    -- tuple does not lock out other writers until this transaction commits.
    begin
      insert into workbook_ops.v2_allocation_state(workbook_id) values (p_workbook_id)
        on conflict (workbook_id) do nothing;
      if not found then
        raise exception 'v2_allocation_state_changed' using errcode = '40001';
      end if;
      raise sqlstate 'Z0247';
    exception when sqlstate 'Z0247' then
      return null;
    end;
  end if;
  return null;
end $$;

commit;

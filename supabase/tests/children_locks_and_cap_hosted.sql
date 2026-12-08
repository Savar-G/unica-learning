-- Run as database owner after applying 20261207014000_children_locks_and_cap.sql.
-- Every row is synthetic; the final PROBE_OK exception rolls the transaction back cleanly.
do $$
declare
  v_now timestamptz := now();
  v_parent uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_c1 uuid := gen_random_uuid();
  v_c2 uuid := gen_random_uuid();
  v_c3 uuid := gen_random_uuid();
  v_res jsonb;
begin
  insert into auth.users (id, email, email_confirmed_at)
  values (v_parent, v_parent || '@example.invalid', v_now);
  insert into public.parents (id, name, email)
  values (v_parent, 'Probe Parent', v_parent || '@example.invalid');

  -- 1. add_family_child creates up to cap and returns idempotent existing on retry.
  v_res := public.add_family_child(v_parent, v_c1, 'Maya', 4, 'BC', 'CA', 'BC', array['games'], 2);
  if v_res->>'status' <> 'created' then raise exception 'expected created c1: %', v_res; end if;

  v_res := public.add_family_child(v_parent, v_c1, 'Maya', 4, 'BC', 'CA', 'BC', array['games'], 2);
  if v_res->>'status' <> 'existing' or (v_res->'child'->>'id')::uuid <> v_c1 then
    raise exception 'expected existing c1 retry: %', v_res;
  end if;

  v_res := public.add_family_child(v_parent, v_c2, 'Leo', 6, 'ON', 'CA', 'ON', null, 2);
  if v_res->>'status' <> 'created' then raise exception 'expected created c2: %', v_res; end if;

  -- At cap: retry of existing child still returns existing; new child returns too_many.
  v_res := public.add_family_child(v_parent, v_c1, 'Maya', 4, 'BC', 'CA', 'BC', array['games'], 2);
  if v_res->>'status' <> 'existing' then raise exception 'expected existing at cap: %', v_res; end if;

  v_res := public.add_family_child(v_parent, v_c3, 'Sam', 5, 'BC', 'CA', 'BC', null, 2);
  if v_res->>'status' <> 'too_many' then raise exception 'expected too_many at cap: %', v_res; end if;

  -- 2. update_child_region updates own child, returns not_found for another parent, and unavailable when deleting.
  v_res := public.update_child_region(v_parent, v_c1, 'ON', 'CA', 'ON');
  if v_res->>'status' <> 'updated' or v_res->>'country' <> 'CA' or v_res->>'subdivision' <> 'ON' then
    raise exception 'expected updated region: %', v_res;
  end if;

  v_res := public.update_child_region(v_other, v_c1, 'BC', 'CA', 'BC');
  if v_res->>'status' <> 'unavailable' then
    raise exception 'expected unavailable for unknown parent: %', v_res;
  end if;

  insert into public.child_deletions (child_id, parent_id, requested_at)
  values (v_c1, v_parent, v_now);
  v_res := public.update_child_region(v_parent, v_c1, 'BC', 'CA', 'BC');
  if v_res->>'status' <> 'unavailable' then
    raise exception 'expected unavailable for pending child deletion: %', v_res;
  end if;

  update public.parents set deletion_requested_at = v_now where id = v_parent;
  v_res := public.update_child_region(v_parent, v_c2, 'BC', 'CA', 'BC');
  if v_res->>'status' <> 'unavailable' then
    raise exception 'expected unavailable for pending family deletion: %', v_res;
  end if;

  v_res := public.add_family_child(v_parent, v_c3, 'Sam', 5, 'BC', 'CA', 'BC', null, 8);
  if v_res->>'status' <> 'unavailable' then
    raise exception 'expected add_family_child unavailable during family deletion: %', v_res;
  end if;

  raise exception 'PROBE_OK';
end;
$$;

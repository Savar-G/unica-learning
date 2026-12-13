-- UNI-255: atomically apply a level test pass or fail to child_bank_state in one per-child transaction.
-- Lock order (supabase/migrations/LOCK_ORDER.md):
--   Rank 3: public.parents (FOR SHARE) — taken before children so fence_child_delete_write / fence_family_write never invert deletion locks
--   Rank 6: public.children (FOR KEY SHARE)
--   Rank 8: pg_advisory_xact_lock('child-bank-state:' || p_child)
-- A fail never overwrites a level that already passed (safe under retries of an older failure after a newer retest passes).
-- A pass marks the level passed first (satisfying child_bank_state_one_open_start), then inserts the next level row only if absent.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- compat: new service-only RPC added by UNI-255; no live origin/main caller invokes it, so applying before app deploy is backward-compatible.
create or replace function public.apply_level_test_bank_state(
  p_child uuid,
  p_level text,
  p_outcome text,
  p_next_level text default null,
  p_next_start_sheet text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent uuid;
  v_state public.child_bank_state;
begin
  -- lock-order: verified (Rank 3 parents FOR SHARE -> Rank 6 children FOR KEY SHARE -> Rank 8 child-bank-state:<child_id> advisory lock per LOCK_ORDER.md; disjoint from Rank 4 per-parent locks)
  if p_outcome not in ('pass', 'fail') then
    return jsonb_build_object('status', 'refused', 'reason', 'outcome must be pass or fail');
  end if;

  select parent_id into v_parent
  from public.children
  where id = p_child;

  if v_parent is null then
    return jsonb_build_object('status', 'missing');
  end if;

  perform 1
  from public.parents
  where id = v_parent
  for share;

  select parent_id into v_parent
  from public.children
  where id = p_child and parent_id = v_parent
  for key share;

  if v_parent is null then
    return jsonb_build_object('status', 'missing');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || p_child::text, 0));

  select * into v_state
  from public.child_bank_state
  where child_id = p_child and level_id = p_level
  for update;

  if not found then
    return jsonb_build_object('status', 'missing');
  end if;

  if p_outcome = 'fail' then
    if v_state.level_test_state = 'passed' then
      return jsonb_build_object('status', 'already-passed');
    end if;
    update public.child_bank_state
    set level_test_state = 'failed'
    where child_id = p_child
      and level_id = p_level
      and level_test_state <> 'passed';
    return jsonb_build_object('status', 'applied');
  end if;

  if v_state.level_test_state <> 'passed' then
    update public.child_bank_state
    set level_test_state = 'passed'
    where child_id = p_child
      and level_id = p_level
      and level_test_state <> 'passed';
  end if;

  if p_next_level is not null and p_next_start_sheet is not null and p_next_level <> p_level then
    insert into public.child_bank_state (
      child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request
    )
    values (
      p_child, v_parent, p_next_level, p_next_start_sheet, 'not-due', v_state.pages_request
    )
    on conflict (child_id, level_id) do nothing;
  end if;

  return jsonb_build_object('status', 'applied');
end;
$$;

revoke all on function public.apply_level_test_bank_state(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.apply_level_test_bank_state(uuid, text, text, text, text) to service_role;

commit;

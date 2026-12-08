-- Deadlock-free child region updates and serialized child creation under the canonical lock order
-- (supabase/migrations/LOCK_ORDER.md):
--   1. public.parents FOR SHARE (Rank 3) — stays compatible with fence_family_write, delivery receipts,
--      assessment_v2_save_report, and other family reads, and serializes cleanly behind family/child deletion's
--      parents FOR UPDATE so UPDATE children can never AB/BA deadlock with child deletion.
--   2. pg_advisory_xact_lock('assessment_v2_claim:' || parent_id) (Rank 4, add_family_child only) — shares the
--      per-parent child-cap lock with assessment_v2_save_report so concurrent Add Child submits or simultaneous
--      Add Child + report save can never exceed p_max_children.
--   3. public.children FOR NO KEY UPDATE (Rank 6, update_child_region only).
--
-- Both functions are strictly additive (no existing RPC replaced, no table DDL).

-- compat: This RPC was introduced here. Pre-deploy region edits write the child directly and do not parse this response.
create or replace function public.update_child_region(
  p_parent_id uuid,
  p_child_id uuid,
  p_province text,
  p_country text,
  p_subdivision text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleting timestamptz;
  v_country text;
  v_subdivision text;
begin
  -- Rank 3: lock parent FOR SHARE before touching public.children (prevents 40P01 with child/family deletion).
  select deletion_requested_at into v_deleting
  from public.parents
  where id = p_parent_id
  for share;

  if not found or v_deleting is not null or exists (
    select 1 from public.family_deletions where parent_id = p_parent_id
  ) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  -- Rank 6: lock child row FOR NO KEY UPDATE.
  perform 1
  from public.children
  where id = p_child_id and parent_id = p_parent_id
  for no key update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if exists (select 1 from public.child_deletions where child_id = p_child_id) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  update public.children
  set province = p_province,
      country = p_country,
      subdivision = p_subdivision
  where id = p_child_id and parent_id = p_parent_id
  returning country, subdivision into v_country, v_subdivision;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  return jsonb_build_object('status', 'updated', 'country', v_country, 'subdivision', v_subdivision);
end;
$$;

revoke all on function public.update_child_region(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.update_child_region(uuid, uuid, text, text, text) to service_role;

-- compat: This RPC was introduced here. Pre-deploy child creation inserts the child directly and does not parse this response.
create or replace function public.add_family_child(
  p_parent_id uuid,
  p_child_id uuid,
  p_first_name text,
  p_grade integer,
  p_province text,
  p_country text,
  p_subdivision text,
  p_interests text[],
  p_max_children integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleting timestamptz;
  v_existing record;
  v_count integer;
begin
  -- Rank 3: lock parent FOR SHARE before per-parent cap advisory lock.
  select deletion_requested_at into v_deleting
  from public.parents
  where id = p_parent_id
  for share;

  if not found or v_deleting is not null or exists (
    select 1 from public.family_deletions where parent_id = p_parent_id
  ) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  -- Rank 4: share the per-parent child-cap advisory lock with assessment_v2_save_report.
  perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_parent_id::text, 0));

  if p_child_id is not null then
    select id, first_name, grade, province, interests into v_existing
    from public.children
    where id = p_child_id and parent_id = p_parent_id;

    if found then
      return jsonb_build_object(
        'status', 'existing',
        'child', jsonb_build_object(
          'id', v_existing.id,
          'first_name', v_existing.first_name,
          'grade', v_existing.grade,
          'province', v_existing.province,
          'interests', v_existing.interests
        )
      );
    end if;
  end if;

  select count(*)::integer into v_count
  from public.children
  where parent_id = p_parent_id;

  if v_count >= p_max_children then
    return jsonb_build_object('status', 'too_many');
  end if;

  begin
    insert into public.children (id, parent_id, first_name, grade, province, country, subdivision, interests)
    values (
      coalesce(p_child_id, gen_random_uuid()),
      p_parent_id,
      p_first_name,
      p_grade,
      p_province,
      p_country,
      p_subdivision,
      p_interests
    );
  exception when unique_violation then
    if p_child_id is not null then
      select id, first_name, grade, province, interests into v_existing
      from public.children
      where id = p_child_id and parent_id = p_parent_id;
      if found then
        return jsonb_build_object(
          'status', 'existing',
          'child', jsonb_build_object(
            'id', v_existing.id,
            'first_name', v_existing.first_name,
            'grade', v_existing.grade,
            'province', v_existing.province,
            'interests', v_existing.interests
          )
        );
      end if;
    end if;
    return jsonb_build_object('status', 'invalid');
  end;

  return jsonb_build_object('status', 'created');
end;
$$;

revoke all on function public.add_family_child(uuid, uuid, text, integer, text, text, text, text[], integer) from public, anon, authenticated;
grant execute on function public.add_family_child(uuid, uuid, text, integer, text, text, text, text[], integer) to service_role;

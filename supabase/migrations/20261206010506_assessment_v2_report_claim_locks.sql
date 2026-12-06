-- Save a completed placement report for the verified session. Reuse the live
-- family setup and claim functions in one transaction. The old link RPCs stay live.

-- The family's children for the save screen's chooser, oldest first, with any queued for deletion marked.
create function public.assessment_v2_report_children(p_parent_id uuid)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'firstName', c.first_name,
    'grade', c.grade, 'createdAt', c.created_at, 'unavailable', d.child_id is not null)
    order by c.created_at, c.id), '[]'::jsonb)
  from public.children c left join public.child_deletions d on d.child_id = c.id
  where c.parent_id = p_parent_id;
$$;

revoke all on function public.assessment_v2_report_children(uuid) from public, anon, authenticated;
grant execute on function public.assessment_v2_report_children(uuid) to service_role;

-- Locks: selected child (no key update), then parent, then attempt, the order of a child update and its fence trigger.
create function public.assessment_v2_save_report(
  p_attempt_id uuid, p_parent_id uuid, p_now timestamptz, p_max_children integer,
  p_existing_child_id uuid, p_first_name text, p_province text, p_country text,
  p_subdivision text, p_goal text, p_feeling text, p_help text,
  p_email text, p_parent_name text, p_create_new_child boolean, p_finish_claim uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.assessment_v2_attempts%rowtype;
  v_child uuid := p_existing_child_id;
  v_child_status text;
  v_setup jsonb;
  v_has_parent boolean;
begin
  -- admin_team_ids reads this same registry.
  if exists (select 1 from public.admin_users where user_id = p_parent_id) then
    return jsonb_build_object('status', 'family_only');
  end if;
  if not exists (select 1 from auth.users where id = p_parent_id
    and email_confirmed_at is not null and lower(email) = lower(p_email)) then
    return jsonb_build_object('status', 'session_changed');
  end if;

  -- Lock order: the selected child, then the parent, then the attempt. A child update locks its row and then
  -- takes the parent lock in fence_family_write, so taking the child first leaves no cycle with it. FOR NO KEY UPDATE
  -- still admits the key-share lock of a child deletion request, which locks the parent first.
  if v_child is not null then
    perform 1 from public.children where id = v_child and parent_id = p_parent_id for no key update;
    -- Refuse a queued deletion before waiting on the parent: the deletion holds the parent and then deletes the child.
    if found then
      if exists (select 1 from public.family_deletions where parent_id = p_parent_id)
        or exists (select 1 from public.parents where id = p_parent_id and deletion_requested_at is not null) then
        return jsonb_build_object('status', 'unavailable');
      end if;
      if exists (select 1 from public.child_deletions where child_id = v_child) then
        return jsonb_build_object('status', 'child_unavailable', 'children', public.assessment_v2_report_children(p_parent_id));
      end if;
    end if;
  end if;

  perform 1 from public.parents where id = p_parent_id for update;
  v_has_parent := found;
  if not v_has_parent then
    perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
    perform 1 from public.parents where id = p_parent_id for update;
    v_has_parent := found;
  end if;
  if exists (select 1 from public.family_deletions where parent_id = p_parent_id)
    or exists (select 1 from public.parents where id = p_parent_id and deletion_requested_at is not null) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_attempt.status = 'expired' then return jsonb_build_object('status', 'expired'); end if;
  if v_attempt.status <> 'completed' then return jsonb_build_object('status', 'not_completed'); end if;
  if v_attempt.parent_id is not null then
    if v_attempt.parent_id <> p_parent_id then return jsonb_build_object('status', 'already_claimed'); end if;
    -- A stale tab chose another child, or a new child, after this attempt was saved to a child that already existed.
    if (v_child is not null and v_child is distinct from v_attempt.child_id)
      or (v_child is null and coalesce(p_create_new_child, false) and exists (select 1 from public.children
        where id = v_attempt.child_id and created_at < v_attempt.completed_at)) then
      return jsonb_build_object('status', 'saved_for_other_child', 'childId', v_attempt.child_id,
        'firstName', (select first_name from public.children where id = v_attempt.child_id));
    end if;
    return jsonb_build_object('status', 'already_claimed_by_self', 'childId', v_attempt.child_id, 'reportOnly', v_attempt.report_only);
  end if;
  if v_attempt.started_at + interval '168 hours' <= p_now then
    return jsonb_build_object('status', 'expired');
  end if;

  if not v_has_parent then
    if v_child is not null then return jsonb_build_object('status', 'child_not_found'); end if;
    if p_parent_name is null or char_length(btrim(p_parent_name)) not between 2 and 120 then
      return jsonb_build_object('status', 'parent_name_required');
    end if;
    -- The server clears any pre-verification password while holding the same finish claim as normal signup.
    if p_finish_claim is null then return jsonb_build_object('status', 'finish_required'); end if;
    -- clock_timestamp: the claim may have aged while this call waited on the locks above.
    perform 1 from public.family_finish_claims where user_id = p_parent_id and claim = p_finish_claim
      and claimed_at > clock_timestamp() - interval '5 minutes' for update;
    if not found then return jsonb_build_object('status', 'busy'); end if;
    v_setup := public.create_family(p_parent_id, btrim(p_parent_name), p_email, null,
      jsonb_build_object('via', 'assessment_v2_report'), p_first_name, v_attempt.grade::smallint, p_province);
    if v_setup->>'status' in ('busy', 'unavailable') then return v_setup; end if;
    if v_setup->>'status' <> 'created' then raise exception 'Unexpected family setup result'; end if;
    v_child := (v_setup->>'child')::uuid;
  else
    if v_child is not null then
      if not exists (select 1 from public.children where id = v_child and parent_id = p_parent_id) then
        v_child_status := 'child_not_found';
      elsif exists (select 1 from public.child_deletions where child_id = v_child) then
        v_child_status := 'child_unavailable';
      end if;
    elsif not coalesce(p_create_new_child, false) then
      -- An existing family always chooses, even with no children left: Add a new child is an explicit choice.
      v_child_status := 'choose_child';
    end if;
    if v_child_status is not null then
      return jsonb_build_object('status', v_child_status, 'children', public.assessment_v2_report_children(p_parent_id));
    end if;
  end if;

  return public.assessment_v2_claim_attempt(
    p_attempt_id, p_parent_id, p_now, p_max_children, v_child, case when v_child is null then p_first_name end,
    p_province, p_country, p_subdivision, p_goal, p_feeling, p_help
  );
end;
$$;

revoke all on function public.assessment_v2_save_report(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text, text, text, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.assessment_v2_save_report(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text, text, text, boolean, uuid)
  to service_role;

-- Read the current Auth address and report ownership in the same snapshot.
create function public.assessment_v2_report_email(p_attempt_id uuid, p_parent_id uuid)
returns text
language sql stable
security definer
set search_path = ''
as $$
  select u.email
  from public.assessment_v2_attempts a
  join public.parents p on p.id = a.parent_id
  join auth.users u on u.id = p.id
  where a.id = p_attempt_id and p.id = p_parent_id and a.status = 'completed'
    and u.email_confirmed_at is not null and p.deletion_requested_at is null
    and not exists (select 1 from public.family_deletions d where d.parent_id = p.id)
    and not exists (select 1 from public.child_deletions d where d.child_id = a.child_id)
    and not exists (select 1 from public.admin_users t where t.user_id = p.id);
$$;

revoke all on function public.assessment_v2_report_email(uuid, uuid) from public, anon, authenticated;
grant execute on function public.assessment_v2_report_email(uuid, uuid) to service_role;

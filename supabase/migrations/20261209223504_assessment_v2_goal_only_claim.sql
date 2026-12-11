-- Older clients can still send the original answers. A goal-only claim updates the goal
-- and region while keeping an existing child's historical answers. New children keep the
-- existing null defaults for answers they haven't given.
-- compat: The existing signature, grants and replies are kept. A supplied legacy answer
-- still replaces its column.

create or replace function public.assessment_v2_claim_attempt(
  p_attempt_id uuid, p_parent_id uuid, p_now timestamptz, p_max_children integer, p_existing_child_id uuid, p_first_name text,
  p_province text, p_country text, p_subdivision text, p_goal text, p_feeling text, p_help text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.assessment_v2_attempts%rowtype;
  v_child_id uuid;
  v_report_only boolean;
begin
  -- Re-entrant for a caller that holds them already: the save and the link claim (a live one holds the parent FOR UPDATE).
  perform 1 from public.parents where id = p_parent_id for share;
  if not found then return jsonb_build_object('status', 'parent_not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_parent_id::text, 0));
  select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_attempt.status = 'in_progress' and v_attempt.resume_until < p_now then
    update public.assessment_v2_attempts set status = 'expired' where id = p_attempt_id;
    return jsonb_build_object('status', 'expired');
  end if;
  if v_attempt.status = 'expired' then return jsonb_build_object('status', 'expired'); end if;
  if v_attempt.status <> 'completed' then return jsonb_build_object('status', 'not_completed'); end if;
  if v_attempt.parent_id is not null then
    if v_attempt.parent_id = p_parent_id then
      -- The parent FOR SHARE above keeps a deletion request out until this transaction ends. The attempt goes with its
      -- child: not_found, with no child id or report.
      if exists (select 1 from public.child_deletions where child_id = v_attempt.child_id) then
        return jsonb_build_object('status', 'not_found');
      end if;
      return jsonb_build_object('status', 'already_claimed_by_self', 'childId', v_attempt.child_id, 'reportOnly', v_attempt.report_only);
    end if;
    return jsonb_build_object('status', 'already_claimed');
  end if;
  if p_existing_child_id is not null then
    perform 1 from public.children where id = p_existing_child_id and parent_id = p_parent_id for no key update;
    if not found then return jsonb_build_object('status', 'child_not_found'); end if;
    if exists (select 1 from public.child_deletions where child_id = p_existing_child_id) then
      return jsonb_build_object('status', 'child_not_found');
    end if;
    update public.children
    set province = p_province, country = p_country, subdivision = p_subdivision, learning_goal = p_goal,
      math_feeling = coalesce(p_feeling, math_feeling),
      math_help = coalesce(p_help, math_help)
    where id = p_existing_child_id and parent_id = p_parent_id;
    v_child_id := p_existing_child_id;
    v_report_only := exists (select 1 from public.workbooks where parent_id = p_parent_id and child_id = p_existing_child_id and generator = 'v2')
      or exists (select 1 from public.child_bank_state where parent_id = p_parent_id and child_id = p_existing_child_id);
  else
    if (select count(*) from public.children where parent_id = p_parent_id) >= p_max_children then
      return jsonb_build_object('status', 'too_many_children');
    end if;
    insert into public.children (parent_id, first_name, grade, province, country, subdivision, learning_goal, math_feeling, math_help)
    values (p_parent_id, p_first_name, v_attempt.grade, p_province, p_country, p_subdivision, p_goal, p_feeling, p_help)
    returning id into v_child_id;
    v_report_only := false;
  end if;
  update public.assessment_v2_attempts
  set parent_id = p_parent_id, child_id = v_child_id, claimed_at = p_now, report_only = v_report_only,
    created_child_on_claim = p_existing_child_id is null
  where id = p_attempt_id;
  -- D-349: a claimed attempt keeps no pending personal data; the closed row keeps only the link hash and the times.
  update public.assessment_v2_pending_claims
  set closed_at = p_now, updated_at = p_now, email = null, first_name = null, province = null, country = null, subdivision = null,
    learning_goal = null, math_feeling = null, math_help = null
  where attempt_id = p_attempt_id and closed_at is null;
  return jsonb_build_object('status', 'claimed', 'childId', v_child_id, 'reportOnly', v_report_only);
end;
$$;

-- UNI-305 batch 2: atomic writes of the Assessment v2 attempt tracer. Additive only: one partial unique index and four
-- service-only functions; no table, column, row or existing function changes.
--   * assessment_v2_attempts_one_open_per_child: a child has at most one attempt in progress.
--   * assessment_v2_expire_if_due: expires an attempt in progress only while its window is still past at p_now, so an
--     answer that moved the window meanwhile keeps the attempt open.
--   * assessment_v2_insert_answer: under the attempt's row lock, refuses an attempt that is missing, closed or past its
--     window (and expires it), stores the answer, and moves the window. A used position or question changes nothing.
--   * assessment_v2_claim_attempt: one claim in one transaction (parent lock, then attempt lock, as fence_family_write):
--     the checks, the child insert or update, and the link. A losing claim changes no child and leaves no new child.
--   * assessment_v2_start_owned_attempt: a signed-in parent's start under the child's row lock: expires open attempts
--     past their window, resumes the open one, or inserts one owned by the family.

create unique index if not exists assessment_v2_attempts_one_open_per_child
  on public.assessment_v2_attempts (child_id)
  where child_id is not null and status = 'in_progress';

create or replace function public.assessment_v2_expire_if_due(p_attempt_id uuid, p_now timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.assessment_v2_attempts
  set status = 'expired'
  where id = p_attempt_id and status = 'in_progress' and resume_until < p_now;
  return found;
end;
$$;

create or replace function public.assessment_v2_insert_answer(
  p_attempt_id uuid, p_position integer, p_level_id text, p_topic_id text, p_question_id text, p_boxes jsonb, p_right boolean,
  p_time_ms integer, p_away_count integer, p_away_ms integer, p_answered_at timestamptz, p_now timestamptz, p_resume_until timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_resume_until timestamptz;
begin
  select status, resume_until into v_status, v_resume_until
  from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return 'not_found'; end if;
  if v_status = 'expired' then return 'expired'; end if;
  if v_status <> 'in_progress' then return 'closed'; end if;
  if v_resume_until < p_now then
    update public.assessment_v2_attempts set status = 'expired' where id = p_attempt_id;
    return 'expired';
  end if;
  begin
    insert into public.assessment_v2_answers
      (attempt_id, position, level_id, topic_id, question_id, boxes, "right", time_ms, away_count, away_ms, answered_at)
    values
      (p_attempt_id, p_position, p_level_id, p_topic_id, p_question_id, p_boxes, p_right, p_time_ms, p_away_count, p_away_ms, p_answered_at);
  exception when unique_violation then
    return 'duplicate';
  end;
  update public.assessment_v2_attempts set resume_until = p_resume_until, last_answer_at = p_answered_at where id = p_attempt_id;
  return 'stored';
end;
$$;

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
  perform 1 from public.parents where id = p_parent_id for update;
  if not found then return jsonb_build_object('status', 'parent_not_found'); end if;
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
      return jsonb_build_object('status', 'already_claimed_by_self', 'childId', v_attempt.child_id, 'reportOnly', v_attempt.report_only);
    end if;
    return jsonb_build_object('status', 'already_claimed');
  end if;
  if p_existing_child_id is not null then
    perform 1 from public.children where id = p_existing_child_id and parent_id = p_parent_id for update;
    if not found then return jsonb_build_object('status', 'child_not_found'); end if;
    update public.children
    set province = p_province, country = p_country, subdivision = p_subdivision, learning_goal = p_goal, math_feeling = p_feeling, math_help = p_help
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
  set parent_id = p_parent_id, child_id = v_child_id, claimed_at = p_now, report_only = v_report_only
  where id = p_attempt_id;
  return jsonb_build_object('status', 'claimed', 'childId', v_child_id, 'reportOnly', v_report_only);
end;
$$;

create or replace function public.assessment_v2_start_owned_attempt(
  p_parent_id uuid, p_child_id uuid, p_now timestamptz, p_access_token_hash text, p_grade integer, p_seed integer,
  p_rules_version text, p_rules jsonb, p_ladder_versions jsonb, p_resume_until timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open public.assessment_v2_attempts%rowtype;
  v_report_only boolean;
  v_id uuid;
begin
  perform 1 from public.parents where id = p_parent_id for share;
  perform 1 from public.children where id = p_child_id and parent_id = p_parent_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  update public.assessment_v2_attempts
  set status = 'expired'
  where parent_id = p_parent_id and child_id = p_child_id and status = 'in_progress' and resume_until < p_now;
  select * into v_open from public.assessment_v2_attempts
  where parent_id = p_parent_id and child_id = p_child_id and status = 'in_progress'
  order by started_at desc limit 1;
  if found then
    return jsonb_build_object('status', 'resumed', 'attemptId', v_open.id, 'reportOnly', v_open.report_only);
  end if;
  v_report_only := exists (select 1 from public.workbooks where parent_id = p_parent_id and child_id = p_child_id and generator = 'v2')
    or exists (select 1 from public.child_bank_state where parent_id = p_parent_id and child_id = p_child_id);
  insert into public.assessment_v2_attempts
    (parent_id, child_id, claimed_at, report_only, access_token_hash, grade, seed, rules_version, rules, ladder_versions, started_at, resume_until)
  values
    (p_parent_id, p_child_id, p_now, v_report_only, p_access_token_hash, p_grade, p_seed, p_rules_version, p_rules, p_ladder_versions, p_now, p_resume_until)
  returning id into v_id;
  return jsonb_build_object('status', 'created', 'attemptId', v_id, 'reportOnly', v_report_only);
end;
$$;

revoke all on function public.assessment_v2_expire_if_due(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.assessment_v2_insert_answer(uuid, integer, text, text, text, jsonb, boolean, integer, integer, integer, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.assessment_v2_start_owned_attempt(uuid, uuid, timestamptz, text, integer, integer, text, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.assessment_v2_expire_if_due(uuid, timestamptz) to service_role;
grant execute on function public.assessment_v2_insert_answer(uuid, integer, text, text, text, jsonb, boolean, integer, integer, integer, timestamptz, timestamptz, timestamptz) to service_role;
grant execute on function public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text) to service_role;
grant execute on function public.assessment_v2_start_owned_attempt(uuid, uuid, timestamptz, text, integer, integer, text, jsonb, jsonb, timestamptz) to service_role;

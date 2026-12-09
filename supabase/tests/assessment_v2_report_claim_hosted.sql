-- Run as database owner after applying the report claim locks and goal-only claim migrations.
-- Every row is generated for this probe. The final PROBE_OK exception rolls the transaction back.
do $$
declare
  f text := 'public.assessment_v2_save_report(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text, text, text, boolean, uuid)';
  email_fn text := 'public.assessment_v2_report_email(uuid, uuid)';
  hold_fn text := 'public.assessment_v2_hold_report_email(uuid, uuid, uuid)';
  v_held timestamptz;
  v_def text;
  v_now timestamptz := now();
  v_new uuid := gen_random_uuid();
  v_family uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_team uuid := gen_random_uuid();
  v_replacement uuid := gen_random_uuid();
  v_a1 uuid := gen_random_uuid();
  v_a2 uuid := gen_random_uuid();
  v_a3 uuid := gen_random_uuid();
  v_a4 uuid := gen_random_uuid();
  v_a5 uuid := gen_random_uuid();
  v_a6 uuid := gen_random_uuid();
  v_goal_only uuid := gen_random_uuid();
  v_late_child uuid := gen_random_uuid();
  v_old uuid := gen_random_uuid();
  v_child uuid := gen_random_uuid();
  v_other_child uuid := gen_random_uuid();
  v_finish_claim uuid := gen_random_uuid();
  v_new_email text := v_new || '@example.invalid';
  v_family_email text := v_family || '@example.invalid';
  v_result jsonb;
  test record;
begin
  if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
     or not has_function_privilege('service_role', f, 'execute')
     or has_function_privilege('anon', email_fn, 'execute') or has_function_privilege('authenticated', email_fn, 'execute')
     or not has_function_privilege('service_role', email_fn, 'execute')
     or has_function_privilege('anon', hold_fn, 'execute') or has_function_privilege('authenticated', hold_fn, 'execute')
     or not has_function_privilege('service_role', hold_fn, 'execute') then
    raise exception 'wrong save report grants';
  end if;
  -- The lock protocol: no claim path takes the parent row FOR UPDATE (a child update's fence holds it FOR SHARE).
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('assessment_v2_save_report', 'assessment_v2_claim_attempt', 'assessment_v2_claim_by_link')
      and (pg_get_functiondef(p.oid) ~* 'from public.parents[^;]*for update'
        or pg_get_functiondef(p.oid) !~ 'assessment_v2_claim:')) then
    raise exception 'a claim path locks the parent for update or skips the claim lock';
  end if;
  -- The parent FOR SHARE comes before the claim lock on every claim path; a first family locks its Auth user first.
  for v_def in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('assessment_v2_save_report', 'assessment_v2_claim_attempt', 'assessment_v2_claim_by_link') loop
    if (regexp_match(v_def, '^(.*?)assessment_v2_claim:', 's'))[1] !~ 'from public\.parents where id = p_\w+ for share' then
      raise exception 'a claim path takes the claim lock before the parent FOR SHARE';
    end if;
  end loop;
  select pg_get_functiondef('public.assessment_v2_save_report(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text, text, text, boolean, uuid)'::regprocedure) into v_def;
  if strpos(v_def, 'for key share') = 0 or strpos(v_def, 'for key share') > strpos(v_def, 'from public.family_finish_claims')
    or strpos(v_def, 'for key share') > strpos(v_def, 'public.create_family(') then
    raise exception 'a first family save must lock its Auth user before the finish claim and create_family';
  end if;
  -- A first family takes the claim lock only after create_family's lock, the order of an in-flight first-family link
  -- claim from 20261205231531 (create_family's lock, then the replaced claim_attempt).
  for v_def in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('assessment_v2_save_report', 'assessment_v2_claim_by_link') loop
    if strpos(v_def, 'for key share') = 0
      or (regexp_match(substr(v_def, strpos(v_def, 'for key share')), '^(.*?)assessment_v2_claim:', 's'))[1]
        !~ 'hashtextextended\(''public\.create_family''' then
      raise exception 'a first family takes the claim lock before create_family''s lock';
    end if;
  end loop;
  -- Main's parser (claimResultOf) throws on any other answer of assessment_v2_claim_attempt: this migration runs first.
  select pg_get_functiondef('public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text)'::regprocedure)
    into v_def;
  for test in select m[1] as status from regexp_matches(v_def, '''status'',\s*''(\w+)''', 'g') as m loop
    if test.status <> all (array['claimed', 'already_claimed_by_self', 'parent_not_found', 'not_found', 'expired',
      'not_completed', 'already_claimed', 'child_not_found', 'too_many_children']) then
      raise exception 'assessment_v2_claim_attempt answers %, which the live app cannot read', test.status;
    end if;
  end loop;

  insert into auth.users (id, email, email_confirmed_at) values
    (v_new, v_new_email, null),
    (v_family, v_family_email, v_now),
    (v_admin, v_admin || '@example.invalid', v_now),
    (v_team, v_team || '@example.invalid', v_now);
  insert into public.admin_users (user_id, email, name) values
    (v_admin, v_admin || '@example.invalid', 'Probe Admin'),
    (v_team, v_team || '@example.invalid', 'Probe Team');
  insert into public.parents (id, name, email, created_at) values
    (v_family, 'Probe Parent', v_family_email, v_now - interval '1 hour'),
    (v_team, 'Probe Team', v_team || '@example.invalid', v_now - interval '1 hour');
  insert into public.children (id, parent_id, first_name, grade, province, created_at, math_feeling, math_help)
    values (v_child, v_family, E'  kAi\t', 4, 'BC', v_now - interval '3 days', 'enjoys', 'app'),
           (v_other_child, v_family, 'Leo', 4, 'BC', v_now - interval '2 days', null, null);

  insert into public.assessment_v2_attempts
    (id, access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, started_at, resume_until, completed_at, result)
    select id, md5(id::text) || md5(id::text), 'completed', 4, 1, 'probe', '{}', '[]',
      case when id = v_old then v_now - interval '168 hours' else v_now end, v_now, v_now, '{"status":"probe"}'
    from unnest(array[v_a1, v_a2, v_a3, v_a4, v_a5, v_a6, v_goal_only, v_old]) as a(id);

  for test in select * from (values
    (v_a1, v_new, v_new_email, 'session_changed'),
    (v_a1, v_admin, v_admin || '@example.invalid', 'family_only'),
    (v_a1, v_team, v_team || '@example.invalid', 'family_only'),
    (v_old, v_family, v_family_email, 'expired')
  ) as t(attempt_id, user_id, email, expected) loop
    v_result := public.assessment_v2_save_report(test.attempt_id, test.user_id, v_now, 5, null, 'Kai',
      'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', test.email, 'Probe Parent', false, null);
    if v_result->>'status' is distinct from test.expected then raise exception 'claim refusal: %', v_result; end if;
  end loop;
  if exists (select 1 from public.parents where id in (v_new, v_admin))
    or exists (select 1 from public.children where parent_id = v_team)
    or exists (select 1 from public.assessment_v2_attempts where id in (v_a1, v_old) and parent_id is not null) then
    raise exception 'a refused save wrote family or attempt rows';
  end if;

  update auth.users set email_confirmed_at = v_now where id = v_new;
  v_result := public.assessment_v2_save_report(v_a1, v_new, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_new_email, null, false, null);
  if v_result->>'status' is distinct from 'parent_name_required'
    or exists (select 1 from public.parents where id = v_new) then raise exception 'missing name: %', v_result; end if;
  v_result := public.assessment_v2_save_report(v_a1, v_new, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_new_email, 'Probe Parent', false, null);
  if v_result->>'status' is distinct from 'finish_required'
    or exists (select 1 from public.parents where id = v_new) then raise exception 'missing finish claim: %', v_result; end if;
  v_result := public.assessment_v2_save_report(v_a1, v_new, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_new_email, 'Probe Parent', false, gen_random_uuid());
  if v_result->>'status' is distinct from 'busy'
    or exists (select 1 from public.parents where id = v_new) then raise exception 'unheld finish claim: %', v_result; end if;
  if public.claim_family_finish(v_new, v_finish_claim) is distinct from 'claimed' then raise exception 'finish claim failed'; end if;
  v_result := public.assessment_v2_save_report(v_a1, v_new, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_new_email, 'Probe Parent', false, v_finish_claim);
  perform public.release_family_finish(v_new, v_finish_claim);
  if v_result->>'status' is distinct from 'claimed' or not exists (
    select 1 from public.children c join public.assessment_v2_attempts a on a.child_id = c.id and a.parent_id = c.parent_id
    where a.id = v_a1 and c.parent_id = v_new and c.first_name = 'Kai' and c.country = 'CA' and c.learning_goal = 'catch_up'
  ) then raise exception 'new family save: %', v_result; end if;
  if (select created_child_on_claim from public.assessment_v2_attempts where id = v_a1) is not true then
    raise exception 'first family save must record that it added the child';
  end if;

  v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'choose_child' or jsonb_array_length(v_result->'children') is distinct from 2
    or v_result->'children'->0->>'id' is distinct from v_child::text
    or v_result->'children'->1->>'firstName' is distinct from 'Leo'
    or (v_result->'children'->1->>'createdAt')::timestamptz is distinct from v_now - interval '2 days'
    or exists (select 1 from public.assessment_v2_attempts where id = v_a2 and parent_id is not null) then
    raise exception 'all family children must be offered: %', v_result;
  end if;
  v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, v_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'claimed' or v_result->>'childId' is distinct from v_child::text then
    raise exception 'selected child: %', v_result;
  end if;
  if (select created_child_on_claim from public.assessment_v2_attempts where id = v_a2) is not false then
    raise exception 'a save to an existing child must record that it chose one';
  end if;
  if not exists (
    select 1 from public.children where id = v_child and math_feeling = 'okay' and math_help = 'parent'
  ) then raise exception 'legacy save did not replace both historical answers'; end if;

  -- A separate claim exercises the profile writer again. Retrying v_a2 would return without updating the child.
  v_result := public.assessment_v2_save_report(v_goal_only, v_family, v_now, 5, v_child, null,
    'BC', 'CA', 'BC', 'next_grade', null, null, v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'claimed' or v_result->>'childId' is distinct from v_child::text then
    raise exception 'goal-only save to an existing child: %', v_result;
  end if;
  if not exists (
    select 1 from public.children where id = v_child and learning_goal = 'next_grade'
      and math_feeling = 'okay' and math_help = 'parent'
  ) then raise exception 'goal-only save did not update the goal and preserve both historical answers'; end if;

  v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'already_claimed_by_self' then raise exception 'repeat save: %', v_result; end if;
  -- A stale tab that chose Leo, or a new child, learns the report is already saved for Kai.
  v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, v_other_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'saved_for_other_child' or (v_result->>'childId')::uuid is distinct from v_child
    or btrim(v_result->>'firstName', E' \t') is distinct from 'kAi' then raise exception 'stale tab other child: %', v_result; end if;
  v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, true, null);
  if v_result->>'status' is distinct from 'saved_for_other_child' then raise exception 'stale tab new child: %', v_result; end if;
  v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, v_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'already_claimed_by_self' then raise exception 'repeat same child: %', v_result; end if;

  if public.assessment_v2_report_email(v_a2, v_family) is distinct from v_family_email then raise exception 'delivery before child deletion'; end if;
  insert into public.child_deletions (child_id, parent_id) values (v_child, v_family);
  if public.assessment_v2_report_email(v_a2, v_family) is not null then raise exception 'delivery after child deletion queued'; end if;
  -- The report is saved to Kai, now queued for deletion: a retry, a stale tab (Leo or a new child) and the link claim all
  -- get the same answer, with no name, no child id and no report.
  for test in select * from (values (v_child, false), (v_other_child, false), (null::uuid, true), (null::uuid, false)) as t(child, create_new) loop
    v_result := public.assessment_v2_save_report(v_a2, v_family, v_now, 5, test.child, case when test.child is null then 'Kai' end,
      'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, test.create_new, null);
    if v_result is distinct from '{"status": "saved_child_unavailable"}'::jsonb then
      raise exception 'saved child queued for deletion (%, %): %', test.child, test.create_new, v_result;
    end if;
  end loop;
  -- The live app's claim RPC gives the same cases answers main can read, still with no child id or report.
  v_result := public.assessment_v2_claim_attempt(v_a2, v_family, v_now, 5, v_child, null, 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent');
  if v_result is distinct from '{"status": "not_found"}'::jsonb then raise exception 'claim of a saved child queued for deletion: %', v_result; end if;
  v_result := public.assessment_v2_claim_attempt(v_a3, v_family, v_now, 5, v_child, null, 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent');
  if v_result is distinct from '{"status": "child_not_found"}'::jsonb
    or exists (select 1 from public.assessment_v2_attempts where id = v_a3 and parent_id is not null) then
    raise exception 'claim to a child queued for deletion: %', v_result;
  end if;
  v_result := public.assessment_v2_save_report(v_a3, v_family, v_now, 5, v_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'child_unavailable' or (v_result->'children'->0->>'unavailable')::boolean is distinct from true then
    raise exception 'selected child queued for deletion: %', v_result;
  end if;
  delete from public.children where id = v_child;
  if public.assessment_v2_report_email(v_a2, v_family) is not null then raise exception 'delivery after child deletion'; end if;
  v_result := public.assessment_v2_save_report(v_a3, v_family, v_now, 5, v_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'child_not_found'
    or exists (select 1 from public.assessment_v2_attempts where id = v_a3 and parent_id is not null) then
    raise exception 'selected child already deleted: %', v_result;
  end if;

  v_result := public.assessment_v2_save_report(v_a3, v_family, v_now, 5, v_other_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'claimed' or (v_result->>'childId')::uuid is distinct from v_other_child then
    raise exception 'selected different-name child: %', v_result;
  end if;
  v_result := public.assessment_v2_save_report(v_a4, v_family, v_now, 5, null, 'Leo',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, true, null);
  if v_result->>'status' is distinct from 'claimed' or v_result->>'childId' = v_other_child::text
    or (select count(*) from public.children where parent_id = v_family and first_name = 'Leo') <> 2 then
    raise exception 'explicit new child with the same name: %', v_result;
  end if;
  -- Retrying the new-child save opens the child that save created.
  v_result := public.assessment_v2_save_report(v_a4, v_family, v_now, 5, null, 'Leo',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, true, null);
  if v_result->>'status' is distinct from 'already_claimed_by_self' then raise exception 'new child retry: %', v_result; end if;
  if (select created_child_on_claim from public.assessment_v2_attempts where id = v_a4) is not true then
    raise exception 'a new-child save must record that it added the child';
  end if;

  -- At the cap, Add a new child is refused with the chooser's children, so the parent can pick one instead.
  v_result := public.assessment_v2_save_report(v_a6, v_family, v_now, 2, null, 'Zoe',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, true, null);
  if v_result->>'status' is distinct from 'too_many_children' or jsonb_array_length(v_result->'children') is distinct from 2
    or exists (select 1 from public.assessment_v2_attempts where id = v_a6 and parent_id is not null)
    or exists (select 1 from public.children where parent_id = v_family and first_name = 'Zoe') then
    raise exception 'new child at the cap: %', v_result;
  end if;

  -- One report email per attempt: the saved report email's hold makes the results email (and its recovery) skip it.
  insert into public.test_accounts (parent_id, marked_by) values (v_family, v_family);
  v_held := public.assessment_v2_hold_report_email(v_a3, v_family, v_other_child);
  if v_held is null or public.assessment_v2_hold_report_email(v_a3, v_family, v_other_child) is not null
    or public.claim_report_v2_results_email(v_a3, v_family, v_other_child) is not null
    or exists (select 1 from public.due_report_v2_results_emails() d where d.attempt_id = v_a3) then
    raise exception 'a held report email must keep the results email away';
  end if;
  if not public.settle_report_v2_results_email(v_a3, v_family, v_other_child, v_held, 'probe-email')
    or public.assessment_v2_hold_report_email(v_a3, v_family, v_other_child) is not null
    or exists (select 1 from public.due_report_v2_results_emails() d where d.attempt_id = v_a3) then
    raise exception 'a sent report email must stay the only one';
  end if;
  -- A results email claimed first keeps the saved report email away; a failed send releases its hold.
  v_held := public.claim_report_v2_results_email(v_a4, v_family, (select child_id from public.assessment_v2_attempts where id = v_a4));
  if v_held is null or public.assessment_v2_hold_report_email(v_a4, v_family, (select child_id from public.assessment_v2_attempts where id = v_a4)) is not null then
    raise exception 'a claimed results email must keep the saved report email away';
  end if;
  if not public.settle_report_v2_results_email(v_a4, v_family, (select child_id from public.assessment_v2_attempts where id = v_a4), v_held)
    or public.assessment_v2_hold_report_email(v_a4, v_family, (select child_id from public.assessment_v2_attempts where id = v_a4)) is null then
    raise exception 'a released results email claim must free the attempt';
  end if;
  if public.assessment_v2_hold_report_email(v_a2, v_family, v_child) is not null then
    raise exception 'no report email for a child queued for deletion';
  end if;

  -- Finish the test, add a child from the dashboard afterwards, save Tab A to that child: a stale Tab B choosing
  -- Add a new child learns where the report went, though the child is newer than the test.
  insert into public.children (id, parent_id, first_name, grade, province, created_at)
    values (v_late_child, v_family, 'Mia', 4, 'BC', v_now + interval '1 minute');
  v_result := public.assessment_v2_save_report(v_a5, v_family, v_now, 5, v_late_child, null,
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, false, null);
  if v_result->>'status' is distinct from 'claimed' then raise exception 'save to a child added after the test: %', v_result; end if;
  v_result := public.assessment_v2_save_report(v_a5, v_family, v_now, 5, null, 'Mia',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_family_email, null, true, null);
  if v_result->>'status' is distinct from 'saved_for_other_child' or (v_result->>'childId')::uuid is distinct from v_late_child
    or (select count(*) from public.children where parent_id = v_family and first_name = 'Mia') <> 1 then
    raise exception 'stale new-child tab after a later child: %', v_result;
  end if;

  if public.assessment_v2_report_email(v_a1, v_new) is distinct from v_new_email
    or public.assessment_v2_report_email(v_a1, v_family) is not null
    or public.assessment_v2_report_email(v_old, v_family) is not null then
    raise exception 'delivery address leaked or missing';
  end if;
  update public.parents set deletion_requested_at = v_now where id = v_family;
  if public.assessment_v2_report_email(v_a3, v_family) is not null then raise exception 'delivery after family deletion started'; end if;

  insert into public.assessment_v2_answers
    (attempt_id, position, level_id, topic_id, question_id, boxes, "right", time_ms, away_count, away_ms, answered_at)
    values (v_a1, 0, '4', '4-1', 'probe', '["4"]', true, 1000, 0, 0, v_now);
  delete from auth.users where id = v_new;
  insert into auth.users (id, email, email_confirmed_at) values (v_replacement, v_new_email, v_now);
  v_result := public.assessment_v2_save_report(v_a1, v_replacement, v_now, 5, null, 'Kai',
    'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', v_new_email, 'Probe Parent', false, null);
  if v_result->>'status' is distinct from 'not_found'
    or exists (select 1 from public.assessment_v2_attempts where id = v_a1)
    or public.assessment_v2_report_email(v_a1, v_new) is not null
    or exists (select 1 from public.assessment_v2_answers where attempt_id = v_a1)
    or exists (select 1 from public.parents where id in (v_new, v_replacement)) then
    raise exception 'deleted report or family recreated: %', v_result;
  end if;

  raise exception 'PROBE_OK';
end;
$$;

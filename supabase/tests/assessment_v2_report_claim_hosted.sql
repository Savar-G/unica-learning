-- The placement report email and the email-link claim (migrations 20261205204308_assessment_v2_report_claim and
-- 20261205231531_assessment_v2_report_claim_fixes and 20261206010506_assessment_v2_report_claim_locks, UNI-345, D-349; rule IDs from docs/assessment-v2-claim.md). Run with a database owner after the migration, through the Supabase
-- MCP `execute_sql` or the Management API (/v1/projects/cdjobwsyzndtltzfpyqa/database/query, Keychain token
-- supabase-pagewise). It sends about ten records through the default global limit (20 in 10 minutes), so run it while
-- few real report emails go. A pass is the error PROBE_OK: the final exception rolls back every change. It makes its own probe
-- Auth users, parents and attempts (example.invalid addresses) and changes no customer row.
do $$
declare
  u_new uuid := gen_random_uuid();
  u_known uuid := gen_random_uuid();
  u_full uuid := gen_random_uuid();
  u_gone uuid := gen_random_uuid();
  u_del uuid := gen_random_uuid();
  u_moved uuid := gen_random_uuid();
  u_half uuid := gen_random_uuid();
  u_confirmed uuid := gen_random_uuid();
  u_team uuid := gen_random_uuid();
  u_admin uuid := gen_random_uuid();
  v_lease uuid := gen_random_uuid();
  v_receipt uuid;
  v_retry uuid;
  v_auth_before jsonb;
  v_email text;
  v_status text;
  identity record;
  v_send_lock bigint := hashtext('unica.assessment_v2_report_email');
  e_new text;
  e_known text;
  e_full text;
  e_gone text;
  e_del text;
  e_moved text;
  e_half text;
  k_child uuid := gen_random_uuid();
  a1 uuid; a2 uuid; a3 uuid; a4 uuid; a5 uuid; a6 uuid; a_open uuid;
  a7 uuid; a8 uuid; a12 uuid; a13 uuid;
  v_old_send bigint;
  v_kids integer;
  h1 text := md5('h1' || random()) || md5('h1x' || random());
  h1b text := md5('h1b' || random()) || md5('h1bx' || random());
  h1c text := md5('h1c' || random()) || md5('h1cx' || random());
  h1d text := md5('h1d' || random()) || md5('h1dx' || random());
  h2 text := md5('h2' || random()) || md5('h2x' || random());
  h3 text := md5('h3' || random()) || md5('h3x' || random());
  h4 text := md5('h4' || random()) || md5('h4x' || random());
  h5 text := md5('h5' || random()) || md5('h5x' || random());
  h6 text := md5('h6' || random()) || md5('h6x' || random());
  h7 text := md5('h7' || random()) || md5('h7x' || random());
  h8 text := md5('h8' || random()) || md5('h8x' || random());
  h11 text := md5('h11' || random()) || md5('h11x' || random());
  h12 text := md5('h12' || random()) || md5('h12x' || random());
  h13 text := md5('h13' || random()) || md5('h13x' || random());
  v_now timestamptz := now();
  v_until timestamptz := now() + interval '7 days';
  v_text text;
  v_json jsonb;
  v_sends integer;
  r public.assessment_v2_pending_claims%rowtype;
  c public.children%rowtype;
  f text;
begin
  e_new := u_new::text || '@example.invalid';
  e_known := u_known::text || '@example.invalid';
  e_full := u_full::text || '@example.invalid';
  e_gone := u_gone::text || '@example.invalid';
  e_del := u_del::text || '@example.invalid';
  e_moved := u_moved::text || '.moved@example.invalid';

  e_half := u_half::text || '@example.invalid';

  -- Round 2, finding 3. A fresh transaction has not run a send, so only the drop can acquire this lock.
  if public.assessment_v2_drop_pending_claims_for_email(e_half) <> 0 then raise exception 'unexpected test email already used'; end if;
  if not exists (
    select 1 from pg_locks
    where locktype = 'advisory' and pid = pg_backend_pid() and granted and mode = 'ExclusiveLock'
      and classid = ((v_send_lock >> 32) & 4294967295)::oid and objid = (v_send_lock & 4294967295)::oid and objsubid = 1
  ) then raise exception 'deletion did not acquire the report send lock'; end if;

  -- RC-1: service role only, for every new function and both new tables.
  foreach f in array array[
    'public.assessment_v2_record_report_claim(uuid, timestamptz, text, text, text, text, text, text, text, text, text, timestamptz, integer, integer, integer)',
    'public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text)',
    'public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer)',
    'public.assessment_v2_drop_pending_claims_for_email(text)',
    'public.snapshot_family_report_claim_emails(uuid, uuid)',
    'public.start_assessment_v2_report_delivery(uuid, uuid)',
    'public.finish_assessment_v2_report_delivery(uuid, text)',
    'public.read_assessment_v2_report_delivery(uuid, uuid)'
  ] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then raise exception 'browser roles can run %', f; end if;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'service role cannot run %', f; end if;
    if (select prosecdef from pg_proc where oid = f::regprocedure) is not true then raise exception '% is not security definer', f; end if;
    if not (select 'search_path=""' = any(proconfig) from pg_proc where oid = f::regprocedure) then raise exception '% has no fixed search_path', f; end if;
  end loop;
  foreach f in array array['public.assessment_v2_pending_claims', 'public.assessment_v2_report_sends', 'public.assessment_v2_report_deliveries'] loop
    if has_table_privilege('anon', f, 'select') or has_table_privilege('authenticated', f, 'select') then raise exception 'browser roles can read %', f; end if;
    if not (select relrowsecurity from pg_class where oid = f::regclass) then raise exception '% has no row-level security', f; end if;
  end loop;

  -- RC-16: the new kind is accepted, and only in the secret shape.
  insert into public.email_sends (kind, outcome) values ('assessment_v2_report', 'sent');
  begin
    insert into public.email_sends (kind, outcome, to_address) values ('assessment_v2_report', 'sent', 'someone@example.invalid');
    raise exception 'the report kind kept an address';
  exception when check_violation then null;
  end;
  insert into public.email_sends (kind, outcome) values ('assessment_v2_resume_link', 'sent'), ('signup_welcome', 'sent');

  insert into auth.users (id, email, email_confirmed_at)
    values (u_known, e_known, v_now), (u_full, e_full, v_now);
  insert into public.parents (id, name, email, postal) values (u_known, 'Probe known', e_known, null), (u_full, 'Probe full', e_full, null);
  insert into public.children (id, parent_id, first_name, grade, province) values (k_child, u_known, 'Probe Kid', 4, 'BC');

  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until)
    values (md5('o' || random()) || md5('ox' || random()), 'in_progress', 4, 1, 'probe', '{}', '[]', v_now + interval '1 day') returning id into a_open;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('1' || random()) || md5('1x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a1;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('2' || random()) || md5('2x' || random()), 'completed', 5, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a2;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('3' || random()) || md5('3x' || random()), 'completed', 6, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a3;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('4' || random()) || md5('4x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a4;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('5' || random()) || md5('5x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a5;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('6' || random()) || md5('6x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a6;

  -- RC-3: only a finished, unclaimed attempt takes a pending claim.
  v_text := public.assessment_v2_record_report_claim(gen_random_uuid(), v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1, v_until);
  if v_text <> 'not_found' then raise exception 'missing attempt answered %', v_text; end if;
  v_text := public.assessment_v2_record_report_claim(a_open, v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1, v_until);
  if v_text <> 'not_completed' then raise exception 'open attempt answered %', v_text; end if;
  v_text := public.assessment_v2_record_report_claim(a1, v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1, v_now);
  if v_text <> 'expired' then raise exception 'a link already past answered %', v_text; end if;
  if exists (select 1 from public.assessment_v2_pending_claims where attempt_id in (a_open, a1)) then raise exception 'a refusal wrote a row'; end if;

  -- RC-2, RC-4: the row holds what the parent gave and the hash; a new send replaces the token and counts.
  -- Counted inside the window only: a record first drops the send times older than the window.
  select count(*) into v_sends from public.assessment_v2_report_sends where sent_at >= v_now - interval '10 minutes';
  v_text := public.assessment_v2_record_report_claim(a1, v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1, v_until);
  if v_text <> 'recorded' then raise exception 'first record answered %', v_text; end if;
  select * into r from public.assessment_v2_pending_claims where attempt_id = a1;
  if r.email <> e_new or r.first_name <> 'Probe' or r.link_token_hash <> h1 or r.send_count <> 1 or r.closed_at is not null or r.link_expires_at <> v_until then
    raise exception 'first record row %', row_to_json(r);
  end if;
  if (select count(*) from public.assessment_v2_report_sends where sent_at >= v_now - interval '10 minutes') <> v_sends + 1 then raise exception 'the send time was not kept'; end if;
  v_text := public.assessment_v2_record_report_claim(a1, v_now, e_new, 'Probe B', 'other', 'US', 'WA', 'get_ahead', 'enjoys', 'tutor', h1b, v_until);
  if v_text <> 'recorded' then raise exception 'second record answered %', v_text; end if;
  select * into r from public.assessment_v2_pending_claims where attempt_id = a1;
  if r.link_token_hash <> h1b or r.send_count <> 2 or r.first_name <> 'Probe B' or r.country <> 'US' then raise exception 'second record row %', row_to_json(r); end if;
  -- RC-6: the replaced link no longer works.
  v_json := public.assessment_v2_claim_by_link(h1, u_new, e_new, v_now, 5, null, 'Probe Parent');
  if v_json->>'status' <> 'unknown' then raise exception 'replaced link answered %', v_json; end if;

  -- RC-5: three sends an attempt, then send_limit and nothing changes.
  v_text := public.assessment_v2_record_report_claim(a1, v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1c, v_until);
  if v_text <> 'recorded' then raise exception 'third record answered %', v_text; end if;
  v_text := public.assessment_v2_record_report_claim(a1, v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1d, v_until);
  if v_text <> 'send_limit' then raise exception 'fourth record answered %', v_text; end if;
  if (select link_token_hash from public.assessment_v2_pending_claims where attempt_id = a1) <> h1c then raise exception 'a refused send changed the link'; end if;
  -- RC-5: the global window refuses without writing.
  select count(*) into v_sends from public.assessment_v2_report_sends;
  v_text := public.assessment_v2_record_report_claim(a2, v_now, e_known, 'Probe Kid', 'BC', 'CA', 'BC', 'confident', 'enjoys', 'app', h2, v_until, 3, 0, 10);
  if v_text <> 'rate_limited' then raise exception 'global limit answered %', v_text; end if;
  if exists (select 1 from public.assessment_v2_pending_claims where attempt_id = a2) or (select count(*) from public.assessment_v2_report_sends) <> v_sends then
    raise exception 'the global refusal wrote';
  end if;
  v_text := public.assessment_v2_record_report_claim(a2, v_now, e_known, 'Probe Kid', 'BC', 'CA', 'BC', 'confident', 'enjoys', 'app', h2, v_until);
  if v_text <> 'recorded' then raise exception 'a2 record answered %', v_text; end if;

  v_json := public.assessment_v2_claim_by_link(h1c, null, '', v_now, 0);
  if v_json is distinct from '{"status":"recipient","userId":null}'::jsonb then raise exception 'new recipient returned %', v_json; end if;
  -- Model the trusted Auth API creating an account with the link hash in app metadata.
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
    values (u_new, e_new, v_now, jsonb_build_object('assessment_v2_report_claim', h1c));
  select to_jsonb(u) into v_auth_before from auth.users u where id = u_new;

  -- RC-8: the link claims only for the account of its own email.
  v_json := public.assessment_v2_claim_by_link(h1c, u_known, e_new, v_now, 5, null, 'Probe Parent');
  if v_json->>'status' <> 'email_mismatch' then raise exception 'other email answered %', v_json; end if;
  -- RC-10: a new account needs the parent's name; nothing is written without it.
  v_json := public.assessment_v2_claim_by_link(h1c, u_new, e_new, v_now, 5, null, null);
  if v_json->>'status' <> 'name_required' then raise exception 'no name answered %', v_json; end if;
  -- RC-11: the family cap refuses and leaves no parent.
  v_json := public.assessment_v2_claim_by_link(h1c, u_new, e_new, v_now, 5, null, 'Probe Parent', 0);
  if v_json->>'status' <> 'busy' then raise exception 'cap answered %', v_json; end if;
  -- RC-12: a claim refused after the parent insert rolls the insert back.
  v_json := public.assessment_v2_claim_by_link(h1c, u_new, e_new, v_now, 0, null, 'Probe Parent');
  if v_json->>'status' <> 'too_many_children' then raise exception 'child limit answered %', v_json; end if;
  if exists (select 1 from public.parents where id = u_new) then raise exception 'a refused claim left a parent row'; end if;
  if (select closed_at from public.assessment_v2_pending_claims where attempt_id = a1) is not null then raise exception 'a refused claim closed the link'; end if;
  -- RC-7: a link past its time is refused.
  update public.assessment_v2_pending_claims set link_expires_at = v_now - interval '1 second' where attempt_id = a1;
  v_json := public.assessment_v2_claim_by_link(h1c, u_new, e_new, v_now, 5, null, 'Probe Parent');
  if v_json->>'status' <> 'link_expired' then raise exception 'past link answered %', v_json; end if;
  update public.assessment_v2_pending_claims set link_expires_at = v_until where attempt_id = a1;

  -- RC-9: a new email makes the account and the child from the saved answers; the row is closed (address case ignored).
  v_json := public.assessment_v2_claim_by_link(h1c, u_new, upper(e_new), v_now, 5, null, ' Probe Parent ');
  if v_json->>'status' <> 'claimed' or (v_json->>'createdParent')::boolean is not true or (v_json->>'attemptId')::uuid <> a1 then raise exception 'new account claim answered %', v_json; end if;
  if not exists (select 1 from public.parents where id = u_new and name = 'Probe Parent' and email = e_new and source->>'via' = 'assessment_v2_report_link') then
    raise exception 'the new parent row is wrong';
  end if;
  select * into c from public.children where id = (v_json->>'childId')::uuid;
  if c.parent_id <> u_new or c.first_name <> 'Probe' or c.grade <> 4 or c.country <> 'CA' or c.subdivision <> 'BC' or c.province <> 'BC'
    or c.learning_goal <> 'catch_up' or c.math_feeling <> 'okay' or c.math_help <> 'parent' then
    raise exception 'the new child is %', row_to_json(c);
  end if;
  if not exists (select 1 from public.assessment_v2_attempts where id = a1 and parent_id = u_new and child_id = c.id and claimed_at = v_now) then raise exception 'the attempt was not linked'; end if;
  -- RC-13: a claimed attempt keeps no pending personal data.
  select * into r from public.assessment_v2_pending_claims where attempt_id = a1;
  if r.closed_at is null or r.email is not null or r.first_name is not null or r.country is not null or r.learning_goal is not null then raise exception 'the closed row is %', row_to_json(r); end if;
  -- RC-14: a second click signs no one in and changes nothing.
  v_json := public.assessment_v2_claim_by_link(h1c, u_new, e_new, v_now, 5, null, 'Probe Parent');
  if v_json->>'status' <> 'used' then raise exception 'second click answered %', v_json; end if;
  v_text := public.assessment_v2_record_report_claim(a1, v_now, e_new, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h1d, v_until);
  if v_text <> 'claimed' then raise exception 'record after the claim answered %', v_text; end if;

  if (select to_jsonb(u) from auth.users u where id = u_new) is distinct from v_auth_before then
    raise exception 'the claim changed the newly created Auth user';
  end if;

  -- RC-9: the link leaves the existing family alone. The normal signed-in claim can still save the report.
  v_json := public.assessment_v2_claim_by_link(h2, u_known, e_known, v_now, 5, k_child, null);
  if v_json->>'status' <> 'sign_in_required' then raise exception 'known account link answered %', v_json; end if;
  if (select closed_at from public.assessment_v2_pending_claims where attempt_id = a2) is not null then raise exception 'known account link closed'; end if;
  v_json := public.assessment_v2_claim_attempt(a2, u_known, v_now, 5, k_child, null, 'BC', 'CA', 'BC', 'confident', 'enjoys', 'app');
  if v_json->>'status' <> 'claimed' or (v_json->>'childId')::uuid <> k_child then raise exception 'signed-in claim answered %', v_json; end if;
  select * into c from public.children where id = k_child;
  if c.first_name <> 'Probe Kid' or c.learning_goal <> 'confident' or c.math_help <> 'app' then raise exception 'the known child is %', row_to_json(c); end if;
  if (select name from public.parents where id = u_known) <> 'Probe known' then raise exception 'the known parent changed'; end if;

  -- RC-13: the signed-in claim closes the pending row too.
  v_text := public.assessment_v2_record_report_claim(a3, v_now, e_full, 'Probe Three', 'ON', 'CA', 'ON', 'keep_up', 'avoids', 'school_only', h3, v_until);
  if v_text <> 'recorded' then raise exception 'a3 record answered %', v_text; end if;
  v_json := public.assessment_v2_claim_attempt(a3, u_full, v_now, 5, null, 'Probe Three', 'ON', 'CA', 'ON', 'keep_up', 'avoids', 'school_only');
  if v_json->>'status' <> 'claimed' then raise exception 'direct claim answered %', v_json; end if;
  if exists (select 1 from public.assessment_v2_pending_claims where attempt_id = a3 and (closed_at is null or email is not null)) then raise exception 'the direct claim left pending data'; end if;
  v_json := public.assessment_v2_claim_by_link(h3, u_full, e_full, v_now, 5, null, null);
  if v_json->>'status' <> 'used' then raise exception 'link after a direct claim answered %', v_json; end if;

  -- A refusal settles the receipt, and the signed-in retry can send again.
  v_json := public.start_assessment_v2_report_delivery(a3, u_full);
  if v_json->>'status' <> 'started' then raise exception 'delivery admission answered %', v_json; end if;
  v_receipt := (v_json->>'id')::uuid;
  if public.read_assessment_v2_report_delivery(a3, v_receipt) is distinct from 'sending'
    or public.read_assessment_v2_report_delivery(a2, v_receipt) is not null then
    raise exception 'delivery receipt is missing or visible from another attempt';
  end if;
  v_json := public.start_assessment_v2_report_delivery(a3, u_full);
  if v_json->>'status' <> 'sending' or (v_json->>'id')::uuid is distinct from v_receipt then
    raise exception 'concurrent delivery answered %', v_json;
  end if;
  perform public.finish_assessment_v2_report_delivery(v_receipt, 'failed');
  if public.read_assessment_v2_report_delivery(a3, v_receipt) is distinct from 'failed' then raise exception 'delivery refusal was lost'; end if;
  v_json := public.start_assessment_v2_report_delivery(a3, u_full);
  v_retry := (v_json->>'id')::uuid;
  if v_json->>'status' <> 'started' or v_retry is not distinct from v_receipt then raise exception 'retry answered %', v_json; end if;
  perform public.finish_assessment_v2_report_delivery(v_retry, 'sent');
  if public.start_assessment_v2_report_delivery(a3, u_full)->>'status' <> 'sent' then raise exception 'delivery resent a successful email'; end if;

  -- RC-15: family deletion drops the open rows of its email; the attempt's deletion drops its row.
  v_text := public.assessment_v2_record_report_claim(a4, v_now, e_known, 'Probe Four', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h4, v_until);
  if v_text <> 'recorded' then raise exception 'a4 record answered %', v_text; end if;
  if public.assessment_v2_drop_pending_claims_for_email(upper(e_known)) <> 1 then raise exception 'drop by email missed the row'; end if;
  if exists (select 1 from public.assessment_v2_pending_claims where attempt_id = a4) then raise exception 'drop by email left the row'; end if;
  v_text := public.assessment_v2_record_report_claim(a5, v_now, e_new, 'Probe Five', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h5, v_until);
  if v_text <> 'recorded' then raise exception 'a5 record answered %', v_text; end if;
  delete from public.assessment_v2_attempts where id = a5;
  if exists (select 1 from public.assessment_v2_pending_claims where attempt_id = a5) then raise exception 'the attempt deletion left its pending row'; end if;

  -- RC-11: an account being deleted cannot be made again by a link.
  v_text := public.assessment_v2_record_report_claim(a6, v_now, e_gone, 'Probe Six', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h6, v_until);
  if v_text <> 'recorded' then raise exception 'a6 record answered %', v_text; end if;
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
    values (u_gone, e_gone, v_now, jsonb_build_object('assessment_v2_report_claim', h6));
  insert into public.family_deletions (parent_id, reason) values (u_gone, 'request');
  v_json := public.assessment_v2_claim_by_link(h6, u_gone, e_gone, v_now, 5, null, 'Probe Gone');
  if v_json->>'status' <> 'unavailable' then raise exception 'deleted family answered %', v_json; end if;
  if exists (select 1 from public.parents where id = u_gone) then raise exception 'a deleted family was made again'; end if;

  -- Fixes migration (review round 1). The new probes pass a large global limit so they never meet the window.
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('7' || random()) || md5('7x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a7;
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('8' || random()) || md5('8x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a8;
  -- Finding 8: a refusal by the global window writes nothing, not even the prune of old send times; an admitted send prunes.
  insert into public.assessment_v2_report_sends (sent_at) values (v_now - interval '1 hour') returning id into v_old_send;
  v_text := public.assessment_v2_record_report_claim(a7, v_now, e_known, 'Probe Seven', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h7, v_until, 3, 0, 10);
  if v_text <> 'rate_limited' then raise exception 'window refusal answered %', v_text; end if;
  if not exists (select 1 from public.assessment_v2_report_sends where id = v_old_send) then raise exception 'a refused send pruned old send times'; end if;
  v_text := public.assessment_v2_record_report_claim(a7, v_now, e_known, 'Probe Seven', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h7, v_until, 3, 1000, 10);
  if v_text <> 'recorded' then raise exception 'a7 record answered %', v_text; end if;
  if exists (select 1 from public.assessment_v2_report_sends where id = v_old_send) then raise exception 'an admitted send kept a send time past the window'; end if;

  -- Finding 6: an address of a family being deleted takes no pending claim and writes nothing: the parent row's address,
  -- the Auth address when the parent row holds an older one, and a parent row marked deletion_requested_at.
  insert into auth.users (id, email) values (u_del, e_del), (u_moved, e_moved);
  insert into public.parents (id, name, email, postal) values (u_del, 'Probe deleting', e_del, null), (u_moved, 'Probe moved', 'old.' || e_moved, null);
  insert into public.family_deletions (parent_id, reason) values (u_del, 'request'), (u_moved, 'request');
  select count(*) into v_sends from public.assessment_v2_report_sends;
  v_text := public.assessment_v2_record_report_claim(a8, v_now, upper(e_del), 'Probe Eight', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h8, v_until, 3, 1000, 10);
  if v_text <> 'unavailable' then raise exception 'a deleting family''s parent address answered %', v_text; end if;
  v_text := public.assessment_v2_record_report_claim(a8, v_now, e_moved, 'Probe Eight', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h8, v_until, 3, 1000, 10);
  if v_text <> 'unavailable' then raise exception 'a deleting family''s Auth address answered %', v_text; end if;
  update public.parents set deletion_requested_at = v_now where id = u_known;
  v_text := public.assessment_v2_record_report_claim(a8, v_now, e_known, 'Probe Eight', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h8, v_until, 3, 1000, 10);
  if v_text <> 'unavailable' then raise exception 'a parent marked for deletion answered %', v_text; end if;
  if exists (select 1 from public.assessment_v2_pending_claims where attempt_id = a8) or (select count(*) from public.assessment_v2_report_sends) <> v_sends then
    raise exception 'a send refused by the deletion fence wrote';
  end if;
  update public.parents set deletion_requested_at = null where id = u_known;

  -- RC-15: both addresses survive the Auth cascade, and a retry still fences them.
  update public.family_deletions set phase = 'deleting', lease_token = v_lease, lease_until = v_now + interval '5 minutes' where parent_id = u_moved;
  foreach v_email in array public.snapshot_family_report_claim_emails(u_moved, v_lease) loop
    perform public.assessment_v2_drop_pending_claims_for_email(v_email);
  end loop;
  delete from auth.users where id = u_moved;
  if not (select public.snapshot_family_report_claim_emails(u_moved, v_lease) @> array[e_moved, 'old.' || e_moved]) then
    raise exception 'retry lost the deletion addresses';
  end if;
  v_text := public.assessment_v2_record_report_claim(a8, v_now, e_moved, 'Probe Eight', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h8, v_until, 3, 1000, 10);
  if v_text <> 'unavailable' then raise exception 'post-Auth fence answered %', v_text; end if;

  -- The live Auth address decides. A stale caller value cannot save or close a link.
  insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
    values (md5('12' || random()) || md5('12x' || random()), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a12;
  v_text := public.assessment_v2_record_report_claim(a12, v_now, e_known, 'Probe Moved', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h12, v_until, 3, 1000, 10);
  if v_text <> 'recorded' then raise exception 'a12 record answered %', v_text; end if;
  select count(*) into v_kids from public.children where parent_id = u_known;
  update auth.users set email = 'new.' || e_known where id = u_known;
  v_json := public.assessment_v2_claim_by_link(h12, u_known, e_known, v_now, 5, null, null);
  if v_json->>'status' <> 'email_mismatch'
    or (select count(*) from public.children where parent_id = u_known) <> v_kids
    or (select parent_id from public.assessment_v2_attempts where id = a12) is not null
    or not exists (select 1 from public.assessment_v2_pending_claims where attempt_id = a12 and closed_at is null and email = e_known) then
    raise exception 'a claim with a stale Auth address wrote or answered %', v_json;
  end if;
  v_json := public.assessment_v2_claim_by_link(h12, null, '', v_now, 0);
  if v_json is distinct from '{"status":"recipient","userId":null}'::jsonb then raise exception 'the stale parent address returned %', v_json; end if;
  v_text := public.assessment_v2_record_report_claim(a12, v_now, 'new.' || e_known, 'Probe Moved', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h11, v_until, 3, 1000, 10);
  if v_text <> 'recorded' then raise exception 'new address record answered %', v_text; end if;
  v_json := public.assessment_v2_claim_by_link(h11, null, '', v_now, 0);
  if v_json->>'status' <> 'recipient' or (v_json->>'userId')::uuid is distinct from u_known then
    raise exception 'the moved Auth address returned %', v_json;
  end if;
  v_json := public.assessment_v2_claim_by_link(h11, u_known, e_known, v_now, 5, null, null);
  if v_json->>'status' <> 'sign_in_required' then raise exception 'moved Auth owner answered %', v_json; end if;

  -- RC-23: any existing Auth user stays as-is. Team identities get a distinct refusal in both paths.
  insert into auth.users (id, email, email_confirmed_at, encrypted_password) values
    (u_half, e_half, null, 'probe-old-password'),
    (u_confirmed, u_confirmed::text || '@example.invalid', v_now, 'probe-old-password'),
    (u_team, u_team::text || '@example.invalid', v_now, 'probe-old-password'),
    (u_admin, u_admin::text || '@example.invalid', v_now, 'probe-old-password');
  insert into public.parents (id, name, email, postal) values (u_admin, 'Probe admin', u_admin::text || '@example.invalid', null);
  insert into public.admin_users (user_id, email, name) values
    (u_team, u_team::text || '@example.invalid', 'Probe Team'),
    (u_admin, u_admin::text || '@example.invalid', 'Probe Admin');

  for identity in select id, email, to_jsonb(u) as auth_row from auth.users u
    where id in (u_half, u_confirmed, u_known, u_team, u_admin)
  loop
    v_status := case when identity.id in (u_team, u_admin) then 'family_only' else 'sign_in_required' end;
    insert into public.assessment_v2_attempts (access_token_hash, status, grade, seed, rules_version, rules, ladder_versions, resume_until, completed_at, result)
      values (md5(random()::text) || md5(random()::text), 'completed', 4, 1, 'probe', '{}', '[]', v_now, v_now, '{"status":"probe"}') returning id into a13;
    h13 := md5(random()::text) || md5(random()::text);
    v_text := public.assessment_v2_record_report_claim(a13, v_now, identity.email, 'Probe Profile', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent', h13, v_until, 3, 1000, 10);
    if v_text <> 'recorded' then raise exception 'existing address send answered %', v_text; end if;
    v_json := public.assessment_v2_claim_by_link(h13, null, '', v_now, 0);
    if (v_status = 'family_only' and v_json->>'status' <> 'family_only')
      or (v_status = 'sign_in_required' and (v_json->>'userId')::uuid is distinct from identity.id) then
      raise exception 'existing identity lookup answered %', v_json;
    end if;
    v_json := public.assessment_v2_claim_by_link(h13, identity.id, identity.email, v_now, 5, null, 'Probe Profile', 1000);
    if v_json->>'status' <> v_status then raise exception 'existing identity claim answered %', v_json; end if;
    if v_status = 'family_only' then
      v_json := public.assessment_v2_claim_attempt(a13, identity.id, v_now, 5, null, 'Probe Profile', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent');
      if v_json->>'status' <> 'family_only' then raise exception 'team signed-in claim answered %', v_json; end if;
    end if;
    if (select to_jsonb(u) from auth.users u where id = identity.id) is distinct from identity.auth_row
      or (select parent_id from public.assessment_v2_attempts where id = a13) is not null
      or (select closed_at from public.assessment_v2_pending_claims where attempt_id = a13) is not null
      or exists (select 1 from public.children where parent_id = identity.id and first_name = 'Probe Profile')
      or (identity.id in (u_half, u_confirmed, u_team) and exists (select 1 from public.parents where id = identity.id)) then
      raise exception 'existing identity changed';
    end if;
  end loop;

  -- RC-2: the table refuses an open row without its answers and a closed row with personal data.
  begin
    update public.assessment_v2_pending_claims set closed_at = v_now where attempt_id = a6;
    raise exception 'a closed row kept the email';
  exception when check_violation then null;
  end;
  begin
    update public.assessment_v2_pending_claims set email = 'Mixed@Example.invalid' where attempt_id = a6;
    raise exception 'an address in mixed case was kept';
  exception when check_violation then null;
  end;

  raise exception 'PROBE_OK';
end $$;

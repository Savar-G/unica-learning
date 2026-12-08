-- Save a completed placement report for the verified session. Reuse the live family setup and claim functions in one
-- transaction. The old link RPCs stay live. Applied after 20261206054531 (report_v2_results_email): the saved report
-- email holds the same per-attempt email columns as the results email, so a parent gets one report email per test.
--
-- Lock protocol of every claim path (assessment_v2_save_report, assessment_v2_claim_by_link, assessment_v2_claim_attempt):
--   1. parents FOR SHARE, never FOR UPDATE. It admits the FOR SHARE of fence_family_write (a child update), of a delivery
--      receipt, of a v2 start and of another claim, and waits behind a deletion's FOR UPDATE. It comes first so that a
--      claim never holds the claim lock while it waits for the parent row: an in-flight link claim from 20261205231531
--      holds the parent FOR UPDATE and then waits for the claim lock inside the replaced assessment_v2_claim_attempt, and a
--      new save then waits at this step, holding nothing that link claim needs.
--   2. pg_advisory_xact_lock('assessment_v2_claim:' || parent id): serializes this parent's claims, their stale-tab
--      checks and the child cap without touching a row.
--   3. assessment_v2_attempts FOR UPDATE, then 4. the chosen child FOR NO KEY UPDATE: the order of the live v2 start
--      commit and the report retake (parent FOR SHARE, attempt, child).
-- A first family has no parent row at step 1, and takes no lock there. It first takes auth.users FOR KEY SHARE (the
-- lock of the parent insert's foreign key, which only an Auth user deletion's FOR UPDATE conflicts with), then
-- create_family's lock, the finish claim and the parent insert, and only then steps 1 to 4 on its new parent row. So:
--   * a deletion that cascades from auth.users to family_finish_claims waits for it, or it for the deletion, never both;
--   * an in-flight first-family link claim from 20261205231531 holds create_family's lock when it calls the replaced
--     assessment_v2_claim_attempt (steps 1 to 4): a new first family waits for create_family's lock holding no claim
--     lock, so every path takes create_family's lock before any claim lock, and no cycle can form.
-- A parent row that appears before create_family's lock is locked only if it is free at once (SKIP LOCKED): otherwise
-- the claim answers busy instead of waiting for it while holding create_family's lock.
--
-- assessment_v2_claim_attempt keeps the answers the live app's parser (claimResultOf on main) accepts, so this migration
-- can run before that code is replaced: a child queued for deletion answers child_not_found, and a report already saved
-- to such a child answers not_found. Only assessment_v2_save_report, which main never calls, answers child_unavailable
-- and saved_child_unavailable.

-- Bound the one table lock: the column add must not queue for long behind a query on the attempts and stall new ones.
set local lock_timeout = '5s';
set local statement_timeout = '15s';

do $$
begin
  if current_setting('lock_timeout') <> '5s' or current_setting('statement_timeout') <> '15s' then
    raise exception 'The claim lock migration requires transaction-local timeouts';
  end if;
end;
$$;

-- Which child a claim saved to: true when the claim added the child, false when it chose a child that already existed,
-- null for attempts claimed before this column and for parent-started attempts.
alter table public.assessment_v2_attempts add column if not exists created_child_on_claim boolean;
comment on column public.assessment_v2_attempts.created_child_on_claim is
  'UNI-345: true when the claim added the child it saved to, false when it chose an existing child; null before this column or for parent-started tests.';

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

-- The claim, as in 20261205204308, under the lock protocol above. It records whether it added the child, refuses a
-- child queued for deletion, and never answers a saved report as the parent's own while its child is being deleted.
-- Its answers stay the ones main's parser accepts (the note at the top of this file).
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

-- The click of the emailed link, as in 20261205231531, under the lock protocol above.
create or replace function public.assessment_v2_claim_by_link(
  p_link_token_hash text,
  p_user_id uuid,
  p_user_email text,
  p_now timestamptz,
  p_max_children integer,
  p_existing_child_id uuid default null,
  p_parent_name text default null,
  p_family_cap integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending public.assessment_v2_pending_claims%rowtype;
  v_email text := lower(btrim(coalesce(p_user_email, '')));
  v_status text;
  v_result jsonb;
  v_created boolean := false;
  v_has_parent boolean;
  v_child uuid := p_existing_child_id;
  v_matches uuid[];
begin
  if p_link_token_hash is null or p_user_id is null or p_now is null then
    raise exception 'assessment_v2_claim_by_link needs p_link_token_hash, p_user_id and p_now';
  end if;
  -- First look without a lock: the attempt id gives the lock order (parent, claim lock, attempt, pending row).
  select * into v_pending from public.assessment_v2_pending_claims where link_token_hash = p_link_token_hash;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  if v_pending.closed_at is not null then return jsonb_build_object('status', 'used'); end if;
  if v_pending.link_expires_at <= p_now then return jsonb_build_object('status', 'link_expired'); end if;
  if v_pending.email <> v_email then return jsonb_build_object('status', 'email_mismatch'); end if;

  -- An existing family: parent FOR SHARE, then the claim lock. A first family takes neither here (no row to lock).
  perform 1 from public.parents where id = p_user_id for share;
  v_has_parent := found;
  if v_has_parent then
    perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_user_id::text, 0));
  end if;
  begin
    if not v_has_parent then
      if p_parent_name is null or char_length(btrim(p_parent_name)) not between 2 and 120 then
        v_status := 'name_required';
        raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
      end if;
      -- The Auth user before create_family's lock and the parent insert (the lock protocol at the top of this file).
      perform 1 from auth.users where id = p_user_id for key share;
      if not found then
        v_status := 'unavailable';
        raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
      end if;
      -- create_family's admission: one lock for every new family, the deletion fence and the site-wide cap.
      perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
      perform 1 from public.parents where id = p_user_id for share skip locked;
      v_has_parent := found;
      if not v_has_parent and exists (select 1 from public.parents where id = p_user_id) then
        -- Made meanwhile and held by a writer: never wait for a parent row while holding create_family's lock.
        v_status := 'busy';
        raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
      end if;
      if not v_has_parent then
        if exists (select 1 from public.family_deletions where parent_id = p_user_id) then
          v_status := 'unavailable';
          raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
        end if;
        if (select count(*) from public.parents where created_at > now() - interval '10 minutes') >= coalesce(p_family_cap, 20) then
          v_status := 'busy';
          raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
        end if;
        insert into public.parents (id, name, email, postal, source)
        values (p_user_id, btrim(p_parent_name), v_email, null, jsonb_build_object('via', 'assessment_v2_report_link'));
        v_created := true;
      end if;
      -- Only now, after create_family's lock: the parent FOR SHARE (the new row, or the one locked above) and the claim
      -- lock, the order of an in-flight first-family link claim from 20261205231531.
      perform 1 from public.parents where id = p_user_id for share;
      perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_user_id::text, 0));
    end if;

    -- A family being deleted takes no claim: answered here instead of the family write fence's 55000 on the child insert.
    if exists (select 1 from public.parents where id = p_user_id and deletion_requested_at is not null)
      or exists (select 1 from public.family_deletions where parent_id = p_user_id) then
      v_status := 'unavailable';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;
    perform 1 from public.assessment_v2_attempts where id = v_pending.attempt_id for update;
    select * into v_pending from public.assessment_v2_pending_claims where attempt_id = v_pending.attempt_id for update;
    -- Checked again under the locks: a newer email replaced the token, or a claim closed the row, meanwhile.
    if not found or v_pending.link_token_hash <> p_link_token_hash then
      v_status := 'unknown';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;
    if v_pending.closed_at is not null then
      v_status := 'used';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;
    if v_pending.link_expires_at <= p_now then
      v_status := 'link_expired';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;
    if v_pending.email <> v_email then
      v_status := 'email_mismatch';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;

    -- Savar's decision 3, under this parent's claim lock: exactly one child of the saved first name (trimmed, any case)
    -- is reused; none or several add a new child. Every child counts, one queued for deletion too: a single match that
    -- is being deleted is refused (child_unavailable) rather than passed over for a new child of the same name.
    if v_child is null then
      select array_agg(id) into v_matches from public.children
      where parent_id = p_user_id and lower(btrim(first_name)) = lower(btrim(v_pending.first_name));
      if coalesce(array_length(v_matches, 1), 0) = 1 then v_child := v_matches[1]; end if;
    end if;
    -- Answered here: assessment_v2_claim_attempt says child_not_found for main's parser. The parent FOR SHARE keeps a
    -- deletion request out until this transaction ends.
    if exists (select 1 from public.children c join public.child_deletions d on d.child_id = c.id
      where c.id = v_child and c.parent_id = p_user_id) then
      v_status := 'child_unavailable';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;

    v_result := public.assessment_v2_claim_attempt(
      v_pending.attempt_id, p_user_id, p_now, p_max_children, v_child,
      case when v_child is null then v_pending.first_name end,
      v_pending.province, v_pending.country, v_pending.subdivision, v_pending.learning_goal, v_pending.math_feeling, v_pending.math_help
    );
    if v_result->>'status' not in ('claimed', 'already_claimed_by_self') then
      v_status := v_result->>'status';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;
  exception when sqlstate 'UV409' then
    -- Everything since the block began is rolled back: no parent row, no child, the link still open.
    return jsonb_build_object('status', v_status);
  end;
  return v_result || jsonb_build_object('attemptId', v_pending.attempt_id, 'createdParent', v_created);
end;
$$;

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
  v_result jsonb;
begin
  -- admin_team_ids reads this same registry.
  if exists (select 1 from public.admin_users where user_id = p_parent_id) then
    return jsonb_build_object('status', 'family_only');
  end if;
  if not exists (select 1 from auth.users where id = p_parent_id
    and email_confirmed_at is not null and lower(email) = lower(p_email)) then
    return jsonb_build_object('status', 'session_changed');
  end if;

  -- The lock protocol at the top of this file. An existing family: parent FOR SHARE, claim lock, attempt, then the
  -- chosen child.
  perform 1 from public.parents where id = p_parent_id for share;
  v_has_parent := found;
  if v_has_parent then
    perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_parent_id::text, 0));
  else
    -- A first family: the Auth user FOR KEY SHARE before create_family's lock, the finish claim and the parent insert,
    -- with the confirmed address checked again under it. A deleted Auth user is a changed session; nothing is written.
    -- No claim lock yet: it follows create_family's lock, as in an in-flight first-family link claim.
    perform 1 from auth.users where id = p_parent_id
      and email_confirmed_at is not null and lower(email) = lower(p_email) for key share;
    if not found then return jsonb_build_object('status', 'session_changed'); end if;
    perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
    -- A parallel signup may have made the parent meanwhile: lock it only if it is free at once.
    perform 1 from public.parents where id = p_parent_id for share skip locked;
    v_has_parent := found;
    if not v_has_parent and exists (select 1 from public.parents where id = p_parent_id) then
      return jsonb_build_object('status', 'busy');
    end if;
    if v_has_parent then
      -- Now an existing family, already holding create_family's lock: the claim lock after it, as everywhere.
      perform pg_advisory_xact_lock(hashtextextended('assessment_v2_claim:' || p_parent_id::text, 0));
    end if;
  end if;
  -- A deletion request holds the parent FOR UPDATE, so it is either committed and seen here or waits for this save.
  if exists (select 1 from public.family_deletions where parent_id = p_parent_id)
    or exists (select 1 from public.parents where id = p_parent_id and deletion_requested_at is not null) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  if v_has_parent then
    select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  else
    -- A first family reads the attempt without its lock, which comes after the parent insert and the claim lock; the
    -- claim checks the attempt again under it.
    select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id;
  end if;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_attempt.status = 'expired' then return jsonb_build_object('status', 'expired'); end if;
  if v_attempt.status <> 'completed' then return jsonb_build_object('status', 'not_completed'); end if;
  if v_attempt.parent_id is not null then
    if v_attempt.parent_id <> p_parent_id then return jsonb_build_object('status', 'already_claimed'); end if;
    -- The saved child is being deleted: no name, no report path, for this tab or a retry.
    if exists (select 1 from public.child_deletions where child_id = v_attempt.child_id) then
      return jsonb_build_object('status', 'saved_child_unavailable');
    end if;
    -- A stale tab chose another child, or Add a new child after the winning save chose a child that already existed.
    if (v_child is not null and v_child is distinct from v_attempt.child_id)
      or (v_child is null and coalesce(p_create_new_child, false) and v_attempt.created_child_on_claim is false) then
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
    begin
      v_setup := public.create_family(p_parent_id, btrim(p_parent_name), p_email, null,
        jsonb_build_object('via', 'assessment_v2_report'), p_first_name, v_attempt.grade::smallint, p_province);
      if v_setup->>'status' in ('busy', 'unavailable') then
        v_result := v_setup;
        raise exception using errcode = 'UV409', message = 'assessment_v2_save_report refused';
      end if;
      if v_setup->>'status' <> 'created' then raise exception 'Unexpected family setup result'; end if;
      -- Steps 1 to 4 on the new parent row, inside the claim: parent FOR SHARE, claim lock, the attempt FOR UPDATE
      -- (checked again under it), then the child create_family added.
      v_result := public.assessment_v2_claim_attempt(
        p_attempt_id, p_parent_id, p_now, p_max_children, (v_setup->>'child')::uuid, null,
        p_province, p_country, p_subdivision, p_goal, p_feeling, p_help
      );
      if v_result->>'status' <> 'claimed' then
        -- Another parent saved the attempt, or it went, meanwhile: no family is left behind.
        raise exception using errcode = 'UV409', message = 'assessment_v2_save_report refused';
      end if;
    exception when sqlstate 'UV409' then
      -- Everything since the block began is rolled back: no parent row, no child, the attempt unclaimed.
      return v_result;
    end;
    -- create_family added the child this claim saved to.
    update public.assessment_v2_attempts set created_child_on_claim = true where id = p_attempt_id;
    return v_result;
  end if;

  if v_child is not null then
    perform 1 from public.children where id = v_child and parent_id = p_parent_id for no key update;
    if not found then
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

  v_result := public.assessment_v2_claim_attempt(
    p_attempt_id, p_parent_id, p_now, p_max_children, v_child, case when v_child is null then p_first_name end,
    p_province, p_country, p_subdivision, p_goal, p_feeling, p_help
  );
  -- The chooser stays open at the cap, so the parent can pick a child that already exists instead.
  if v_result->>'status' = 'too_many_children' then
    return v_result || jsonb_build_object('children', public.assessment_v2_report_children(p_parent_id));
  end if;
  return v_result;
end;
$$;

revoke all on function public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text) to service_role;
grant execute on function public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer) to service_role;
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

-- The saved report email holds the attempt's one report email (20261206054531's columns) for its send, admitted at once:
-- the results email and its recovery then find it started and never send a second. Free only when no results email is
-- sent, started, or freshly claimed. Released or recorded by settle_report_v2_results_email. Parent FOR SHARE, then
-- the attempt's row: the order of claim_report_v2_results_email.
create function public.assessment_v2_hold_report_email(p_attempt_id uuid, p_parent_id uuid, p_child_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_held timestamptz;
begin
  perform 1 from public.parents where id = p_parent_id and deletion_requested_at is null for share;
  if not found then return null; end if;
  update public.assessment_v2_attempts a
    set results_email_claimed_at = clock_timestamp(), results_email_started_at = clock_timestamp()
    where a.id = p_attempt_id and a.parent_id = p_parent_id and a.child_id = p_child_id and a.status = 'completed'
      and a.results_email_id is null and a.results_email_started_at is null
      and (a.results_email_claimed_at is null or a.results_email_claimed_at <= clock_timestamp() - interval '2 minutes')
      and not exists (select 1 from public.child_deletions d where d.child_id = p_child_id)
    returning a.results_email_claimed_at into v_held;
  return v_held;
end;
$$;

revoke all on function public.assessment_v2_hold_report_email(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.assessment_v2_hold_report_email(uuid, uuid, uuid) to service_role;

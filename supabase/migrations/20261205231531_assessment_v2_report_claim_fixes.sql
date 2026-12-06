-- UNI-345 review round 1 fixes to the report email and the email-link claim (migration 20261205204308, D-349, design in
-- docs/assessment-v2-claim.md). Additive only: two functions replaced with the same names, arguments, results, security,
-- search_path and grants, so the generated types do not change.
--
--   * assessment_v2_record_report_claim
--       - refuses ('unavailable', nothing written) when the typed email belongs to a family being deleted: a parent row
--         or an Auth user with that address whose id has a family_deletions row, or a parent row with
--         deletion_requested_at set (the fence create_family uses, matched by address because a signed-out send has no
--         user id). A send recorded between the deletion worker's drop and its Auth delete can no longer survive it.
--       - drops the send times older than the window only after the window admitted the send, so a refusal writes
--         nothing at all (before, a refusal could delete old rows outside the window).
--   * assessment_v2_claim_by_link
--       - when p_existing_child_id is null, finds the one child of this parent whose lower(btrim(first_name)) equals the
--         saved first name's, under the parent's row lock, and reuses it; zero or several matches add a new child. The
--         app no longer matches before the lock (a child added meanwhile can no longer be missed).
--       - refuses ('unavailable', nothing written) an existing parent whose family is being deleted, instead of raising
--         the family write fence's 55000 from the child insert.

-- 1. Record (or replace) the pending claim before the report email goes.
create or replace function public.assessment_v2_record_report_claim(
  p_attempt_id uuid,
  p_now timestamptz,
  p_email text,
  p_first_name text,
  p_province text,
  p_country text,
  p_subdivision text,
  p_goal text,
  p_feeling text,
  p_help text,
  p_link_token_hash text,
  p_link_expires_at timestamptz,
  p_max_sends integer default 3,
  p_global_max integer default 20,
  p_window_minutes integer default 10
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.assessment_v2_attempts%rowtype;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_count integer;
  v_since timestamptz;
  v_recent integer;
begin
  if p_now is null or p_link_expires_at is null or p_link_token_hash is null then
    raise exception 'assessment_v2_record_report_claim needs p_now, p_link_token_hash and p_link_expires_at';
  end if;
  v_since := p_now - make_interval(mins => greatest(coalesce(p_window_minutes, 10), 1));
  -- Serializes every report send across attempts, so a burst over many attempts cannot pass the window's limit.
  perform pg_advisory_xact_lock(hashtext('unica.assessment_v2_report_email'));

  select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return 'not_found'; end if;
  if v_attempt.status = 'in_progress' and v_attempt.resume_until < p_now then
    update public.assessment_v2_attempts set status = 'expired' where id = p_attempt_id;
    return 'expired';
  end if;
  if v_attempt.status = 'expired' then return 'expired'; end if;
  if v_attempt.status <> 'completed' then return 'not_completed'; end if;
  if v_attempt.parent_id is not null then return 'claimed'; end if;
  -- The caller passes min(now + link life, started_at + retention): a link that is already past is a test past keeping.
  if p_link_expires_at <= p_now then return 'expired'; end if;

  -- The deletion fence, by address: an email of a family being deleted takes no pending claim (D-349 deletion rule).
  if exists (
      select 1 from public.family_deletions d
      where d.parent_id in (
        select p.id from public.parents p where lower(p.email) = v_email
        union
        select u.id from auth.users u where lower(u.email) = v_email
      )
    )
    or exists (select 1 from public.parents p where lower(p.email) = v_email and p.deletion_requested_at is not null)
  then
    return 'unavailable';
  end if;

  select send_count into v_count from public.assessment_v2_pending_claims where attempt_id = p_attempt_id for update;
  if coalesce(v_count, 0) >= coalesce(p_max_sends, 3) then return 'rate_limited'; end if;

  select count(*) into v_recent from public.assessment_v2_report_sends where sent_at >= v_since;
  if v_recent >= coalesce(p_global_max, 20) then return 'rate_limited'; end if;

  -- Only an admitted send prunes: a refusal above writes nothing.
  delete from public.assessment_v2_report_sends where sent_at < v_since;
  insert into public.assessment_v2_report_sends (sent_at) values (p_now);
  insert into public.assessment_v2_pending_claims as c
    (attempt_id, created_at, updated_at, link_token_hash, link_expires_at, send_count, email, first_name, province, country,
     subdivision, learning_goal, math_feeling, math_help, closed_at)
  values
    (p_attempt_id, p_now, p_now, p_link_token_hash, p_link_expires_at, 1, p_email, p_first_name, p_province, p_country,
     p_subdivision, p_goal, p_feeling, p_help, null)
  on conflict (attempt_id) do update set
    updated_at = excluded.updated_at, link_token_hash = excluded.link_token_hash, link_expires_at = excluded.link_expires_at,
    send_count = c.send_count + 1, email = excluded.email, first_name = excluded.first_name, province = excluded.province,
    country = excluded.country, subdivision = excluded.subdivision, learning_goal = excluded.learning_goal,
    math_feeling = excluded.math_feeling, math_help = excluded.math_help, closed_at = null;
  return 'recorded';
end;
$$;

-- 2. The click of the emailed link.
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
  v_child uuid := p_existing_child_id;
  v_matches uuid[];
begin
  if p_link_token_hash is null or p_user_id is null or p_now is null then
    raise exception 'assessment_v2_claim_by_link needs p_link_token_hash, p_user_id and p_now';
  end if;
  -- First look without a lock: the attempt id gives the lock order (parent, then attempt, then pending row).
  select * into v_pending from public.assessment_v2_pending_claims where link_token_hash = p_link_token_hash;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  if v_pending.closed_at is not null then return jsonb_build_object('status', 'used'); end if;
  if v_pending.link_expires_at <= p_now then return jsonb_build_object('status', 'link_expired'); end if;
  if v_pending.email <> v_email then return jsonb_build_object('status', 'email_mismatch'); end if;

  begin
    if not exists (select 1 from public.parents where id = p_user_id) then
      if p_parent_name is null or char_length(btrim(p_parent_name)) not between 2 and 120 then
        v_status := 'name_required';
        raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
      end if;
      -- create_family's admission: one lock for every new family, the deletion fence and the site-wide cap.
      perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
      if not exists (select 1 from public.parents where id = p_user_id) then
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
    end if;

    perform 1 from public.parents where id = p_user_id for update;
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

    -- Savar's decision 3, under the parent's row lock (a child insert takes it too, through the family write fence):
    -- exactly one child of the saved first name (trimmed, any case) is reused; none or several add a new child.
    if v_child is null then
      select array_agg(id) into v_matches from public.children
      where parent_id = p_user_id and lower(btrim(first_name)) = lower(btrim(v_pending.first_name));
      if coalesce(array_length(v_matches, 1), 0) = 1 then v_child := v_matches[1]; end if;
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

revoke all on function public.assessment_v2_record_report_claim(uuid, timestamptz, text, text, text, text, text, text, text, text, text, timestamptz, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.assessment_v2_record_report_claim(uuid, timestamptz, text, text, text, text, text, text, text, text, text, timestamptz, integer, integer, integer) to service_role;
grant execute on function public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer) to service_role;

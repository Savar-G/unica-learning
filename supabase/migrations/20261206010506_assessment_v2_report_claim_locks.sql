-- UNI-345: validate the live Auth owner at claim time and serialize pending-claim deletion with sends.
-- CREATE OR REPLACE preserves the existing signatures and service-role grants.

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
  v_email text;
  v_confirmed boolean;
  v_recipients uuid[];
  v_attempt_status text;
  v_attempt_parent uuid;
  v_parent_exists boolean;
  v_status text;
  v_result jsonb;
  v_created boolean := false;
  v_child uuid := p_existing_child_id;
  v_matches uuid[];
begin
  if p_link_token_hash is null or p_now is null then
    raise exception 'assessment_v2_claim_by_link needs p_link_token_hash and p_now';
  end if;
  -- First look without a lock: the attempt id gives the lock order (parent, then attempt, then pending row).
  select * into v_pending from public.assessment_v2_pending_claims where link_token_hash = p_link_token_hash;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  if v_pending.closed_at is not null then return jsonb_build_object('status', 'used'); end if;
  if v_pending.link_expires_at <= p_now then return jsonb_build_object('status', 'link_expired'); end if;
  -- Read-only mode. Resolve the exact Auth address without generating a recovery token or trusting parents.email.
  if p_user_id is null then
    select array(select u.id from auth.users u where lower(u.email) = v_pending.email limit 2)
      into v_recipients;
    if cardinality(v_recipients) > 1 then return jsonb_build_object('status', 'unavailable'); end if;
    return jsonb_build_object('status', 'recipient', 'userId', v_recipients[1]);
  end if;

  begin
    perform 1 from public.parents where id = p_user_id for update;
    v_parent_exists := found;
    if not v_parent_exists then
      -- Serialize new families with create_family, then check again for a concurrent signup.
      perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
      perform 1 from public.parents where id = p_user_id for update;
      v_parent_exists := found;
    end if;

    -- p_user_email is advisory. Lock the live Auth row so its email and confirmation cannot change during the claim.
    -- An Auth email update can already hold this row while its booking trigger tries to lock the parent.
    select lower(btrim(u.email)), u.email_confirmed_at is not null into v_email, v_confirmed
      from auth.users u where u.id = p_user_id for update nowait;
    if not found or v_pending.email is distinct from v_email then
      return jsonb_build_object('status', 'email_mismatch');
    end if;
    -- A family being deleted takes no claim: answered here instead of the family write fence's 55000 on the child insert.
    if exists (select 1 from public.parents where id = p_user_id and deletion_requested_at is not null)
      or exists (select 1 from public.family_deletions where parent_id = p_user_id) then
      v_status := 'unavailable';
      raise exception using errcode = 'UV409', message = 'assessment_v2_claim_by_link refused';
    end if;
    select status, parent_id into v_attempt_status, v_attempt_parent
      from public.assessment_v2_attempts where id = v_pending.attempt_id for update;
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

    if not v_parent_exists then
      if p_parent_name is null or char_length(btrim(p_parent_name)) not between 2 and 120 then
        return jsonb_build_object('status', 'name_required');
      end if;
      if (select count(*) from public.parents where created_at > now() - interval '10 minutes') >= coalesce(p_family_cap, 20) then
        return jsonb_build_object('status', 'busy');
      end if;
      if not v_confirmed then
        if v_attempt_status <> 'completed' or v_attempt_parent is not null then
          return jsonb_build_object('status', 'unknown');
        end if;
        -- A password change cannot revoke an issued JWT. Retire the unconfirmed id under the Auth row lock.
        -- The server creates a fresh confirmed Auth user and retries this link. The pending row stays open here.
        delete from auth.users where id = p_user_id;
        return jsonb_build_object('status', 'replace_user');
      end if;
      -- A confirmed half signup keeps its id. Clear any original password and sessions in the same transaction
      -- as the claim, after checking the address and before the family becomes visible.
      update auth.users set encrypted_password = null, updated_at = now()
        where id = p_user_id and nullif(encrypted_password, '') is not null;
      if found then delete from auth.sessions where user_id = p_user_id; end if;

      insert into public.parents (id, name, email, postal, source)
      values (p_user_id, btrim(p_parent_name), v_email, null, jsonb_build_object('via', 'assessment_v2_report_link'));
      v_created := true;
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
  exception when lock_not_available then
    return jsonb_build_object('status', 'busy');
  when sqlstate 'UV409' then
    -- Everything since the block began is rolled back: no parent row, no child, the link still open.
    return jsonb_build_object('status', v_status);
  end;
  return v_result || jsonb_build_object('attemptId', v_pending.attempt_id, 'createdParent', v_created);
end;
$$;

create or replace function public.assessment_v2_drop_pending_claims_for_email(p_email text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  -- The deletion queue commits its fence before this call. A send already past the fence completes before the drop.
  perform pg_advisory_xact_lock(hashtext('unica.assessment_v2_report_email'));
  delete from public.assessment_v2_pending_claims
  where closed_at is null and email = lower(btrim(coalesce(p_email, '')));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

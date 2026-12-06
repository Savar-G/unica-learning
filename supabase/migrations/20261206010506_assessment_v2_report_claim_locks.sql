-- UNI-345: new-account-only link claims, delivery recovery and pending-claim deletion.

-- Keep the deletion addresses until the request completes, even when Auth and parents are already gone.
alter table public.family_deletions add column report_claim_emails text[] not null default '{}';

create function public.snapshot_family_report_claim_emails(p uuid, token uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emails text[];
begin
  perform pg_advisory_xact_lock(hashtext('unica.assessment_v2_report_email'));
  update public.family_deletions d set report_claim_emails = array(
    select email from unnest(d.report_claim_emails) as stored(email)
    union
    select lower(btrim(email)) from public.parents where id = p and nullif(btrim(email), '') is not null
    union
    select lower(btrim(email)) from auth.users where id = p and nullif(btrim(email), '') is not null
  )
  where d.parent_id = p and d.lease_token = token and d.lease_until > clock_timestamp() and d.phase = 'deleting'
  returning d.report_claim_emails into v_emails;
  if not found then raise exception 'Deletion lease lost'; end if;
  return v_emails;
end;
$$;

revoke all on function public.snapshot_family_report_claim_emails(uuid, uuid) from public, anon, authenticated;
grant execute on function public.snapshot_family_report_claim_emails(uuid, uuid) to service_role;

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
  v_creation_link text;
  v_recipients uuid[];
  v_status text;
  v_result jsonb;
begin
  if p_link_token_hash is null or p_now is null then
    raise exception 'assessment_v2_claim_by_link needs p_link_token_hash and p_now';
  end if;
  -- Read the token first, then verify it again under the attempt and pending row locks.
  select * into v_pending from public.assessment_v2_pending_claims where link_token_hash = p_link_token_hash;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  if v_pending.closed_at is not null then return jsonb_build_object('status', 'used'); end if;
  if v_pending.link_expires_at <= p_now then return jsonb_build_object('status', 'link_expired'); end if;
  -- Read-only mode. Resolve the exact Auth address without generating a recovery token or trusting parents.email.
  if p_user_id is null then
    select array(select u.id from auth.users u where lower(btrim(u.email)) = v_pending.email)
      into v_recipients;
    if exists (select 1 from public.admin_users where user_id = any(v_recipients)) then
      return jsonb_build_object('status', 'family_only');
    end if;
    if cardinality(v_recipients) > 1 then return jsonb_build_object('status', 'unavailable'); end if;
    return jsonb_build_object('status', 'recipient', 'userId', v_recipients[1]);
  end if;

  begin
    perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
    -- Read the live Auth address and the creation marker written by the trusted Auth API at user creation.
    -- NOWAIT avoids a deadlock with Auth email updates that acquire family locks in their triggers.
    select lower(btrim(u.email)), u.email_confirmed_at is not null, u.raw_app_meta_data->>'assessment_v2_report_claim'
      into v_email, v_confirmed, v_creation_link
      from auth.users u where u.id = p_user_id for update nowait;
    if not found or v_pending.email is distinct from v_email then
      return jsonb_build_object('status', 'email_mismatch');
    end if;
    if exists (select 1 from public.admin_users where user_id = p_user_id) then
      return jsonb_build_object('status', 'family_only');
    end if;
    if not v_confirmed or v_creation_link is distinct from p_link_token_hash
      or p_existing_child_id is not null
      or exists (select 1 from public.parents where id = p_user_id) then
      return jsonb_build_object('status', 'sign_in_required');
    end if;
    -- A family being deleted takes no claim: answered here instead of the family write fence's 55000 on the child insert.
    if exists (select 1 from public.family_deletions where parent_id = p_user_id) then
      return jsonb_build_object('status', 'unavailable');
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

    if p_parent_name is null or char_length(btrim(p_parent_name)) not between 2 and 120 then
      return jsonb_build_object('status', 'name_required');
    end if;
    if (select count(*) from public.parents where created_at > now() - interval '10 minutes') >= coalesce(p_family_cap, 20) then
      return jsonb_build_object('status', 'busy');
    end if;
    insert into public.parents (id, name, email, postal, source)
    values (p_user_id, btrim(p_parent_name), v_email, null, jsonb_build_object('via', 'assessment_v2_report_link'));

    v_result := public.assessment_v2_claim_attempt(
      v_pending.attempt_id, p_user_id, p_now, p_max_children, null, v_pending.first_name,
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
  return v_result || jsonb_build_object('attemptId', v_pending.attempt_id, 'createdParent', true);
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
  if exists (select 1 from public.admin_users where user_id = p_parent_id) then
    return jsonb_build_object('status', 'family_only');
  end if;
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
  -- D-349: a claimed attempt keeps no pending personal data; the closed row keeps only the link hash and the times.
  update public.assessment_v2_pending_claims
  set closed_at = p_now, updated_at = p_now, email = null, first_name = null, province = null, country = null, subdivision = null,
    learning_goal = null, math_feeling = null, math_help = null
  where attempt_id = p_attempt_id and closed_at is null;
  return jsonb_build_object('status', 'claimed', 'childId', v_child_id, 'reportOnly', v_report_only);
end;
$$;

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
      where v_email = any(d.report_claim_emails) or d.parent_id in (
        select p.id from public.parents p where lower(btrim(p.email)) = v_email
        union
        select u.id from auth.users u where lower(btrim(u.email)) = v_email
      )
    )
    or exists (select 1 from public.parents p where lower(btrim(p.email)) = v_email and p.deletion_requested_at is not null)
  then
    return 'unavailable';
  end if;

  select send_count into v_count from public.assessment_v2_pending_claims where attempt_id = p_attempt_id for update;
  if coalesce(v_count, 0) >= coalesce(p_max_sends, 3) then return 'send_limit'; end if;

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

-- Delivery receipts contain no address, child profile or link credential. They go with the attempt.
create table public.assessment_v2_report_deliveries (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.assessment_v2_attempts(id) on delete cascade,
  account boolean not null,
  state text not null default 'sending' check (state in ('sending', 'sent', 'failed')),
  started_at timestamptz not null default clock_timestamp()
);
create index assessment_v2_report_deliveries_attempt_idx on public.assessment_v2_report_deliveries (attempt_id);
alter table public.assessment_v2_report_deliveries enable row level security;
revoke all on table public.assessment_v2_report_deliveries from public, anon, authenticated;

create function public.start_assessment_v2_report_delivery(p_attempt_id uuid, p_parent_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_delivery public.assessment_v2_report_deliveries%rowtype;
begin
  -- Serialize admission across requests. An account's report is sent once unless its delivery failed.
  select parent_id into v_owner from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  if p_parent_id is not null then
    if v_owner is distinct from p_parent_id
      or exists (select 1 from public.admin_users where user_id = p_parent_id)
      or exists (select 1 from public.family_deletions where parent_id = p_parent_id)
    then return jsonb_build_object('status', 'unavailable'); end if;
    select * into v_delivery from public.assessment_v2_report_deliveries
      where attempt_id = p_attempt_id and account
        and (state = 'sent' or (state = 'sending' and started_at > clock_timestamp() - interval '45 seconds'))
      order by (state = 'sent') desc, started_at desc limit 1;
    if found then return jsonb_build_object('status', v_delivery.state, 'id', v_delivery.id); end if;
  end if;
  insert into public.assessment_v2_report_deliveries (attempt_id, account)
    values (p_attempt_id, p_parent_id is not null) returning * into v_delivery;
  return jsonb_build_object('status', 'started', 'id', v_delivery.id);
end;
$$;

create function public.finish_assessment_v2_report_delivery(p_id uuid, p_state text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.assessment_v2_report_deliveries set state = p_state
    where id = p_id and state = 'sending' and p_state in ('sent', 'failed');
$$;

create function public.read_assessment_v2_report_delivery(p_attempt_id uuid, p_id uuid)
returns text
language sql
security definer
set search_path = ''
as $$
  select case when state = 'sending' and started_at <= clock_timestamp() - interval '45 seconds'
    then 'failed' else state end
    from public.assessment_v2_report_deliveries where id = p_id and attempt_id = p_attempt_id;
$$;

revoke all on function public.start_assessment_v2_report_delivery(uuid, uuid),
  public.finish_assessment_v2_report_delivery(uuid, text), public.read_assessment_v2_report_delivery(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.start_assessment_v2_report_delivery(uuid, uuid),
  public.finish_assessment_v2_report_delivery(uuid, text), public.read_assessment_v2_report_delivery(uuid, uuid)
  to service_role;

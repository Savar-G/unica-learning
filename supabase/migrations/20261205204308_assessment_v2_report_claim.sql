-- UNI-345 phase 1: the placement report email and the email-link claim of the new placement test (D-349, which changes
-- D-348 for this case; design and rule table in docs/assessment-v2-claim.md). Additive only: two new tables, three new
-- service-only functions, assessment_v2_claim_attempt replaced with the same name, arguments, result, security,
-- search_path and grants (one more statement), and both email_sends checks widened with one new kind.
--
--   * assessment_v2_pending_claims: at most one row per unclaimed, finished attempt. While open it holds what the parent
--     gave on the screens after the test (the email, the child's first name, the region, the three goal answers) and the
--     SHA-256 hash of the emailed link's token, never the token. It goes with the attempt (on delete cascade), so the
--     7-day unclaimed cleanup (delete_expired_unclaimed_v2_attempts) deletes it too. When the attempt is claimed by any
--     path the row is closed: every personal column becomes null and only the hash, the times and the send count stay
--     (a check holds both shapes), so a second click of the link finds a closed row and signs no one in.
--   * assessment_v2_report_sends: one row per report email of the signed-out path in the global window, holding only its
--     time (no address, no attempt id), as assessment_v2_resume_sends.
--   * assessment_v2_record_report_claim: under one advisory lock that only it takes, then the attempt's row lock: refuses
--     a missing, expired, unfinished or claimed attempt, then the per-attempt limit (p_max_sends) and the global window
--     (p_global_max in p_window_minutes); else stores or replaces the open row (a new link token replaces the old one, so
--     only the newest emailed link works) and counts the send. The server sends the email only after 'recorded'.
--   * assessment_v2_claim_by_link: the click of the emailed link, after the server found or made the Auth user of the
--     row's email. In one transaction: checks the link (known, open, not past link_expires_at, same email), makes the
--     parent row when there is none (under create_family's lock, deletion fence and cap of p_family_cap new families in
--     10 minutes), then calls assessment_v2_claim_attempt with the saved first name, region and goals. Any refusal after
--     the parent insert rolls the insert back (a subtransaction), so a refused click leaves no half family.
--   * assessment_v2_claim_attempt: as in 20261204183500_assessment_v2_atomic_ops, and a claim now also closes the
--     attempt's pending row in the same transaction (the signed-in path and the link path both).
--   * assessment_v2_drop_pending_claims_for_email: deletes the open rows that hold one email (family deletion).
--   * email_sends: 'assessment_v2_report' joins both checks; it is a secret kind (the signed-out email holds the claim
--     link), so its rows keep only the kind, the time, the family, the outcome and Resend's id.

-- 1. The pending claim.
create table if not exists public.assessment_v2_pending_claims (
  attempt_id uuid primary key references public.assessment_v2_attempts (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  link_token_hash text not null unique check (link_token_hash ~ '^[0-9a-f]{64}$'),
  link_expires_at timestamptz not null,
  send_count integer not null default 0 check (send_count >= 0),
  email text check (email is null or (char_length(email) <= 200 and email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  first_name text check (first_name is null or (char_length(first_name) between 1 and 40 and first_name = btrim(first_name))),
  province text check (province is null or province in ('BC', 'AB', 'SK', 'MB', 'ON', 'other')),
  country text check (country is null or country in ('CA', 'US')),
  subdivision text check (subdivision is null or subdivision ~ '^[A-Z]{2}$'),
  learning_goal text check (learning_goal is null or learning_goal in ('catch_up', 'keep_up', 'get_ahead', 'confident', 'next_grade', 'not_sure')),
  math_feeling text check (math_feeling is null or math_feeling in ('enjoys', 'okay', 'avoids', 'finds_hard')),
  math_help text check (math_help is null or math_help in ('school_only', 'parent', 'tutor', 'app')),
  closed_at timestamptz,
  constraint assessment_v2_pending_claims_state_check check (
    (closed_at is null and email is not null and first_name is not null and province is not null and country is not null
      and subdivision is not null and learning_goal is not null and math_feeling is not null and math_help is not null)
    or (closed_at is not null and email is null and first_name is null and province is null and country is null
      and subdivision is null and learning_goal is null and math_feeling is null and math_help is null)
  )
);
create index if not exists assessment_v2_pending_claims_open_email_idx on public.assessment_v2_pending_claims (email) where closed_at is null;

comment on table public.assessment_v2_pending_claims is
  'UNI-345, D-349: what a signed-out parent gave after the v2 test, until the emailed link claims it. Closed rows hold no personal data. Goes with the attempt.';

alter table public.assessment_v2_pending_claims enable row level security;
revoke all on table public.assessment_v2_pending_claims from public, anon, authenticated;
grant all on table public.assessment_v2_pending_claims to service_role;

-- 2. The global window of report emails.
create table if not exists public.assessment_v2_report_sends (
  id bigserial primary key,
  sent_at timestamptz not null default now()
);
create index if not exists assessment_v2_report_sends_sent_at_idx on public.assessment_v2_report_sends (sent_at);

alter table public.assessment_v2_report_sends enable row level security;
revoke all on table public.assessment_v2_report_sends from public, anon, authenticated;
revoke all on sequence public.assessment_v2_report_sends_id_seq from public, anon, authenticated;
grant all on table public.assessment_v2_report_sends to service_role;
grant usage, select on sequence public.assessment_v2_report_sends_id_seq to service_role;

-- 3. Record (or replace) the pending claim before the report email goes.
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

  select send_count into v_count from public.assessment_v2_pending_claims where attempt_id = p_attempt_id for update;
  if coalesce(v_count, 0) >= coalesce(p_max_sends, 3) then return 'rate_limited'; end if;

  delete from public.assessment_v2_report_sends where sent_at < v_since;
  select count(*) into v_recent from public.assessment_v2_report_sends where sent_at >= v_since;
  if v_recent >= coalesce(p_global_max, 20) then return 'rate_limited'; end if;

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

-- 4. The claim, as in 20261204183500, and it closes the attempt's pending row.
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
  -- D-349: a claimed attempt keeps no pending personal data; the closed row keeps only the link hash and the times.
  update public.assessment_v2_pending_claims
  set closed_at = p_now, updated_at = p_now, email = null, first_name = null, province = null, country = null, subdivision = null,
    learning_goal = null, math_feeling = null, math_help = null
  where attempt_id = p_attempt_id and closed_at is null;
  return jsonb_build_object('status', 'claimed', 'childId', v_child_id, 'reportOnly', v_report_only);
end;
$$;

-- 5. The click of the emailed link.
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

    v_result := public.assessment_v2_claim_attempt(
      v_pending.attempt_id, p_user_id, p_now, p_max_children, p_existing_child_id,
      case when p_existing_child_id is null then v_pending.first_name end,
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

-- 6. Family deletion: the open pending rows that hold the family's email.
create or replace function public.assessment_v2_drop_pending_claims_for_email(p_email text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.assessment_v2_pending_claims
  where closed_at is null and email = lower(btrim(coalesce(p_email, '')));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.assessment_v2_record_report_claim(uuid, timestamptz, text, text, text, text, text, text, text, text, text, timestamptz, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.assessment_v2_drop_pending_claims_for_email(text) from public, anon, authenticated;
grant execute on function public.assessment_v2_record_report_claim(uuid, timestamptz, text, text, text, text, text, text, text, text, text, timestamptz, integer, integer, integer) to service_role;
grant execute on function public.assessment_v2_claim_attempt(uuid, uuid, timestamptz, integer, uuid, text, text, text, text, text, text, text) to service_role;
grant execute on function public.assessment_v2_claim_by_link(text, uuid, text, timestamptz, integer, uuid, text, integer) to service_role;
grant execute on function public.assessment_v2_drop_pending_claims_for_email(text) to service_role;

-- 7. The report email kind. Both checks keep every existing kind and add 'assessment_v2_report'.
alter table public.email_sends drop constraint email_sends_kind_check;
alter table public.email_sends add constraint email_sends_kind_check check (kind in (
  'signup_welcome', 'phone_welcome', 'sign_in_link', 'family_delete_code', 'child_delete_code', 'waitlist_note',
  'scan_link', 'plan_start', 'referral_reward', 'assessment_v2_resume_link', 'assessment_v2_report',
  'contact_message', 'waitlist_alert', 'card_link_alert', 'report_failure_alert', 'report_retry_alert',
  'plan_start_alert', 'plan_cancel_alert', 'plan_cancelled_alert', 'family_delete_alert', 'maya_safety_alert',
  'maya_spend_alert', 'scan_team_daily', 'team_digest'
));

alter table public.email_sends drop constraint email_sends_check1;
alter table public.email_sends add constraint email_sends_check1 check (
  kind not in ('sign_in_link', 'phone_welcome', 'family_delete_code', 'child_delete_code', 'contact_message', 'assessment_v2_resume_link', 'assessment_v2_report')
  or (text_body is null and html_body is null and subject is null and to_address is null and reply_to is null and child_id is null)
);

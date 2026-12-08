-- UNI-305 batch 2, review fixes of PR #1378. A cross-attempt limit on "email me a link to finish later" emails, so new
-- anonymous attempts cannot be used to send more than the per-attempt limit allows (the create_family pattern, D-093).
--   * assessment_v2_resume_sends: one row per resume-link send in the global window, holding only its time (no address,
--     no IP, no attempt id; D-348). Service role only.
--   * assessment_v2_claim_resume_email gains p_global_max and p_window_minutes (with defaults, so 3-argument calls keep
--     working). Under one advisory lock that only this function takes, and then the attempt's row lock, it runs the same
--     checks as 20261204193500, then drops sends older than the window and refuses ('rate_limited', counting nothing)
--     when p_global_max sends are left in it, else stores the send time and counts one more send for the attempt.
--     The 3-argument function is dropped in the same transaction: with both, a 3-argument call would be ambiguous.

create table if not exists public.assessment_v2_resume_sends (
  id bigserial primary key,
  claimed_at timestamptz not null default now()
);

create index if not exists assessment_v2_resume_sends_claimed_at_idx on public.assessment_v2_resume_sends (claimed_at);

alter table public.assessment_v2_resume_sends enable row level security;
revoke all on table public.assessment_v2_resume_sends from public, anon, authenticated;
revoke all on sequence public.assessment_v2_resume_sends_id_seq from public, anon, authenticated;
grant all on table public.assessment_v2_resume_sends to service_role;
grant usage, select on sequence public.assessment_v2_resume_sends_id_seq to service_role;

drop function if exists public.assessment_v2_claim_resume_email(uuid, timestamptz, integer);

create or replace function public.assessment_v2_claim_resume_email(
  p_attempt_id uuid,
  p_now timestamptz,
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
  v_status text;
  v_resume_until timestamptz;
  v_count integer;
  v_since timestamptz := p_now - make_interval(mins => greatest(p_window_minutes, 1));
  v_recent integer;
begin
  -- Serializes every claim across attempts, so a burst over many attempts cannot pass the window's limit.
  perform pg_advisory_xact_lock(hashtext('unica.assessment_v2_resume_email'));

  select status, resume_until, resume_email_count into v_status, v_resume_until, v_count
  from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found then return 'not_found'; end if;
  if v_status = 'expired' then return 'expired'; end if;
  if v_status <> 'in_progress' then return 'closed'; end if;
  if v_resume_until < p_now then
    update public.assessment_v2_attempts set status = 'expired' where id = p_attempt_id;
    return 'expired';
  end if;
  if v_count >= p_max_sends then return 'rate_limited'; end if;

  delete from public.assessment_v2_resume_sends where claimed_at < v_since;
  select count(*) into v_recent from public.assessment_v2_resume_sends where claimed_at >= v_since;
  if v_recent >= p_global_max then return 'rate_limited'; end if;

  insert into public.assessment_v2_resume_sends (claimed_at) values (p_now);
  update public.assessment_v2_attempts set resume_email_count = resume_email_count + 1 where id = p_attempt_id;
  return 'allowed';
end;
$$;

revoke all on function public.assessment_v2_claim_resume_email(uuid, timestamptz, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.assessment_v2_claim_resume_email(uuid, timestamptz, integer, integer, integer) to service_role;

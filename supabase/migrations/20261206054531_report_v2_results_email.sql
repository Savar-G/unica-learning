-- UNI-373. Bound locks on the active assessment table during this additive migration.
set local lock_timeout = '2s';
set local statement_timeout = '15s';
set local transaction_timeout = '20s';

do $$
begin
  if current_setting('lock_timeout') <> '2s'
    or current_setting('statement_timeout') <> '15s'
    or current_setting('transaction_timeout') <> '20s' then
    raise exception 'Results email migration requires transaction-local timeouts';
  end if;
end;
$$;

-- A preparation claim expires. Once admitted to transport, an unresolved send stays held.
alter table public.assessment_v2_attempts
  add column results_email_claimed_at timestamptz,
  add column results_email_started_at timestamptz,
  add column results_email_retry_at timestamptz,
  add column results_email_attempts smallint not null default 0,
  add column results_email_id text;

create index assessment_v2_results_email_due_idx
  on public.assessment_v2_attempts (greatest(completed_at, claimed_at), id)
  where status = 'completed' and parent_id is not null and child_id is not null
    and results_email_id is null and results_email_started_at is null;

create function public.report_v2_results_email_is_due(a public.assessment_v2_attempts, at_time timestamptz)
returns boolean
language sql stable set search_path = ''
as $$
  select a.status = 'completed' and a.child_id is not null
    and greatest(a.completed_at, a.claimed_at) > at_time - interval '48 hours'
    and a.results_email_attempts < 6 and a.results_email_id is null and a.results_email_started_at is null
    and (a.results_email_retry_at is null or a.results_email_retry_at <= at_time)
    and (a.results_email_claimed_at is null or a.results_email_claimed_at <= at_time - interval '2 minutes')
    and not exists (select 1 from public.child_deletions d where d.child_id = a.child_id)
    and exists (select 1 from public.test_accounts t where t.parent_id = a.parent_id)
    and exists (select 1 from public.parents p where p.id = a.parent_id and p.deletion_requested_at is null);
$$;

create function public.due_report_v2_results_emails()
returns table(attempt_id uuid, parent_id uuid, child_id uuid)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.parent_id, a.child_id
    from public.assessment_v2_attempts a
    where a.status = 'completed' and a.parent_id is not null and a.child_id is not null
      and a.results_email_id is null and a.results_email_started_at is null
      and greatest(a.completed_at, a.claimed_at) > statement_timestamp() - interval '48 hours'
      and public.report_v2_results_email_is_due(a, statement_timestamp())
    order by greatest(a.completed_at, a.claimed_at), a.id
    limit 4;
$$;

create function public.claim_report_v2_results_email(p_attempt uuid, p_parent uuid, p_child uuid)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  claimed_at timestamptz;
begin
  -- The attempt write fences also need the parent lock. Take it before updating.
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return null; end if;

  update public.assessment_v2_attempts a
    set results_email_claimed_at = clock_timestamp(), results_email_attempts = a.results_email_attempts + 1
    where a.id = p_attempt and a.parent_id = p_parent and a.child_id = p_child
      and public.report_v2_results_email_is_due(a, clock_timestamp())
    returning a.results_email_claimed_at into claimed_at;
  return claimed_at;
end;
$$;

create function public.admit_report_v2_results_email(
  p_attempt uuid, p_parent uuid, p_child uuid, p_claimed_at timestamptz, p_retake_available boolean default null
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  available jsonb;
begin
  -- One lock order for every path, the same as checkout acceptance (R7) and attempt completion (R2): the family, the
  -- completed attempt, the child, then the checkout lock. The attempt comes before the child there, so it does here.
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return 'denied'; end if;
  perform 1 from public.assessment_v2_attempts a
    where a.id = p_attempt and a.parent_id = p_parent and a.child_id = p_child and a.status = 'completed'
      and a.results_email_claimed_at = p_claimed_at and a.results_email_started_at is null and a.results_email_id is null
    for update;
  if not found then return 'denied'; end if;
  perform 1 from public.children where id = p_child and parent_id = p_parent for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = p_child) then return 'denied'; end if;

  if p_retake_available is not null then
    perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || p_child::text, 0));
    available := public.report_retake_status(p_parent, p_attempt)->'available';
    if jsonb_typeof(available) is distinct from 'boolean' then return 'denied'; end if;
    if available <> to_jsonb(p_retake_available) then return 'retake_changed'; end if;
  end if;

  update public.assessment_v2_attempts a set results_email_started_at = clock_timestamp()
    where a.id = p_attempt and a.parent_id = p_parent and a.child_id = p_child and a.status = 'completed'
      and a.results_email_claimed_at = p_claimed_at and a.results_email_id is null and a.results_email_started_at is null
      and p_claimed_at > clock_timestamp() - interval '2 minutes'
      and exists (select 1 from public.test_accounts t where t.parent_id = p_parent);
  return case when found then 'admitted' else 'denied' end;
end;
$$;

create function public.settle_report_v2_results_email(
  p_attempt uuid, p_parent uuid, p_child uuid, p_claimed_at timestamptz, p_email_id text default null
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return false; end if;

  update public.assessment_v2_attempts a
    set results_email_claimed_at = case when p_email_id is null then null else a.results_email_claimed_at end,
        results_email_started_at = case when p_email_id is null then null else a.results_email_started_at end,
        results_email_retry_at = case when p_email_id is null then clock_timestamp() + interval '10 minutes' else null end,
        results_email_id = p_email_id
    where a.id = p_attempt and a.parent_id = p_parent and a.child_id = p_child and a.status = 'completed'
      and a.results_email_claimed_at = p_claimed_at and a.results_email_id is null
      and (p_email_id is null or a.results_email_started_at is not null);
  return found;
end;
$$;

revoke all on function public.report_v2_results_email_is_due(public.assessment_v2_attempts, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.due_report_v2_results_emails(), public.claim_report_v2_results_email(uuid, uuid, uuid),
  public.admit_report_v2_results_email(uuid, uuid, uuid, timestamptz, boolean),
  public.settle_report_v2_results_email(uuid, uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.due_report_v2_results_emails(), public.claim_report_v2_results_email(uuid, uuid, uuid),
  public.admit_report_v2_results_email(uuid, uuid, uuid, timestamptz, boolean),
  public.settle_report_v2_results_email(uuid, uuid, uuid, timestamptz, text) to service_role;

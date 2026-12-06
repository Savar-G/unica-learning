-- A results message is claimed once for its owned, finished Assessment v2 attempt.
-- A transport refusal releases the claim; an unknown outcome keeps it held.
alter table public.assessment_v2_attempts
  add column results_email_claimed_at timestamptz,
  add column results_email_id text;

create function public.claim_report_v2_results_email(p_attempt uuid, p_parent uuid, p_child uuid)
returns timestamptz
language sql security definer set search_path = ''
as $$
  update public.assessment_v2_attempts a
    set results_email_claimed_at = statement_timestamp()
    where a.id = p_attempt and a.parent_id = p_parent and a.child_id = p_child
      and a.status = 'completed' and a.results_email_claimed_at is null and a.results_email_id is null
      and exists (select 1 from public.test_accounts t where t.parent_id = p_parent)
      and exists (select 1 from public.parents p where p.id = p_parent and p.deletion_requested_at is null)
    returning a.results_email_claimed_at;
$$;

create function public.settle_report_v2_results_email(
  p_attempt uuid, p_parent uuid, p_child uuid, p_claimed_at timestamptz, p_email_id text default null
)
returns boolean
language sql security definer set search_path = ''
as $$
  with settled as (
    update public.assessment_v2_attempts a
      set results_email_claimed_at = case when p_email_id is null then null else a.results_email_claimed_at end,
          results_email_id = p_email_id
      where a.id = p_attempt and a.parent_id = p_parent and a.child_id = p_child and a.status = 'completed'
        and a.results_email_claimed_at = p_claimed_at and a.results_email_id is null
      returning a.id
  )
  select exists (select 1 from settled);
$$;

revoke all on function public.claim_report_v2_results_email(uuid, uuid, uuid),
  public.settle_report_v2_results_email(uuid, uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.claim_report_v2_results_email(uuid, uuid, uuid),
  public.settle_report_v2_results_email(uuid, uuid, uuid, timestamptz, text) to service_role;

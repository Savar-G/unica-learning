-- UNI-318 (A13): automatic deletion of Assessment v2 attempts no parent claimed, 7 days after they started (D-348).
-- Additive only: two service-only functions; no table, row or existing function changes.
--   * delete_expired_unclaimed_v2_attempts: deletes up to p_limit (1 to 1000) unclaimed attempts started at or before
--     p_cutoff, oldest first, and returns the count. The cascade on assessment_v2_answers.attempt_id removes their
--     answers. A claimed attempt (parent_id not null) is never deleted here; it goes with its family or child.
--   * count_expired_unclaimed_v2_attempts: the same rows, counted (the job's ?dry=1 mode).
-- The caller (src/lib/assessment-v2-attempt/cleanup.ts) passes p_cutoff = now - 7 days and loops in bounded batches.

create or replace function public.delete_expired_unclaimed_v2_attempts(p_cutoff timestamptz, p_limit integer default 500)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted integer;
begin
  if p_cutoff is null then
    raise exception 'p_cutoff is required';
  end if;
  delete from public.assessment_v2_attempts a
  where a.ctid in (
    select u.ctid from public.assessment_v2_attempts u
    where u.parent_id is null and u.started_at <= p_cutoff
    order by u.started_at
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
    for update skip locked
  )
  and a.parent_id is null;
  get diagnostics deleted = row_count;
  return deleted;
end;
$$;

create or replace function public.count_expired_unclaimed_v2_attempts(p_cutoff timestamptz)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.assessment_v2_attempts where parent_id is null and started_at <= p_cutoff;
$$;

revoke all on function public.delete_expired_unclaimed_v2_attempts(timestamptz, integer) from public, anon, authenticated;
revoke all on function public.count_expired_unclaimed_v2_attempts(timestamptz) from public, anon, authenticated;
grant execute on function public.delete_expired_unclaimed_v2_attempts(timestamptz, integer) to service_role;
grant execute on function public.count_expired_unclaimed_v2_attempts(timestamptz) to service_role;

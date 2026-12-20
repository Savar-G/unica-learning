begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- compat: Keep the existing boolean result and consented report checkout match.
-- The acquisition summary limits starts to 60 days. Revenue uses payment dates.
create or replace function public.observe_assessment_outcome(p_attempt uuid, p_parent uuid, p_event text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_event = 'finish' then
    update assessment_metrics.sources s set finished_at = a.completed_at
      from public.assessment_v2_attempts a
      where s.attempt_id = p_attempt and a.id = s.attempt_id and a.status = 'completed'
        and a.completed_at is not null and s.finished_at is null;
  elsif p_event = 'save' then
    update assessment_metrics.sources s
      set finished_at = a.completed_at, saved_at = a.claimed_at, market = c.country,
        claim_method = case
          when p.created_at < a.started_at or exists (
            select from public.assessment_v2_attempts earlier
            where earlier.parent_id = p.id and earlier.claimed_at < a.claimed_at
          ) then 'existing'
          when p.source->>'via' = 'assessment_v2_report_link' then 'link'
          when p.source->>'via' = 'assessment_v2_report' then 'report'
          else 'unknown' end
      from public.assessment_v2_attempts a
      join public.parents p on p.id = a.parent_id
      join public.children c on c.id = a.child_id and c.parent_id = p.id
      where s.attempt_id = p_attempt and a.id = s.attempt_id and a.parent_id = p_parent
        and a.status = 'completed' and a.claimed_at is not null and s.saved_at is null;
  elsif p_event = 'join' then
    update assessment_metrics.sources s set joined_at = now()
      from public.assessment_v2_attempts a
      join public.waitlist_joins w on w.v2_attempt_id = a.id and w.parent_id = a.parent_id and w.child_id = a.child_id
      where s.attempt_id = p_attempt and a.id = s.attempt_id and a.parent_id = p_parent
        and s.saved_at is not null and s.joined_at is null;
  elsif p_event = 'subscriptions' then
    update assessment_metrics.sources s set subscribed_at = now()
      from public.assessment_v2_attempts a
      join public.report_checkout_acceptance r on r.attempt_id = a.id and r.child_id = a.child_id
      join public.plan_starts p on p.card_setup_id = r.card_setup_id and p.parent_id = a.parent_id
        and p.start_key = 'report-plan-' || r.id || '-' || p.generation
      where s.attempt_id = a.id and a.parent_id = p_parent and s.subscribed_at is null
        and s.offered_at is not null
        and r.finalized_at is not null and r.voided_at is null
        and p.purpose = 'initial' and p.state = 'started' and p.subscription_id is not null;
  else
    return false;
  end if;
  return found;
end
$$;
revoke all on function public.observe_assessment_outcome(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.observe_assessment_outcome(uuid,uuid,text) to service_role;
commit;

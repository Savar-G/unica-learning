begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Saving a report is independent of optional measurement. Record outcomes only
-- when the server observes a verified step with a current browser grant.
drop trigger assessment_source_on_claim on public.assessment_v2_attempts;
drop function assessment_metrics.claim_source();
alter table assessment_metrics.sources
  add column finished_at timestamptz,
  add column saved_at timestamptz,
  add column market text,
  add column joined_at timestamptz,
  add column subscribed_at timestamptz;

create function public.observe_assessment_outcome(p_attempt uuid, p_parent uuid, p_event text)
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
        and s.offered_at is not null and a.started_at >= now() - interval '60 days'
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

-- compat: origin/main has no caller. Keep the existing arguments and boolean result for report opens.
create or replace function public.open_assessment_report(p_attempt uuid, p_parent uuid, p_offer boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform public.observe_assessment_outcome(p_attempt, p_parent, 'save');
  update assessment_metrics.sources s
    set opened_at = coalesce(s.opened_at, now()),
        offered_at = case when p_offer then coalesce(s.offered_at, now()) else s.offered_at end
    from public.assessment_v2_attempts a
    where a.id = p_attempt and s.attempt_id = a.id and a.parent_id = p_parent
      and a.status = 'completed' and s.saved_at is not null
      and (s.opened_at is null or (p_offer and s.offered_at is null));
  return found;
end
$$;

-- compat: origin/main has no caller. Column names, order and types remain identical for the admin table.
create or replace function public.assessment_acquisition_summary()
returns table (channel text, evidence text, landing text, claim_method text, market text,
  attempts bigint, completions bigint, saves bigint, opens bigint, offers bigint, joins bigint, subscriptions bigint)
language sql stable security definer set search_path = '' as $$
  select s.channel, s.evidence, s.landing,
    case when s.saved_at is null then 'unsaved' else coalesce(s.claim_method, 'unknown') end,
    coalesce(s.market, 'unknown'),
    count(*), count(s.finished_at), count(s.saved_at),
    count(*) filter (where s.opened_at <= s.finished_at + interval '7 days'),
    count(s.offered_at), count(s.joined_at), count(s.subscribed_at)
  from assessment_metrics.sources s
  join public.assessment_v2_attempts a on a.id = s.attempt_id
  where a.started_at >= now() - interval '60 days'
    and not exists (select from public.test_accounts t where t.parent_id = a.parent_id)
  group by 1,2,3,4,5 order by 12 desc, 9 desc, 7 desc, 1,2,3,4,5
$$;
commit;

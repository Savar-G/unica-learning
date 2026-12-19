begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The attempt owns attribution and its retention. Neither account nor report creation depends on a source.
create schema if not exists assessment_metrics;
revoke all on schema assessment_metrics from public, anon, authenticated, service_role;
create table assessment_metrics.sources (
  attempt_id uuid primary key references public.assessment_v2_attempts(id) on delete cascade,
  channel text not null check (channel in ('chatgpt','perplexity','claude','gemini','copilot','google','bing','meta','flyer','other','unknown')),
  evidence text not null check (evidence in ('tag','referrer','none')),
  landing text not null check (landing in ('home','assessment','sample','pricing','start','guide','other')),
  claim_method text check (claim_method in ('report','link','existing','unknown')),
  opened_at timestamptz,
  offered_at timestamptz,
  check ((channel = 'unknown') = (evidence = 'none'))
);
revoke all on assessment_metrics.sources from public, anon, authenticated, service_role;
alter table assessment_metrics.sources enable row level security;

create function public.capture_assessment_source(p_attempt uuid, p_channel text, p_evidence text, p_landing text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  insert into assessment_metrics.sources(attempt_id, channel, evidence, landing)
    select id, p_channel, p_evidence, p_landing from public.assessment_v2_attempts
    where id = p_attempt and parent_id is null and status = 'in_progress'
    on conflict do nothing;
  return found;
end
$$;

-- Both verified save paths set parent_id on the same attempt. Only a newly inserted parent
-- has created_at = now() in this transaction. Never upgrade a parent lock or change parents.source.
create function assessment_metrics.claim_source() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update assessment_metrics.sources s set claim_method =
    case when p.created_at <> now() then 'existing'
      when p.source->>'via' = 'assessment_v2_report_link' then 'link'
      when p.source->>'via' = 'assessment_v2_report' then 'report'
      else 'unknown' end
    from public.parents p
    where s.attempt_id = new.id and p.id = new.parent_id and s.claim_method is null;
  return new;
exception when others then
  raise warning 'Assessment attribution unavailable';
  return new;
end
$$;
revoke all on function assessment_metrics.claim_source() from public, anon, authenticated, service_role;
create trigger assessment_source_on_claim after update of parent_id on public.assessment_v2_attempts
  for each row when (old.parent_id is null and new.parent_id is not null and new.status = 'completed')
  execute function assessment_metrics.claim_source();

create function public.open_assessment_report(p_attempt uuid, p_parent uuid, p_offer boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update assessment_metrics.sources s
    set opened_at = coalesce(s.opened_at, now()),
        offered_at = case when p_offer then coalesce(s.offered_at, now()) else s.offered_at end
    from public.assessment_v2_attempts a
    where a.id = p_attempt and s.attempt_id = a.id and a.parent_id = p_parent
      and a.status = 'completed' and a.claimed_at is not null
      and (s.opened_at is null or (p_offer and s.offered_at is null));
  return found;
end
$$;

create function public.assessment_acquisition_summary()
returns table (channel text, evidence text, landing text, claim_method text, market text,
  attempts bigint, completions bigint, saves bigint, opens bigint, offers bigint, joins bigint, subscriptions bigint)
language sql stable security definer set search_path = '' as $$
  select s.channel, s.evidence, s.landing,
    case when a.claimed_at is null then 'unsaved' else coalesce(s.claim_method, 'unknown') end,
    coalesce(c.country, 'unknown'),
    count(*), count(a.completed_at), count(a.claimed_at),
    count(*) filter (where s.opened_at <= a.completed_at + interval '7 days'),
    count(s.offered_at),
    count(*) filter (where exists (
      select from public.waitlist_joins w where w.v2_attempt_id = a.id and w.parent_id = a.parent_id and w.child_id = a.child_id
    )),
    count(*) filter (where exists (
      select from public.report_checkout_acceptance r
      join public.plan_starts p on p.card_setup_id = r.card_setup_id
      where r.attempt_id = a.id and r.child_id = a.child_id and p.parent_id = a.parent_id
        and r.finalized_at is not null and r.voided_at is null
        and p.start_key = 'report-plan-' || r.id || '-' || p.generation
        and p.purpose = 'initial' and p.state = 'started' and p.subscription_id is not null
    ))
  from assessment_metrics.sources s
  join public.assessment_v2_attempts a on a.id = s.attempt_id
  left join public.children c on c.id = a.child_id and c.parent_id = a.parent_id
  where a.started_at >= now() - interval '60 days'
    and not exists (select from public.test_accounts t where t.parent_id = a.parent_id)
  group by 1,2,3,4,5 order by 12 desc, 9 desc, 7 desc, 1,2,3,4,5
$$;
revoke all on function public.capture_assessment_source(uuid,text,text,text),
  public.open_assessment_report(uuid,uuid,boolean), public.assessment_acquisition_summary() from public, anon, authenticated;
grant execute on function public.capture_assessment_source(uuid,text,text,text),
  public.open_assessment_report(uuid,uuid,boolean), public.assessment_acquisition_summary() to service_role;

commit;

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table assessment_metrics.sources
  drop constraint sources_landing_check,
  add constraint sources_landing_check check (landing in (
    'home', 'assessment', 'sample', 'pricing', 'start', 'guide', 'other',
    '/our-story',
    '/compare',
    '/rewards',
    '/whats-included',
    '/curriculum',
    '/contact',
    '/privacy',
    '/terms',
    '/resources',
    '/blog',
    '/start/test',
    '/resources/bc-fsa-grade-4-and-7',
    '/resources/bc-grade-1-math-and-reading',
    '/resources/bc-grade-2-math-and-reading',
    '/resources/bc-grade-3-math-and-reading',
    '/resources/bc-grade-4-math-and-reading',
    '/resources/bc-grade-5-math-and-reading',
    '/resources/bc-grade-6-math-and-reading',
    '/resources/bc-grade-7-math-and-reading',
    '/resources/bc-proficiency-scale',
    '/resources/is-kumon-worth-it',
    '/resources/kumon-alternatives',
    '/resources/kumon-cost-bc',
    '/resources/kumon-vs-mathnasium',
    '/resources/tutor-cost-bc',
    '/blog/does-my-child-need-a-tutor',
    '/blog/emerging-in-math-report-card',
    '/blog/is-mathnasium-worth-it',
    '/blog/is-spirit-of-math-worth-it',
    '/blog/mathnasium-cost-bc',
    '/blog/oxford-learning-cost-bc',
    '/blog/sylvan-vs-kumon'
  )),
  add column checked_at timestamptz;

create table assessment_metrics.receipts (
  invoice text primary key,
  attempt_id uuid not null references assessment_metrics.sources(attempt_id) on delete cascade,
  paid_at timestamptz not null,
  net_cents bigint not null check (net_cents >= 0)
);
create index assessment_receipts_attempt on assessment_metrics.receipts(attempt_id);
alter table assessment_metrics.receipts enable row level security;
revoke all on assessment_metrics.receipts from public, anon, authenticated, service_role;

create function public.assessment_revenue_due(p_parent uuid)
returns table (attempt uuid, customer text, subscription text, observed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (s.attempt_id) s.attempt_id, c.stripe_customer_id, p.subscription_id, now()
    from assessment_metrics.sources s
    join public.assessment_v2_attempts a on s.attempt_id = a.id
    join public.report_checkout_acceptance r on r.attempt_id = a.id and r.child_id = a.child_id
    join public.card_setups c on c.id = r.card_setup_id and c.parent_id = a.parent_id and c.child_id = a.child_id
    join public.plan_starts p on p.card_setup_id = r.card_setup_id and p.parent_id = a.parent_id
      and p.start_key = 'report-plan-' || r.id || '-' || p.generation
    where a.parent_id = p_parent and s.subscribed_at is not null
      and (s.checked_at is null or s.checked_at < now() - interval '6 hours')
      and r.finalized_at is not null and r.voided_at is null
      and p.purpose = 'initial' and p.state = 'started' and p.subscription_id is not null
      and not exists (select from public.test_accounts t where t.parent_id = p_parent)
    order by s.attempt_id, r.finalized_at, p.generation
$$;

create function public.save_assessment_receipts(p_parent uuid, p_attempt uuid, p_subscription text, p_observed_at timestamptz, p_receipts jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update assessment_metrics.sources s set checked_at = p_observed_at
    where s.attempt_id = p_attempt and (s.checked_at is null or s.checked_at < p_observed_at)
      and p_observed_at <= now() and p_observed_at >= now() - interval '5 minutes'
      and exists (select from public.assessment_revenue_due(p_parent) d
        where d.attempt = p_attempt and d.subscription = p_subscription);
  if not found then return false; end if;

  insert into assessment_metrics.receipts as old (invoice, attempt_id, paid_at, net_cents)
    select x.invoice, p_attempt, x.paid_at, x.net_cents
    from jsonb_to_recordset(p_receipts) x(invoice text, paid_at timestamptz, net_cents bigint)
    join public.assessment_v2_attempts a on a.id = p_attempt
    where x.paid_at between a.started_at and p_observed_at
    on conflict (invoice) do update set net_cents = excluded.net_cents
      where old.attempt_id = excluded.attempt_id;
  return true;
end
$$;

create function public.assessment_revenue_summary(p_last_month boolean)
returns table(channel text, evidence text, landing text, paying_families bigint, first_payments bigint, net_cents bigint)
language sql stable security definer set search_path = '' as $$
  with bounds as (
    select case when p_last_month then (date_trunc('month', now() at time zone 'America/Vancouver') - interval '1 month') at time zone 'America/Vancouver'
                else now() - interval '60 days' end as since,
           case when p_last_month then date_trunc('month', now() at time zone 'America/Vancouver') at time zone 'America/Vancouver'
                else now() end as until
  ), ranked as (
    select s.channel, s.evidence, s.landing, r.net_cents, r.paid_at, r.invoice, a.parent_id,
      row_number() over (partition by a.parent_id order by r.paid_at, r.invoice) as first_ever
    from assessment_metrics.receipts r
    join assessment_metrics.sources s on s.attempt_id = r.attempt_id
    join public.assessment_v2_attempts a on a.id = s.attempt_id
    where r.net_cents > 0 and a.parent_id is not null and s.subscribed_at is not null
      and not exists (select from public.test_accounts t where t.parent_id = a.parent_id)
  ), period as (
    select ranked.*, row_number() over (partition by parent_id order by paid_at, invoice) as family_rank
    from ranked, bounds where paid_at >= since and paid_at < until
  )
  select p.channel, p.evidence, p.landing,
    count(*) filter (where family_rank = 1), count(*) filter (where first_ever = 1), sum(p.net_cents)::bigint
    from period p group by 1,2,3 order by 6 desc, 1,2,3
$$;

revoke all on function public.assessment_revenue_due(uuid), public.save_assessment_receipts(uuid,uuid,text,timestamptz,jsonb),
  public.assessment_revenue_summary(boolean) from public, anon, authenticated;
grant execute on function public.assessment_revenue_due(uuid), public.save_assessment_receipts(uuid,uuid,text,timestamptz,jsonb),
  public.assessment_revenue_summary(boolean) to service_role;
commit;

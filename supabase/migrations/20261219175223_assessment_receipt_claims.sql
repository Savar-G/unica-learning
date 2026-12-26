begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table assessment_metrics.sources add column refresh_claimed_at timestamptz;

create function assessment_metrics.eligible_plans(p_parent uuid)
returns table (attempt uuid, customer text, subscription text)
language sql stable set search_path = '' as $$
  select distinct on (s.attempt_id) s.attempt_id, c.stripe_customer_id, p.subscription_id
    from assessment_metrics.sources s
    join public.assessment_v2_attempts a on s.attempt_id = a.id
    join public.report_checkout_acceptance r on r.attempt_id = a.id and r.child_id = a.child_id
    join public.card_setups c on c.id = r.card_setup_id and c.parent_id = a.parent_id and c.child_id = a.child_id
    join public.plan_starts p on p.card_setup_id = r.card_setup_id and p.parent_id = a.parent_id
      and p.start_key = 'report-plan-' || r.id || '-' || p.generation
    where a.parent_id = p_parent and s.subscribed_at is not null
      and not exists (select from public.child_deletions x where x.child_id = a.child_id)
      and r.finalized_at is not null and r.voided_at is null
      and p.purpose = 'initial' and p.state = 'started' and p.subscription_id is not null
      and not exists (select from public.test_accounts t where t.parent_id = p_parent)
    order by s.attempt_id, r.finalized_at, p.generation
$$;
revoke all on function assessment_metrics.eligible_plans(uuid) from public, anon, authenticated, service_role;

-- compat: Same return columns. Reserve a refresh before any Stripe read, including failed reads.
create or replace function public.assessment_revenue_due(p_parent uuid)
returns table (attempt uuid, customer text, subscription text, observed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  -- Parent and child deletion requests take a conflicting parent lock.
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return; end if;

  return query
    update assessment_metrics.sources s set refresh_claimed_at = now()
    from assessment_metrics.eligible_plans(p_parent) e
    where s.attempt_id = e.attempt
      and (s.checked_at is null or s.checked_at < now() - interval '6 hours')
      and (s.refresh_claimed_at is null or s.refresh_claimed_at < now() - interval '6 hours')
    returning e.attempt, e.customer, e.subscription, s.refresh_claimed_at;
end
$$;

-- compat: Retain the boolean result. Consume only the matching claim and recheck deletion after provider I/O.
create or replace function public.save_assessment_receipts(p_parent uuid, p_attempt uuid, p_subscription text, p_observed_at timestamptz, p_receipts jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return false; end if;

  update assessment_metrics.sources s set checked_at = p_observed_at, refresh_claimed_at = null
    where s.attempt_id = p_attempt and s.refresh_claimed_at = p_observed_at
      and p_observed_at between now() - interval '5 minutes' and now()
      and exists (select from assessment_metrics.eligible_plans(p_parent) e
        where e.attempt = p_attempt and e.subscription = p_subscription);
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

commit;

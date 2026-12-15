-- The 15-minute next-book cron reads placement state. Its only write is one
-- private monitoring row, with no attempt, child, parent or answer identifiers.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table workbook_ops.start_alert_state (
  singleton boolean primary key default true check (singleton),
  checked_at timestamptz,
  pending integer not null default 0,
  notified_at timestamptz
);
alter table workbook_ops.start_alert_state enable row level security;
revoke all on workbook_ops.start_alert_state from public, anon, authenticated, service_role;
insert into workbook_ops.start_alert_state default values;

create function public.claim_workbook_start_alerts(p_report_enabled boolean)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '500ms' as $$
declare
  prior workbook_ops.start_alert_state;
  due integer;
  oldest interval;
  transition text := 'unchanged';
  checked timestamptz := now();
begin
  -- Serialize overlapping checks without taking any locks on family rows.
  select * into strict prior from workbook_ops.start_alert_state where singleton for update;
  checked := greatest(checked, prior.checked_at);

  -- The current completed placement supersedes earlier ones. Match the start
  -- writer, including a previously ineligible family that has since joined v2.
  with enrolled as (
    select parent_id, min(since) as since, bool_or(is_test) as is_test from (
      select parent_id, marked_at as since, true as is_test from public.test_accounts
      union all
      select parent_id, added_at, false from public.workbook_v2_families
    ) members group by parent_id
  ), eligible as (
    select greatest(a.completed_at, a.claimed_at, e.since) as ready_at
    from enrolled e
    join public.parents p on p.id = e.parent_id and p.deletion_requested_at is null
    join public.children c on c.parent_id = p.id
    cross join lateral public.report_checkout_latest(p.id, c.id) a
    join public.bank_levels l on l.id = a.result #>> '{start,levelId}' and l.status = 'live'
    where not a.report_only and (a.start_outcome is null or a.start_outcome = 'not-test-family')
      and a.result->>'status' in ('placed','early-sign') and a.result #>> '{start,topicId}' is not null
      and greatest(a.completed_at, a.claimed_at, e.since) <= checked - interval '15 minutes'
      and not exists (select 1 from public.family_deletions where parent_id = p.id)
      and not exists (select 1 from public.child_deletions where child_id = c.id)
      and not exists (select 1 from public.workbooks where child_id = c.id)
      and not exists (select 1 from public.child_bank_state where child_id = c.id)
      and not exists (select 1 from public.card_setups where child_id = c.id and card_saved_at is not null)
      -- rushDuringReportRollout and REPORT_RUSH_RULE. Retakes always decide.
      and not (p_report_enabled and e.is_test and a.retake_of is null and exists (
        select 1 from public.assessment_v2_answers r where r.attempt_id = a.id
        having count(*) >= 15 and 2 * count(*) filter (where not r."right" and r.time_ms < 4000) >= count(*)
      ))
  )
  select count(*)::integer, checked - min(ready_at) into due, oldest from eligible;

  if due > 0 and (prior.pending = 0 or prior.notified_at <= checked - interval '24 hours') then
    transition := 'opened';
  elsif due = 0 and prior.pending > 0 then
    transition := 'recovered';
  end if;
  update workbook_ops.start_alert_state set pending = due, checked_at = checked,
    notified_at = case when transition = 'opened' then checked else prior.notified_at end
    where singleton;
  return jsonb_build_object('state', transition, 'count', due,
    'oldest_minutes', case when due = 0 then 0 when oldest >= interval '1 day' then 1440
      when oldest >= interval '6 hours' then 360 when oldest >= interval '1 hour' then 60 else 15 end,
    'missed', coalesce(prior.checked_at < checked - interval '45 minutes', false));
end $$;
revoke all on function public.claim_workbook_start_alerts(boolean) from public, anon, authenticated;
grant execute on function public.claim_workbook_start_alerts(boolean) to service_role;
commit;

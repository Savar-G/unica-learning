-- UNI-369. Run as an authorized operator. The first view of each report
-- fixes its cohort. Later views after purchase cannot remove a conversion.
-- The operator query owns the window, including for exact-key starts.
-- Use elapsed UTC hours so the client session time zone cannot shift it.
with first_view as (
  select distinct on (report_key) report_key, status, modifiers, created_at
  from public.report_events
  where event = 'report_viewed'
  order by report_key, created_at, id
), cohort as (
  select v.status, exists (
    select 1 from public.report_events e
    join public.report_event_keys k on k.report_key = e.report_key
    join public.assessment_v2_attempts a on a.id = k.attempt_id
    -- An older session can credit a prior report for the same child. The
    -- event copies the exact acceptance timestamp, even for that fallback.
    join public.report_checkout_acceptance r on r.child_id = a.child_id
      and r.accepted_at = e.created_at and r.voided_at is null
    where e.report_key = v.report_key and e.event = 'report_plan_started'
      and e.created_at between v.created_at and v.created_at + interval '336 hours'
  ) as converted
  from first_view v
  where v.status <> 'clear' and not ('already-has-plan' = any(v.modifiers))
)
select status, count(*) as reports_viewed,
  count(*) filter (where converted) as plans_started,
  (count(*) filter (where converted))::numeric / count(*) as conversion_rate
from cohort
group by status
order by status;

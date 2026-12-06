-- UNI-369. Run as an authorized operator. The first view of each report
-- fixes its cohort. Later views after purchase cannot remove a conversion.
with first_view as (
  select distinct on (report_key) report_key, status, modifiers, created_at
  from public.report_events
  where event = 'report_viewed'
  order by report_key, created_at, id
), cohort as (
  select v.status, exists (
    select 1 from public.report_events e
    where e.report_key = v.report_key and e.event = 'report_plan_started'
      and e.created_at between v.created_at and v.created_at + interval '14 days'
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

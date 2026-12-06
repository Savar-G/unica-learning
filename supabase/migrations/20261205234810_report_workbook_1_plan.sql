-- The report's pre-purchase Workbook 1 inputs. This table already has service-only
-- grants, family and child write fences, and cascades for both owners.
alter table public.assessment_v2_attempts
  add column workbook_1_plan jsonb,
  add column workbook_1_plan_claimed_at timestamptz;

-- The caller first validates the stored plan. Only replace the exact value it
-- found unusable, since another request may have repaired the row in the meantime.
create function public.claim_report_workbook_1_plan(
  p_attempt uuid, p_parent uuid, p_child uuid, p_previous jsonb default null
) returns timestamptz
language sql
set search_path = ''
as $$
  update public.assessment_v2_attempts
  set workbook_1_plan = null,
      workbook_1_plan_claimed_at = clock_timestamp()
  where id = p_attempt and parent_id = p_parent and child_id = p_child and status = 'completed'
    and nullif(workbook_1_plan, 'null'::jsonb) is not distinct from p_previous
    and (workbook_1_plan_claimed_at is null or workbook_1_plan_claimed_at <= clock_timestamp() - interval '60 seconds')
  returning workbook_1_plan_claimed_at;
$$;

revoke all on function public.claim_report_workbook_1_plan(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.claim_report_workbook_1_plan(uuid, uuid, uuid, jsonb) to service_role;

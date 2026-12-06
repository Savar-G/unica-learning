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
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_claimed_at timestamptz;
begin
  if not exists (
    select 1 from public.assessment_v2_attempts
    where id = p_attempt and parent_id = p_parent and child_id = p_child and status = 'completed'
  ) then return null; end if;

  -- The attempt's write triggers also take this lock. Take it before the attempt, as claim retry does.
  perform public.assert_family_writable(p_parent);
  update public.assessment_v2_attempts
  set workbook_1_plan = null,
      workbook_1_plan_claimed_at = clock_timestamp()
  where id = p_attempt and parent_id = p_parent and child_id = p_child and status = 'completed'
    and nullif(workbook_1_plan, 'null'::jsonb) is not distinct from p_previous
    and (workbook_1_plan_claimed_at is null or workbook_1_plan_claimed_at <= clock_timestamp() - interval '60 seconds')
  returning workbook_1_plan_claimed_at into v_claimed_at;
  return v_claimed_at;
end;
$$;

-- Save the plan or release a failed build (no p_plan) under the same lease.
create function public.finish_report_workbook_1_plan(
  p_attempt uuid, p_parent uuid, p_child uuid, p_claimed_at timestamptz, p_plan jsonb default null
) returns boolean
language plpgsql security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.assessment_v2_attempts
    where id = p_attempt and parent_id = p_parent and child_id = p_child and status = 'completed'
      and workbook_1_plan is null and workbook_1_plan_claimed_at = p_claimed_at
  ) then return false; end if;

  perform public.assert_family_writable(p_parent);
  update public.assessment_v2_attempts
  set workbook_1_plan = p_plan, workbook_1_plan_claimed_at = null
  where id = p_attempt and parent_id = p_parent and child_id = p_child and status = 'completed'
    and workbook_1_plan is null and workbook_1_plan_claimed_at = p_claimed_at;
  return found;
end;
$$;

revoke all on function public.claim_report_workbook_1_plan(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.finish_report_workbook_1_plan(uuid, uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.claim_report_workbook_1_plan(uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.finish_report_workbook_1_plan(uuid, uuid, uuid, timestamptz, jsonb) to service_role;

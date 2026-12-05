-- The report's pre-purchase Workbook 1 inputs. This table already has service-only
-- grants, family and child write fences, and cascades for both owners.
alter table public.assessment_v2_attempts
  add column workbook_1_plan jsonb,
  add column workbook_1_plan_claimed_at timestamptz;

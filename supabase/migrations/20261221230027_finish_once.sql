-- Two finishes of one test at the same instant both got 'done' from complete_test, so both paid for a report. The second
-- one waits for the row lock, then finds no test in progress. Here it gets 'changed', which makes the site read the test
-- again and see it as already finished. complete_test stays for the site that is live when this runs.
create function public.complete_test_v2(p_assessment uuid, p_completed_at timestamptz, p_placement jsonb, p_help text, p_answers jsonb)
returns text language plpgsql set search_path = '' as $$
begin
  perform 1 from public.assessments where id = p_assessment and status = 'in_progress' for update;
  if not found then return 'changed'; end if;
  if (select coalesce(jsonb_agg(jsonb_build_array(question_id, response, time_ms) order by position), '[]'::jsonb)
      from public.answers where assessment_id = p_assessment) is distinct from p_answers then
    return 'changed';
  end if;
  update public.assessments set
    status = 'completed',
    completed_at = p_completed_at,
    route = p_placement->>'route',
    placement = p_placement,
    help = p_help
  where id = p_assessment and status = 'in_progress';
  return 'done';
end $$;
revoke all on function public.complete_test_v2(uuid, timestamptz, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.complete_test_v2(uuid, timestamptz, jsonb, text, jsonb) to service_role;

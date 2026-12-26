-- compat: The worker still receives a nullable timestamptz for the same parent UUID.
create or replace function public.family_last_activity(p uuid) returns timestamptz
language sql security definer set search_path = '' as $$
  select max(activity.at) from (
    select greatest(started_at, completed_at, last_answer_at) as at from public.assessments where parent_id = p
    union all select answer.created_at from public.answers answer
      join public.assessments a on a.id = answer.assessment_id where a.parent_id = p
    union all select f.started_at from public.assessment_facts f
      join public.assessments a on a.id = f.assessment_id where a.parent_id = p
    union all select f.created_at from public.fact_answers f
      join public.assessments a on a.id = f.assessment_id where a.parent_id = p
    union all select greatest(started_at, completed_at, last_answer_at,
      case
        when facts is null then null
        when facts_start ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
          and pg_input_is_valid(facts_start, 'timestamptz')
          and (answers = '[]'::jsonb or answer_ms between '0'::jsonb and '610000'::jsonb)
        then facts_start::timestamptz + coalesce(answer_ms::double precision, 0) * interval '1 millisecond'
        else resume_until
      end)
      from (
        select started_at, completed_at, last_answer_at, resume_until, facts,
          facts->>'startedAt' as facts_start, facts #> '{session,answers}' as answers,
          facts #> '{session,answers,-1,atMs}' as answer_ms
        from public.assessment_v2_attempts where parent_id = p
      ) attempts
    union all select answer.answered_at from public.assessment_v2_answers answer
      join public.assessment_v2_attempts a on a.id = answer.attempt_id where a.parent_id = p
  ) activity;
$$;

-- compat: The free-test check keeps its UUID argument, nullable boolean result and UTC deadline.
create or replace function public.family_retention_due(p uuid) returns boolean
language sql security definer set search_path = '' set timezone = 'UTC' as $$
  select not exists(select 1 from public.admin_users where user_id = p)
    and not exists(select 1 from public.card_setups where parent_id = p and card_saved_at is not null)
    and not exists(select 1 from public.family_card_operations where parent_id = p)
    and public.family_last_activity(p) + interval '12 months' <= now();
$$;

revoke all on function public.family_last_activity(uuid), public.family_retention_due(uuid) from public, anon, authenticated;
grant execute on function public.family_last_activity(uuid), public.family_retention_due(uuid) to service_role;

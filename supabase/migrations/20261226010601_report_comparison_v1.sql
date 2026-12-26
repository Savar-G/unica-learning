create function public.report_comparison_v1(p_assessment uuid, p_cutoff timestamptz)
returns json
language sql stable security invoker
set search_path = ''
as $$
  with subject as (
    select child_id, placement -> 'grade' as grade
    from public.assessments
    where id = p_assessment and status = 'completed' and completed_at <= p_cutoff
  ), completed_tests as materialized (
    select a.id, a.child_id, a.status, a.placement -> 'grade' as grade, p.email,
      date_trunc('milliseconds', a.completed_at at time zone 'UTC') as completed,
      (
        p.id is not null and p.email is not null
        and a.completed_at >= timestamptz '1970-01-01 00:00:00+00' and isfinite(a.completed_at)
        and jsonb_typeof(a.placement) is not distinct from 'object'
        and jsonb_typeof(a.placement -> 'grade') is not distinct from 'number'
        and a.placement ->> 'grade' ~ '^([0-9]|1[0-2])$'
        and coalesce(jsonb_typeof(a.placement -> 'workingLevel'), '') in ('number', 'null')
        and jsonb_typeof(a.placement -> 'levels') is not distinct from 'array'
        and jsonb_typeof(a.placement -> 'flags') is not distinct from 'array'
      ) as complete
    from public.assessments a
    left join public.parents p on p.id = a.parent_id
    where a.status = 'completed' and a.completed_at <= p_cutoff
  ), ranked as (
    select t.*, row_number() over (partition by child_id order by completed desc, id desc) as position
    from completed_tests t
  ), peers as (
    select r.*, s.child_id as subject_child
    from ranked r cross join subject s
    where not exists (select 1 from completed_tests where complete is not true) and (
      r.id = p_assessment or
      (r.position = 1 and (r.child_id = s.child_id or r.grade = s.grade))
    )
    order by r.id
    limit 10001
  )
  select case when (select count(*) from peers) between 1 and 10000 then (
    select json_build_object(
      'cutoffMs', extract(epoch from p_cutoff) * 1000,
      'subjectChildId', (select child_id from subject),
      'latestId', max(p.id::text) filter (where p.child_id = subject_child and position = 1),
      'count', count(*),
      'tests', json_agg(json_build_object(
        'id', p.id, 'childId', p.child_id, 'status', p.status, 'completedMs', extract(epoch from completed) * 1000, 'email', p.email,
        'grade', p.grade, 'workingLevel', a.placement -> 'workingLevel',
        'levels', a.placement -> 'levels', 'flags', a.placement -> 'flags'
      ) order by p.id)
    )
    from peers p
    left join public.assessments a on a.id = p.id
  ) end
$$;

revoke all on function public.report_comparison_v1(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.report_comparison_v1(uuid, timestamptz) to service_role;

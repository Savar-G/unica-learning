alter table public.assessment_v2_attempts
  add column retake_of uuid references public.assessment_v2_attempts(id) on delete cascade,
  add column rushed_seen_at timestamptz;

-- A finished retake keeps its slot. An expired retake releases it.
create unique index assessment_v2_one_open_or_finished_retake
  on public.assessment_v2_attempts (retake_of)
  where retake_of is not null and status in ('in_progress', 'completed');

create function public.report_retake_status(p_parent uuid, p_attempt uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'latest', latest.id,
    'seen', source.rushed_seen_at is not null,
    'openId', (
      select r.id from public.assessment_v2_attempts r
      where r.retake_of = source.id and r.status = 'in_progress' and r.resume_until >= statement_timestamp()
      limit 1
    ),
    'available', source.id = latest.id
      and source.retake_of is null
      and source.result->>'status' in ('placed','early-sign')
      and not exists (
        select 1 from public.assessment_v2_attempts r where r.retake_of = source.id and r.status = 'completed'
      ) and not exists (
        select 1 from public.assessment_v2_attempts r where r.child_id = source.child_id
          and r.status = 'in_progress' and r.resume_until >= statement_timestamp() and r.retake_of is distinct from source.id
      ) and not exists (
        select 1 from public.report_checkout_acceptance c where c.attempt_id = source.id and c.voided_at is null
      )
  )
  from public.assessment_v2_attempts source
  cross join lateral (
    select a.id from public.assessment_v2_attempts a
    where a.child_id = source.child_id and a.parent_id = p_parent and a.status = 'completed'
    order by a.completed_at desc nulls last, a.id desc limit 1
  ) latest
  where source.id = p_attempt and source.parent_id = p_parent and source.status = 'completed'
    and source.child_id is not null;
$$;

create function public.start_report_retake(
  p_parent uuid, p_attempt uuid, p_access_token_hash text, p_seed integer,
  p_rules_version text, p_rules jsonb, p_ladder_versions jsonb
)
returns uuid language plpgsql set search_path = '' as $$
declare
  source public.assessment_v2_attempts;
  open_test public.assessment_v2_attempts;
  now_at timestamptz;
  started uuid;
  retake_report_only boolean;
begin
  select * into source from public.assessment_v2_attempts
  where id = p_attempt and parent_id = p_parent and status = 'completed';
  if not found or source.child_id is null or source.retake_of is not null then return null; end if;
  perform 1 from public.parents where id = p_parent and deletion_requested_at is null for share;
  if not found then return null; end if;
  perform 1 from public.children where id = source.child_id and parent_id = p_parent for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = source.child_id) then return null; end if;
  if not exists (select 1 from public.test_accounts where parent_id = p_parent) then return null; end if;

  now_at := clock_timestamp();
  -- Expire before taking the checkout lock. Completion holds its attempt row
  -- before it takes that lock, so this update must never wait in reverse order.
  update public.assessment_v2_attempts set status = 'expired'
    where parent_id = p_parent and child_id = source.child_id
      and status = 'in_progress' and resume_until < now_at;

  perform pg_advisory_xact_lock(hashtextextended('report-checkout:' || source.child_id::text, 0));
  if (public.report_retake_status(p_parent, p_attempt)->>'available') is distinct from 'true' then return null; end if;

  select * into open_test from public.assessment_v2_attempts
    where parent_id = p_parent and child_id = source.child_id and status = 'in_progress'
    order by started_at desc, id desc limit 1;
  if found then
    -- Do not turn an unrelated open assessment into a retake.
    if open_test.retake_of = source.id then return open_test.id; end if;
    return null;
  end if;

  -- Same rule as starting a test: a child who has since got a v2 book or a plan gets a report only, whatever the source said.
  retake_report_only := exists (select 1 from public.workbooks where parent_id = p_parent and child_id = source.child_id and generator = 'v2')
    or exists (select 1 from public.child_bank_state where parent_id = p_parent and child_id = source.child_id);

  insert into public.assessment_v2_attempts (
    parent_id, child_id, claimed_at, report_only, access_token_hash, grade, seed, rules_version, rules,
    ladder_versions, started_at, resume_until, retake_of
  ) values (
    p_parent, source.child_id, now_at, retake_report_only, p_access_token_hash, source.grade, p_seed, p_rules_version,
    p_rules, p_ladder_versions, now_at, now_at + interval '24 hours', source.id
  ) returning id into started;
  return started;
end;
$$;

revoke all on function public.report_retake_status(uuid, uuid) from public, anon, authenticated;
revoke all on function public.start_report_retake(uuid, uuid, text, integer, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.report_retake_status(uuid, uuid) to service_role;
grant execute on function public.start_report_retake(uuid, uuid, text, integer, text, jsonb, jsonb) to service_role;

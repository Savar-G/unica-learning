-- UNI-284 follow-up: atomic, monotonic compare-and-save RPC for founder sign-offs.
-- Service-role only: browser roles (public, anon, authenticated) have no execute grant.
create or replace function public.save_curriculum_signoffs(
  p_level text,
  p_scope text,
  p_founder text,
  p_topic_numbers integer[],
  p_approved boolean,
  p_note text,
  p_expected_updated_at timestamptz,
  p_actor_id uuid,
  p_actor_email text
) returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current timestamptz;
  v_max_all timestamptz;
  v_now timestamptz;
  v_is_bulk boolean;
begin
  if p_topic_numbers is null or coalesce(array_length(p_topic_numbers, 1), 0) = 0 then
    raise exception 'curriculum_empty_topics' using errcode = '22023';
  end if;

  -- Serialize all sign-off writes for one (level, founder), including inserts of new rows.
  perform pg_advisory_xact_lock(hashtext('bank_curriculum_signoffs:' || p_level || ':' || p_founder));

  v_is_bulk := (p_scope = 'topic' and array_length(p_topic_numbers, 1) > 1);

  if v_is_bulk then
    select max(updated_at) into v_current
    from public.bank_curriculum_signoffs
    where level = p_level and scope = 'topic' and founder = p_founder;
  else
    select updated_at into v_current
    from public.bank_curriculum_signoffs
    where level = p_level and scope = p_scope and topic_number = p_topic_numbers[1] and founder = p_founder;
  end if;

  if v_current is distinct from p_expected_updated_at then
    raise exception 'curriculum_stale' using errcode = 'PT409';
  end if;

  select max(updated_at) into v_max_all
  from public.bank_curriculum_signoffs
  where level = p_level and founder = p_founder;

  v_now := greatest(clock_timestamp(), coalesce(v_max_all + interval '1 microsecond', clock_timestamp()));

  insert into public.bank_curriculum_signoffs (
    level, scope, topic_number, founder, approved, note, updated_by, updated_by_email, updated_at
  )
  select
    p_level, p_scope, t, p_founder, p_approved, coalesce(p_note, ''), p_actor_id, coalesce(p_actor_email, ''), v_now
  from unnest(p_topic_numbers) as t
  on conflict (level, scope, topic_number, founder) do update
  set
    approved = excluded.approved,
    note = case when v_is_bulk then public.bank_curriculum_signoffs.note else excluded.note end,
    updated_by = excluded.updated_by,
    updated_by_email = excluded.updated_by_email,
    updated_at = excluded.updated_at;

  return v_now;
end;
$$;

revoke all on function public.save_curriculum_signoffs(text, text, text, integer[], boolean, text, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function public.save_curriculum_signoffs(text, text, text, integer[], boolean, text, timestamptz, uuid, text) to service_role;

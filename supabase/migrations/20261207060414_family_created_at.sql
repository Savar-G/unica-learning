-- compat: Existing create_family callers still read status and child. The created_at JSON key is additive.
-- The phone and interests overloads return this same JSON and keep their existing grants.
-- Signup uses the timestamp from the insert to select its cohort without a second read.
create or replace function public.create_family(
  p_parent uuid,
  p_name text,
  p_email text,
  p_postal text,
  p_source jsonb,
  p_child_name text,
  p_child_grade smallint,
  p_child_province text
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  new_child uuid;
  parent_created_at timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('public.create_family', 0));
  if exists (select 1 from public.parents where id = p_parent) then
    return jsonb_build_object('status', 'exists');
  end if;
  if exists (select 1 from public.family_deletions where parent_id = p_parent) then
    return jsonb_build_object('status', 'unavailable');
  end if;
  if (select count(*) from public.parents where created_at > now() - interval '10 minutes') >= 20 then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into public.parents (id, name, email, postal, source)
    values (p_parent, p_name, p_email, p_postal, coalesce(p_source, '{}'::jsonb))
    returning created_at into parent_created_at;
  insert into public.children (parent_id, first_name, grade, province)
    values (p_parent, p_child_name, p_child_grade, p_child_province)
    returning id into new_child;
  return jsonb_build_object('status', 'created', 'child', new_child, 'created_at', parent_created_at);
end $$;

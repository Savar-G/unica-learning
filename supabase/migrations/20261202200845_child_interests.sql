alter table public.children drop constraint children_interests_check,
  add constraint children_interests_check check (interests <@ array['animals', 'sports', 'games', 'space', 'music', 'art', 'nature', 'building', 'cooking', 'vehicles', 'fantasy', 'dinosaurs', 'dance', 'friends', 'mystery', 'fashion']::text[] and cardinality(interests) between 1 and 10);

-- Older cards could save up to ten interests. Leave those lists intact on
-- unrelated edits, while applying the new limit to inserts and changed lists.
create function public.check_child_interest_count() returns trigger
language plpgsql set search_path = '' as $$
begin
  if cardinality(new.interests) > 3 then
    if tg_op = 'INSERT' or new.interests is distinct from old.interests then
      raise exception 'Choose up to three interests' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger check_child_interest_count before insert or update of interests
on public.children for each row execute function public.check_child_interest_count();

create function public.create_family(
  p_parent uuid,
  p_name text,
  p_email text,
  p_postal text,
  p_source jsonb,
  p_child_name text,
  p_child_grade smallint,
  p_child_province text,
  p_phone text,
  p_interests text[]
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  result jsonb;
begin
  if cardinality(p_interests) not between 1 and 3 then
    raise exception 'Invalid interests' using errcode = '22023';
  end if;
  result := public.create_family(
    p_parent, p_name, p_email, p_postal, p_source,
    p_child_name, p_child_grade, p_child_province, p_phone
  );
  if result->>'status' = 'created' then
    update public.children set interests = p_interests where id = (result->>'child')::uuid and parent_id = p_parent;
  end if;
  return result;
end $$;

revoke all on function public.create_family(uuid, text, text, text, jsonb, text, smallint, text, text, text[])
  from public, anon, authenticated;
grant execute on function public.create_family(uuid, text, text, text, jsonb, text, smallint, text, text, text[])
  to service_role;

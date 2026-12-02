-- Register the exact v2 input path before Storage can accept it. This procedure uses the
-- parent and child locks of the allocator so a superseded path cannot pass the upload check.
create function public.fence_v2_workbook_input() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  p uuid;
  w uuid;
  c uuid;
begin
  if new.bucket_id <> 'workbook-pages'
    or new.name !~* '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9]{64}[.]json$' then
    return new;
  end if;
  p := split_part(new.name, '/', 1)::uuid;
  w := split_part(new.name, '/', 2)::uuid;
  perform public.assert_family_writable(p);

  select a.child_id into c from public.workbook_v2_allocations a
    where a.parent_id = p and a.workbook_id = w;
  if not found then
    select b.child_id into c from public.workbooks b
      where b.parent_id = p and b.id = w and b.generator = 'v2' and b.input_path = new.name;
  end if;
  if c is null then
    raise exception 'v2_input_path_not_reserved' using errcode = '55000';
  end if;

  perform 1 from public.children where parent_id = p and id = c for no key update;
  if not found or exists (select 1 from public.child_deletions where parent_id = p and child_id = c) then
    raise exception 'child_unavailable' using errcode = '55000';
  end if;
  if not exists (select 1 from public.workbook_v2_allocations a
      where a.parent_id = p and a.child_id = c and a.workbook_id = w and a.input_path = new.name)
    and not exists (select 1 from public.workbooks b
      where b.parent_id = p and b.child_id = c and b.id = w and b.generator = 'v2' and b.input_path = new.name) then
    raise exception 'v2_input_path_not_reserved' using errcode = '55000';
  end if;
  return new;
end $$;

revoke all on function public.fence_v2_workbook_input() from public, anon, authenticated, service_role;
create trigger fence_v2_workbook_input before insert or update on storage.objects
  for each row execute function public.fence_v2_workbook_input();

-- UNI-327: a book shorter than 7 days has no Day 7. Its snapshot day (the printed day whose required pages claim the next
-- book) is its last day: the manifest's snapshotDay is least(7, its last day) and must be one of its days
-- (snapshotDayOf / snapshotDayProblem in src/lib/workbook-print-contract.ts). A book of 7 days or more still names Day 7,
-- so it is read exactly as before. A short book stored with snapshotDay 7 still has no trigger day (NULL), as before.
-- The function keeps its name, signature, SECURITY DEFINER and privileges, so its callers (the claim, the reminder and
-- family queues, the receipt check) need no change. A test workbook's level test is still Day 7.
create or replace function public._workbook_scan_day7(p_book uuid) returns uuid[]
language plpgsql stable security definer set search_path='' as $$
declare w public.workbooks; d jsonb; n jsonb; pg public.workbook_pages; seen integer[]:='{}'; day_numbers integer[]:='{}';
  required uuid[]:='{}'; snapshot_day integer; day7 jsonb;
begin
  select * into w from public.workbooks where id=p_book;
  if w.print_manifest->'version' is distinct from '1'::jsonb
    or jsonb_typeof(w.print_manifest->'snapshotDay') is distinct from 'number' or (w.print_manifest->>'snapshotDay') !~ '^[1-7]$'
    or jsonb_typeof(w.print_manifest->'curriculum') is distinct from 'object'
    or jsonb_typeof(w.print_manifest->'testWorkbook') is distinct from 'boolean'
    or jsonb_typeof(w.print_manifest->'days') is distinct from 'array' then return null; end if;
  snapshot_day:=(w.print_manifest->>'snapshotDay')::integer;
  if exists(select 1 from public.workbook_pages where workbook_id=w.id group by page_number having count(*)<>1) then return null; end if;
  for d in select value from jsonb_array_elements(w.print_manifest->'days') loop
    if jsonb_typeof(d->'day') is distinct from 'number' or (d->>'day') !~ '^[1-9][0-9]{0,3}$'
      or jsonb_typeof(d->'pages') is distinct from 'array' then return null; end if;
    if (d->>'day')::integer=any(day_numbers) or jsonb_array_length(d->'pages')=0 then return null; end if;
    day_numbers:=array_append(day_numbers,(d->>'day')::integer);
    for n in select value from jsonb_array_elements(d->'pages') loop
      if jsonb_typeof(n)<>'number' or n::text !~ '^[1-9][0-9]{0,5}$' or n::text::integer=any(seen) then return null; end if;
      select * into pg from public.workbook_pages where workbook_id=w.id and parent_id=w.parent_id and page_number=n::text::integer;
      if not found or pg.day_label is distinct from 'Day '||(d->>'day') or pg.page_type in ('cover','how-plan','back-cover','blank')
        or not exists(select 1 from public.workbook_questions where page_id=pg.id and parent_id=w.parent_id) then return null; end if;
      seen:=array_append(seen,n::text::integer);
      if (d->>'day')::integer=snapshot_day then required:=array_append(required,pg.id); end if;
      if d->'day'='7'::jsonb then day7:=d->'pages'; end if;
    end loop;
  end loop;
  -- Day 7, or the last day of a book shorter than 7 days.
  if snapshot_day<>least(7,(select max(x) from unnest(day_numbers) x)) or cardinality(required)=0 then return null; end if;
  if w.print_manifest->'testWorkbook'='true'::jsonb then
    if w.print_manifest->'levelTest'->'day' is distinct from '7'::jsonb
      or w.print_manifest->'levelTest'->'pages' is distinct from day7 then return null; end if;
  elsif w.print_manifest->'levelTest' is distinct from 'null'::jsonb then return null; end if;
  return required;
end $$;

revoke all on function public._workbook_scan_day7(uuid) from public,anon,authenticated,service_role;

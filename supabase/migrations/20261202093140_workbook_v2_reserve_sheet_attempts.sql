-- UNI-247. Extend the allocator from 20261202090000 without changing either caller protocol.
-- The child lock is already held. Check before assigning a number or deleting a replaced allocation.
do $migration$
declare
  definition text := pg_get_functiondef('public.allocate_v2_workbook(jsonb)'::regprocedure);
  previous text := $old$    delete from public.workbook_v2_allocations where id = w_row.id;
  end if;
  if not w_existing or w_replaces then
    if split_part(p_allocation->>'inputPath', '/', 1) <> w_parent::text or split_part(p_allocation->>'inputPath', '/', 2) <> p_allocation->>'workbookId' then
      return jsonb_build_object('status', 'refused', 'reason', 'the input file is not in the workbook''s folder');
    end if;
    if not w_replaces then$old$;
  revised text := $new$  end if;
  if not w_existing or w_replaces then
    if split_part(p_allocation->>'inputPath', '/', 1) <> w_parent::text or split_part(p_allocation->>'inputPath', '/', 2) <> p_allocation->>'workbookId' then
      return jsonb_build_object('status', 'refused', 'reason', 'the input file is not in the workbook''s folder');
    end if;
    if exists (
      with requested as (
        select sheet->>'sheetId' as sheet_id, sheet->'attempt' as attempt
        from jsonb_array_elements(case
          when jsonb_typeof(p_allocation#>'{allocation,book,sheets}') = 'array'
          then p_allocation#>'{allocation,book,sheets}' else '[]'::jsonb end) as sheet
      )
      select 1
      from public.workbook_sheets issued
      join requested r on r.sheet_id = issued.sheet_id and r.attempt = to_jsonb(issued.attempt)
      where issued.child_id = w_child and issued.parent_id = w_parent
      union all
      select 1
      from public.workbook_v2_allocations pending
      cross join lateral jsonb_array_elements(case
        when jsonb_typeof(pending.allocation#>'{book,sheets}') = 'array'
        then pending.allocation#>'{book,sheets}' else '[]'::jsonb end) as sheet
      join requested r on r.sheet_id = sheet->>'sheetId' and r.attempt = sheet->'attempt'
      where pending.child_id = w_child and pending.parent_id = w_parent
        and pending.id is distinct from w_row.id
        and not exists (select 1 from public.workbooks issued where issued.id = pending.workbook_id)
    ) then
      return jsonb_build_object('status', 'refused', 'reason', 'a sheet attempt was already issued or reserved');
    end if;
    if w_replaces then
      delete from public.workbook_v2_allocations where id = w_row.id;
    else$new$;
begin
  if strpos(definition, revised) > 0 then return; end if;
  if strpos(definition, previous) = 0 or strpos(substr(definition, strpos(definition, previous) + length(previous)), previous) > 0 then
    raise exception 'Expected one workbook allocation clause from 20261202090000';
  end if;
  execute replace(definition, previous, revised);
end
$migration$;

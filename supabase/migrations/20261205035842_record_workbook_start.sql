-- UNI-325: the start a placement test writes for Workbook 1 (src/lib/workbook-v2-publish/workbook-start.ts), in one step
-- per child. Additive only; no table or existing function changes.
--   * record_workbook_start checks that this is the child's first start and inserts the child_bank_state row in one
--     transaction, under a transaction lock keyed by the child. Two first placements of one child at different levels
--     can then never both write: the second waits, sees the first row and writes nothing ('has-start'), so the child
--     never has two open levels (makeBook refuses 'several-levels').
--   * The rule, in order (startWrite in workbook-start.ts is the same rule): a v2 book of the child -> 'has-v2-book'; a
--     row of the child at this level -> 'exists' (a retry; the row stays as it is); a row at another level ->
--     'has-start'; any other book of the child -> 'v1-child'; else the row is inserted -> 'written'. Never an update.
--   * Only the service role calls it. The table's family and child write fences still apply to the insert.
create function public.record_workbook_start(p_child uuid, p_parent uuid, p_level text, p_start_sheet text, p_level_test_state text, p_pages_request text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || p_child::text, 0));
  if exists (select 1 from public.workbooks where child_id = p_child and generator = 'v2') then return 'has-v2-book'; end if;
  if exists (select 1 from public.child_bank_state where child_id = p_child and level_id = p_level) then return 'exists'; end if;
  if exists (select 1 from public.child_bank_state where child_id = p_child) then return 'has-start'; end if;
  if exists (select 1 from public.workbooks where child_id = p_child) then return 'v1-child'; end if;
  insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request)
  values (p_child, p_parent, p_level, p_start_sheet, p_level_test_state, p_pages_request)
  on conflict (child_id, level_id) do nothing;
  if not found then return 'exists'; end if;
  return 'written';
end $$;
revoke all on function public.record_workbook_start(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_workbook_start(uuid, uuid, text, text, text, text) to service_role;

-- Enforce the approved first-book reservation under the allocator's existing parent and child locks.
-- compat: Ordinary candidates have no approval field and keep the installed allocation behavior.
-- All refusals use the existing response shape.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $migration$
declare
  definition text := pg_get_functiondef('public.allocate_v2_workbook(jsonb)'::regprocedure);
  replace_anchor text := E'\n  if w_replaces then\n';
  insert_anchor text := '    insert into public.workbook_v2_allocations (parent_id, child_id, workbook_id, workbook_number, request_key, input_hash, input_path, allocated_at, allocation)';
begin
  if strpos(definition, replace_anchor) = 0
    or strpos(substr(definition, strpos(definition, replace_anchor) + length(replace_anchor)), replace_anchor) > 0
    or strpos(definition, insert_anchor) = 0
    or strpos(substr(definition, strpos(definition, insert_anchor) + length(insert_anchor)), insert_anchor) > 0 then
    raise exception 'Expected one stale replacement and one allocation insert in the v2 allocator';
  end if;
  definition := replace(definition, replace_anchor, $new$
  if w_existing
    and (w_row.allocation ? 'approval' or (p_allocation->'allocation') ? 'approval')
    and (
      w_replaces
      or w_row.allocation->'approval' is distinct from p_allocation->'allocation'->'approval'
      or w_row.request_key is distinct from p_allocation->>'requestKey'
      or exists (
        select 1 from public.workbook_v2_allocations other
        where other.input_hash = p_allocation->>'inputHash' and other.id <> w_row.id
      )
    ) then
    return jsonb_build_object('status', 'refused', 'reason', 'the approved plan does not match this workbook request');
  end if;$new$ || replace_anchor);
  execute replace(definition, insert_anchor, $new$    if (p_allocation->'allocation') ? 'approval' and w_number <> 1 then
      return jsonb_build_object('status', 'refused', 'reason', 'an approved first-book plan requires workbook number 1');
    end if;
$new$ || insert_anchor);
end
$migration$;

commit;

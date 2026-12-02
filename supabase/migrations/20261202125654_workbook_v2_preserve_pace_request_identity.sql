-- UNI-247. A stale replacement must retain the intent of the original reservation.
-- Older compact writers omit this metadata. The child lock is held until the replacement commits.
do $migration$
declare
  definition text := pg_get_functiondef('public.allocate_v2_workbook(jsonb)'::regprocedure);
  previous text := $old$    w_number := w_row.workbook_number;
  end if;
  if not w_existing or w_replaces then$old$;
  revised text := $new$    if (p_allocation->'allocation') ? 'paceRequestHash' then
      if p_allocation#>'{allocation,paceRequestHash}' is distinct from w_row.allocation->'paceRequestHash' then
        return jsonb_build_object('status', 'refused', 'reason', 'the request key was used for another book');
      end if;
    elsif w_row.allocation ? 'paceRequestHash' then
      p_allocation := jsonb_set(p_allocation, '{allocation,paceRequestHash}', w_row.allocation->'paceRequestHash');
    end if;
    w_number := w_row.workbook_number;
  end if;
  if not w_existing or w_replaces then$new$;
begin
  if strpos(definition, revised) > 0 then return; end if;
  if strpos(definition, previous) = 0 or strpos(substr(definition, strpos(definition, previous) + length(previous)), previous) > 0 then
    raise exception 'Expected one workbook replacement clause from 20261202093140';
  end if;
  execute replace(definition, previous, revised);
end
$migration$;

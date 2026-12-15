-- compat: Full publications keep their existing inputs and response shapes.
-- A completed-only check uses the same locks and authority fence as publication.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $migration$
declare
  definition text := pg_get_functiondef('public.publish_v2_workbook(jsonb)'::regprocedure);
  before_existing text := E'\n  select id, child_id, number, input_path, printed_revision into w_existing';
  existing_answer text := E'\n    return jsonb_build_object(''status'', ''existing'', ''workbookId'', w_existing.id, ''printedRevision'', w_existing.printed_revision);';
  after_existing text := E'\n  if workbook_ops.lock_v2_allocation(w_alloc.id) is not null then';
begin
  if strpos(definition, before_existing) = 0
    or strpos(substr(definition, strpos(definition, before_existing) + length(before_existing)), before_existing) > 0
    or strpos(definition, existing_answer) <= strpos(definition, before_existing)
    or strpos(substr(definition, strpos(definition, existing_answer) + length(existing_answer)), existing_answer) > 0
    or strpos(definition, after_existing) <= strpos(definition, existing_answer)
    or strpos(substr(definition, strpos(definition, after_existing) + length(after_existing)), after_existing) > 0 then
    raise exception 'Expected one completed retry branch in the installed v2 publisher';
  end if;
  definition := replace(definition, before_existing, $exact$
  if p_payload ? 'confirmApproved' and (
    not (w_alloc.allocation ? 'approval')
    or p_payload #>> '{confirmApproved,parentId}' is distinct from w_parent::text
    or p_payload #>> '{confirmApproved,requestKey}' is distinct from w_alloc.request_key
    or p_payload #>> '{confirmApproved,inputDigest}' is distinct from w_alloc.allocation->>'inputDigest'
  ) then
    return jsonb_build_object('status', 'refused', 'reason', 'the book does not match its allocation');
  end if;
$exact$ || before_existing);
  definition := replace(definition, existing_answer, $confirmed$
    if p_payload ? 'confirmApproved' then
      return jsonb_build_object('status', 'existing', 'workbookId', w_existing.id,
        'printedRevision', w_existing.printed_revision, 'confirmedApproved', true);
    end if;
$confirmed$ || existing_answer);
  execute replace(definition, after_existing, $completed$
  if p_payload ? 'confirmApproved' then
    return jsonb_build_object('status', 'refused', 'reason', 'the approved book is not published');
  end if;
$completed$ || after_existing);
end
$migration$;

commit;

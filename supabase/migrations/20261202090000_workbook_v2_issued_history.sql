-- Match the set of issued revisions, including books that publish after a higher number.
-- The allocate and publish functions call this under the existing parent and child locks.
create or replace function public.workbook_v2_history_version(p_child uuid, p_parent uuid)
returns text language sql stable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(string_agg(
    number::text || ':' || id::text || ':' || coalesce(printed_revision, ''), E'\n' order by number
  ), ''), 'UTF8')), 'hex')
  from public.workbooks
  where child_id = p_child and parent_id = p_parent and generator = 'v2'
$$;

revoke all on function public.workbook_v2_history_version(uuid, uuid) from public, anon, authenticated;

-- Keep the allocation under its existing size limit. The saved input holds the compact history.
-- Only an unpublished plan with a stale version can be replaced. Its book number and tokens stay reserved.
create or replace function public.allocate_v2_workbook(p_allocation jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w_child uuid := (p_allocation->>'childId')::uuid;
  w_parent uuid;
  w_row public.workbook_v2_allocations;
  w_number integer;
  w_version text;
  w_requested_version text := p_allocation->'allocation'->>'historyVersion';
  w_existing boolean;
  w_replaces boolean := false;
begin
  select parent_id into w_parent from public.children where id = w_child;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the child is not known'); end if;
  perform 1 from public.parents where id = w_parent for share;
  select parent_id into w_parent from public.children where id = w_child for no key update;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the child is not known'); end if;
  if not exists (select 1 from public.test_accounts where parent_id = w_parent) then
    return jsonb_build_object('status', 'refused', 'reason', 'v2 books are only for test families');
  end if;
  select * into w_row from public.workbook_v2_allocations
    where request_key = p_allocation->>'requestKey' or input_hash = p_allocation->>'inputHash' order by created_at limit 1;
  w_existing := found;
  if w_existing and (w_row.child_id <> w_child or w_row.parent_id <> w_parent) then
    return jsonb_build_object('status', 'refused', 'reason', 'the request key belongs to another child');
  end if;
  -- Old callers send neither field. A compact plan must carry its version.
  if w_requested_version is null and (p_allocation->'allocation') ?| array['historyVersion', 'inputDigest'] then
    return jsonb_build_object('status', 'refused', 'reason', 'the issued workbook history changed');
  end if;
  if w_requested_version is not null then
    w_version := public.workbook_v2_history_version(w_child, w_parent);
    if w_requested_version <> w_version and not w_existing then
      return jsonb_build_object('status', 'refused', 'reason', 'the issued workbook history changed');
    end if;
    if w_requested_version = w_version and (
        jsonb_typeof(p_allocation->'allocation'->'inputDigest') is distinct from 'string'
        or p_allocation->'allocation'->>'inputDigest' !~ '^[0-9a-f]{64}$'
        or (p_allocation->'allocation'->'book') ? 'history'
        or p_allocation->>'inputPath' is distinct from w_parent::text || '/' ||
          (p_allocation->>'workbookId') || '/' || (p_allocation->>'inputHash') || '.json'
      ) then
      return jsonb_build_object('status', 'refused', 'reason', 'the saved input does not match its allocation');
    end if;
    w_replaces := w_existing and w_requested_version = w_version
      and w_row.allocation->>'historyVersion' is distinct from w_version
      and w_row.request_key = p_allocation->>'requestKey'
      and w_row.workbook_id = (p_allocation->>'workbookId')::uuid
      and not exists (select 1 from public.workbooks where id = w_row.workbook_id);
  end if;
  if w_replaces then
    if w_row.allocation->'snapshotHash' is distinct from p_allocation->'allocation'->'snapshotHash'
      or w_row.allocation->'pagesPerDay' is distinct from p_allocation->'allocation'->'pagesPerDay'
      or w_row.allocation->'qrTokens' is distinct from p_allocation->'allocation'->'qrTokens'
      or w_row.allocation->'days' is distinct from p_allocation->'allocation'->'days'
      or (w_row.allocation ? 'reasons' and w_row.allocation->'reasons' is distinct from p_allocation->'allocation'->'reasons')
      or ((w_row.allocation->'book') - 'history') is distinct from (p_allocation->'allocation'->'book')
      or w_row.allocated_at is distinct from (p_allocation->>'allocatedAt')::timestamptz then
      return jsonb_build_object('status', 'refused', 'reason', 'the request key was used for another book');
    end if;
    w_number := w_row.workbook_number;
    delete from public.workbook_v2_allocations where id = w_row.id;
  end if;
  if not w_existing or w_replaces then
    if split_part(p_allocation->>'inputPath', '/', 1) <> w_parent::text or split_part(p_allocation->>'inputPath', '/', 2) <> p_allocation->>'workbookId' then
      return jsonb_build_object('status', 'refused', 'reason', 'the input file is not in the workbook''s folder');
    end if;
    if not w_replaces then
      select greatest(
      coalesce((select max(number) from public.workbooks where child_id = w_child), 0),
      coalesce((select max(workbook_number) from public.workbook_v2_allocations where child_id = w_child), 0),
      coalesce((select max(number) from public.workbook_runs where child_id = w_child and status in ('queued', 'running')), 0)
      ) + 1 into w_number;
    end if;
    insert into public.workbook_v2_allocations (parent_id, child_id, workbook_id, workbook_number, request_key, input_hash, input_path, allocated_at, allocation)
    values (w_parent, w_child, (p_allocation->>'workbookId')::uuid, w_number, p_allocation->>'requestKey', p_allocation->>'inputHash',
      p_allocation->>'inputPath', (p_allocation->>'allocatedAt')::timestamptz, p_allocation->'allocation')
    returning * into w_row;
  end if;
  return jsonb_build_object(
    'status', case when not w_existing or w_replaces then 'allocated' else 'existing' end,
    'parentId', w_row.parent_id, 'childId', w_row.child_id, 'workbookId', w_row.workbook_id, 'workbookNumber', w_row.workbook_number,
    'requestKey', w_row.request_key, 'inputHash', w_row.input_hash, 'inputPath', w_row.input_path,
    'allocatedAt', to_char(w_row.allocated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'allocation', w_row.allocation);
exception
  when unique_violation or check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format then
    return jsonb_build_object('status', 'refused', 'reason', format('the allocation does not pass the database check (%s)', sqlerrm));
end $$;

-- Keep the installed item count, payload and print contract checks.
do $migration$
declare
  definition text := pg_get_functiondef('public.publish_v2_workbook(jsonb)'::regprocedure);
  previous text := $old$  w_folder := w_parent::text || '/' || w_id::text || '/';$old$;
  revised text := $new$  -- The allocation determines the protocol, even when the caller is an older deployment.
  if w_alloc.allocation ?| array['historyVersion', 'inputDigest']
    and (w_alloc.allocation->>'historyVersion')
      is distinct from public.workbook_v2_history_version(w_child, w_parent) then
    return jsonb_build_object('status', 'refused', 'reason', 'the issued workbook history changed');
  end if;

  w_folder := w_parent::text || '/' || w_id::text || '/';$new$;
begin
  if strpos(definition, revised) > 0 then return; end if;
  if strpos(definition, previous) = 0 or strpos(substr(definition, strpos(definition, previous) + length(previous)), previous) > 0 then
    raise exception 'Expected one workbook publish clause for issued history';
  end if;
  execute replace(definition, previous, revised);
end
$migration$;

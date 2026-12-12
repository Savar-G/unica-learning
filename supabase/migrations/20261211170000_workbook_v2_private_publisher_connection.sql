-- Install the capability without a login. Provisioning the dedicated login is a separate operation.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create role workbook_first_book_publisher
  nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;

-- Owner-only. All coordinates come from one immutable decision, checked before taking
-- its locks and again after any wait for a concurrent withdrawal.
create function workbook_ops.first_book_publisher_scope(
  p_child uuid, p_request text, p_approval text, p_actor uuid, p_grant text, p_saved jsonb
) returns workbook_ops.first_book_request_decisions
language plpgsql set search_path = '' as $$
declare
  d workbook_ops.first_book_request_decisions;
  v_scope jsonb;
  v_allocation uuid;
begin
  select * into d from workbook_ops.first_book_request_decisions
    where child_id = p_child and request_key = p_request and approval_id = p_approval;
  if not found then return null; end if;
  v_scope := jsonb_build_object('action', 'bind-issue', 'approvalId', p_approval, 'childId', p_child,
    'requestKey', p_request, 'approvalDigest', d.approval_digest, 'issueId', d.issue_id);
  if not workbook_ops.first_book_grant_matches(p_grant, p_actor, d.release_id, p_child, p_request, v_scope) then
    return null;
  end if;
  if not workbook_ops.lock_first_book_scope(d.release_id, p_child, p_request) then
    return null;
  end if;
  -- A separate statement reads the grant after any lock wait.
  if not workbook_ops.first_book_grant_matches(p_grant, p_actor, d.release_id, p_child, p_request, v_scope) then
    return null;
  end if;

  select a.id into v_allocation from public.workbook_v2_allocations a
    where a.child_id = p_child and a.request_key = p_request and a.workbook_number = 1
      and a.parent_id::text = p_saved->>'parentId' and a.workbook_id::text = p_saved->>'workbookId'
      and a.input_hash = p_saved->>'inputHash' and a.input_path = p_saved->>'inputPath'
      and a.input_path = a.parent_id::text || '/' || a.workbook_id::text || '/' || a.input_hash || '.json'
      and a.allocation->>'inputDigest' = p_saved->>'inputDigest'
      and a.allocation->'approval' = p_saved->'approval'
      and a.allocation #>> '{approval,id}' = p_approval
      and a.allocation #>> '{approval,digest}' = d.approval_digest
      and a.allocation #>> '{approval,issue,id}' = d.issue_id
      and a.allocation #>> '{approval,release,id}' = d.release_id::text;
  if not found or workbook_ops.lock_v2_allocation(v_allocation) is not null then return null; end if;
  return d;
end $$;

-- The trusted server supplies the UUID from Auth getUser(). The login may read only the
-- decisions needed to revalidate this exact saved reservation, and only with its bind grant.
create function workbook_ops.open_first_book_for_publisher(
  p_child uuid, p_request text, p_approval text, p_actor uuid, p_grant text, p_saved jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d workbook_ops.first_book_request_decisions;
  f workbook_ops.first_book_freeze_authority;
  v_owners jsonb;
  v_grants jsonb;
begin
  d := workbook_ops.first_book_publisher_scope(p_child, p_request, p_approval, p_actor, p_grant, p_saved);
  if d.approval_id is null then return null; end if;
  select * into f from workbook_ops.first_book_freeze_authority
    where release_id = d.release_id and withdrawn_at is null;
  if not found then return null; end if;

  select coalesce(jsonb_object_agg(owner.key, owner.value), '{}'::jsonb) into v_owners
    from jsonb_each(f.owners) owner
    where exists (
      select 1 from jsonb_array_elements(p_saved #> '{approval,composition,owners}') selected(owner)
        where selected.owner->>'sheetId' = owner.key
    );
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'actor', g.actor, 'scope', g.scope)), '[]'::jsonb)
    into v_grants
    from workbook_ops.first_book_grants g
    where g.release_id = d.release_id and g.withdrawn_at is null and (
      (g.child_id = p_child and g.request_key = p_request and (
        (g.id = d.plan_grant_id and g.scope->>'action' = 'approve-plan')
        or (g.id = d.issue_grant_id and g.scope->>'action' = 'authorize-issue')
      ))
      or (g.child_id is null and g.request_key is null and (
        (g.id = f.gate_id and g.scope->>'action' = 'freeze')
        or (g.scope->>'action' = 'approve-supplement'
          and g.id = v_owners->(g.scope->>'sheetId')->>'grantId')
      ))
    );
  return jsonb_build_object(
    'plan', jsonb_build_object('record', d.plan, 'grantId', d.plan_grant_id, 'withdrawnAt', null),
    'issue', jsonb_build_object('approvalId', d.approval_id, 'childId', d.child_id, 'requestKey', d.request_key,
      'id', d.issue_id, 'authorizedBy', d.issue_actor, 'approvalDigest', d.approval_digest,
      'grantId', d.issue_grant_id, 'status', 'authorized'),
    'freeze', jsonb_build_object('release_id', f.release_id, 'gate_id', f.gate_id, 'frozen_by', f.frozen_by,
      'owners', v_owners, 'withdrawn_at', f.withdrawn_at, 'level_version',
      to_char(f.level_version at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    'grants', v_grants
  );
end $$;

create function workbook_ops.bind_first_book_for_publisher(
  p_child uuid, p_request text, p_approval text, p_actor uuid, p_grant text, p_saved jsonb, p_binding jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  d workbook_ops.first_book_request_decisions;
  h workbook_ops.first_book_issue_authority;
  candidate workbook_ops.first_book_issue_authority;
  a public.workbook_v2_allocations;
begin
  d := workbook_ops.first_book_publisher_scope(p_child, p_request, p_approval, p_actor, p_grant, p_saved);
  if d.approval_id is null then return false; end if;
  candidate := jsonb_populate_record(null::workbook_ops.first_book_issue_authority, p_binding);
  if candidate.child_id is distinct from p_child or candidate.request_key is distinct from p_request
    or candidate.parent_id::text is distinct from p_saved->>'parentId'
    or candidate.workbook_id::text is distinct from p_saved->>'workbookId'
    or candidate.input_hash is distinct from p_saved->>'inputHash'
    or candidate.input_digest is distinct from p_saved->>'inputDigest'
    or candidate.approval is distinct from p_saved->'approval' then return false; end if;

  select * into h from workbook_ops.first_book_issue_authority
    where child_id = p_child and request_key = p_request;
  if not found then return workbook_ops.bind_first_book_issue(p_binding, p_actor, p_grant); end if;

  candidate.binding_actor := p_actor;
  candidate.binding_grant_id := p_grant;
  if h is distinct from candidate then return false; end if;
  select * into strict a from public.workbook_v2_allocations
    where child_id = p_child and parent_id = h.parent_id and request_key = p_request
      and workbook_id = h.workbook_id and input_hash = h.input_hash;
  return workbook_ops.current_first_book_authority(a, jsonb_build_object(
    'bankSnapshotId', a.allocation->>'snapshotId', 'bankSnapshotHash', a.allocation->>'snapshotHash'
  )) and workbook_ops.lock_v2_allocation(a.id) is null;
end $$;

revoke all on function
  workbook_ops.first_book_publisher_scope(uuid, text, text, uuid, text, jsonb),
  workbook_ops.open_first_book_for_publisher(uuid, text, text, uuid, text, jsonb),
  workbook_ops.bind_first_book_for_publisher(uuid, text, text, uuid, text, jsonb, jsonb)
  from public, anon, authenticated, service_role;

grant usage on schema workbook_ops to workbook_first_book_publisher;
grant execute on function
  workbook_ops.open_first_book_for_publisher(uuid, text, text, uuid, text, jsonb),
  workbook_ops.bind_first_book_for_publisher(uuid, text, text, uuid, text, jsonb, jsonb)
  to workbook_first_book_publisher;
commit;

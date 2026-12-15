-- Private operations only. Install empty; enrollment and authenticated decision capture are separate.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table workbook_ops.first_book_grants (
  id text primary key check (btrim(id) <> ''),
  actor uuid not null,
  release_id uuid not null references public.bank_snapshots(id),
  child_id uuid references public.children(id) on delete cascade,
  request_key text,
  scope jsonb not null check (jsonb_typeof(scope) = 'object'),
  withdrawn_at timestamptz,
  withdrawn_by uuid,
  withdrawal_grant_id text,
  check ((child_id is null and request_key is null)
    or (child_id is not null and coalesce(request_key, '') ~ '^[A-Za-z0-9:_-]{8,120}$')),
  check ((withdrawn_at is null and withdrawn_by is null and withdrawal_grant_id is null)
    or (withdrawn_at is not null and withdrawn_by is not null and withdrawal_grant_id is not null))
);

-- The plan and the explicit issue decision can be captured before allocation. This table never
-- contains a reservation. A superseding decision requires withdrawal and a new request key.
create table workbook_ops.first_book_request_decisions (
  child_id uuid not null references public.children(id) on delete cascade,
  request_key text not null check (request_key ~ '^[A-Za-z0-9:_-]{8,120}$'),
  approval_id text not null unique check (btrim(approval_id) <> ''),
  release_id uuid not null references public.bank_snapshots(id),
  plan jsonb not null check (jsonb_typeof(plan) = 'object'
    and plan->>'id' is not distinct from approval_id
    and plan #>> '{release,id}' is not distinct from release_id::text
    and plan #>> '{plan,childId}' is not distinct from child_id::text
    and plan #>> '{plan,requestKey}' is not distinct from request_key),
  approval_digest text not null check (approval_digest ~ '^[0-9a-f]{64}$'),
  plan_grant_id text not null,
  issue_id text not null unique check (btrim(issue_id) <> ''),
  issue_actor uuid not null,
  issue_grant_id text not null,
  primary key (child_id, request_key)
);

alter table workbook_ops.first_book_grants enable row level security;
alter table workbook_ops.first_book_request_decisions enable row level security;
-- Older software and the inherited fence need neither new field.
alter table workbook_ops.first_book_issue_authority
  add column binding_actor uuid,
  add column binding_grant_id text,
  add check ((binding_actor is null) = (binding_grant_id is null));

revoke all on workbook_ops.first_book_grants, workbook_ops.first_book_request_decisions
  from public, anon, authenticated, service_role;

create function workbook_ops.keep_first_book_decision() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'first-book request decisions are immutable' using errcode = '55000';
end $$;

create function workbook_ops.keep_first_book_grant() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.withdrawn_at is null and new.withdrawn_at is not null
    and (to_jsonb(old) - array['withdrawn_at', 'withdrawn_by', 'withdrawal_grant_id'])
      = (to_jsonb(new) - array['withdrawn_at', 'withdrawn_by', 'withdrawal_grant_id']) then
    return new;
  end if;
  raise exception 'first-book grants can only be withdrawn' using errcode = '55000';
end $$;

create trigger keep_first_book_decision before update on workbook_ops.first_book_request_decisions
  for each row execute function workbook_ops.keep_first_book_decision();
create trigger keep_first_book_grant before update on workbook_ops.first_book_grants
  for each row execute function workbook_ops.keep_first_book_grant();

-- All writers of these scopes must use this order. The child is the stable lock even before
-- the first request head exists. Release-only withdrawal takes the bank/freeze suffix and
-- never waits on a child. The bank lock also serializes first freeze attestation.
create function workbook_ops.lock_first_book_scope(p_release uuid, p_child uuid, p_request text)
returns boolean language plpgsql set search_path = '' as $$
declare
  v_parent uuid;
begin
  if current_setting('transaction_isolation') <> 'read committed' then return false; end if;
  if p_child is not null then
    select parent_id into v_parent from public.children where id = p_child;
    if not found then return false; end if;
    perform 1 from public.parents where id = v_parent for share;
    if not found then return false; end if;
    perform 1 from public.children where id = p_child and parent_id = v_parent for no key update;
    if not found then return false; end if;
  end if;
  perform 1 from public.bank_levels l join public.bank_snapshots s on s.level_id = l.id
    where s.id = p_release and s.scope = 'full' for no key update of l;
  if not found then return false; end if;
  perform 1 from workbook_ops.first_book_freeze_authority where release_id = p_release for share;
  if p_child is not null then
    perform 1 from workbook_ops.first_book_issue_authority
      where child_id = p_child and request_key = p_request for share;
  end if;
  return true;
end $$;

-- The owner-side transaction supplies the verified session UUID. These functions are neither
-- security-definer entry points nor callable by authenticated or service-role RPC clients.
create function workbook_ops.first_book_grant_matches(
  p_id text, p_actor uuid, p_release uuid, p_child uuid, p_request text, p_scope jsonb
) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from workbook_ops.first_book_grants g
    where g.id = p_id and g.actor = p_actor and g.release_id = p_release
      and g.child_id is not distinct from p_child and g.request_key is not distinct from p_request
      and g.scope = p_scope and g.withdrawn_at is null
  )
$$;

-- The private server calls this after verifying the exact bytes and re-planning while holding
-- the same scope locks. The database independently rechecks the persisted reservation and grants.
create function workbook_ops.bind_first_book_issue(p_binding jsonb, p_actor uuid, p_grant text)
returns boolean language plpgsql set search_path = '' as $$
declare
  h workbook_ops.first_book_issue_authority := jsonb_populate_record(null::workbook_ops.first_book_issue_authority, p_binding);
  d workbook_ops.first_book_request_decisions;
  a public.workbook_v2_allocations;
  f workbook_ops.first_book_freeze_authority;
  s public.bank_snapshots;
  v_scope jsonb;
begin
  select * into d from workbook_ops.first_book_request_decisions
    where child_id = h.child_id and request_key = h.request_key;
  if not found or not workbook_ops.lock_first_book_scope(d.release_id, d.child_id, d.request_key) then return false; end if;
  if d.approval_id is distinct from h.approval->>'id'
    or d.approval_digest is distinct from h.approval->>'digest'
    or d.release_id::text is distinct from h.approval #>> '{release,id}'
    or d.plan->>'approvedBy' is distinct from h.plan_actor::text
    or d.plan_grant_id is distinct from h.plan_grant_id
    or d.issue_id is distinct from h.approval #>> '{issue,id}'
    or d.issue_actor is distinct from h.issue_actor
    or d.issue_grant_id is distinct from h.issue_grant_id then return false; end if;

  v_scope := jsonb_build_object('approvalId', d.approval_id, 'childId', d.child_id,
    'requestKey', d.request_key, 'approvalDigest', d.approval_digest);
  if not workbook_ops.first_book_grant_matches(h.plan_grant_id, h.plan_actor, d.release_id,
      d.child_id, d.request_key, v_scope || '{"action":"approve-plan"}')
    or not workbook_ops.first_book_grant_matches(h.issue_grant_id, h.issue_actor, d.release_id,
      d.child_id, d.request_key, v_scope || '{"action":"authorize-issue"}')
    or not workbook_ops.first_book_grant_matches(p_grant, p_actor, d.release_id,
      d.child_id, d.request_key, v_scope || jsonb_build_object('action', 'bind-issue', 'issueId', d.issue_id)) then
    return false;
  end if;

  select * into f from workbook_ops.first_book_freeze_authority
    where release_id = d.release_id and withdrawn_at is null;
  if not found then return false; end if;
  select * into strict s from public.bank_snapshots where id = d.release_id;
  if not workbook_ops.first_book_grant_matches(f.gate_id, f.frozen_by, d.release_id, null, null,
      jsonb_build_object('action', 'freeze', 'release', h.approval->'release', 'levelId', s.level_id,
        'levelVersion', to_char(f.level_version at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))
    or exists (
      select 1 from jsonb_array_elements(coalesce(h.approval #> '{composition,owners}', '[]')) o(owner)
      where not workbook_ops.first_book_grant_matches(f.owners->(o.owner->>'sheetId')->>'grantId',
        (o.owner->>'approvedBy')::uuid, d.release_id, null, null,
        jsonb_build_object('action', 'approve-supplement', 'levelId', s.level_id, 'sheetId', o.owner->>'sheetId'))
    ) then return false; end if;

  select * into a from public.workbook_v2_allocations
    where child_id = h.child_id and parent_id = h.parent_id and request_key = h.request_key;
  if not found or a.workbook_number <> 1 or a.workbook_id is distinct from h.workbook_id
    or a.input_hash is distinct from h.input_hash
    or a.input_path is distinct from a.parent_id::text || '/' || a.workbook_id::text || '/' || a.input_hash || '.json'
    or a.allocation->>'inputDigest' is distinct from h.input_digest
    or a.allocation->'approval' is distinct from h.approval
    or a.allocation->>'historyVersion' is distinct from public.workbook_v2_history_version(a.child_id, a.parent_id)
    or not exists (select 1 from public.parents where id = a.parent_id and deletion_requested_at is null)
    or not exists (select 1 from public.test_accounts where parent_id = a.parent_id)
    or exists (select 1 from public.child_deletions where child_id = a.child_id and parent_id = a.parent_id)
    or exists (select 1 from public.workbooks where id = a.workbook_id)
    or workbook_ops.lock_v2_allocation(a.id) is not null then return false; end if;

  -- Prove the inserted row meets the installed fence. A negative rolls back the insert
  -- in this subtransaction, including when an owner decision or level version changed.
  begin
    insert into workbook_ops.first_book_issue_authority (
      child_id, parent_id, request_key, workbook_id, input_hash, input_digest, checked_level_version,
      plan_actor, plan_grant_id, issue_actor, issue_grant_id, approval, binding_actor, binding_grant_id
    ) values (
      h.child_id, h.parent_id, h.request_key, h.workbook_id, h.input_hash, h.input_digest, h.checked_level_version,
      h.plan_actor, h.plan_grant_id, h.issue_actor, h.issue_grant_id, h.approval, p_actor, p_grant
    ) on conflict (child_id, request_key) do nothing;
    if not found then return false; end if;
    if not workbook_ops.current_first_book_authority(a, jsonb_build_object(
      'bankSnapshotId', a.allocation->>'snapshotId', 'bankSnapshotHash', a.allocation->>'snapshotHash'
    )) then raise sqlstate 'P1B01'; end if;
  exception when sqlstate 'P1B01' then
    return false;
  end;
  return true;
end $$;

create function workbook_ops.revoke_first_book_grant(p_target text, p_actor uuid, p_grant text)
returns boolean language plpgsql set search_path = '' as $$
declare
  g workbook_ops.first_book_grants;
  v_time timestamptz;
begin
  -- Use immutable coordinates only, then check current grant state after the wait.
  select * into g from workbook_ops.first_book_grants where id = p_target;
  if not found or not workbook_ops.lock_first_book_scope(g.release_id, g.child_id, g.request_key) then return false; end if;
  if not workbook_ops.first_book_grant_matches(p_grant, p_actor, g.release_id, g.child_id,
      g.request_key, jsonb_build_object('action', 'revoke-grant', 'targetGrantId', p_target)) then return false; end if;

  v_time := clock_timestamp();
  update workbook_ops.first_book_grants
    set withdrawn_at = v_time, withdrawn_by = p_actor, withdrawal_grant_id = p_grant
    where id = p_target and withdrawn_at is null;
  if not found then return false; end if;

  if g.child_id is not null then
    update workbook_ops.first_book_issue_authority set withdrawn_at = v_time
      where child_id = g.child_id and request_key = g.request_key and withdrawn_at is null
        and p_target in (plan_grant_id, issue_grant_id, binding_grant_id)
        and approval #>> '{release,id}' = g.release_id::text;
  else
    update workbook_ops.first_book_freeze_authority f set withdrawn_at = v_time
      where f.release_id = g.release_id and f.withdrawn_at is null
        and (f.gate_id = p_target or exists (
          select 1 from jsonb_each(f.owners) owner where owner.value->>'grantId' = p_target
        ));
  end if;
  return true;
end $$;

revoke all on function workbook_ops.keep_first_book_decision(), workbook_ops.keep_first_book_grant(),
  workbook_ops.lock_first_book_scope(uuid, uuid, text),
  workbook_ops.first_book_grant_matches(text, uuid, uuid, uuid, text, jsonb),
  workbook_ops.bind_first_book_issue(jsonb, uuid, text), workbook_ops.revoke_first_book_grant(text, uuid, text)
  from public, anon, authenticated, service_role;
commit;

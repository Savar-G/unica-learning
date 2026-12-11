-- Private authority contract. Only a future, separately authorized writer may attest these records.
-- The publish RPC consumes them under locks. Neither reservation nor replay creates authority.
-- compat: Ordinary allocations use the installed path and response shapes. Approved refusals use {status, reason}.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The separate freeze gate attests the checked version and selected authenticated owner decisions.
-- Each owners entry is keyed by sheet ID and contains the exact owner record plus its scoped grantId.
create table workbook_ops.first_book_freeze_authority (
  release_id uuid primary key references public.bank_snapshots(id),
  gate_id text not null unique check (btrim(gate_id) <> ''),
  frozen_by uuid not null,
  level_version timestamptz not null,
  owners jsonb not null check (jsonb_typeof(owners) = 'object'),
  withdrawn_at timestamptz
);

-- One head per child and request. Reapproval uses a fresh request, never a replacement of these bytes.
-- The complete ApprovalBinding covers the plan digest, release, selected owner decisions, ordered
-- pins and repeat grants, and the independently authenticated issue decision. The checked level
-- version fences the live preview-input check, which can run after the separately attested freeze.
create table workbook_ops.first_book_issue_authority (
  child_id uuid not null,
  parent_id uuid not null,
  request_key text not null check (request_key ~ '^[A-Za-z0-9:_-]{8,120}$'),
  workbook_id uuid not null,
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  input_digest text not null check (input_digest ~ '^[0-9a-f]{64}$'),
  checked_level_version timestamptz not null,
  plan_actor uuid not null,
  plan_grant_id text not null check (btrim(plan_grant_id) <> ''),
  issue_actor uuid not null,
  issue_grant_id text not null check (btrim(issue_grant_id) <> ''),
  approval jsonb not null check (jsonb_typeof(approval) = 'object'
    and coalesce(approval->>'digest', '') ~ '^[0-9a-f]{64}$'
    and coalesce(btrim(approval->>'id'), '') <> ''
    and coalesce(btrim(approval #>> '{issue,id}'), '') <> ''
    and approval->>'approvedBy' is not distinct from plan_actor::text
    and approval #>> '{issue,authorizedBy}' is not distinct from issue_actor::text),
  withdrawn_at timestamptz,
  primary key (child_id, request_key),
  foreign key (child_id, parent_id) references public.children(id, parent_id) on delete cascade
);

alter table workbook_ops.first_book_freeze_authority enable row level security;
alter table workbook_ops.first_book_issue_authority enable row level security;
revoke all on workbook_ops.first_book_freeze_authority, workbook_ops.first_book_issue_authority
  from public, anon, authenticated, service_role;

-- Preserve the evidence and make withdrawal terminal. Family erasure cascades the issue row.
create function workbook_ops.withdraw_first_book_authority() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.withdrawn_at is null and new.withdrawn_at is not null
    and (to_jsonb(old) - 'withdrawn_at') = (to_jsonb(new) - 'withdrawn_at') then
    return new;
  end if;
  raise exception 'first-book authority can only be withdrawn' using errcode = '55000';
end $$;
revoke all on function workbook_ops.withdraw_first_book_authority() from public, anon, authenticated, service_role;

create trigger first_book_freeze_withdrawal before update on workbook_ops.first_book_freeze_authority
  for each row execute function workbook_ops.withdraw_first_book_authority();
create trigger first_book_issue_withdrawal before update on workbook_ops.first_book_issue_authority
  for each row execute function workbook_ops.withdraw_first_book_authority();

-- Call after parents FOR SHARE and children FOR NO KEY UPDATE. Lock the bank level before reading
-- its mutable state, including the review head. FOR NO KEY UPDATE conflicts with the level SHARE
-- lock taken by both bank review insert paths, and needs no sheet row locks. This must run at READ
-- COMMITTED so a fresh statement sees a review that committed while we waited for the level.
-- Any writer spanning these scopes takes family, child, level, freeze authority, then issue head.
create function workbook_ops.current_first_book_authority(a public.workbook_v2_allocations, w jsonb)
returns boolean language plpgsql set search_path = '' as $$
declare
  v_approval jsonb := a.allocation->'approval';
  owners jsonb := coalesce(v_approval #> '{composition,owners}', '[]'::jsonb);
  v_release public.bank_snapshots;
  frozen_owners jsonb;
  checked_version timestamptz;
  live_version timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or a.workbook_number is distinct from 1
    or jsonb_typeof(v_approval) is distinct from 'object'
    or jsonb_typeof(owners) is distinct from 'array'
    or (v_approval ? 'composition' and jsonb_typeof(v_approval #> '{composition,owners}') is distinct from 'array')
    or coalesce(w->>'bankSnapshotId', '') = ''
    or (not (v_approval ? 'composition') and w->>'bankSnapshotId' is distinct from v_approval #>> '{release,name}')
    or w->>'bankSnapshotId' is distinct from a.allocation->>'snapshotId'
    or w->>'bankSnapshotHash' is distinct from a.allocation->>'snapshotHash'
    or w->>'bankSnapshotHash' is distinct from coalesce(v_approval #>> '{composition,snapshotHash}', v_approval #>> '{release,contentHash}') then
    return false;
  end if;

  select s.* into v_release from public.bank_snapshots s
  where s.scope = 'full'
    and jsonb_typeof(v_approval #> '{release,id}') = 'string'
    and s.id = case when v_approval #>> '{release,id}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then (v_approval #>> '{release,id}')::uuid end
    and to_jsonb(s.version) = v_approval #> '{release,version}'
    and s.name = v_approval #>> '{release,name}'
    and s.content_hash = v_approval #>> '{release,contentHash}'
    and s.manifest_hash = v_approval #>> '{release,manifestHash}';
  if not found then return false; end if;

  select l.updated_at into live_version from public.bank_levels l
    where l.id = v_release.level_id and l.status <> 'retired' for no key update;
  if not found then return false; end if;

  select f.owners, f.level_version into frozen_owners, checked_version
    from workbook_ops.first_book_freeze_authority f
    where f.release_id = v_release.id and f.withdrawn_at is null for share;
  if not found or live_version < checked_version then return false; end if;

  -- Missing rows deny. Lock the positive current head, never find an older approval by digest.
  perform 1 from workbook_ops.first_book_issue_authority h
    where h.child_id = a.child_id and h.request_key = a.request_key
      and h.parent_id = a.parent_id and h.workbook_id = a.workbook_id
      and h.input_hash = a.input_hash and h.input_digest = a.allocation->>'inputDigest'
      and h.checked_level_version = live_version and h.approval = v_approval and h.withdrawn_at is null
    for share;
  if not found then return false; end if;

  return not exists (
    select 1 from jsonb_array_elements(owners) o(owner)
    where not exists (
      select 1
      from public.bank_sheets s
      join public.bank_snapshot_items i on i.snapshot_id = v_release.id and i.kind = 'sheet' and i.key = s.sheet_id
      join lateral (
        select r.id, r.decision from public.bank_reviews r
        where r.level_id = s.level_id and r.item_kind = 'sheet' and r.item_key = s.sheet_id and r.revision = s.revision
        order by r.id desc limit 1
      ) latest on latest.decision = 'approved'
      join public.bank_sheet_decisions d on d.review_id = latest.id and d.level_id = s.level_id
        and d.sheet_id = s.sheet_id and d.revision = s.revision and d.decision = 'approved'
      where s.level_id = v_release.level_id and s.status <> 'retired'
        and s.sheet_id = o.owner->>'sheetId' and to_jsonb(s.revision) = o.owner->'revision'
        and to_jsonb(d.review_id) = o.owner->'decisionId'
        and d.inputs_hash = o.owner->>'inputsHash' and i.hash = o.owner->>'frozenSheetHash'
        and (frozen_owners->s.sheet_id) - 'grantId' = o.owner
        and o.owner->>'approvedBy' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        and jsonb_typeof(frozen_owners->s.sheet_id->'grantId') = 'string'
        and btrim(frozen_owners->s.sheet_id->>'grantId') <> ''
    )
  );
end $$;
revoke all on function workbook_ops.current_first_book_authority(public.workbook_v2_allocations, jsonb)
  from public, anon, authenticated, service_role;

do $migration$
declare
  definition text := pg_get_functiondef('public.publish_v2_workbook(jsonb)'::regprocedure);
  anchor text := E'\n  select id, child_id, number, input_path, printed_revision into w_existing';
begin
  if strpos(definition, anchor) = 0
    or strpos(substr(definition, strpos(definition, anchor) + length(anchor)), anchor) > 0 then
    raise exception 'Expected one completed retry check in the installed v2 publisher';
  end if;
  execute replace(definition, anchor, $fence$
  if w_alloc.allocation ? 'approval' and not workbook_ops.current_first_book_authority(w_alloc, w) then
    return jsonb_build_object('status', 'refused', 'reason', 'this approved plan has no current authority to issue');
  end if;
$fence$ || anchor);
end
$migration$;

commit;

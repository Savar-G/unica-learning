-- Provisioning installs the approved coordinates separately. This migration opens no family.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table workbook_ops.first_book_family_scope (
  singleton boolean primary key default true check (singleton),
  parent_id uuid not null,
  child_id uuid not null,
  request_key text not null check (request_key ~ '^[A-Za-z0-9:_-]{8,120}$'),
  release_id uuid not null references public.bank_snapshots(id),
  approval_digest text not null check (approval_digest ~ '^[0-9a-f]{64}$'),
  withdrawn_at timestamptz,
  foreign key (child_id, parent_id) references public.children(id, parent_id) on delete cascade
);
alter table workbook_ops.first_book_family_scope enable row level security;
revoke all on workbook_ops.first_book_family_scope
  from public, anon, authenticated, service_role, workbook_first_book_publisher;

create trigger keep_first_book_family_scope
  before update on workbook_ops.first_book_family_scope
  for each row execute function workbook_ops.withdraw_first_book_authority();

-- The caller has locked the family, child, bank and existing authority heads in that order.
-- Compare the saved Book 1 reservation, then lock its retirement row before the grant.
-- A withdrawal of just the family scope takes only that last row lock.
create function workbook_ops.first_book_family_allowed(a public.workbook_v2_allocations, p_release uuid, p_digest text)
returns boolean language plpgsql set search_path = '' as $$
begin
  if a.workbook_number is distinct from 1 then return false; end if;
  if exists (select 1 from public.test_accounts t where t.parent_id = a.parent_id) then return true; end if;
  if not public.is_v2_family(a.parent_id)
    or a.allocation #>> '{approval,release,id}' is distinct from p_release::text
    or a.allocation #>> '{approval,digest}' is distinct from p_digest
    or not exists (
      select 1 from public.workbook_v2_allocations saved
      where saved.id = a.id and saved.workbook_number = 1
        and saved.parent_id = a.parent_id and saved.child_id = a.child_id
        and saved.request_key = a.request_key and saved.workbook_id = a.workbook_id
        and saved.input_hash = a.input_hash and saved.input_path = a.input_path
        and saved.allocation = a.allocation
    ) then return false; end if;
  if workbook_ops.lock_v2_allocation(a.id) is not null then return false; end if;
  perform 1 from workbook_ops.first_book_family_scope f
    where f.singleton and f.parent_id = a.parent_id and f.child_id = a.child_id
      and f.request_key = a.request_key and f.release_id = p_release and f.approval_digest = p_digest
      and f.withdrawn_at is null
    for share;
  return found;
end $$;
revoke all on function workbook_ops.first_book_family_allowed(public.workbook_v2_allocations, uuid, text)
  from public, anon, authenticated, service_role, workbook_first_book_publisher;

-- The function contracts and every ordinary or test-family call retain their behavior.
-- Assert the installed anchors before altering any of the three private functions.
do $migration$
declare
  bind_body text := pg_get_functiondef('workbook_ops.bind_first_book_issue(jsonb,uuid,text)'::regprocedure);
  fence_body text := pg_get_functiondef('workbook_ops.current_first_book_authority(public.workbook_v2_allocations,jsonb)'::regprocedure);
  scope_body text := pg_get_functiondef('workbook_ops.first_book_publisher_scope(uuid,text,text,uuid,text,jsonb)'::regprocedure);
  bind_anchor text := 'or not exists (select 1 from public.test_accounts where parent_id = a.parent_id)';
  fence_anchor text := E'\n  return not exists (\n    select 1 from jsonb_array_elements(owners)';
  scope_anchor text := '  if not found or workbook_ops.lock_v2_allocation(v_allocation) is not null then return null; end if;';
begin
  if array_length(string_to_array(bind_body, bind_anchor), 1) <> 2
    or array_length(string_to_array(fence_body, fence_anchor), 1) <> 2
    or array_length(string_to_array(scope_body, scope_anchor), 1) <> 2 then
    raise exception 'First-book family scope requires the vetted binder, publisher and authority fences';
  end if;
  execute replace(bind_body, bind_anchor, 'or not workbook_ops.first_book_family_allowed(a, d.release_id, d.approval_digest)');
  execute replace(fence_body, fence_anchor, $gate$
  if not workbook_ops.first_book_family_allowed(a, v_release.id, v_approval->>'digest') then return false; end if;
$gate$ || fence_anchor);
  execute replace(scope_body, scope_anchor, scope_anchor || $gate$
  if not workbook_ops.first_book_family_allowed(
    (select a from public.workbook_v2_allocations a where a.id = v_allocation), d.release_id, d.approval_digest
  ) then return null; end if;$gate$);
end $migration$;

commit;

-- UNI-408: a separate v2 workbook group. A real customer family that gets v2 workbooks is not a test family, so it must
-- stay visible (Show test families off), counted, in the team marking queue and in retention like every real family.
-- Until now the v2 group WAS public.test_accounts. This migration:
--   1. adds public.workbook_v2_families: real families an admin put in the v2 group (family admin page, "v2 workbooks");
--   2. adds public.is_v2_family(p): in test_accounts OR in workbook_v2_families (test families keep v2 as today);
--   3. adds public.admin_set_v2_family(p_parent, p_on): the admin switch, same checks as admin_set_test_account
--      (20261105211718_maya_admin_lock_order.sql), audited the same way (added_by, added_at). Turning a listed family
--      off is refused while any of its v2 books is not shipped yet (draft, approved or printed), so no later v1 book
--      goes out ahead of them and the next-book planning never skips them;
--   4. swaps the v2 gate of each v2 function, and only that gate, for is_v2_family: allocate_v2_workbook,
--      publish_v2_workbook, fence_work_upload (v2 files in workbook-pages), note_v2_scan_coverage and
--      assessment_v2_commit_start. The newest body of each is read from the database (pg_get_functiondef) and the one
--      gate line is replaced, as 20261202125654 and 20261202140240 patch these functions, so no later patch is lost;
--   5. adds public.approve_v2_workbook: approves a v2 draft (draft -> approved, approved_at, a 'workbook-approved'
--      audit entry, as approve_workbook_draft writes for v1). It refuses a family that is no longer in the v2 group, and
--      a book while a lower-numbered book of the child is still a draft;
--   6. lets assessment_v2_commit_start decide again an attempt whose stored decision is 'not-test-family' once its
--      family is in the v2 group (a child placed before the family was switched on). The rest of the rule runs as before,
--      so has-v2-book, has-start, v1-child and v1-card still hold; every other stored decision stays final;
--   7. keeps v2 books in order in mark_workbook: a v2 book is not printed or shipped while a lower-numbered book of the
--      child is behind it (a split book's volume 2 never goes out before volume 1), and neither is a v1 book while a
--      lower-numbered v2 book of the child is behind it (a v2 draft a publish finished after the family left the group).
--      A child with no v2 book marks as before.
-- test_accounts keeps its meaning everywhere else (metrics, admin hiding, Maya, retention, the scan team queue).
--
-- compat: every status, reason and column the live site reads stays the same. The patched functions keep their
-- signatures, grants and answers ('v2 books are only for test families', 'v2_test_family_required', 'not-test-family'
-- are kept as written so origin/main callers parse them); only who passes the gate widens. is_v2_family,
-- admin_set_v2_family and approve_v2_workbook are new: origin/main does not call them.
--
-- Lock order (LOCK_ORDER.md): admin_set_v2_family takes the parent FOR SHARE (rank 3; the repo forbids parents FOR UPDATE
-- outside deletion workers, so unlike admin_set_test_account it cannot wait out an in-flight publish), then writes the
-- group row. is_v2_family takes no lock, so it adds nothing to any caller's lock order. A book whose publish already
-- passed the gate when the family leaves the group still finishes as a draft; an admin does not approve it, and
-- mark_workbook holds the child's later books behind it until the family is turned back on and the draft goes out.
-- approve_v2_workbook takes the parent FOR SHARE, then the child FOR NO KEY UPDATE, then the workbook FOR UPDATE: the
-- order of mark_workbook and confirm_workbook_delivery.
--
-- mark_workbook keeps its lock order (the child, the draft, then the workbook) and reads the child's other books under
-- the child lock, which approve_v2_workbook also takes.
--
-- Safe to apply twice: if not exists / or replace / drop policy if exists, and each gate swap is skipped once done.

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table if not exists public.workbook_v2_families (
  parent_id uuid primary key references public.parents (id) on delete cascade,
  added_at timestamptz not null default now(),
  added_by uuid not null default auth.uid()
);
alter table public.workbook_v2_families enable row level security;
revoke all on table public.workbook_v2_families from anon, authenticated;
-- Admins read it with their own session; writes go through admin_set_v2_family. The service role reads it as is.
grant select on table public.workbook_v2_families to authenticated;
drop policy if exists "Admins read v2 families" on public.workbook_v2_families;
create policy "Admins read v2 families" on public.workbook_v2_families
  for select to authenticated using ((select public.is_admin()));

-- May this family get v2 workbooks, v2 marking and a next v2 book: a test family, or a family in the v2 group.
create or replace function public.is_v2_family(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.test_accounts where parent_id = p)
    or exists (select 1 from public.workbook_v2_families where parent_id = p)
$$;
revoke all on function public.is_v2_family(uuid) from public, anon, authenticated;
grant execute on function public.is_v2_family(uuid) to service_role;

-- The family admin page's "v2 workbooks" switch. Admins only; a missing family is refused when turning on and a
-- no-op when turning off; a family being deleted cannot be added; a listed family with a v2 book that is not shipped
-- yet cannot be turned off ('admin_v2_family_books_outstanding': the admin page says why).
create or replace function public.admin_set_v2_family(p_parent uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_parent is null or p_on is null then
    raise exception 'admin_v2_family_invalid' using errcode = '22023';
  end if;
  perform 1 from public.parents where id = p_parent for share;
  if p_on then
    if not found then raise exception 'admin_v2_family_unknown' using errcode = '22023'; end if;
    perform public.assert_family_writable(p_parent);
    insert into public.workbook_v2_families(parent_id, added_by) values (p_parent, auth.uid())
      on conflict (parent_id) do nothing;
  else
    -- Not while a v2 book of the family is still to go out: a later v1 book would be printed and shipped ahead of it.
    if exists (select 1 from public.workbook_v2_families where parent_id = p_parent)
      and exists (select 1 from public.workbooks where parent_id = p_parent and generator = 'v2'
        and status in ('draft', 'approved', 'printed')) then
      raise exception 'admin_v2_family_books_outstanding' using errcode = 'P0001';
    end if;
    delete from public.workbook_v2_families where parent_id = p_parent;
  end if;
end $$;
revoke all on function public.admin_set_v2_family(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.admin_set_v2_family(uuid, boolean) to authenticated;

-- The gate swap: one exact gate in each function's newest body, replaced by its new text (is_v2_family, the stored
-- decision of a family now in the v2 group, the v2 book order). Anything else fails loudly. A body that already has the
-- new text is skipped first, since the order check's new text keeps the old line at its end.
do $migration$
declare
  g record;
  definition text;
  at_gate integer;
begin
  for g in select * from (values
    ('public.allocate_v2_workbook(jsonb)',
      $o$if not exists (select 1 from public.test_accounts where parent_id = w_parent) then$o$,
      $n$if not public.is_v2_family(w_parent) then$n$),
    ('public.publish_v2_workbook(jsonb)',
      $o$if not exists (select 1 from public.test_accounts where parent_id = w_parent) then$o$,
      $n$if not public.is_v2_family(w_parent) then$n$),
    ('public.fence_work_upload()',
      $o$if not exists (select 1 from public.test_accounts where parent_id = v_parent) then$o$,
      $n$if not public.is_v2_family(v_parent) then$n$),
    ('public.note_v2_scan_coverage(uuid, text[])',
      $o$if not exists(select 1 from public.test_accounts where parent_id = w.parent_id) then$o$,
      $n$if not public.is_v2_family(w.parent_id) then$n$),
    ('public.assessment_v2_commit_start(uuid, text, text)',
      $o$when not exists (select 1 from public.test_accounts where parent_id = v_parent) then 'not-test-family'$o$,
      $n$when not public.is_v2_family(v_parent) then 'not-test-family'$n$),
    -- A 'not-test-family' decision is decided again once the family is in the v2 group; every other decision is final.
    ('public.assessment_v2_commit_start(uuid, text, text)',
      $o$if v_attempt.start_outcome is not null then$o$,
      $n$if v_attempt.start_outcome is not null and not (v_attempt.start_outcome = 'not-test-family' and public.is_v2_family(v_parent)) then$n$),
    -- Books go out in order: a v2 book waits for any lower-numbered book of the child, and any book waits for a
    -- lower-numbered v2 book of the child. A child with no v2 book finds nothing here.
    ('public.mark_workbook(uuid, text, uuid, text)',
      $o$if p_to = 'printed' then$o$,
      $n$declare behind record;
  begin
    select b.number, b.status into behind from public.workbooks b
      where b.child_id = w.child_id and b.number < w.number
        and b.status = any (case p_to when 'printed' then array['draft', 'approved'] else array['draft', 'approved', 'printed'] end)
        and (b.generator = 'v2' or exists (select 1 from public.workbooks v where v.id = p_workbook and v.generator = 'v2'))
      order by b.number limit 1;
    if found then
      return jsonb_build_object('status', 'refused', 'reason',
        format('workbook %s is still %s: move it to %s first', behind.number, behind.status, p_to));
    end if;
  end;
  if p_to = 'printed' then$n$)
  ) as gates(fn, old_gate, new_gate) loop
    definition := pg_get_functiondef(g.fn::regprocedure);
    if strpos(definition, g.new_gate) > 0 then
      continue;
    end if;
    at_gate := strpos(definition, g.old_gate);
    if at_gate = 0 or strpos(substr(definition, at_gate + length(g.old_gate)), g.old_gate) > 0 then
      raise exception 'Expected exactly one v2 family gate in %', g.fn;
    end if;
    execute replace(definition, g.old_gate, g.new_gate);
  end loop;
end
$migration$;

-- Approve a v2 draft. A v2 book is published as a draft with its PDF and has no workbook run, so the v1 approval
-- (approve_workbook_draft, on a run's draft revision) never applies to it. Service-only: the admin route checks the
-- admin and the origin. Refuses anything that is not a v2 draft with a PDF, a book that has a run, a family that is no
-- longer in the v2 group (switched off after the book was made), and a book while a lower-numbered book of the child is
-- still a draft (volume 2 of a split book waits for volume 1).
create or replace function public.approve_v2_workbook(p_workbook uuid, p_by uuid, p_by_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w record; behind record; v_deleting timestamptz; v_at timestamptz := now();
begin
  if p_workbook is null or p_by is null or p_by_email is null then
    return jsonb_build_object('status', 'refused', 'reason', 'the request is incomplete');
  end if;
  select id, parent_id, child_id into w from public.workbooks where id = p_workbook;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the workbook is not known'); end if;
  -- The family fence, the child, then the workbook: the order of mark_workbook and confirm_workbook_delivery.
  select deletion_requested_at into v_deleting from public.parents where id = w.parent_id for share;
  if not found or v_deleting is not null then
    return jsonb_build_object('status', 'refused', 'reason', 'the family is being deleted');
  end if;
  perform 1 from public.children where id = w.child_id for no key update;
  select id, parent_id, child_id, number, status, generator, pdf_path, printed_revision into w
    from public.workbooks where id = p_workbook for update;
  if not found then return jsonb_build_object('status', 'refused', 'reason', 'the workbook is not known'); end if;
  if w.generator is distinct from 'v2' then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook is not a v2 book: approve its draft on the run page');
  end if;
  if w.status <> 'draft' then
    return jsonb_build_object('status', 'refused', 'reason', format('the workbook is %s, not a draft', w.status));
  end if;
  if w.pdf_path is null then return jsonb_build_object('status', 'refused', 'reason', 'the workbook has no PDF'); end if;
  if exists (select 1 from public.workbook_runs where draft_id = p_workbook) then
    return jsonb_build_object('status', 'refused', 'reason', 'the workbook has a run: approve its draft on the run page');
  end if;
  if not public.is_v2_family(w.parent_id) then
    return jsonb_build_object('status', 'refused', 'reason',
      'the family no longer gets v2 workbooks: turn v2 workbooks on for the family to approve this book');
  end if;
  select b.number into behind from public.workbooks b
    where b.child_id = w.child_id and b.number < w.number and b.status = 'draft' order by b.number limit 1;
  if found then
    return jsonb_build_object('status', 'refused', 'reason', format('workbook %s is still a draft: approve it first', behind.number));
  end if;
  update public.workbooks set status = 'approved', approved_at = v_at where id = p_workbook;
  insert into public.workbook_audit (parent_id, child_id, workbook_id, actor_id, actor_email, action, detail)
    values (w.parent_id, w.child_id, p_workbook, p_by, p_by_email, 'workbook-approved',
      jsonb_build_object('number', w.number, 'generator', 'v2', 'printedRevision', w.printed_revision));
  return jsonb_build_object('status', 'approved', 'workbookId', p_workbook, 'at', v_at);
end $$;
revoke all on function public.approve_v2_workbook(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.approve_v2_workbook(uuid, uuid, text) to service_role;

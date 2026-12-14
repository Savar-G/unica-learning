-- UNI-407 follow-up to 20261213222847_admin_workbook_controls (deployed; left as it is), from the review of #1750.
--   1. Production (Greptile P1). admin_production_runs and admin_production_books read each child's runs and books from its
--      floor up, and the floor was the child's highest book of any status. With v1 Books 1 and 2 voided and a v2 Book 1
--      made to replace them, the floor stayed at the voided Book 2: the v2 Book 1 was never read, and Production and the
--      child's head card showed no current book. The floor now counts only the books that are not voided (the lowest active
--      run still lowers it, as before). Both functions keep returning the voided books from the floor up, so the page can
--      tell a voided book's runs from a draft waiting for review: with every book voided the floor is 0, every earlier run
--      is read, and each one stays an earlier try (src/lib/admin-production.ts), never a draft to review.
--   2. Edits (Greptile P2). A voided book is locked like a printed or shipped one where an edit starts or ends:
--      save_workbook_comment, send_workbook_comments, queue_workbook_edit and queue_workbook_layout_edit refuse it, and the
--      two finish functions (finish_workbook_question_edit_checked, behind finish_workbook_edit, and
--      finish_workbook_layout_edit) fail a batch of a voided book instead of reaching the revision lock. admin_void_workbook
--      now stops the book's queued or running edit (question or layout) in the same transaction as the void: the batch
--      fails with its reason and its sent comments fail with it, as a failed finish leaves them. Every worker path (claim,
--      frame, checkpoint, release, reserve and complete a call, finish) acts only on a running batch with its lease, so no
--      worker claims, resumes, requeues or finishes a stopped batch, and a worker in flight stops at its next call. The
--      stopped batches are named in the void's audit entry; batches, comments and revisions stay as history. A book voided
--      before this migration gets the same stop here, once.
--   Printed and shipped books keep their own locks and their own refusal words: only a voided book is added.
--
-- compat: additive for origin/main and for the deployed 20261213222847. Every function keeps its signature, grants and
-- answers (statuses and shapes); a voided book is refused with the status 'refused' each function already answers, with
-- its own reason. origin/main never voids a book (only this branch's admin route calls admin_void_workbook), so for
-- origin/main the production reads return the same rows as before. admin_void_workbook answers as before; the stopped
-- batches go only into its audit row.
--
-- Lock order (LOCK_ORDER.md): admin_void_workbook keeps its order (the parent FOR SHARE, rank 3; the child FOR NO KEY
-- UPDATE, rank 6; the draft FOR NO KEY UPDATE; the workbook FOR UPDATE), then takes the book's active workbook_edits rows
-- FOR UPDATE and then updates their sent comments: the order of finish_workbook_question_edit_checked and
-- finish_workbook_layout_edit (draft, workbook, edit, comments). send_workbook_comments and the queue functions take the
-- draft first too, so a send and a void wait for each other on the draft row. The worker calls lock only the edit row.
-- The patched refusals read rows each function already locks.
--
-- Safe to apply twice: create or replace, and each gate patch is skipped once done.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- 1. Production reads: the floor counts only the books that are not voided.
-- compat: same signature, grants and row type; the same rows for every child with no voided book (origin/main voids none).
create or replace function public.admin_production_runs() returns setof public.workbook_runs
  language sql stable security invoker set search_path = ''
as $$
  with top as (select w.child_id, max(w.number) as n from public.workbooks w where w.status <> 'voided' group by w.child_id),
  live as (select r.child_id, min(r.number) as n from public.workbook_runs r where r.status in ('queued', 'running') group by r.child_id)
  select r.* from public.workbook_runs r
  left join top t on t.child_id = r.child_id
  left join live l on l.child_id = r.child_id
  where (select public.is_admin())
    and r.number >= least(coalesce(t.n, 0), coalesce(l.n, t.n, 0))
$$;

-- compat: same signature, grants and row type. The voided books from the floor up are returned with the open ones, so a
-- voided book's runs are known as its history.
create or replace function public.admin_production_books() returns setof public.workbooks
  language sql stable security invoker set search_path = ''
as $$
  with top as (select w.child_id, max(w.number) as n from public.workbooks w where w.status <> 'voided' group by w.child_id),
  live as (select r.child_id, min(r.number) as n from public.workbook_runs r where r.status in ('queued', 'running') group by r.child_id)
  select w.* from public.workbooks w
  left join top t on t.child_id = w.child_id
  left join live l on l.child_id = w.child_id
  where (select public.is_admin())
    and w.number >= least(coalesce(t.n, 0), coalesce(l.n, t.n, 0))
$$;

-- 2. The edit gates: one exact text in each function's newest body, replaced. Anything else fails loudly; a body that
-- already has the new text is skipped.
-- compat: each function keeps its answers; a voided book is refused with 'refused', or its batch fails as a changed book's does.
do $migration$
declare
  g record;
  definition text;
  at_gate integer;
begin
  for g in select * from (values
    ('public.save_workbook_comment(uuid, integer, jsonb, uuid, text, boolean)',
      $o$if v_status in ('printed','shipped') then return jsonb_build_object('status','refused','reason','This workbook is printed or shipped. It cannot change.'); end if;$o$,
      $n$if v_status in ('printed','shipped') then return jsonb_build_object('status','refused','reason','This workbook is printed or shipped. It cannot change.'); end if;
  -- UNI-407: a voided book takes no comment.
  if v_status = 'voided' then return jsonb_build_object('status','refused','reason','This workbook was voided. It cannot change.'); end if;$n$),
    ('public.queue_workbook_edit(uuid, integer, integer, integer, text, text, jsonb, uuid, text, text)',
      $o$if v_status in ('printed','shipped') then return jsonb_build_object('status','refused','reason','This workbook is printed or shipped. It cannot change.'); end if;$o$,
      $n$if v_status in ('printed','shipped') then return jsonb_build_object('status','refused','reason','This workbook is printed or shipped. It cannot change.'); end if;
  -- UNI-407: a voided book takes no edit.
  if v_status = 'voided' then return jsonb_build_object('status','refused','reason','This workbook was voided. It cannot change.'); end if;$n$),
    ('public.queue_workbook_layout_edit(uuid, integer, jsonb, uuid, text)',
      $o$if v_status in ('printed','shipped') then return jsonb_build_object('status','refused','reason','This workbook is printed or shipped. It cannot change.'); end if;$o$,
      $n$if v_status in ('printed','shipped') then return jsonb_build_object('status','refused','reason','This workbook is printed or shipped. It cannot change.'); end if;
  -- UNI-407: a voided book takes no layout edit.
  if v_status = 'voided' then return jsonb_build_object('status','refused','reason','This workbook was voided. It cannot change.'); end if;$n$),
    -- The send holds the draft (as the void does) before it reads the book, and refuses before it resumes or queues a batch.
    ('public.send_workbook_comments(uuid, integer, uuid, text, text)',
      $o$perform 1 from public.workbook_drafts where id=p_draft for no key update;$o$,
      $n$perform 1 from public.workbook_drafts where id=p_draft for no key update;
  -- UNI-407: a voided book sends no comments and resumes no batch.
  if exists(select 1 from public.workbooks where id=p_draft and status='voided') then
    return jsonb_build_object('status','refused','reason','This workbook was voided. It cannot change.');
  end if;$n$),
    ('public.finish_workbook_question_edit_checked(uuid, uuid, jsonb, jsonb, jsonb, text)',
      $o$v_status in ('printed','shipped')) then p_error := 'This workbook changed. Reload the page.'; end if;$o$,
      $n$v_status in ('printed','shipped','voided')) then p_error := 'This workbook changed. Reload the page.'; end if;$n$),
    ('public.finish_workbook_layout_edit(uuid, uuid, jsonb, jsonb, text)',
      $o$or v_status in ('printed','shipped') then p_error:='This workbook changed or is printed. Reload the page.'; end if;$o$,
      $n$or v_status in ('printed','shipped','voided') then p_error:='This workbook changed or is printed. Reload the page.'; end if;$n$)
  ) as gates(fn, old_gate, new_gate) loop
    definition := pg_get_functiondef(g.fn::regprocedure);
    if strpos(definition, g.new_gate) > 0 then
      continue;
    end if;
    at_gate := strpos(definition, g.old_gate);
    if at_gate = 0 or strpos(substr(definition, at_gate + length(g.old_gate)), g.old_gate) > 0 then
      raise exception 'UNI-407 follow-up: expected exactly one gate in %: %', g.fn, g.old_gate;
    end if;
    execute replace(definition, g.old_gate, g.new_gate);
  end loop;
end
$migration$;

-- 3. Void one unshipped v1 workbook, and stop its queued or running edit in the same transaction. Service role only.
-- Answers as before: { status: 'voided', at, number } | { status: 'already', at, number } | { status: 'not-found' }
-- | { status: 'refused', reason }.
-- compat: same signature, grants and answers as 20261213222847; origin/main never calls it. The stopped batches are
-- named only in the audit row.
create or replace function public.admin_void_workbook(p_workbook uuid, p_reason text, p_by uuid, p_by_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w record;
  v_reason text := nullif(btrim(p_reason), '');
  v_deleting timestamptz;
  v_at timestamptz := now();
  v_stopped uuid[];
begin
  -- lock-order: verified (rank 3, rank 6, the draft, the workbook, then its active edits and their comments: the order of the finish functions)
  if p_workbook is null or p_by is null then
    return jsonb_build_object('status', 'refused', 'reason', 'the request names no workbook or no admin');
  end if;
  if v_reason is null or char_length(v_reason) > 500 then
    return jsonb_build_object('status', 'refused', 'reason', 'give a reason of 1 to 500 characters');
  end if;
  select parent_id, child_id into w from public.workbooks where id = p_workbook;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  -- The family, the child, the draft, then the workbook: the order of mark_workbook.
  select deletion_requested_at into v_deleting from public.parents where id = w.parent_id for share;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  if v_deleting is not null then
    return jsonb_build_object('status', 'refused', 'reason', 'the family is being deleted');
  end if;
  perform 1 from public.children where id = w.child_id for no key update;
  perform 1 from public.workbook_drafts where id = p_workbook for no key update;
  select id, parent_id, child_id, number, status, generator, voided_at into w from public.workbooks where id = p_workbook for update;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  if w.status = 'voided' then
    return jsonb_build_object('status', 'already', 'at', w.voided_at, 'number', w.number);
  end if;
  if w.generator <> 'v1' then
    return jsonb_build_object('status', 'refused', 'reason', 'only a v1 workbook can be voided');
  end if;
  if w.status not in ('draft', 'approved') then
    return jsonb_build_object('status', 'refused', 'reason',
      format('the workbook is %s: only a draft or approved workbook can be voided', w.status));
  end if;
  update public.workbooks set status = 'voided', voided_at = v_at, voided_by = p_by, void_reason = v_reason where id = p_workbook;
  -- The book's queued or running edit stops with the void: no worker claims, resumes or finishes it after this commits.
  select coalesce(array_agg(id order by id), '{}') into v_stopped from (
    select id from public.workbook_edits where draft_id = p_workbook and status in ('queued', 'running') order by id for update
  ) active;
  update public.workbook_comments set status = 'failed', error = 'This workbook was voided. The edit stopped.'
    where batch_id = any (v_stopped) and status = 'sent';
  update public.workbook_edits set status = 'failed', finished_at = v_at, error = 'This workbook was voided. The edit stopped.'
    where id = any (v_stopped);
  insert into public.workbook_audit (parent_id, child_id, draft_id, workbook_id, actor_id, actor_email, action, detail)
    values (w.parent_id, w.child_id, (select id from public.workbook_drafts where id = p_workbook), p_workbook, p_by, p_by_email,
      'workbook-voided', jsonb_build_object('number', w.number, 'from', w.status, 'reason', v_reason)
        || case when cardinality(v_stopped) > 0 then jsonb_build_object('stoppedEdits', to_jsonb(v_stopped)) else '{}'::jsonb end);
  return jsonb_build_object('status', 'voided', 'at', v_at, 'number', w.number);
end $$;
revoke all on function public.admin_void_workbook(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_void_workbook(uuid, text, uuid, text) to service_role;

-- 4. Once: an edit still queued or running on a book voided before this migration stops as a void now stops it. Each
-- book's draft and workbook rows are locked first, in id order, as the finish functions lock them.
do $stop$
declare
  b record;
begin
  for b in select distinct e.draft_id from public.workbook_edits e join public.workbooks w on w.id = e.draft_id
    where w.status = 'voided' and e.status in ('queued', 'running') order by e.draft_id loop
    perform 1 from public.workbook_drafts where id = b.draft_id for no key update;
    perform 1 from public.workbooks where id = b.draft_id for update;
    perform 1 from public.workbook_edits where draft_id = b.draft_id and status in ('queued', 'running') order by id for update;
    update public.workbook_comments set status = 'failed', error = 'This workbook was voided. The edit stopped.'
      where status = 'sent' and batch_id in (select id from public.workbook_edits where draft_id = b.draft_id and status in ('queued', 'running'));
    update public.workbook_edits set status = 'failed', finished_at = now(), error = 'This workbook was voided. The edit stopped.'
      where draft_id = b.draft_id and status in ('queued', 'running');
  end loop;
end
$stop$;

commit;

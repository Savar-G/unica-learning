-- UNI-407 review follow-up (#1750) to 20261213222847_admin_workbook_controls and 20261213235959_voided_workbook_follow_up.
-- Both are deployed and stay as they are.
--   1. Leaving the v2 group: assessment_v2_commit_start holds the family's workbook_v2_families row FOR SHARE, so
--      admin_set_v2_family cannot take the family out between the group check and the start write. Removing first wins:
--      the start waits for it and then reads a family outside the group.
--   2. v1 numbering: start_workbook_run numbers over the books that are not voided, as allocate_v2_workbook does.
--   3. A number in use: the open-book index replaced workbooks_child_number_key, so write_workbook names the new index and
--      keeps its answer 'the child already has workbook N'.
--   4. Void and approve: approve_workbook_draft takes the family, the child, then the draft, as admin_void_workbook and
--      mark_workbook do. It took the draft first and the child in write_workbook, so a repeated approval could deadlock.
--   5. Stopped comments: workbook_edit_call_pending no longer turns a voided book's failed comment back to pending. A
--      comment it turned back before this migration is failed once here, with its batch's reason.
--   6. admin_make_bank_level_live checks the version the page read before it answers 'already' for a live level.
--   7. admin_set_child_start_sheet answers 'already' only for the child's current start, not for a level already passed.
--
-- Lock order (LOCK_ORDER.md): the group row comes after the parent (rank 3) and before the attempt (rank 5), where
-- admin_set_child_start_sheet takes the test_accounts row. admin_set_v2_family holds the parent FOR SHARE and waits for
-- nothing after its delete, so the wait cannot cycle, also when report checkout already holds the later ranks.
-- test_accounts is not locked here: admin_set_test_account takes the parent FOR UPDATE and so already waits for the start,
-- and a direct delete runs a trigger that takes the report-checkout lock (rank 7), which checkout holds around this call.
--
-- Safe to apply twice: each patch is skipped once done, and the repair finds nothing the second time.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- 1. The live RPCs the two deployed migrations changed, each with the rule it must still hold and why its callers stay
-- safe. A missing rule stops this migration. (admin_production_runs, admin_production_books and admin_void_workbook have
-- their notes beside their definitions in 20261213235959.)
do $installed$
declare
  g record;
begin
  for g in select * from (values
    -- compat: same statuses and outcomes. Only a voided book stops counting as v1-child; a v1-child decided again answers already false, as a first decision does.
    ('public.assessment_v2_commit_start(uuid, text, text)', $t$where child_id = v_child and status <> 'voided') then 'v1-child'$t$),
    -- compat: the same text answers. Only a voided book stops answering v1-child.
    ('public.record_workbook_start(uuid, uuid, text, text, text, text)', $t$where child_id = p_child and status <> 'voided') then return 'v1-child'$t$),
    -- compat: the same answers and shape. The next number is the same for every child with no voided book.
    ('public.allocate_v2_workbook(jsonb)', $t$(select max(number) from public.workbooks where child_id = w_child and status <> 'voided')$t$),
    -- compat: a trigger, with the same P0001 error. Printed and shipped books keep their rules; only voided books join them.
    ('public.lock_printed_workbook()', $t$v_status in ('printed', 'shipped', 'voided')$t$),
    -- compat: the same three columns. One more attempt resolves a sheet: a v1-child the start writer would decide again.
    ('public.report_checkout_start(public.assessment_v2_attempts)', $t$p_attempt.start_outcome = 'v1-child' and public.is_v2_family(p_attempt.parent_id)$t$),
    -- compat: the same boolean. Only a voided book stops making a child ineligible.
    ('public.report_checkout_eligible(uuid)', $t$where child_id = p_child and status <> 'voided'$t$),
    -- compat: the same JSON keys. Only a voided v1 book stops holding back the retake.
    ('public.report_retake_status(uuid, uuid)', $t$w.generator is distinct from 'v2' and w.status <> 'voided'$t$),
    -- compat: the same boolean and event row. Only a voided book stops adding already-has-plan.
    ('public.insert_report_event(uuid, uuid, text, timestamp with time zone)', $t$parent_id = a.parent_id and status <> 'voided'$t$),
    -- compat: the same JSON keys. The count follows the start rule above.
    ('public.claim_workbook_start_alerts(boolean)', $t$where child_id = c.id and status <> 'voided'$t$),
    -- compat: the same answers. A voided book gets the status refused, which its caller already reads.
    ('public.save_workbook_comment(uuid, integer, jsonb, uuid, text, boolean)', $t$'This workbook was voided. It cannot change.'$t$),
    -- compat: as save_workbook_comment.
    ('public.send_workbook_comments(uuid, integer, uuid, text, text)', $t$'This workbook was voided. It cannot change.'$t$),
    -- compat: as save_workbook_comment.
    ('public.queue_workbook_edit(uuid, integer, integer, integer, text, text, jsonb, uuid, text, text)', $t$'This workbook was voided. It cannot change.'$t$),
    -- compat: as save_workbook_comment.
    ('public.queue_workbook_layout_edit(uuid, integer, jsonb, uuid, text)', $t$'This workbook was voided. It cannot change.'$t$),
    -- compat: behind finish_workbook_edit, with the same answers. A voided book's batch fails with the reason of a changed book.
    ('public.finish_workbook_question_edit_checked(uuid, uuid, jsonb, jsonb, jsonb, text)', $t$v_status in ('printed','shipped','voided')$t$),
    -- compat: the same answers. A voided book's batch fails with the reason of a changed book.
    ('public.finish_workbook_layout_edit(uuid, uuid, jsonb, jsonb, text)', $t$v_status in ('printed','shipped','voided')$t$)
  ) as installed(fn, rule) loop
    if strpos(pg_get_functiondef(g.fn::regprocedure), g.rule) = 0 then
      raise exception 'UNI-407 guards: % does not hold its rule: %', g.fn, g.rule;
    end if;
  end loop;
end
$installed$;

-- 2. The patches: one exact text in each function's newest body, replaced. Anything else fails loudly; a body that
-- already has the new text is skipped. Signatures, grants and defaults stay as they are.
do $migration$
declare
  g record;
  definition text;
  at_gate integer;
begin
  for g in select * from (values
    -- compat: the same statuses and outcomes. It only waits for a removal in progress, and a removal waits for it.
    ('public.assessment_v2_commit_start(uuid, text, text)',
      $o$if not found or v_deleting is not null then return jsonb_build_object('status', 'not_ready'); end if;$o$,
      $n$if not found or v_deleting is not null then return jsonb_build_object('status', 'not_ready'); end if;
  -- UNI-407: the family stays in the v2 group until this commits. A removal that came first leaves no row here.
  perform 1 from public.workbook_v2_families where parent_id = v_parent for share;$n$),
    -- compat: the same answers and audit. The number is the same for every child with no voided book.
    ('public.start_workbook_run(uuid, uuid, text, integer, integer)',
      $o$(select max(number) from public.workbooks where child_id = p_child)$o$,
      $n$(select max(number) from public.workbooks where child_id = p_child and status <> 'voided')$n$),
    -- compat: gives back the reason callers read before 20261213222847 renamed the unique index.
    ('public.write_workbook(jsonb, smallint)',
      $o$when 'workbooks_child_number_key' then$o$,
      $n$when 'workbooks_child_number_open_key' then$n$),
    -- compat: the same answers, checks and writes. Only the order of the locks changes.
    ('public.approve_workbook_draft(uuid, integer, jsonb, smallint, uuid, text)',
      $o$select id, parent_id, child_id, number into d from public.workbook_drafts where id = p_draft for no key update;$o$,
      $n$-- UNI-407: the family, the child, then the draft: the order of admin_void_workbook and mark_workbook.
  select parent_id, child_id into d from public.workbook_drafts where id = p_draft;
  perform 1 from public.parents where id = d.parent_id for share;
  perform 1 from public.children where id = d.child_id for no key update;
  select id, parent_id, child_id, number into d from public.workbook_drafts where id = p_draft for no key update;$n$),
    -- compat: a trigger. A book that is not voided keeps its pending retries.
    ('public.workbook_edit_call_pending()',
      $o$) then new.status:='pending'; end if;$o$,
      $n$) and not exists (
    -- UNI-407: a voided book's stopped comment stays failed.
    select 1 from public.workbooks w where w.id=new.draft_id and w.status='voided'
  ) then new.status:='pending'; end if;$n$),
    -- compat: origin/main never calls it. The same answers: a live level now refuses an older version, as a draft does.
    ('public.admin_make_bank_level_live(text, timestamp with time zone, uuid, integer, uuid, text)',
      $o$if v_level.status = 'live' then return jsonb_build_object('status', 'already'); end if;$o$,
      $n$if v_level.status = 'live' then
    -- A retry names the newest frozen version. The level's change time is not compared: going live moved it.
    select s.id, s.version into v_snapshot from public.bank_snapshots s where s.level_id = p_level order by s.version desc limit 1;
    if v_snapshot.id = p_snapshot and v_snapshot.version = p_snapshot_version then return jsonb_build_object('status', 'already'); end if;
    return jsonb_build_object('status', 'refused', 'reason',
      format('the level was frozen again since the page read it (version %s is the newest now): reload the page', v_snapshot.version));
  end if;$n$),
    -- compat: origin/main never calls it. The same answers: a start the child has moved past falls through to has-start.
    ('public.admin_set_child_start_sheet(uuid, text, text, text, text, uuid, text)',
      $o$where child_id = p_child and level_id = p_level and start_sheet_id = p_start_sheet) then$o$,
      $n$where child_id = p_child and level_id = p_level and start_sheet_id = p_start_sheet
    and level_test_state <> 'passed') then$n$)
  ) as gates(fn, old_gate, new_gate) loop
    definition := pg_get_functiondef(g.fn::regprocedure);
    if strpos(definition, g.new_gate) > 0 then
      continue;
    end if;
    at_gate := strpos(definition, g.old_gate);
    if at_gate = 0 or strpos(substr(definition, at_gate + length(g.old_gate)), g.old_gate) > 0 then
      raise exception 'UNI-407 guards: expected exactly one gate in %: %', g.fn, g.old_gate;
    end if;
    execute replace(definition, g.old_gate, g.new_gate);
  end loop;
end
$migration$;

-- 3. Once: a comment of a batch the void stopped, turned back to pending by the old trigger, is failed as the void meant.
-- A comment still pending for any other reason (never sent, or returned before the void) is not touched. Each book's
-- draft and workbook rows are locked first, in id order, then its batches, as the finish functions lock them.
do $repair$
declare
  b record;
begin
  for b in select distinct c.draft_id from public.workbook_comments c
    join public.workbook_edits e on e.id = c.batch_id join public.workbooks w on w.id = c.draft_id
    where w.status = 'voided' and c.status = 'pending' and e.status = 'failed' and e.error = 'This workbook was voided. The edit stopped.'
    order by c.draft_id loop
    perform 1 from public.workbook_drafts where id = b.draft_id for no key update;
    perform 1 from public.workbooks where id = b.draft_id for update;
    perform 1 from public.workbook_edits where draft_id = b.draft_id order by id for update;
    update public.workbook_comments c set status = 'failed', error = e.error from public.workbook_edits e
      where c.draft_id = b.draft_id and c.status = 'pending' and e.id = c.batch_id
        and e.status = 'failed' and e.error = 'This workbook was voided. The edit stopped.';
  end loop;
end
$repair$;

commit;

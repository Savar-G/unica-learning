-- UNI-407: three audited admin actions that replace the hand-written SQL used to move a family onto v2 books.
--   1. Void an unshipped v1 workbook (admin_void_workbook). A voided book keeps its row, its pages and its audit as
--      history, with status 'voided', voided_at, voided_by and void_reason. Only a v1 book that is a draft or approved can
--      be voided: a printed book is locked (lock_printed_workbook) and a shipped book is the family's. A voided book no
--      longer blocks the v2 start, the next book number or a v2 publish:
--        * assessment_v2_commit_start and record_workbook_start: a voided book is not a v1 book ('v1-child');
--        * allocate_v2_workbook: the next number is counted over the books that are not voided;
--        * workbooks (child_id, number): unique among the books that are not voided (a partial unique index replaces
--          workbooks_child_number_key), so the v2 Book 1 can take number 1 beside a voided v1 Book 1.
--      mark_workbook needs no change: it marks only an approved or printed book, and its order check reads only draft,
--      approved and printed books. lock_printed_workbook keeps a voided book as it is: its status and identity never
--      change again, and its pages, questions and draft revisions cannot be written (as for a printed book).
--   2. Make a bank level live after a full freeze (admin_make_bank_level_live). It goes through bank_write_level, the one
--      app writer of bank_levels, so the freeze lock order, the ladder checks and the full-freeze rule (also the trigger
--      bank_level_live_requires_full_freeze) apply as they do to any status change. Each change is logged in the new
--      bank_level_audit table, in the same transaction.
--   3. Set a test child's start sheet without an assessment attempt (admin_set_child_start_sheet). Test families only
--      (public.test_accounts): a family in the v2 group that is not a test family (workbook_v2_families) is a real
--      family and is refused. The same rule and the same checks as assessment_v2_commit_start: the per-child lock, then
--      the child-bank-state key, then the bank lock; the sheet must be the first sheet of its topic in the newest
--      snapshot of a live level, named by its content hash.
-- Each action writes its audit row in the same transaction as its change, so there is no change without its entry.
-- A retry of an action that already happened answers 'already' and writes no second entry.
--
-- compat: additive for origin/main. The new columns are nullable, the status check only widens, and no row is voided
-- until the new admin route is deployed. The patched functions keep their signatures, grants and answers; only a voided
-- book stops counting. The three admin functions and bank_level_audit are new: origin/main does not call them.
--
-- Lock order (LOCK_ORDER.md): admin_void_workbook takes the parent FOR SHARE (rank 3), the child FOR NO KEY UPDATE
-- (rank 6), then the draft FOR NO KEY UPDATE and the workbook FOR UPDATE: the order of mark_workbook and
-- approve_v2_workbook, and of allocate_v2_workbook and publish_v2_workbook, which read the child's books under the same
-- child lock. admin_set_child_start_sheet takes ranks 3, 6 and 8 (child-bank-state, then unica.bank_freeze_level), the
-- order of assessment_v2_commit_start. admin_make_bank_level_live takes no lock before bank_write_level, which takes the
-- freeze lock before the level's row lock.
--
-- Safe to apply twice: if not exists / drop constraint if exists / or replace, and each gate patch is skipped once done.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- 1. Voided workbooks.
alter table public.workbooks add column if not exists voided_at timestamptz;
alter table public.workbooks add column if not exists voided_by uuid;
alter table public.workbooks add column if not exists void_reason text;
alter table public.workbooks drop constraint if exists workbooks_status_check;
alter table public.workbooks add constraint workbooks_status_check
  check (status in ('draft', 'approved', 'printed', 'shipped', 'voided'));
alter table public.workbooks drop constraint if exists workbooks_void_check;
alter table public.workbooks add constraint workbooks_void_check check (
  (status = 'voided') = (voided_at is not null)
  and (voided_at is null) = (voided_by is null)
  and (voided_at is null) = (void_reason is null)
  and (void_reason is null or char_length(void_reason) between 1 and 500)
  and (status <> 'voided' or generator = 'v1')
);

-- One open book per number and child; a voided book keeps its number as history and frees it.
create unique index if not exists workbooks_child_number_open_key on public.workbooks (child_id, number) where status <> 'voided';
create index if not exists workbooks_child_number_idx on public.workbooks (child_id, number);
alter table public.workbooks drop constraint if exists workbooks_child_number_key;

-- 2. The audit of bank level changes. The bank tables are service-role only, and so is this one.
create table if not exists public.bank_level_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  level_id text not null check (level_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  actor_id uuid,
  actor_email text check (char_length(actor_email) <= 320),
  action text not null check (action ~ '^[a-z][a-z-]{1,40}$'),
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) < 20000)
);
create index if not exists bank_level_audit_level_idx on public.bank_level_audit (level_id, at desc);
alter table public.bank_level_audit enable row level security;
revoke all on table public.bank_level_audit from public, anon, authenticated;
grant select on table public.bank_level_audit to service_role;

-- 3. The gates: one exact text in each function's newest body, replaced. Anything else fails loudly; a body that already
-- has the new text is skipped.
do $migration$
declare
  g record;
  definition text;
  at_gate integer;
begin
  for g in select * from (values
    ('public.assessment_v2_commit_start(uuid, text, text)',
      $o$when exists (select 1 from public.workbooks where child_id = v_child) then 'v1-child'$o$,
      $n$when exists (select 1 from public.workbooks where child_id = v_child and status <> 'voided') then 'v1-child'$n$),
    ('public.record_workbook_start(uuid, uuid, text, text, text, text)',
      $o$if exists (select 1 from public.workbooks where child_id = p_child) then return 'v1-child'; end if;$o$,
      $n$if exists (select 1 from public.workbooks where child_id = p_child and status <> 'voided') then return 'v1-child'; end if;$n$),
    ('public.allocate_v2_workbook(jsonb)',
      $o$(select max(number) from public.workbooks where child_id = w_child)$o$,
      $n$(select max(number) from public.workbooks where child_id = w_child and status <> 'voided')$n$),
    -- A voided book never changes again: no status or identity change.
    ('public.lock_printed_workbook()',
      $o$  if tg_table_name = 'workbooks' then
$o$,
      $n$  if tg_table_name = 'workbooks' then
    -- UNI-407: a voided book is kept as history: its status and identity never change again.
    if old.status = 'voided' and (new.status is distinct from 'voided'
      or (new.id, new.parent_id, new.child_id, new.number, new.generator, new.voided_at, new.voided_by, new.void_reason)
        is distinct from (old.id, old.parent_id, old.child_id, old.number, old.generator, old.voided_at, old.voided_by, old.void_reason)) then
      raise exception 'workbook % is voided: it cannot change', old.id using errcode = 'P0001';
    end if;
$n$),
    -- ... and its pages, questions and draft revisions are locked as a printed book's are.
    ('public.lock_printed_workbook()',
      $o$  if v_status in ('printed', 'shipped') then$o$,
      $n$  if v_status in ('printed', 'shipped', 'voided') then$n$)
  ) as gates(fn, old_gate, new_gate) loop
    definition := pg_get_functiondef(g.fn::regprocedure);
    if strpos(definition, g.new_gate) > 0 then
      continue;
    end if;
    at_gate := strpos(definition, g.old_gate);
    if at_gate = 0 or strpos(substr(definition, at_gate + length(g.old_gate)), g.old_gate) > 0 then
      raise exception 'UNI-407: expected exactly one gate in %: %', g.fn, g.old_gate;
    end if;
    execute replace(definition, g.old_gate, g.new_gate);
  end loop;
end
$migration$;

-- Void one unshipped v1 workbook. Service role only (the admin route checks the admin and passes the actor). Answers
-- { status: 'voided', at, number } | { status: 'already', at, number } (a retry: nothing is written again)
-- | { status: 'not-found' } | { status: 'refused', reason }.
-- compat: a new function. origin/main never calls it; only this branch's admin route does.
create or replace function public.admin_void_workbook(p_workbook uuid, p_reason text, p_by uuid, p_by_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  w record;
  v_reason text := nullif(btrim(p_reason), '');
  v_deleting timestamptz;
  v_at timestamptz := now();
begin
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
  insert into public.workbook_audit (parent_id, child_id, draft_id, workbook_id, actor_id, actor_email, action, detail)
    values (w.parent_id, w.child_id, (select id from public.workbook_drafts where id = p_workbook), p_workbook, p_by, p_by_email,
      'workbook-voided', jsonb_build_object('number', w.number, 'from', w.status, 'reason', v_reason));
  return jsonb_build_object('status', 'voided', 'at', v_at, 'number', w.number);
end $$;
revoke all on function public.admin_void_workbook(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_void_workbook(uuid, text, uuid, text) to service_role;

-- Make a draft bank level live. `p_expected` is the level's updated_at as the admin page read it. Service role only.
-- Answers { status: 'live', version, snapshotVersion } | { status: 'already' } (live already: nothing is written)
-- | { status: 'not-found' } | { status: 'refused', reason }.
-- compat: a new function. origin/main never calls it; only this branch's admin route does.
create or replace function public.admin_make_bank_level_live(p_level text, p_expected timestamptz, p_by uuid, p_by_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_level public.bank_levels;
  v_answer jsonb;
  v_snapshot record;
begin
  if p_level is null or p_by is null then
    return jsonb_build_object('status', 'refused', 'reason', 'the request names no level or no admin');
  end if;
  select * into v_level from public.bank_levels where id = p_level;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  if v_level.status = 'live' then return jsonb_build_object('status', 'already'); end if;
  if v_level.status <> 'draft' then
    return jsonb_build_object('status', 'refused', 'reason', format('the level is %s: only a draft level can be made live', v_level.status));
  end if;
  if p_expected is null or v_level.updated_at <> p_expected then
    return jsonb_build_object('status', 'refused', 'reason', 'the level changed since the page read it');
  end if;
  -- A plain reason before the write; bank_write_level and the trigger check it again under the freeze lock.
  select s.version, s.scope, exists (select 1 from public.bank_snapshot_items i where i.snapshot_id = s.id and i.kind = 'sheet') as has_sheet
    into v_snapshot from public.bank_snapshots s where s.level_id = p_level order by s.version desc limit 1;
  if not found then
    return jsonb_build_object('status', 'refused', 'reason', 'the level has no frozen version: freeze the whole workbook level first');
  end if;
  if v_snapshot.scope is distinct from 'full' or not v_snapshot.has_sheet then
    return jsonb_build_object('status', 'refused', 'reason',
      format('version %s, the newest frozen version, is for the placement test only: freeze the whole workbook level first', v_snapshot.version));
  end if;
  begin
    v_answer := public.bank_write_level(jsonb_build_object(
      'level', to_jsonb(v_level) || jsonb_build_object('status', 'live'), 'expected', v_level.updated_at));
  exception when sqlstate 'PT409' then
    -- Another write came first: a second press of the button after the first one made it live, or any other change.
    if exists (select 1 from public.bank_levels where id = p_level and status = 'live') then
      return jsonb_build_object('status', 'already');
    end if;
    return jsonb_build_object('status', 'refused', 'reason', sqlerrm);
  end;
  -- Under the freeze lock bank_write_level took: the snapshot it checked is still the newest.
  select s.version, s.content_hash into v_snapshot from public.bank_snapshots s where s.level_id = p_level order by s.version desc limit 1;
  insert into public.bank_level_audit (level_id, actor_id, actor_email, action, detail)
    values (p_level, p_by, p_by_email, 'level-made-live', jsonb_build_object('from', 'draft', 'snapshotVersion', v_snapshot.version,
      'snapshotHash', v_snapshot.content_hash, 'version', v_answer->>'version'));
  return jsonb_build_object('status', 'live', 'version', v_answer->>'version', 'snapshotVersion', v_snapshot.version);
end $$;
revoke all on function public.admin_make_bank_level_live(text, timestamptz, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_make_bank_level_live(text, timestamptz, uuid, text) to service_role;

-- Set a test child's start sheet, with no assessment attempt. The sheet is the first sheet of `p_topic` in the newest
-- snapshot of the live level `p_level`, whose content hash is `p_snapshot_hash`. Service role only.
-- Answers { status: 'set' } | { status: 'already' } (this start is already the child's: nothing is written)
-- | { status: 'not-found' } | { status: 'refused', reason, code } with code one of not-test-family, deleting, has-start,
-- has-v2-book, v1-child, v1-card, snapshot-changed, no-sheet.
-- compat: a new function. origin/main never calls it; only this branch's admin route does.
create or replace function public.admin_set_child_start_sheet(p_child uuid, p_level text, p_topic text, p_start_sheet text,
  p_snapshot_hash text, p_by uuid, p_by_email text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_parent uuid;
  v_deleting timestamptz;
  v_snapshot uuid;
  v_version integer;
  v_hash text;
  v_refuse text;
begin
  -- lock-order: verified (ranks 3, 6, then 8: child-bank-state and unica.bank_freeze_level, as assessment_v2_commit_start)
  if p_child is null or p_level is null or p_topic is null or p_start_sheet is null or p_snapshot_hash is null or p_by is null then
    return jsonb_build_object('status', 'refused', 'code', 'no-sheet', 'reason', 'the request names no child, level, topic, sheet or admin');
  end if;
  select parent_id into v_parent from public.children where id = p_child;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  select deletion_requested_at into v_deleting from public.parents where id = v_parent for share;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  if v_deleting is not null then
    return jsonb_build_object('status', 'refused', 'code', 'deleting', 'reason', 'the family is being deleted');
  end if;
  -- Test families only. A family in the v2 group that is not a test family is a real family.
  if not exists (select 1 from public.test_accounts where parent_id = v_parent) then
    return jsonb_build_object('status', 'refused', 'code', 'not-test-family', 'reason', 'only a test family''s child can be given a start sheet this way');
  end if;
  perform 1 from public.children where id = p_child and parent_id = v_parent for no key update;
  if not found then return jsonb_build_object('status', 'not-found'); end if;
  if exists (select 1 from public.child_deletions where child_id = p_child) then
    return jsonb_build_object('status', 'refused', 'code', 'deleting', 'reason', 'the child is being deleted');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || p_child::text, 0));
  -- A retry after a lost answer: the start is already this one.
  if exists (select 1 from public.child_bank_state where child_id = p_child and level_id = p_level and start_sheet_id = p_start_sheet) then
    return jsonb_build_object('status', 'already');
  end if;
  -- The start rule of assessment_v2_commit_start, in its order, past the test family.
  v_refuse := case
    when exists (select 1 from public.workbooks where child_id = p_child and generator = 'v2') then 'has-v2-book'
    when exists (select 1 from public.child_bank_state where child_id = p_child) then 'has-start'
    when exists (select 1 from public.workbooks where child_id = p_child and status <> 'voided') then 'v1-child'
    when exists (select 1 from public.card_setups where child_id = p_child and card_saved_at is not null) then 'v1-card'
  end;
  if v_refuse is not null then
    return jsonb_build_object('status', 'refused', 'code', v_refuse, 'reason', case v_refuse
      when 'has-v2-book' then 'the child has a v2 book'
      when 'has-start' then 'the child already has a start sheet'
      when 'v1-child' then 'the child has a v1 workbook that is not voided'
      else 'the child has a saved card waiting for its first v1 workbook' end);
  end if;
  -- The bank lock, last: no freeze runs between this check and the insert.
  perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
  select s.id, s.version, s.content_hash into v_snapshot, v_version, v_hash from public.bank_snapshots s
    where s.level_id = p_level order by s.version desc limit 1;
  if v_hash is distinct from p_snapshot_hash or not exists (select 1 from public.bank_levels where id = p_level and status = 'live') then
    return jsonb_build_object('status', 'refused', 'code', 'snapshot-changed', 'reason', 'the level is not live, or it was frozen again since the page read it');
  end if;
  if not exists (
    select 1 from public.bank_snapshot_items i
    where i.snapshot_id = v_snapshot and i.kind = 'topic' and i.content->>'code' = p_topic and i.content->'sheets'->>0 = p_start_sheet
  ) or not exists (
    select 1 from public.bank_snapshot_items i where i.snapshot_id = v_snapshot and i.kind = 'sheet' and i.key = p_start_sheet
  ) then
    return jsonb_build_object('status', 'refused', 'code', 'no-sheet', 'reason', 'the sheet is not the first sheet of the topic in the level''s live version');
  end if;
  insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request)
    values (p_child, v_parent, p_level, p_start_sheet, 'not-due', 'same')
    on conflict do nothing;
  if not found then
    return jsonb_build_object('status', 'refused', 'code', 'has-start', 'reason', 'the child already has a start sheet');
  end if;
  insert into public.workbook_audit (parent_id, child_id, actor_id, actor_email, action, detail)
    values (v_parent, p_child, p_by, p_by_email, 'start-sheet-set', jsonb_build_object('levelId', p_level, 'topicId', p_topic,
      'sheetId', p_start_sheet, 'snapshotVersion', v_version, 'snapshotHash', v_hash));
  return jsonb_build_object('status', 'set');
end $$;
revoke all on function public.admin_set_child_start_sheet(uuid, text, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_child_start_sheet(uuid, text, text, text, text, uuid, text) to service_role;

commit;

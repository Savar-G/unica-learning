-- UNI-364 (report v2, start commitment): where Workbook 1 starts is written once per child, by the attempt that finished
-- first, in one transaction with that attempt's record of it. Step 2 of 2: 20261205230300_child_bank_state_one_open_start
-- (the one-open-start index) must be applied and committed first; this migration refuses to run without it. Additive: new
-- nullable columns, a new function, a statement trigger on bank_snapshot_items and a row trigger on bank_levels (their
-- functions callable by no role), and record_workbook_start (20261205035842, no caller) loses its grant. Every lock wait
-- is bounded (lock_timeout 5s): past it the migration fails and changes nothing.
--   * assessment_v2_attempts.committed_start / start_outcome / start_decided_at: the attempt's start decision. Null until
--     decided. committed_start is true only when this attempt inserted the child's start row. A retry after a lost
--     response reads the decision and never decides again.
--   * child_bank_state_one_open_start (built by 20261205230300): at most one open start row per child; the first write wins.
--   * assessment_v2_commit_start(attempt, start sheet, snapshot hash): service role only. It reads the attempt's owner
--     without a lock, then takes its locks in the order the claim (assessment_v2_claim_attempt) and the workbook-run
--     functions use: the family write lock (the parent row FOR SHARE, as assert_family_writable takes it), then the
--     attempt row FOR UPDATE (revalidated: still completed, still this owner, still undecided), then the child row FOR NO
--     KEY UPDATE (the per-child lock), then the child key record_workbook_start took. A claim retry or a child deletion
--     that holds the parent FOR UPDATE therefore makes it wait before it holds anything, and the fence triggers of its
--     insert and update find the parent lock already held. It applies the rule in this order (startRule in
--     src/lib/workbook-v2-publish/workbook-start.ts is the same rule):
--       Clear or no start topic -> 'clear'; a family not in test_accounts (the v2 test group) -> 'not-test-family';
--       a v2 book -> 'has-v2-book'; any child_bank_state row -> 'has-start'; any other book -> 'v1-child';
--       a saved card waiting for its first (v1) workbook -> 'v1-card'; else it writes.
--     To write, it takes the bank lock of bank_freeze_level last, after every row lock, so it never holds the bank lock
--     while it waits for a row: it checks that the level is live, that its newest snapshot is the one the caller
--     resolved the sheet in (content hash), and that the sheet is the first sheet of the result's start topic there;
--     then it inserts the row ('written', or 'has-start' when the one-open-start index refuses it). It records the
--     outcome on the attempt in the same transaction. Answers: decided (with `already` when it was decided before),
--     not_ready (no such attempt, not completed, not claimed, the owner changed, or the family or child is being
--     deleted), no_sheet, snapshot_changed. Only 'decided' changes anything.
--   * bank_snapshot_keeps_open_starts: a new snapshot (each freeze is the newest of its level) that drops a sheet an open
--     start of that level points to is refused, under the same bank lock, so a committed start sheet always exists in
--     the live snapshot (position() would refuse that start for Workbook 1 and every later book). Only a drop counts: the
--     sheet is in the level's current snapshot (the newest before this one) and missing from the new one. A start that
--     already points to a sheet the current snapshot lacks (a legacy row) never blocks a freeze; audit those with
--     supabase/tests/workbook_start_stale_audit.sql before applying.
--   * bank_level_keeps_open_starts: a level cannot leave 'live' (to 'draft' or 'retired', through bank_write_level or any
--     other update) while an open start of a child points into it, under the same bank lock as the start write and the
--     freeze: make-book reads a child's open level only when it is live, so a retired level would leave that child with
--     no book (no-live-snapshot). The start write checks 'live' under that lock, so the two never cross. Once the child
--     passes the level (or the row is gone), the level can be retired.
-- Use bank_write_level for status changes. A direct UPDATE bank_levels SET status = … from the SQL editor can deadlock with a concurrent bank_freeze_level because they take locks in opposite order. PostgreSQL aborts one transaction, which can be retried.

set local lock_timeout = '5s';
do $$
begin
  if to_regclass('public.child_bank_state_one_open_start') is null then
    raise exception 'apply 20261205230300_child_bank_state_one_open_start first: the one-open-start index is missing';
  end if;
end $$;

-- 1. The attempt's start decision.
alter table public.assessment_v2_attempts
  add column if not exists committed_start boolean,
  add column if not exists start_outcome text
    check (start_outcome in ('written', 'clear', 'not-test-family', 'has-v2-book', 'has-start', 'v1-child', 'v1-card')),
  add column if not exists start_decided_at timestamptz;
alter table public.assessment_v2_attempts add constraint assessment_v2_attempts_start_decision_check check (
  (committed_start is null and start_outcome is null and start_decided_at is null)
  or (committed_start is not null and start_outcome is not null and start_decided_at is not null and committed_start = (start_outcome = 'written'))
);

-- 2. One open start per child: the index child_bank_state_one_open_start, built by 20261205230300 (checked above).

-- 3. The one start writer.
create function public.assessment_v2_commit_start(p_attempt_id uuid, p_start_sheet text, p_snapshot_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_attempt public.assessment_v2_attempts;
  v_parent uuid;
  v_child uuid;
  v_deleting timestamptz;
  v_level text;
  v_topic text;
  v_outcome text;
  v_snapshot uuid;
  v_hash text;
begin
  -- The owner, read without a lock: no row lock is taken before the family write lock.
  select parent_id, child_id into v_parent, v_child from public.assessment_v2_attempts where id = p_attempt_id;
  if not found or v_parent is null or v_child is null then return jsonb_build_object('status', 'not_ready'); end if;

  -- 1. The family write lock (assert_family_writable's lock, without its exception): a family being deleted decides nothing.
  select deletion_requested_at into v_deleting from public.parents where id = v_parent for share;
  if not found or v_deleting is not null then return jsonb_build_object('status', 'not_ready'); end if;

  -- 2. The attempt, revalidated under its lock.
  select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found or v_attempt.status <> 'completed' or v_attempt.parent_id is distinct from v_parent or v_attempt.child_id is distinct from v_child then
    return jsonb_build_object('status', 'not_ready');
  end if;
  if v_attempt.start_outcome is not null then
    return jsonb_build_object('status', 'decided', 'committed', v_attempt.committed_start, 'outcome', v_attempt.start_outcome, 'already', true);
  end if;

  -- 3. The per-child lock (as the workbook writers take it), then the child key of record_workbook_start.
  perform 1 from public.children where id = v_child and parent_id = v_parent for no key update;
  if not found or exists (select 1 from public.child_deletions where child_id = v_child) then
    return jsonb_build_object('status', 'not_ready');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || v_child::text, 0));

  v_level := v_attempt.result->'start'->>'levelId';
  v_topic := v_attempt.result->'start'->>'topicId';
  v_outcome := case
    when v_attempt.result->>'status' = 'clear' or v_level is null or v_topic is null then 'clear'
    when not exists (select 1 from public.test_accounts where parent_id = v_parent) then 'not-test-family'
    when exists (select 1 from public.workbooks where child_id = v_child and generator = 'v2') then 'has-v2-book'
    when exists (select 1 from public.child_bank_state where child_id = v_child) then 'has-start'
    when exists (select 1 from public.workbooks where child_id = v_child) then 'v1-child'
    -- A saved card waiting for its first workbook: every card_setups row is a v1 card until checkout versions exist.
    when exists (select 1 from public.card_setups where child_id = v_child and card_saved_at is not null) then 'v1-card'
  end;

  if v_outcome is null then
    if p_start_sheet is null or p_snapshot_hash is null then return jsonb_build_object('status', 'no_sheet'); end if;
    -- 4. The bank lock bank_freeze_level takes, last: no freeze of any level runs between this check and the insert.
    -- Every row lock the insert's and the update's fence triggers ask for (the parent FOR SHARE) is already held, so
    -- nothing after this point waits for another transaction while the bank lock is held.
    perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
    select s.id, s.content_hash into v_snapshot, v_hash from public.bank_snapshots s
    where s.level_id = v_level order by s.version desc limit 1;
    if v_hash is distinct from p_snapshot_hash
      or not exists (select 1 from public.bank_levels where id = v_level and status = 'live') then
      return jsonb_build_object('status', 'snapshot_changed');
    end if;
    if not exists (
      select 1 from public.bank_snapshot_items i
      where i.snapshot_id = v_snapshot and i.kind = 'topic' and i.content->>'code' = v_topic and i.content->'sheets'->>0 = p_start_sheet
    ) or not exists (
      select 1 from public.bank_snapshot_items i where i.snapshot_id = v_snapshot and i.kind = 'sheet' and i.key = p_start_sheet
    ) then
      return jsonb_build_object('status', 'no_sheet');
    end if;
    insert into public.child_bank_state (child_id, parent_id, level_id, start_sheet_id, level_test_state, pages_request)
    values (v_child, v_parent, v_level, p_start_sheet, 'not-due', 'same')
    on conflict do nothing;
    v_outcome := case when found then 'written' else 'has-start' end;
  end if;

  update public.assessment_v2_attempts
  set committed_start = (v_outcome = 'written'), start_outcome = v_outcome, start_decided_at = now()
  where id = p_attempt_id;
  return jsonb_build_object('status', 'decided', 'committed', v_outcome = 'written', 'outcome', v_outcome, 'already', false);
end $$;
revoke all on function public.assessment_v2_commit_start(uuid, text, text) from public, anon, authenticated;
grant execute on function public.assessment_v2_commit_start(uuid, text, text) to service_role;

-- 4. No new snapshot drops an open start sheet of its level: only a sheet the level's current snapshot (the newest
-- before this one) holds and the new one lacks counts, so a legacy start whose sheet is already absent blocks nothing.
create function public.bank_snapshot_keeps_open_starts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_problem text;
begin
  perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
  select string_agg(distinct format('%s (level %s)', b.start_sheet_id, b.level_id), ', ') into v_problem
  from (select distinct n.snapshot_id from new_items n) ns
  join public.bank_snapshots s on s.id = ns.snapshot_id
  join lateral (
    select prev.id from public.bank_snapshots prev
    where prev.level_id = s.level_id and prev.version < s.version order by prev.version desc limit 1
  ) cur on true
  join public.child_bank_state b on b.level_id = s.level_id and b.start_sheet_id is not null and b.level_test_state <> 'passed'
  where s.version = (select max(x.version) from public.bank_snapshots x where x.level_id = s.level_id)
    and exists (select 1 from public.bank_snapshot_items i where i.snapshot_id = cur.id and i.kind = 'sheet' and i.key = b.start_sheet_id)
    and not exists (select 1 from public.bank_snapshot_items i where i.snapshot_id = s.id and i.kind = 'sheet' and i.key = b.start_sheet_id);
  if v_problem is not null then
    raise exception 'bank snapshot: it drops the start sheet of a child''s open start: %', v_problem using errcode = 'PT409';
  end if;
  return null;
end $$;
create trigger bank_snapshot_keeps_open_starts after insert on public.bank_snapshot_items
  referencing new table as new_items for each statement execute function public.bank_snapshot_keeps_open_starts();
-- A trigger function: no role calls it directly (Supabase's default privileges grant EXECUTE to service_role too).
revoke all on function public.bank_snapshot_keeps_open_starts() from public, anon, authenticated, service_role;

-- 5. A level an open start depends on stays live. bank_write_level takes the bank lock before its row lock whenever the
-- status changes, so this trigger's lock is already held there; the start write holds the same lock while it checks
-- 'live' and inserts, so the count below sees every start that committed before this change.
create function public.bank_level_keeps_open_starts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_open integer;
begin
  perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
  select count(*) into v_open from public.child_bank_state b
  where b.level_id = old.id and b.start_sheet_id is not null and b.level_test_state <> 'passed';
  if v_open > 0 then
    raise exception 'bank level %: it cannot leave live while % child start(s) on it are open', old.id, v_open using errcode = 'PT409';
  end if;
  return new;
end $$;
create trigger bank_level_keeps_open_starts before update of status on public.bank_levels
  for each row when (old.status = 'live' and new.status is distinct from 'live') execute function public.bank_level_keeps_open_starts();
revoke all on function public.bank_level_keeps_open_starts() from public, anon, authenticated, service_role;

-- 6. record_workbook_start has no caller and takes neither the per-child row lock nor the bank lock: no role may call it.
-- It stays in the database, to drop in a later migration.
revoke execute on function public.record_workbook_start(uuid, uuid, text, text, text, text) from service_role;

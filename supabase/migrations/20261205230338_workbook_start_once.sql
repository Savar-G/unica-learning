-- UNI-364 (report v2, start commitment): where Workbook 1 starts is written once per child, by the attempt that finished
-- first, in one transaction with that attempt's record of it. Additive: new nullable columns, a new partial unique index,
-- a new function, a new statement trigger, and record_workbook_start (20261205035842, no caller) loses its grant.
--   * assessment_v2_attempts.committed_start / start_outcome / start_decided_at: the attempt's start decision. Null until
--     decided. committed_start is true only when this attempt inserted the child's start row. A retry after a lost
--     response reads the decision and never decides again.
--   * child_bank_state_one_open_start: at most one open start row per child (a start sheet on a level the child has not
--     passed), so two writers at different levels can never give a child two open levels; the first write wins.
--   * assessment_v2_commit_start(attempt, start sheet, snapshot hash): service role only. Under the attempt's row lock,
--     then the child's row lock (the per-child lock), then the child key record_workbook_start took, it applies the rule
--     in this order (startRule in src/lib/workbook-v2-publish/workbook-start.ts is the same rule):
--       Clear or no start topic -> 'clear'; a family not in test_accounts (the v2 test group) -> 'not-test-family';
--       a v2 book -> 'has-v2-book'; any child_bank_state row -> 'has-start'; any other book -> 'v1-child';
--       a saved card waiting for its first (v1) workbook -> 'v1-card'; else it writes.
--     To write, it takes the bank lock of bank_freeze_level and checks that the level is live, that its newest snapshot
--     is the one the caller resolved the sheet in (content hash), and that the sheet is the first sheet of the result's
--     start topic there; then it inserts the row ('written', or 'has-start' when the one-open-start index refuses it).
--     It records the outcome on the attempt in the same transaction. Answers: decided (with `already` when it was
--     decided before), not_ready (no such attempt, not completed, or not claimed), no_sheet, snapshot_changed. Only
--     'decided' changes anything.
--   * bank_snapshot_keeps_open_starts: a new snapshot (each freeze is the newest of its level) that drops a sheet an open
--     start of that level points to is refused, under the same bank lock, so a committed start sheet always exists in
--     the live snapshot (position() would refuse that start for Workbook 1 and every later book).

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

-- 2. One open start per child.
create unique index if not exists child_bank_state_one_open_start on public.child_bank_state (child_id)
  where start_sheet_id is not null and level_test_state <> 'passed';

-- 3. The one start writer.
create function public.assessment_v2_commit_start(p_attempt_id uuid, p_start_sheet text, p_snapshot_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_attempt public.assessment_v2_attempts;
  v_level text;
  v_topic text;
  v_outcome text;
  v_snapshot uuid;
  v_hash text;
begin
  select * into v_attempt from public.assessment_v2_attempts where id = p_attempt_id for update;
  if not found or v_attempt.status <> 'completed' or v_attempt.child_id is null then
    return jsonb_build_object('status', 'not_ready');
  end if;
  if v_attempt.start_outcome is not null then
    return jsonb_build_object('status', 'decided', 'committed', v_attempt.committed_start, 'outcome', v_attempt.start_outcome, 'already', true);
  end if;

  -- The per-child lock (as the workbook-run functions take it), then the child key of record_workbook_start.
  perform 1 from public.children where id = v_attempt.child_id and parent_id = v_attempt.parent_id for update;
  if not found then return jsonb_build_object('status', 'not_ready'); end if;
  perform pg_advisory_xact_lock(hashtextextended('child-bank-state:' || v_attempt.child_id::text, 0));

  v_level := v_attempt.result->'start'->>'levelId';
  v_topic := v_attempt.result->'start'->>'topicId';
  v_outcome := case
    when v_attempt.result->>'status' = 'clear' or v_level is null or v_topic is null then 'clear'
    when not exists (select 1 from public.test_accounts where parent_id = v_attempt.parent_id) then 'not-test-family'
    when exists (select 1 from public.workbooks where child_id = v_attempt.child_id and generator = 'v2') then 'has-v2-book'
    when exists (select 1 from public.child_bank_state where child_id = v_attempt.child_id) then 'has-start'
    when exists (select 1 from public.workbooks where child_id = v_attempt.child_id) then 'v1-child'
    -- A saved card waiting for its first workbook: every card_setups row is a v1 card until checkout versions exist.
    when exists (select 1 from public.card_setups where child_id = v_attempt.child_id and card_saved_at is not null) then 'v1-card'
  end;

  if v_outcome is null then
    if p_start_sheet is null or p_snapshot_hash is null then return jsonb_build_object('status', 'no_sheet'); end if;
    -- The bank lock bank_freeze_level takes: no freeze of any level runs between this check and the insert.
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
    values (v_attempt.child_id, v_attempt.parent_id, v_level, p_start_sheet, 'not-due', 'same')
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

-- 4. No new snapshot drops an open start sheet of its level.
create function public.bank_snapshot_keeps_open_starts()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_problem text;
begin
  perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));
  select string_agg(distinct format('%s (level %s)', b.start_sheet_id, b.level_id), ', ') into v_problem
  from (select distinct n.snapshot_id from new_items n) ns
  join public.bank_snapshots s on s.id = ns.snapshot_id
  join public.child_bank_state b on b.level_id = s.level_id and b.start_sheet_id is not null and b.level_test_state <> 'passed'
  where s.version = (select max(x.version) from public.bank_snapshots x where x.level_id = s.level_id)
    and not exists (select 1 from public.bank_snapshot_items i where i.snapshot_id = s.id and i.kind = 'sheet' and i.key = b.start_sheet_id);
  if v_problem is not null then
    raise exception 'bank snapshot: it drops the start sheet of a child''s open start: %', v_problem using errcode = 'PT409';
  end if;
  return null;
end $$;
create trigger bank_snapshot_keeps_open_starts after insert on public.bank_snapshot_items
  referencing new table as new_items for each statement execute function public.bank_snapshot_keeps_open_starts();

-- 5. record_workbook_start has no caller and takes neither the per-child row lock nor the bank lock: no role may call it.
-- It stays in the database, to drop in a later migration.
revoke execute on function public.record_workbook_start(uuid, uuid, text, text, text, text) from service_role;

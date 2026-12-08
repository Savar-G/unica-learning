-- UNI-364 (report v2, start commitment), step 1 of 2: at most one open start row per child. Apply and commit this
-- migration before 20261205230338_workbook_start_once, which refuses to run without the index.
--   * child_bank_state_one_open_start: at most one open start row per child (a start sheet on a level the child has not
--     passed), so two writers at different levels can never give a child two open levels; the first write wins.
-- Why a migration of its own: building the index takes SHARE on child_bank_state. In the same transaction as the ALTER
-- TABLE on assessment_v2_attempts (ACCESS EXCLUSIVE), a child deletion that has already cascaded to child_bank_state
-- (ROW EXCLUSIVE) and then waits on the attempts would close a cycle (40P01), and the deadlock check could abort the
-- deletion. Alone, this migration waits on one lock and holds no other, so it cannot be part of a cycle.
-- Pre-apply check (no rows expected; a row means a child already has two open starts, and the index build would fail):
--   select child_id, count(*) from public.child_bank_state
--   where start_sheet_id is not null and level_test_state <> 'passed' group by child_id having count(*) > 1;
-- Additive: a new partial unique index. A lock wait is bounded: past it the migration fails and changes nothing.
set local lock_timeout = '5s';

create unique index if not exists child_bank_state_one_open_start on public.child_bank_state (child_id)
  where start_sheet_id is not null and level_test_state <> 'passed';

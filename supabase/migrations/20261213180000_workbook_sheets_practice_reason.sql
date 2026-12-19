-- UNI-328: a book that ends its level with an odd number of sheets to repeat adds one practice-only sheet, so that the
-- book stays even. The sheet is a mastered sheet printed again at its next attempt (2 or later). Its saved queue reason
-- 'practice' tells the position code (src/lib/workbook-v2/assemble/position.ts) that its result never causes a repeat and
-- that its pages are left out of the scan coverage of the book.
--
-- Widening only: every existing row (null, 'new' at attempt 1, 'repeat' or 'unscanned' at attempt 2 or later) still
-- passes both checks, and publish_v2_workbook already writes the payload's reason unchanged, so no function changes and
-- live callers are unaffected.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.workbook_sheets
  drop constraint if exists workbook_sheets_queue_reason_check,
  add constraint workbook_sheets_queue_reason_check check (queue_reason in ('new', 'repeat', 'unscanned', 'practice')),
  drop constraint if exists workbook_sheets_queue_reason_attempt,
  add constraint workbook_sheets_queue_reason_attempt check (
    queue_reason is null
    or (attempt = 1 and queue_reason = 'new')
    or (attempt >= 2 and queue_reason in ('repeat', 'unscanned', 'practice'))
  );

commit;

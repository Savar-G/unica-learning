-- v2 fraction answers (UNI-274): an item answer may also be a fraction in its simplest form or an improper fraction.
-- Widens the list of answer kinds; every row that is valid today stays valid. The new check is added NOT VALID and then
-- validated. Run as one migration, dropping the old check holds the table's lock to the end either way; the table holds
-- only test families' v2 books, so the scan is short. To shorten the lock, run the last statement on its own.
alter table public.workbook_item_answers drop constraint workbook_item_answers_answer_kind_check;
alter table public.workbook_item_answers add constraint workbook_item_answers_answer_kind_check
  check (answer_kind in ('whole-number', 'digit', 'quantity', 'fraction', 'improper-fraction')) not valid;
alter table public.workbook_item_answers validate constraint workbook_item_answers_answer_kind_check;

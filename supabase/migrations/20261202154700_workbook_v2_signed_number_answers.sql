-- v2 signed number answers (UNI-275): an item answer may also be a whole number that may be below 0.
-- Widens the list of answer kinds; every row that is valid today stays valid. Runs after the decimal answers migrations.
-- The new check is added NOT VALID, so this migration takes its lock without scanning the rows; the next migration
-- validates it in its own transaction.
alter table public.workbook_item_answers drop constraint workbook_item_answers_answer_kind_check;
alter table public.workbook_item_answers add constraint workbook_item_answers_answer_kind_check
  check (answer_kind in ('whole-number', 'digit', 'quantity', 'fraction', 'improper-fraction', 'decimal', 'place-name', 'signed-number')) not valid;

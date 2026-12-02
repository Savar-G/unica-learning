-- v2 fraction answers (UNI-274): an item answer may also be a fraction in its simplest form or an improper fraction.
-- Widens the list of answer kinds; every row that is valid today stays valid.
alter table public.workbook_item_answers drop constraint workbook_item_answers_answer_kind_check;
alter table public.workbook_item_answers add constraint workbook_item_answers_answer_kind_check
  check (answer_kind in ('whole-number', 'digit', 'quantity', 'fraction', 'improper-fraction'));

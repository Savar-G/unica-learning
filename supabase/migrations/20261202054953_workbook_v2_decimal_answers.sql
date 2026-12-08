alter table public.workbook_item_answers
  drop constraint workbook_item_answers_answer_kind_check,
  add constraint workbook_item_answers_answer_kind_check
    check (answer_kind in ('whole-number', 'digit', 'quantity', 'fraction', 'improper-fraction', 'decimal', 'place-name')) not valid;

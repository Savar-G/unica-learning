-- Allow exact upper-level algebra answers in workbook answer keys.
alter table public.workbook_item_answers drop constraint workbook_item_answers_answer_kind_check;
alter table public.workbook_item_answers add constraint workbook_item_answers_answer_kind_check
  check (answer_kind in ('whole-number', 'digit', 'quantity', 'fraction', 'improper-fraction', 'decimal', 'place-name', 'signed-number', 'simplified-expression', 'solution-pair', 'solution-kind', 'quadratic-solutions', 'complex-number', 'linear-inequality', 'radical', 'simplest-radical')) not valid;

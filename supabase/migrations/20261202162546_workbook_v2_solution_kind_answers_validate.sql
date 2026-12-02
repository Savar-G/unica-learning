-- Allow the three-way discriminant classification in workbook answer keys.
alter table public.workbook_item_answers validate constraint workbook_item_answers_answer_kind_check;

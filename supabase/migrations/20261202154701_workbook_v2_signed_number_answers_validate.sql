-- Validates the widened answer kind check of the previous migration in its own transaction, under a lock that lets
-- reads and writes of workbook_item_answers go on.
alter table public.workbook_item_answers validate constraint workbook_item_answers_answer_kind_check;

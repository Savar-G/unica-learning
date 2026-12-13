-- Allow the separately marked equation in a worked model story.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

alter table public.workbook_item_answers
  drop constraint workbook_item_answers_answer_kind_check,
  add constraint workbook_item_answers_answer_kind_check
    check (
      answer_kind in (
        'whole-number', 'digit', 'quantity', 'fraction', 'improper-fraction', 'decimal',
        'place-name', 'signed-number', 'simplified-expression', 'solution-pair', 'solution-kind',
        'quadratic-solutions', 'complex-number', 'linear-inequality', 'radical', 'simplest-radical',
        'square-and-roots', 'linear-model'
      )
    );

commit;

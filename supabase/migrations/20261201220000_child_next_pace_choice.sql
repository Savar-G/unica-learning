-- A parent's choice for the pages a day of one child's next workbook (UNI-225): more, fewer or keep as is, saved for
-- that child only, for the one book that the choice names. The planner reads it only when `next_pace_book` is the
-- number of the book it is planning, so a choice never reaches a book that was planned before it was made and
-- never carries over to the book after.
-- Nullable columns, no default: a child that never chose has no choice (the planner keeps the pace). Only the server
-- writes them, with the secret key (/api/account/children/<id>/pace); "Parents read their own children" covers the
-- read. Family and child deletion remove them with the row.
-- Additive for the code on main: two nullable columns and checks that no row can break.
alter table public.children
  add column next_pace_choice text check (next_pace_choice in ('more', 'fewer', 'keep')),
  add column next_pace_book integer check (next_pace_book >= 2),
  add constraint children_next_pace_pair check ((next_pace_choice is null) = (next_pace_book is null));

-- Words a child said to a voice worker that had already been replaced, which a person still has to read.
-- The new worker owns the call's saved state, so these go in their own column without raising the revision,
-- as child_ink does. Only the server writes it (secret key); admins read it with the flagged call.
-- Deleted with the call and the family, as the rest of the row.
--
-- Additive: one new nullable column. The code on main does not read it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.maya_calls
  add column if not exists late_words jsonb
  check (late_words is null or (jsonb_typeof(late_words) = 'array' and pg_column_size(late_words) < 100000));

comment on column public.maya_calls.late_words is
  'What a child said to a replaced voice worker that a person still has to read. Written by the server without raising the revision.';

commit;

-- UNI-284 follow-up: allow auth.users account deletion without blocking on curriculum sign-off or sheet rows.
alter table public.bank_curriculum_signoffs
  alter column updated_by drop not null,
  drop constraint bank_curriculum_signoffs_updated_by_fkey,
  add constraint bank_curriculum_signoffs_updated_by_fkey
    foreign key (updated_by) references auth.users(id) on delete set null;

alter table public.bank_curriculum_missing_sheets
  alter column updated_by drop not null,
  drop constraint bank_curriculum_missing_sheets_updated_by_fkey,
  add constraint bank_curriculum_missing_sheets_updated_by_fkey
    foreign key (updated_by) references auth.users(id) on delete set null;

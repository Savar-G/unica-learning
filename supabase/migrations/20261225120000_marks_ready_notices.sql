-- D-272: one "marks are ready" email per send, and only when the parent has left the page.
-- A row is one waiting email for one child. Pages sent while it waits join it: it covers every photo of the child with
-- sent_at >= sent_from. ready_at is when the marks were first seen as ready; the email goes one minute later unless the
-- parent opens the marks first. Additive: nothing reads or writes the table until MARKS_READY_EMAIL is "on".
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.marks_ready_notices (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.parents (id) on delete cascade,
  child_id uuid not null,
  sent_from timestamptz not null,
  ready_at timestamptz,
  created_at timestamptz not null default now(),
  email_state text not null default 'pending' check (email_state in ('pending', 'sending', 'sent', 'unknown', 'skipped')),
  email_due_at timestamptz not null default now(),
  email_first_attempt_at timestamptz,
  provider_email_id text,
  foreign key (child_id, parent_id) references public.children (id, parent_id) on delete cascade
);

create unique index marks_ready_notices_one_waiting on public.marks_ready_notices (child_id) where email_state = 'pending';
create index marks_ready_notices_parent_idx on public.marks_ready_notices (parent_id, created_at desc);
create index marks_ready_notices_child_idx on public.marks_ready_notices (child_id, parent_id);
create index marks_ready_notices_due_idx on public.marks_ready_notices (email_due_at, id) where email_state in ('pending', 'sending');

alter table public.marks_ready_notices enable row level security;
revoke all on public.marks_ready_notices from public, anon, authenticated;
grant select, insert, update on public.marks_ready_notices to service_role;

create trigger fence_family_write before insert on public.marks_ready_notices
  for each row execute function public.fence_family_write();
create trigger fence_child_delete_write before insert on public.marks_ready_notices
  for each row execute function public.fence_child_delete_write();

commit;

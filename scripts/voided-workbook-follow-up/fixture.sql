-- Test fixture only (supabase/tests/voided_workbook_follow_up.mjs, on PGlite or in its registered run's rolled-back
-- transaction), run after scripts/admin-workbook-controls/fixture.sql: the tables the edit and Production functions of
-- 20261213235012_voided_workbook_follow_up.sql read, with no data. Each table keeps the columns, keys and checks of its
-- migrations (20261031_add_workbook_drafts and _runs, 20261102_workbook_edit, _comments, _edit_recovery,
-- _comment_resume, _edit_call_ledger, 20261102155653_workbook_comment_admin_keys, 20261107042155_workbook_comment_routing)
-- that those functions and the hosted probe use. The .mjs adds the call ledger table and the function bodies from their
-- migrations.
-- Never run this on a hosted database.

-- auth.uid() and the admin list, as Supabase and 20261011_add_admin_area have them.
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true), current_setting('request.jwt.claims', true)::jsonb->>'sub'), '')::uuid
$$;
grant usage on schema auth to authenticated, service_role;
grant execute on function auth.uid() to authenticated, service_role;
alter table public.admin_users add column email text, add column name text;

-- The draft and run columns the probe writes.
alter table public.workbook_drafts
  add column created_at timestamptz not null default now(), add column levels smallint[], add column model text,
  add column schema_version smallint, add column draft jsonb, add column pages int, add column questions int, add column failed int,
  add column not_checked int, add column failed_pages int;
alter table public.workbook_runs
  add column parent_id uuid, add column max_attempts smallint, add column finished_at timestamptz;

create table public.workbook_draft_revisions (
  draft_id uuid not null references public.workbook_drafts (id) on delete cascade,
  revision int not null check (revision between 1 and 10000),
  created_at timestamptz not null default now(),
  parent_id uuid not null references public.parents (id) on delete cascade,
  child_id uuid not null,
  kind text not null check (kind in ('generated', 'edit', 'redo-page')),
  by_user uuid, by_email text, note text, content jsonb, rendering jsonb,
  render_problems jsonb not null default '[]',
  primary key (draft_id, revision),
  constraint workbook_draft_revisions_first check ((revision = 1) = (kind = 'generated') and (revision = 1) = (content is null))
);
create trigger lock_printed_workbook before insert or update on public.workbook_draft_revisions for each row execute function public.lock_printed_workbook();

create table public.workbook_edits (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.workbook_drafts(id) on delete cascade,
  parent_id uuid not null references public.parents(id) on delete cascade,
  child_id uuid not null,
  base_revision int not null,
  page_number int not null check (page_number > 0),
  question_number int,
  action text not null check (action in ('edit', 'fix-question', 'redo-page')),
  note text not null check (char_length(note) <= 2000),
  item jsonb,
  actor_id uuid not null,
  actor_email text not null,
  runner text not null check (runner in ('mac', 'server')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  lease uuid,
  created_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  finished_at timestamptz,
  error text,
  before_page jsonb,
  after_page jsonb,
  revision int,
  frame jsonb,
  checkpoints jsonb not null default '{}'::jsonb,
  edit_kind text not null default 'question' check(edit_kind in ('question','layout')),
  layout_plan jsonb,
  constraint workbook_edits_child_fkey foreign key(child_id, parent_id) references public.children(id, parent_id) on delete cascade,
  check ((action = 'redo-page') = (question_number is null))
);
create unique index workbook_edits_active on public.workbook_edits(draft_id) where status in ('queued', 'running');

create table public.workbook_comments (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.workbook_drafts(id) on delete cascade,
  parent_id uuid not null references public.parents(id) on delete cascade,
  child_id uuid not null,
  revision int not null,
  page_number int not null check(page_number>0),
  question_number int,
  x double precision not null check(x between 0 and 1),
  y double precision not null check(y between 0 and 1),
  note text not null check(char_length(note) between 1 and 2000),
  item jsonb,
  actor_id uuid not null,
  actor_email text not null,
  created_at timestamptz not null default now(),
  status text not null default 'pending' check(status in ('pending','sent','done','failed','stale')),
  batch_id uuid references public.workbook_edits(id) on delete set null,
  error text,
  before_value jsonb,
  after_value jsonb,
  request_key uuid,
  client_request_key uuid,
  route text not null default 'question' check(route in ('question','layout')),
  result_note text,
  constraint workbook_comments_child_fkey foreign key(child_id,parent_id) references public.children(id,parent_id) on delete cascade
);
create unique index workbook_comments_admin_request_key on public.workbook_comments(draft_id,actor_id,client_request_key) where client_request_key is not null;

create table public.workbook_questions (page_id uuid, question_number int, box_x int, box_y int, box_width int, box_height int);
alter table public.workbook_pages add column id uuid default gen_random_uuid(), add column image_path text, add column image_width int, add column image_height int;

grant select on all tables in schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;

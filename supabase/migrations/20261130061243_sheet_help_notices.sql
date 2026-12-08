create table public.sheet_help_notices (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.parents (id) on delete cascade,
  child_id uuid not null,
  sheet_id text not null,
  skill text not null,
  workbook_id uuid not null,
  page_number integer not null,
  question_number integer not null,
  created_at timestamptz not null default now(),
  email_state text not null default 'pending' check (email_state in ('pending', 'sending', 'sent', 'unknown', 'skipped')),
  email_due_at timestamptz not null default now(),
  email_first_attempt_at timestamptz,
  provider_email_id text,
  foreign key (child_id, parent_id) references public.children (id, parent_id) on delete cascade,
  foreign key (workbook_id, child_id) references public.workbooks (id, child_id) on delete cascade,
  unique (child_id, sheet_id)
);

create index sheet_help_notices_parent_idx on public.sheet_help_notices (parent_id, created_at desc);
create index sheet_help_notices_workbook_idx on public.sheet_help_notices (workbook_id);
create index sheet_help_notices_due_idx on public.sheet_help_notices (email_due_at, id) where email_state in ('pending', 'sending');

alter table public.sheet_help_notices enable row level security;
revoke all on public.sheet_help_notices from public, anon, authenticated;
grant select, insert, update on public.sheet_help_notices to service_role;

create trigger fence_family_write before insert on public.sheet_help_notices
  for each row execute function public.fence_family_write();
create trigger fence_child_delete_write before insert on public.sheet_help_notices
  for each row execute function public.fence_child_delete_write();

-- The result writer already serializes each child's rebuilds. Use the committed attempt set for the
-- threshold, including late marks and corrections in the same batch. A notice lives independently
-- of the result so a later pass or regrade cannot reset its send key.
create function public.record_sheet_help_notice()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.result = new.result then
    return null;
  end if;
  if exists (select 1 from public.sheet_help_notices n where n.child_id = new.child_id and n.sheet_id = new.sheet_id) then
    return null;
  end if;

  insert into public.sheet_help_notices (parent_id, child_id, sheet_id, skill, workbook_id, page_number, question_number)
  select r.parent_id, r.child_id, r.sheet_id, topic.content->>'title', r.workbook_id, item.page_number, item.question_number
  from (
    select result.*
    from public.child_sheet_results result
    join public.workbooks book on book.id = result.workbook_id and book.generator = 'v2'
    where result.child_id = new.child_id and result.sheet_id = new.sheet_id and result.result = 'repeat'
    order by result.attempt
    offset 2 limit 1
  ) r
  join public.workbook_sheets issued on (issued.workbook_id, issued.sheet_id, issued.attempt) = (r.workbook_id, r.sheet_id, r.attempt)
  join public.bank_snapshots snapshot on snapshot.name = issued.snapshot_id
  join public.bank_snapshot_items topic on topic.snapshot_id = snapshot.id and topic.kind = 'topic'
    and (topic.content->'sheets') ? r.sheet_id and nullif(btrim(topic.content->>'title'), '') is not null
  cross join lateral (
    select q.page_number, q.question_number
    from public.workbook_item_answers q
    where q.workbook_id = r.workbook_id and q.child_id = r.child_id and q.sheet_id = r.sheet_id
      and q.attempt = r.attempt and q.printed_revision = r.printed_revision
    order by q.page_number, q.question_number
    limit 1
  ) item
  on conflict (child_id, sheet_id) do nothing;

  return null;
end;
$$;

revoke all on function public.record_sheet_help_notice() from public, anon, authenticated;
grant execute on function public.record_sheet_help_notice() to service_role;

create constraint trigger record_sheet_help_notice
  after insert or update of result on public.child_sheet_results
  deferrable initially deferred for each row
  when (new.result = 'repeat')
  execute function public.record_sheet_help_notice();

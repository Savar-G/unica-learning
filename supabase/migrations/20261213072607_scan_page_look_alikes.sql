-- Derived scan data is separate from the locked workbook pages and questions.
-- No row means the scanner must compare every eligible page of the book.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.scan_page_look_alikes (
  page_id uuid primary key references public.workbook_pages(id) on delete cascade,
  printed_revision text not null,
  comparison_key text not null,
  look_alike_ids uuid[] not null,
  constraint scan_page_look_alikes_short_list check (
    cardinality(look_alike_ids) <= 2
    and array_position(look_alike_ids, null) is null
    and not (page_id = any(look_alike_ids))
    and (cardinality(look_alike_ids) < 2 or look_alike_ids[1] <> look_alike_ids[2])
  )
);

alter table public.scan_page_look_alikes enable row level security;
revoke all on public.scan_page_look_alikes from public, anon, authenticated;
grant select, insert, update on public.scan_page_look_alikes to service_role;

-- Jobs are discovered from committed v2 books. NULL means this revision was fully examined,
-- including pages that need the full comparison. An interrupted job becomes available again.
create table public.scan_look_alike_index_runs (
  workbook_id uuid not null references public.workbooks(id) on delete cascade,
  printed_revision text not null,
  retry_after timestamptz,
  primary key (workbook_id, printed_revision)
);

alter table public.scan_look_alike_index_runs enable row level security;
revoke all on public.scan_look_alike_index_runs from public, anon, authenticated;
grant select, insert, update on public.scan_look_alike_index_runs to service_role;

create function public.claim_scan_look_alike_book()
returns table (book_id uuid, revision text, lease_until timestamptz)
language sql security invoker set search_path = '' as $$
  insert into public.scan_look_alike_index_runs as job (workbook_id, printed_revision, retry_after)
  select w.id, w.printed_revision, statement_timestamp() + interval '10 minutes'
  from public.workbooks w
  left join public.scan_look_alike_index_runs old
    on old.workbook_id = w.id and old.printed_revision = w.printed_revision
  where w.generator = 'v2' and w.printed_revision is not null
    and (old.workbook_id is null or old.retry_after <= statement_timestamp())
  order by (old.workbook_id is not null), (w.status = 'draft'), w.created_at, w.id
  limit 1
  on conflict (workbook_id, printed_revision) do update set retry_after = excluded.retry_after
    where job.retry_after <= statement_timestamp()
  returning job.workbook_id, job.printed_revision, job.retry_after;
$$;

revoke all on function public.claim_scan_look_alike_book() from public, anon, authenticated;
grant execute on function public.claim_scan_look_alike_book() to service_role;

commit;

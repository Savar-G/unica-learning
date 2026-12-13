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

commit;

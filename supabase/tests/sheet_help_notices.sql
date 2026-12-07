-- Run only on an empty, disposable PostgreSQL database from the repo root:
-- psql -X -v ON_ERROR_STOP=1 -f supabase/tests/sheet_help_notices.sql
begin;

-- Only the columns and helpers read by the writer are needed for this probe.
create role anon;
create role authenticated;
create role service_role bypassrls;
create table public.parents (id uuid primary key);
create table public.children (id uuid primary key, parent_id uuid not null, unique(id,parent_id));
create table public.workbooks (
  id uuid primary key, parent_id uuid not null, child_id uuid not null references public.children on delete cascade,
  generator text not null, number int not null, printed_revision text not null,
  unique(id,child_id), unique(id,parent_id)
);
create table public.workbook_sheets (workbook_id uuid, child_id uuid, sheet_id text, attempt int, snapshot_id text,
  unique(workbook_id,sheet_id,attempt));
create table public.workbook_item_answers (
  workbook_id uuid, child_id uuid, sheet_id text, attempt int, printed_revision text, page_number int, question_number int
);
create table public.bank_snapshots (id uuid primary key, name text unique);
create table public.bank_snapshot_items (snapshot_id uuid, kind text, content jsonb);
create function public.fence_family_write() returns trigger language plpgsql as $$ begin return new; end $$;
create function public.fence_child_delete_write() returns trigger language plpgsql as $$ begin return new; end $$;
create function public.is_admin() returns boolean language sql as 'select false';
grant select on public.workbooks, public.workbook_sheets, public.workbook_item_answers,
  public.bank_snapshots, public.bank_snapshot_items to service_role;

\ir ../migrations/20261127205443_child_sheet_results.sql
\ir ../migrations/20261127234052_reconcile_legacy_sheet_results.sql
\ir ../migrations/20261130061243_sheet_help_notices.sql

do $$
declare
  parent uuid := '4b6baf40-2653-4e54-8c31-baa2aedb7a22';
  child uuid := '42eaec80-ad9e-489a-8453-42cddd68cff8';
  book uuid;
  snapshot uuid := '4dd3981d-e48e-48db-a9a9-250251fd381e';
  revision text := repeat('a', 28);
  batch jsonb;
  notice_id uuid;
begin
  insert into public.parents (id) values (parent);
  insert into public.children (id, parent_id) values (child, parent);
  insert into public.bank_snapshots (id, name) values (snapshot, 'invented-level-snapshot');
  insert into public.bank_snapshot_items (snapshot_id, kind, content) values
    (snapshot, 'topic', '{"title":"Long division","sheets":["division"]}');
  for n in 1..5 loop
    book := gen_random_uuid();
    insert into public.workbooks (id, parent_id, child_id, generator, number, printed_revision)
      values (book, parent, child, 'v2', n, revision);
    insert into public.workbook_sheets (workbook_id, child_id, sheet_id, attempt, snapshot_id)
      values (book, child, 'division', n, 'invented-level-snapshot');
    insert into public.workbook_item_answers (workbook_id, child_id, sheet_id, attempt, printed_revision, page_number, question_number)
      values (book, child, 'division', n, revision, 2 * n, 1);
    batch := jsonb_build_array(jsonb_build_object(
      'workbookId', book, 'printedRevision', revision, 'sheetId', 'division', 'attempt', n,
      'itemsTotal', 10, 'itemsScored', 10, 'mistakes', case when n < 5 then 3 else 0 end,
      'result', case when n < 5 then 'repeat' else 'mastered' end
    ));
    set local role service_role;
    if public.write_child_sheet_results(child, n, batch)->>'status' is distinct from 'written' then
      raise exception 'attempt % did not write', n;
    end if;
    set constraints record_sheet_help_notice immediate;
    set constraints record_sheet_help_notice deferred;
    reset role;
    if n < 3 and exists (select 1 from public.sheet_help_notices) then
      raise exception 'notice before third fail';
    elsif n = 3 then
      select id into strict notice_id from public.sheet_help_notices
        where parent_id = parent and child_id = child and sheet_id = 'division' and skill = 'Long division'
          and workbook_id = book and page_number = 6 and question_number = 1 and email_state = 'pending';
      update public.sheet_help_notices set email_state = 'sent' where id = notice_id;
    elsif n > 3 and (select array_agg(id) from public.sheet_help_notices where email_state = 'sent') is distinct from array[notice_id] then
      raise exception 'attempt % changed the notice or its send state', n;
    end if;
    if n >= 3 and (select count(*) from public.sheet_help_notices) <> 1 then
      raise exception 'attempt % created a duplicate notice', n;
    end if;
  end loop;

  if has_table_privilege('authenticated', 'public.sheet_help_notices', 'SELECT')
    or has_table_privilege('anon', 'public.sheet_help_notices', 'SELECT') then
    raise exception 'notice visible without the server ownership check';
  end if;
  delete from public.children where id = child;
  if exists (select 1 from public.sheet_help_notices) then raise exception 'notice survived child deletion'; end if;
end
$$;

rollback;

-- PostgreSQL rollback probe. Apply the migration to a disposable database first.
begin;
do $$
declare
  p uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  pages uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  bad uuid[];
  n int;
  claimed record;
begin
  insert into auth.users(id, email) values (p, p::text || '@example.invalid');
  insert into public.parents(id, name, email, postal) values (p, 'Probe parent', p::text || '@example.invalid', 'V6B 1A1');
  insert into public.children(id, parent_id, first_name, grade, province) values (c, p, 'Probe', 3, 'BC');
  insert into public.workbooks(id, parent_id, child_id, number, levels, status, approved_at, printed_at, printed_revision, generator)
    values (b, p, c, 1, '{4}', 'draft', now(), now(), repeat('a', 28), 'v2');
  for n in 1..4 loop
    insert into public.workbook_pages(id, parent_id, workbook_id, page_number, page_type, qr_token)
      values (pages[n], p, b, n, 'practice', 'probe' || replace(gen_random_uuid()::text, '-', ''));
  end loop;
  update public.workbooks set status = 'printed' where id = b;
  if exists (select 1 from public.scan_page_look_alikes where page_id = pages[1]) then
    raise exception 'A legacy page gained a list';
  end if;
  begin
    update public.workbook_pages set page_type = 'changed' where id = pages[1];
    raise exception 'The fixture did not lock the printed page' using errcode = '23514';
  exception when sqlstate 'P0001' then null;
  end;

  set local role service_role;
  select * into claimed from public.claim_scan_look_alike_book();
  if claimed.book_id is distinct from b or claimed.revision <> repeat('a', 28)
      or claimed.lease_until <= statement_timestamp() then
    raise exception 'Did not claim the committed v2 book';
  end if;
  if exists (select 1 from public.claim_scan_look_alike_book()) then
    raise exception 'Claimed a book already under lease';
  end if;
  update public.scan_look_alike_index_runs set retry_after = statement_timestamp() - interval '1 second'
    where workbook_id = b and printed_revision = claimed.revision;
  select * into claimed from public.claim_scan_look_alike_book();
  if claimed.book_id is distinct from b or claimed.lease_until <= statement_timestamp() then
    raise exception 'Did not retry the expired claim';
  end if;
  update public.scan_look_alike_index_runs set retry_after = null
    where workbook_id = b and printed_revision = claimed.revision and retry_after = claimed.lease_until;
  if exists (select 1 from public.claim_scan_look_alike_book()) then
    raise exception 'Claimed a completed revision';
  end if;
  insert into public.scan_page_look_alikes values (pages[1], repeat('a',28), repeat('b',64), '{}');
  if (select look_alike_ids from public.scan_page_look_alikes where page_id = pages[1]) is distinct from '{}'::uuid[] then
    raise exception 'An empty list must round-trip';
  end if;
  update public.scan_page_look_alikes set look_alike_ids = array[pages[2], pages[3]] where page_id = pages[1];
  foreach bad slice 1 in array array[
    array[pages[1], pages[2]], array[pages[2], pages[2]], array[pages[2], null::uuid]
  ] loop
    begin
      update public.scan_page_look_alikes set look_alike_ids = bad where page_id = pages[1];
      raise exception 'An invalid list was accepted';
    exception when check_violation then null;
    end;
  end loop;
  update public.scan_page_look_alikes set look_alike_ids = pages[2:4] where page_id = pages[1];
  if (select look_alike_ids from public.scan_page_look_alikes where page_id = pages[1]) is distinct from pages[2:4] then
    raise exception 'A list of three must round-trip';
  end if;
  foreach bad slice 1 in array array[
    array[pages[2], pages[3], pages[4], pages[1]], array[pages[2], pages[3], pages[4], pages[2]],
    array[pages[2], pages[3], pages[4], null::uuid]
  ] loop
    begin
      update public.scan_page_look_alikes set look_alike_ids = bad where page_id = pages[1];
      raise exception 'An invalid long list was accepted';
    exception when check_violation then null;
    end;
  end loop;
  reset role;
  if has_table_privilege('authenticated', 'public.scan_page_look_alikes', 'SELECT, INSERT, UPDATE')
      or has_table_privilege('anon', 'public.scan_page_look_alikes', 'SELECT, INSERT, UPDATE') then
    raise exception 'Browser roles can access lists';
  end if;
  if has_function_privilege('authenticated', 'public.claim_scan_look_alike_book()', 'EXECUTE')
      or has_function_privilege('anon', 'public.claim_scan_look_alike_book()', 'EXECUTE') then
    raise exception 'Browser roles can claim indexing';
  end if;
  delete from public.workbooks where id = b;
  if exists (select 1 from public.scan_look_alike_index_runs where workbook_id = b) then
    raise exception 'Book deletion left an indexing job behind';
  end if;
  if exists (select 1 from public.scan_page_look_alikes where page_id = pages[1]) then
    raise exception 'Book deletion left scan data behind';
  end if;
end $$;
rollback;

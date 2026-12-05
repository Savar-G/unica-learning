-- Hosted assertions for UNI-325 (migration 20261205035842_record_workbook_start). Every synthetic family, child and book
-- rolls back. Run it through the Management API query endpoint; it answers one row of named checks or an error.
-- One session cannot run two calls at the same moment, so the probe checks that the call holds the child's transaction
-- lock until the transaction ends, and that every later call sees the first row (the rule the lock makes atomic).
begin;
set local statement_timeout = '15s';
do $$
declare
  p uuid := gen_random_uuid(); c uuid := gen_random_uuid(); c_v1 uuid := gen_random_uuid(); c_v2 uuid := gen_random_uuid();
  w_v1 uuid := gen_random_uuid(); w_v2 uuid := gen_random_uuid();
  rev text := repeat('a', 28);
  fn constant text := 'public.record_workbook_start(uuid,uuid,text,text,text,text)';
  k bigint; r text; role_name text; checks text[] := '{}';
begin
  -- Grants: browser roles cannot call it; only the service role can.
  foreach role_name in array array['anon', 'authenticated'] loop
    if has_function_privilege(role_name, fn, 'EXECUTE') then raise exception 'browser_grant %', role_name; end if;
  end loop;
  if has_function_privilege('public', fn, 'EXECUTE') then raise exception 'public_grant'; end if;
  if not has_function_privilege('service_role', fn, 'EXECUTE') then raise exception 'service_grant_missing'; end if;
  if not (select prosecdef from pg_proc where oid = fn::regprocedure) then raise exception 'not_security_definer'; end if;
  checks := array_append(checks, 'grants'::text);

  -- A synthetic family: a new child, a child with a v1 book and a child with a v2 book.
  insert into auth.users(id, email) values (p, p || '@example.invalid');
  insert into public.parents(id, name, email) values (p, 'Workbook start probe', p || '@example.invalid');
  insert into public.children(id, parent_id, first_name, grade, province) values (c, p, 'Probe', 3, 'BC'), (c_v1, p, 'Older', 3, 'BC'), (c_v2, p, 'Sibling', 3, 'BC');
  insert into public.workbooks(id, parent_id, child_id, number, levels, printed_revision) values (w_v1, p, c_v1, 1, '{3}', rev);
  insert into public.workbooks(id, parent_id, child_id, number, levels, printed_revision, generator, bank_snapshot_id, bank_snapshot_hash,
      engine_version, renderer_version, font_hashes, input_hash, input_path, pages_per_day)
    values (w_v2, p, c_v2, 1, '{3}', rev, 'v2', 'probe-snapshot', repeat('a', 64), 'probe', 'probe', '{}', replace(w_v2::text, '-', '') || replace(w_v2::text, '-', ''), p || '/' || w_v2 || '/input.json', 2);

  execute 'set local role service_role';
  -- The first start of a new child is written; the child's lock stays held until the transaction ends.
  r := public.record_workbook_start(c, p, 'probe-level-3', 'probe-sheet-7', 'not-due', 'same');
  if r is distinct from 'written' then raise exception 'first_start %', r; end if;
  k := hashtextextended('child-bank-state:' || c::text, 0);
  if not exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted and objsubid = 1
      and classid::bigint = (k >> 32) & 4294967295 and objid::bigint = k & 4294967295) then raise exception 'child_lock_not_held'; end if;
  checks := array_append(checks, 'first start written under the child lock'::text);

  -- A retry at the same level changes nothing; a start at another level is refused, so the child keeps one open level.
  r := public.record_workbook_start(c, p, 'probe-level-3', 'probe-sheet-1', 'not-due', 'same');
  if r is distinct from 'exists' then raise exception 'retry %', r; end if;
  r := public.record_workbook_start(c, p, 'probe-level-4', 'probe-sheet-2', 'not-due', 'same');
  if r is distinct from 'has-start' then raise exception 'second_level %', r; end if;
  if (select array_agg(level_id || ' ' || start_sheet_id) from public.child_bank_state where child_id = c) is distinct from array['probe-level-3 probe-sheet-7'] then
    raise exception 'rows_changed';
  end if;
  checks := array_append(checks, 'retry exists, other level has-start, one row'::text);

  -- A child with a v2 book or a v1 book gets no start.
  r := public.record_workbook_start(c_v2, p, 'probe-level-3', 'probe-sheet-7', 'not-due', 'same');
  if r is distinct from 'has-v2-book' then raise exception 'v2_child %', r; end if;
  r := public.record_workbook_start(c_v1, p, 'probe-level-3', 'probe-sheet-7', 'not-due', 'same');
  if r is distinct from 'v1-child' then raise exception 'v1_child %', r; end if;
  if exists (select 1 from public.child_bank_state where child_id in (c_v1, c_v2)) then raise exception 'book_child_written'; end if;
  checks := array_append(checks, 'book children skipped'::text);
  execute 'reset role';
  perform set_config('probe.checks', array_to_string(checks, ', '), true);
end $$;
select 'passed' as status, current_setting('probe.checks') as checks;
rollback;

-- Disposable local PostgreSQL with the Workbook 1 publisher migrations installed.
begin isolation level read committed;
set local lock_timeout = '3s';
set local statement_timeout = '12s';

do $$
declare
  family uuid := gen_random_uuid();
  other_family uuid := gen_random_uuid();
  child uuid := gen_random_uuid();
  other_child uuid := gen_random_uuid();
  sibling uuid := gen_random_uuid();
  workbook uuid := gen_random_uuid();
  release uuid := gen_random_uuid();
  other_release uuid := gen_random_uuid();
  request text := 'scope-' || gen_random_uuid();
  digest text := repeat('a', 64);
  input_hash text := repeat('b', 64);
  reservation public.workbook_v2_allocations;
  changed public.workbook_v2_allocations;
begin
  insert into auth.users(id, email) values
    (family, family || '@example.invalid'), (other_family, other_family || '@example.invalid');
  insert into public.parents(id, name, email, postal) values
    (family, 'Synthetic Scope', family || '@example.invalid', 'V6D 1D1'),
    (other_family, 'Synthetic Lookalike', other_family || '@example.invalid', 'V6D 1D1');
  insert into public.children(id, parent_id, first_name, grade, province) values
    (child, family, 'Scope', 3, 'BC'), (sibling, family, 'Sibling', 3, 'BC'),
    (other_child, other_family, 'Lookalike', 3, 'BC');
  insert into public.workbook_v2_families(parent_id, added_by) values (family, family), (other_family, other_family);
  insert into public.bank_levels(id, display_name, position, config) values ('scope-probe', '99', 99, '{}');
  perform set_config('unica.in_bank_freeze_level', '1', true);
  insert into public.bank_snapshots(id, level_id, version, name, content_hash, manifest_hash, min_engine_version, item_count, frozen_by, scope)
    values (release, 'scope-probe', 1, 'scope-probe-v1', repeat('c', 64), repeat('d', 64), '2.0.0', 1, 'Synthetic', 'full');
  insert into public.workbook_v2_allocations(parent_id, child_id, workbook_id, workbook_number, request_key, input_hash, input_path, allocated_at, allocation)
    values (family, child, workbook, 1, request, input_hash, family || '/' || workbook || '/' || input_hash || '.json', clock_timestamp(),
      jsonb_build_object('approval', jsonb_build_object('release', jsonb_build_object('id', release), 'digest', digest)))
    returning * into reservation;

  if workbook_ops.first_book_family_allowed(reservation, release, digest) then
    raise exception 'admission was open before provisioning';
  end if;
  insert into workbook_ops.first_book_family_scope(parent_id, child_id, request_key, release_id, approval_digest)
    values (family, child, request, release, digest);
  if not workbook_ops.first_book_family_allowed(reservation, release, digest) then
    raise exception 'exact admitted Book 1 reservation refused';
  end if;
  if workbook_ops.first_book_family_allowed(reservation, other_release, digest)
    or workbook_ops.first_book_family_allowed(reservation, release, repeat('e',64)) then
    raise exception 'another release or approval was admitted';
  end if;

  changed := reservation;
  changed.parent_id := other_family;
  if workbook_ops.first_book_family_allowed(changed, release, digest) then raise exception 'another parent admitted'; end if;
  changed := reservation;
  changed.child_id := other_child;
  if workbook_ops.first_book_family_allowed(changed, release, digest) then raise exception 'another child admitted'; end if;
  changed.child_id := sibling;
  if workbook_ops.first_book_family_allowed(changed, release, digest) then raise exception 'a sibling was admitted'; end if;
  changed := reservation;
  changed.request_key := request || '-other';
  if workbook_ops.first_book_family_allowed(changed, release, digest) then raise exception 'another request admitted'; end if;
  changed := reservation;
  changed.workbook_id := gen_random_uuid();
  if workbook_ops.first_book_family_allowed(changed, release, digest) then raise exception 'another reservation admitted'; end if;
  changed := reservation;
  changed.workbook_number := 2;
  if workbook_ops.first_book_family_allowed(changed, release, digest) then raise exception 'Book 2 admitted'; end if;

  if has_table_privilege('service_role', 'workbook_ops.first_book_family_scope', 'insert')
    or has_table_privilege('authenticated', 'workbook_ops.first_book_family_scope', 'select')
    or has_table_privilege('workbook_first_book_publisher', 'workbook_ops.first_book_family_scope', 'select') then
    raise exception 'the slot must be private to the operator';
  end if;
  update workbook_ops.first_book_family_scope set withdrawn_at = clock_timestamp() where singleton;
  if workbook_ops.first_book_family_allowed(reservation, release, digest) then raise exception 'withdrawn scope admitted'; end if;

  insert into public.test_accounts(parent_id, marked_by) values (family, family);
  if not workbook_ops.first_book_family_allowed(reservation, release, digest) then raise exception 'test account refused'; end if;
end $$;

rollback;

begin;
do $scope$
declare
  exact workbook_ops.first_book_family_scope;
  allowed public.workbook_v2_allocations;
  alternative public.workbook_v2_allocations;
  scope workbook_ops.first_book_family_scope;
  sibling uuid := gen_random_uuid();
  other_parent uuid := gen_random_uuid();
  other_release uuid := gen_random_uuid();
  coordinate text;
  kind text;
  fk_enforced boolean := false;
begin
  select * into strict exact from workbook_ops.first_book_family_scope;
  select * into strict allowed from public.workbook_v2_allocations
    where parent_id=exact.parent_id and child_id=exact.child_id and request_key=exact.request_key;
  perform pg_temp.assert_equal(to_jsonb(workbook_ops.first_book_family_allowed(allowed,exact.release_id,exact.approval_digest)),
    'true','membership-only reservation admits the exact saved scope');
  insert into public.parents(id) values(other_parent);
  insert into public.children values(sibling,exact.parent_id);
  insert into public.bank_snapshots select other_release,r.level_id,r.scope,r.version+1,r.name||'-other',r.content_hash,r.manifest_hash
    from public.bank_snapshots r where r.id=exact.release_id;

  foreach coordinate in array array['parent','child','request','release','digest'] loop
    scope := exact;
    case coordinate
      when 'parent' then scope.parent_id := other_parent;
      when 'child' then scope.child_id := sibling;
      when 'request' then scope.request_key := 'scope-other-request';
      when 'release' then scope.release_id := other_release;
      when 'digest' then scope.approval_digest := repeat('9',64);
    end case;
    delete from workbook_ops.first_book_family_scope;
    if coordinate='parent' then
      -- Ownership independently forbids this row. Inject it only in this rolled-back test
      -- to verify that the parent predicate also protects the lookup on its own.
      begin
        insert into workbook_ops.first_book_family_scope select scope.*;
      exception when foreign_key_violation then
        fk_enforced := true;
      end;
      if not fk_enforced then raise exception 'scope permitted an unrelated parent and child'; end if;
      alter table workbook_ops.first_book_family_scope disable trigger all;
    end if;
    insert into workbook_ops.first_book_family_scope select scope.*;
    if coordinate='parent' then
      alter table workbook_ops.first_book_family_scope enable trigger all;
    end if;
    perform pg_temp.assert_equal(to_jsonb(workbook_ops.first_book_family_allowed(allowed,exact.release_id,exact.approval_digest)),
      'false','scope lookup refuses only mismatched '||coordinate);
    delete from workbook_ops.first_book_family_scope;
    insert into workbook_ops.first_book_family_scope select exact.*;
    perform pg_temp.assert_equal(to_jsonb(workbook_ops.first_book_family_allowed(allowed,exact.release_id,exact.approval_digest)),
      'true','same reservation admits restored '||coordinate);
  end loop;

  -- Use real saved rows, one at a time. Production only allows one active ordinal
  -- and one reservation per request. An unrelated workbook also needs its own request.
  delete from workbook_ops.v2_allocation_state where allocation_id=allowed.id;
  delete from public.workbook_v2_allocations where id=allowed.id;
  foreach kind in array array['sibling','other request','other workbook'] loop
    alternative := allowed;
    alternative.id := gen_random_uuid();
    if kind='sibling' then alternative.child_id := sibling; end if;
    if kind='other request' then alternative.request_key := 'scope-alternate-request'; end if;
    if kind='other workbook' then
      alternative.workbook_id := gen_random_uuid();
      alternative.request_key := 'scope-alternate-workbook';
      alternative.input_hash := repeat('8',64);
      alternative.input_path := alternative.parent_id||'/'||alternative.workbook_id||'/'||alternative.input_hash||'.json';
    end if;
    insert into public.workbook_v2_allocations select alternative.*;
    insert into workbook_ops.v2_allocation_state (allocation_id) values(alternative.id);

    perform pg_temp.assert_equal(to_jsonb(workbook_ops.first_book_family_allowed(alternative,exact.release_id,exact.approval_digest)),
      'false','scope lookup refuses persisted '||kind);
    delete from workbook_ops.first_book_family_scope;
    insert into workbook_ops.first_book_family_scope (parent_id,child_id,request_key,release_id,approval_digest)
      values(alternative.parent_id,alternative.child_id,alternative.request_key,exact.release_id,exact.approval_digest);
    perform pg_temp.assert_equal(to_jsonb(workbook_ops.first_book_family_allowed(alternative,exact.release_id,exact.approval_digest)),
      'true','same persisted '||kind||' admits with exact scope');
    delete from workbook_ops.first_book_family_scope;
    insert into workbook_ops.first_book_family_scope select exact.*;
    delete from workbook_ops.v2_allocation_state where allocation_id=alternative.id;
    delete from public.workbook_v2_allocations where id=alternative.id;
  end loop;
end
$scope$;
rollback;
\echo five independent scope coordinates and three persisted alternatives passed

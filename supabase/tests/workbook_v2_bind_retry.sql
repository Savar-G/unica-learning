-- Exercise both acknowledgement queries with the complete authority schema installed.
\ir ../migrations/20261211170000_workbook_v2_private_publisher_connection.sql
\ir ../migrations/20261212100000_workbook_v2_first_book_exact_family.sql

begin;
\ir workbook_v2_bind_fixture.sql

-- The approved family uses ordinary v2 membership and one exact scope.
insert into public.workbook_v2_families (parent_id,added_by)
  select (candidate->>'parent_id')::uuid,actor from bind_case;
delete from public.test_accounts t using bind_case c where t.parent_id=(c.candidate->>'parent_id')::uuid;
insert into workbook_ops.first_book_family_scope (parent_id,child_id,request_key,release_id,approval_digest)
  select (candidate->>'parent_id')::uuid,(candidate->>'child_id')::uuid,candidate->>'request_key',
    (candidate #>> '{approval,release,id}')::uuid,candidate #>> '{approval,digest}'
  from bind_case;

-- The second grant is valid for the same action, actor and request. A retry
-- still must present the grant that actually performed the binding.
insert into workbook_ops.first_book_grants (id,actor,release_id,child_id,request_key,scope)
  select 'bind-other-grant',actor,release_id,child_id,request_key,scope
  from workbook_ops.first_book_grants where id='bind-publisher-grant';

create temporary table retry_args as
  select candidate,actor,(candidate->>'child_id')::uuid as child,candidate->>'request_key' as request,
    candidate #>> '{approval,id}' as approval_id,
    jsonb_build_object('parentId',candidate->>'parent_id','workbookId',candidate->>'workbook_id',
      'inputHash',candidate->>'input_hash','inputDigest',candidate->>'input_digest','approval',candidate->'approval',
      'inputPath',retry_payload #>> '{workbook,inputPath}') as saved,
    candidate || jsonb_build_object('binding_actor',actor,'binding_grant_id','bind-publisher-grant') as acknowledged
  from bind_case;
grant select on retry_args to workbook_first_book_publisher;
commit;

begin;
savepoint allocator_retry;
do $allocator_retry$
declare
  reserved public.workbook_v2_allocations;
  candidate jsonb;
  referenced jsonb;
  inline jsonb;
  entry record;
  refused jsonb := '{"status":"refused","reason":"the approved plan does not match this workbook request"}';
begin
  select a.* into strict reserved from public.workbook_v2_allocations a join retry_args r
    on a.child_id=r.child and a.request_key=r.request;
  referenced := jsonb_set(reserved.allocation, '{approval,composition,pairsSha256}',
    to_jsonb(encode(sha256(convert_to('[]','UTF8')),'hex')));
  inline := jsonb_set(referenced #- '{approval,composition,pairsSha256}', '{approval,composition,pairs}', '[]');
  candidate := jsonb_build_object('childId',reserved.child_id,'workbookId',reserved.workbook_id,
    'requestKey',reserved.request_key,'inputHash',reserved.input_hash,'inputPath',reserved.input_path,'allocatedAt',reserved.allocated_at);
  for entry in select * from (values (inline,referenced),(referenced,inline)) as cases(saved,changed) loop
    update public.workbook_v2_allocations set allocation=entry.saved where id=reserved.id;
    perform pg_temp.assert_equal(public.allocate_v2_workbook(candidate || jsonb_build_object('allocation',entry.changed)),
      refused, 'allocator refuses an equivalent approval with a different representation');
    perform pg_temp.assert_equal(public.allocate_v2_workbook(candidate || jsonb_build_object('allocation',entry.saved))->'status',
      '"existing"', 'allocator accepts the identical approval representation');
  end loop;
end
$allocator_retry$;
rollback to savepoint allocator_retry;
\echo inline and referenced allocator retries match PostgreSQL exact approval equality

-- Verbatim acknowledgement query from the staged-binding layer, then the
-- exact query extracted from the final server source by the test runner.
create function pg_temp.staged_acknowledgement(jsonb, uuid, text) returns table(ok boolean)
language sql as $query$
          select case when a.id is not null
            and h is not distinct from jsonb_populate_record(null::workbook_ops.first_book_issue_authority, $1)
          then workbook_ops.current_first_book_authority(a, jsonb_build_object(
            'bankSnapshotId', a.allocation->>'snapshotId', 'bankSnapshotHash', a.allocation->>'snapshotHash'
          )) and workbook_ops.lock_v2_allocation(a.id) is null
          else false end as ok
          from workbook_ops.first_book_issue_authority h
          left join public.workbook_v2_allocations a on a.child_id = h.child_id and a.parent_id = h.parent_id
            and a.request_key = h.request_key and a.workbook_id = h.workbook_id and a.input_hash = h.input_hash
          where h.child_id = $2 and h.request_key = $3
$query$;
create function pg_temp.publisher_acknowledgement(uuid, text, text, uuid, text, jsonb, jsonb)
returns table(ok boolean) language sql as :'publisher_query';

set local role workbook_first_book_publisher;
select pg_temp.assert_equal(to_jsonb(workbook_ops.open_first_book_for_publisher(
  child,request,approval_id,actor,'bind-publisher-grant',saved) #>> '{freeze,owners,selected-sheet,grantId}'),
  '"bind-supplement-grant"','publisher opens the selected inline owner from compact approval') from retry_args;
select pg_temp.assert_equal(workbook_ops.open_first_book_for_publisher(
  child,request,approval_id,actor,'bind-publisher-grant',
  jsonb_set(saved,'{approval,composition,pairsSha256}',to_jsonb(repeat('0',64)))),
  null,'publisher refuses to open an altered pairs reference') from retry_args;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','publisher refuses to bind an altered pairs reference')
  from retry_args r left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-publisher-grant',
    jsonb_set(r.saved,'{approval,composition,pairsSha256}',to_jsonb(repeat('0',64))),
    jsonb_set(r.candidate,'{approval,composition,pairsSha256}',to_jsonb(repeat('0',64)))) q on true;
select pg_temp.assert_equal(to_jsonb(q.ok),'true','dedicated publisher binds the exact reservation')
  from retry_args r left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-publisher-grant',r.saved,r.candidate) q on true;
reset role;

create temporary table original_retry_head as
  select h.*, h.xmin as row_version
  from workbook_ops.first_book_issue_authority h join retry_args r on r.child=h.child_id and r.request=h.request_key;
select pg_temp.assert_equal(to_jsonb(count(*)),'1','one binding authority row') from original_retry_head;
select pg_temp.assert_equal(
  to_jsonb(array_agg(column_name::text order by ordinal_position)),
  '["child_id","parent_id","request_key","workbook_id","input_hash","input_digest","checked_level_version",
    "plan_actor","plan_grant_id","issue_actor","issue_grant_id","approval","withdrawn_at","binding_actor","binding_grant_id"]',
  'no unexpected fields in the acknowledged authority row')
from information_schema.columns where table_schema='workbook_ops' and table_name='first_book_issue_authority';

select pg_temp.assert_equal(to_jsonb(q.ok),'true','L6 exact retry acknowledgement')
  from retry_args r left join lateral pg_temp.staged_acknowledgement(r.acknowledged,r.child,r.request) q on true;
set local role workbook_first_book_publisher;
select pg_temp.assert_equal(to_jsonb(q.ok),'true','final exact retry acknowledgement')
  from retry_args r left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-publisher-grant',r.saved,r.candidate) q on true;
reset role;

create temporary table retry_changes (field text primary key, value jsonb not null);
insert into retry_changes values ('input_hash',to_jsonb(repeat('9',64))),('input_digest',to_jsonb(repeat('8',64))),
  ('approval','{}');
grant select on retry_changes to workbook_first_book_publisher;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','L6 rejects changed ' || d.field)
  from retry_args r cross join retry_changes d
  left join lateral pg_temp.staged_acknowledgement(jsonb_set(r.acknowledged,array[d.field],d.value),r.child,r.request) q on true;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','L6 refuses a different grant')
  from retry_args r left join lateral pg_temp.staged_acknowledgement(
    jsonb_set(r.acknowledged,'{binding_grant_id}','"bind-other-grant"'),r.child,r.request) q on true;

set local role workbook_first_book_publisher;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','final publisher rejects changed ' || d.field)
  from retry_args r cross join retry_changes d left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-publisher-grant',r.saved,jsonb_set(r.candidate,array[d.field],d.value)) q on true;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','final publisher refuses a different valid grant')
  from retry_args r left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-other-grant',r.saved,r.candidate) q on true;
reset role;

savepoint unchanged_pairs;
update public.workbook_v2_allocations a
  set allocation = jsonb_set(a.allocation,'{approval,composition,pairsSha256}',to_jsonb(repeat('0',64)))
  from retry_args r where a.child_id = r.child and a.request_key = r.request;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','L6 acknowledgement refuses changed reservation')
  from retry_args r left join lateral pg_temp.staged_acknowledgement(r.acknowledged,r.child,r.request) q on true;
set local role workbook_first_book_publisher;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','final acknowledgement refuses changed reservation')
  from retry_args r left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-publisher-grant',r.saved,r.candidate) q on true;
reset role;
set local role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(retry_payload),
  '{"status":"refused","reason":"this approved plan has no current authority to issue"}','publish rejects the altered bound reservation')
  from bind_case;
reset role;
select pg_temp.assert_equal(to_jsonb(count(*)),'0','refused compact reservation writes zero books')
  from public.workbooks w join bind_case c on w.id=(c.candidate->>'workbook_id')::uuid;
rollback to unchanged_pairs;

-- The same planted reservation, real member gate and full bound authority
-- must publish when its exact hash reference is restored.
savepoint correct_pairs;
set local role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(retry_payload),
  jsonb_build_object('status','published','workbookId',candidate->>'workbook_id',
    'printedRevision',retry_payload #>> '{workbook,printedRevision}'),'same compact reservation publishes')
  from bind_case;
reset role;
select pg_temp.assert_equal(to_jsonb(count(*)), '4','published compact reservation exposes exactly its four pages')
  from public.workbook_pages p join bind_case c on p.workbook_id=(c.candidate->>'workbook_id')::uuid;
rollback to correct_pairs;


select pg_temp.assert_equal(
  (select jsonb_agg(jsonb_build_array(to_jsonb(h),h.xmin::text)) from workbook_ops.first_book_issue_authority h
    join retry_args r on r.child=h.child_id and r.request=h.request_key),
  (select jsonb_agg(jsonb_build_array(to_jsonb(h)-'row_version',h.row_version::text)) from original_retry_head h),
  'all retry acknowledgements preserve the one binding with zero tuple writes');
select pg_temp.assert_equal(to_jsonb(workbook_ops.revoke_first_book_grant('bind-publisher-grant',r.actor,'bind-revoke-grant')),
    'true','withdraw the exact binding') from retry_args r;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','L6 refuses the withdrawn binding')
  from retry_args r left join lateral pg_temp.staged_acknowledgement(r.acknowledged,r.child,r.request) q on true;
set local role workbook_first_book_publisher;
select pg_temp.assert_equal(to_jsonb(q.ok),'false','final publisher refuses the withdrawn binding')
  from retry_args r left join lateral pg_temp.publisher_acknowledgement(
    r.child,r.request,r.approval_id,r.actor,'bind-publisher-grant',r.saved,r.candidate) q on true;
reset role;
rollback;
\echo exact L6 and final publisher binding retry queries passed on the full authority schema
\ir workbook_v2_publisher_withdrawal_race.sql
\ir workbook_v2_family_scope_coordinates.sql

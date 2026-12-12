-- Continue the isolated fixture with the actual owner-side bind and revoke.
\ir ../migrations/20261211165000_workbook_v2_private_bind_revoke.sql

create temporary table bind_case (
  candidate jsonb not null, retry_payload jsonb not null, actor uuid not null
);
do $fixture$
declare
  family uuid := (select parent_id from public.test_accounts);
  target uuid := gen_random_uuid();
  book uuid := gen_random_uuid();
  request text := 'bind-fixture-request';
  plan_id text := 'bind-fixture-plan';
  issue_id text := 'bind-fixture-issue';
  digest text := repeat('1',64);
  hash text := repeat('2',64);
  saved text := repeat('3',64);
  input_path text := family || '/' || book || '/' || hash || '.json';
  version timestamptz;
  release public.bank_snapshots;
  actor uuid;
  r jsonb;
  approval jsonb;
  scope jsonb;
  reserved uuid;
  payload jsonb;
begin
  select * into strict release from public.bank_snapshots;
  select updated_at into strict version from public.bank_levels where id = release.level_id;
  select frozen_by into strict actor from workbook_ops.first_book_freeze_authority where release_id = release.id;
  r := jsonb_build_object('id',release.id,'name',release.name,'version',release.version,
    'contentHash',release.content_hash,'manifestHash',release.manifest_hash);
  approval := jsonb_build_object('id',plan_id,'approvedBy',actor,'digest',digest,'release',r,
    'issue',jsonb_build_object('id',issue_id,'authorizedBy',actor));
  scope := jsonb_build_object('approvalId',plan_id,'childId',target,'requestKey',request,'approvalDigest',digest);

  insert into public.children values (target,family);
  insert into public.workbook_v2_allocations (workbook_id,parent_id,child_id,workbook_number,request_key,input_hash,input_path,allocation)
    values (book,family,target,1,request,hash,input_path,
      jsonb_build_object('snapshotId',release.name,'snapshotHash',release.content_hash,'inputDigest',saved,'approval',approval,
        'historyVersion',public.workbook_v2_history_version(target,family)))
    returning id into reserved;
  insert into workbook_ops.v2_allocation_state (allocation_id) values (reserved);
  insert into workbook_ops.first_book_request_decisions
    (child_id,request_key,approval_id,release_id,plan,approval_digest,plan_grant_id,issue_id,issue_actor,issue_grant_id)
    values (target,request,plan_id,release.id,approval || jsonb_build_object('plan',jsonb_build_object('childId',target,'requestKey',request)),
      digest,'bind-plan-grant',issue_id,actor,'bind-issue-grant');
  insert into workbook_ops.first_book_grants (id,actor,release_id,child_id,request_key,scope) values
    ('fixture-freeze',actor,release.id,null,null,jsonb_build_object('action','freeze','release',r,'levelId',release.level_id,
      'levelVersion',to_char(version at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))),
    ('bind-plan-grant',actor,release.id,target,request,scope || '{"action":"approve-plan"}'),
    ('bind-issue-grant',actor,release.id,target,request,scope || '{"action":"authorize-issue"}'),
    ('bind-publisher-grant',actor,release.id,target,request,scope || jsonb_build_object('action','bind-issue','issueId',issue_id)),
    ('bind-revoke-grant',actor,release.id,target,request,'{"action":"revoke-grant","targetGrantId":"bind-publisher-grant"}');
  payload := (select body from prior_payload);
  payload := jsonb_set(payload,'{workbook}',payload->'workbook' || jsonb_build_object('id',book,'childId',target,
    'number',1,'inputHash',hash,'inputPath',input_path,'bankSnapshotId',release.name,'bankSnapshotHash',release.content_hash));
  insert into bind_case values (jsonb_build_object('child_id',target,'parent_id',family,'request_key',request,'workbook_id',book,
    'input_hash',hash,'input_digest',saved,'checked_level_version',version,'plan_actor',actor,'plan_grant_id','bind-plan-grant',
    'issue_actor',actor,'issue_grant_id','bind-issue-grant','approval',approval),payload,actor);
end
$fixture$;
grant select on bind_case to service_role;

create temporary table original_binding_decision as
  select to_jsonb(d) as body, d.xmin as row_version from workbook_ops.first_book_request_decisions d;

-- Withdraw before binding, so an existing authority row cannot explain the
-- refusal. Roll back this control to reuse the exact case for the positive bind.
begin;
select pg_temp.assert_equal(to_jsonb(workbook_ops.revoke_first_book_grant('bind-publisher-grant', actor, 'bind-revoke-grant')),
    'true', 'revoke before binding')
  from bind_case;
select pg_temp.assert_equal(to_jsonb(workbook_ops.bind_first_book_issue(candidate, actor, 'bind-publisher-grant')),
    'false', 'bind refuses a withdrawn grant without an existing authority row')
  from bind_case;
select pg_temp.assert_equal(to_jsonb(count(*)), '0', 'refused bind inserts zero authority rows')
  from workbook_ops.first_book_issue_authority where binding_grant_id = 'bind-publisher-grant';
rollback;

select pg_temp.assert_equal(to_jsonb(workbook_ops.bind_first_book_issue(candidate, actor, 'bind-publisher-grant')),
    'true', 'bind exact active grants')
  from bind_case;
select pg_temp.assert_equal(to_jsonb(workbook_ops.current_first_book_authority(a, c.retry_payload->'workbook')),
    'true', 'successful bind opens the publication authority')
  from bind_case c join public.workbook_v2_allocations a on a.workbook_id = (c.candidate->>'workbook_id')::uuid;
create temporary table bound_authority as
  select to_jsonb(h) - 'withdrawn_at' as body from workbook_ops.first_book_issue_authority h
    where binding_grant_id = 'bind-publisher-grant';

select pg_temp.assert_equal(to_jsonb(workbook_ops.revoke_first_book_grant('bind-publisher-grant', actor, 'bind-revoke-grant')),
    'true', 'revoke after binding')
  from bind_case;
set role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(retry_payload),
    '{"status":"refused","reason":"this approved plan has no current authority to issue"}', 'revoke blocks publication')
  from bind_case;
reset role;

select pg_temp.assert_equal(
  (select jsonb_agg(jsonb_build_array(to_jsonb(d), d.xmin::text)) from workbook_ops.first_book_request_decisions d),
  (select jsonb_agg(jsonb_build_array(body, row_version::text)) from original_binding_decision),
  'revoke preserves the stored decision without a tuple write');
select pg_temp.assert_equal(
  (select to_jsonb(h) - 'withdrawn_at' from workbook_ops.first_book_issue_authority h
    where binding_grant_id = 'bind-publisher-grant' and withdrawn_at is not null),
  (select body from bound_authority), 'revoke only withdraws the bound authority');
select pg_temp.assert_equal(to_jsonb(count(*)), '0', 'revoked scope writes zero new workbooks')
  from public.workbooks w join bind_case c on w.id = (c.candidate->>'workbook_id')::uuid;
\echo owner binding and withdrawal preserved stored decisions

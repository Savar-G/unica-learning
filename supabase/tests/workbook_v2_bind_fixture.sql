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
  folder text := family || '/' || book || '/';
  version timestamptz;
  release public.bank_snapshots;
  actor uuid;
  r jsonb;
  approval jsonb;
  owner jsonb;
  scope jsonb;
  reserved uuid;
  payload jsonb;
begin
  select * into strict release from public.bank_snapshots;
  select updated_at into strict version from public.bank_levels where id = release.level_id;
  select frozen_by into strict actor from workbook_ops.first_book_freeze_authority where release_id = release.id;
  r := jsonb_build_object('id',release.id,'name',release.name,'version',release.version,
    'contentHash',release.content_hash,'manifestHash',release.manifest_hash);
  select owners->'selected-sheet' into strict owner from workbook_ops.first_book_freeze_authority where release_id = release.id;
  approval := jsonb_build_object('id',plan_id,'approvedBy',actor,'digest',digest,'release',r,
    'issue',jsonb_build_object('id',issue_id,'authorizedBy',actor),
    'composition',jsonb_build_object('snapshotHash',release.content_hash,
      'owners',jsonb_build_array(owner - 'grantId'),'pairsSha256',repeat('6',64)));
  scope := jsonb_build_object('approvalId',plan_id,'childId',target,'requestKey',request,'approvalDigest',digest);

  payload := (select body from prior_payload);
  payload := jsonb_set(payload,'{workbook}',payload->'workbook' || jsonb_build_object('id',book,'childId',target,
    'number',1,'inputHash',hash,'inputPath',input_path,'pdfPath',folder||'synthetic.pdf',
    'bankSnapshotId',release.name,'bankSnapshotHash',release.content_hash));
  payload := jsonb_set(payload,'{pages}',(select jsonb_agg(
    jsonb_set(page,'{image,path}',to_jsonb(folder||'page-'||(page->>'number')||'.png')) order by ord)
    from jsonb_array_elements(payload->'pages') with ordinality as pages(page,ord)));

  insert into public.children values (target,family);
  insert into public.workbook_v2_allocations (workbook_id,parent_id,child_id,workbook_number,request_key,input_hash,input_path,allocation)
    values (book,family,target,1,request,hash,input_path,
      jsonb_build_object('snapshotId',release.name,'snapshotHash',release.content_hash,'inputDigest',saved,'approval',approval,
        'qrTokens',(select jsonb_agg(page->'qrToken' order by ord)
          from jsonb_array_elements(payload->'pages') with ordinality as pages(page,ord)),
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
    ('bind-supplement-grant',actor,release.id,null,null,jsonb_build_object('action','approve-supplement','levelId',release.level_id,'sheetId',owner->>'sheetId')),
    ('bind-revoke-grant',actor,release.id,target,request,'{"action":"revoke-grant","targetGrantId":"bind-publisher-grant"}');
  insert into bind_case values (jsonb_build_object('child_id',target,'parent_id',family,'request_key',request,'workbook_id',book,
    'input_hash',hash,'input_digest',saved,'checked_level_version',version,'plan_actor',actor,'plan_grant_id','bind-plan-grant',
    'issue_actor',actor,'issue_grant_id','bind-issue-grant','approval',approval),payload,actor);
end
$fixture$;
grant select on bind_case to service_role;

create temporary table original_binding_decision as
  select to_jsonb(d) as body, d.xmin as row_version from workbook_ops.first_book_request_decisions d;

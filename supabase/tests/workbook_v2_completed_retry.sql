-- Minimal schema for completed retries. Seed two books and their allocations
-- before the authority migrations to represent issues by the old publisher.
show server_version;
do $version$
begin
  if current_setting('server_version_num')::int / 10000 <> 17 then
    raise exception 'completed retry fixture requires PostgreSQL 17';
  end if;
end
$version$;

create role anon;
create role authenticated;
create role service_role;
create schema workbook_ops;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function public.is_admin() returns boolean language sql stable as $$ select false $$;

create table public.parents (id uuid primary key, deletion_requested_at timestamptz);
create table public.children (
  id uuid primary key, parent_id uuid not null references public.parents, unique (id, parent_id)
);
create table public.test_accounts (parent_id uuid primary key references public.parents);
create table public.child_deletions (child_id uuid, parent_id uuid);
create table public.workbooks (
  id uuid primary key, child_id uuid not null references public.children,
  number int not null, input_hash text not null unique, input_path text not null, printed_revision text not null,
  parent_id uuid references public.parents, generator text not null default 'v2',
  levels smallint[] not null default array[3]::smallint[] constraint workbooks_levels_check check (cardinality(levels) >= 1),
  pdf_path text, pdf_sha256 text, print_manifest jsonb, bank_snapshot_id text, bank_snapshot_hash text,
  engine_version text, renderer_version text, font_hashes jsonb, pages_per_day smallint
);
create table public.workbook_pages (
  id uuid primary key default gen_random_uuid(), workbook_id uuid not null references public.workbooks, parent_id uuid,
  page_number int, day_label text, page_type text, image_path text, image_width int, image_height int,
  qr_token text, print_contract jsonb
);
create table public.workbook_questions (
  page_id uuid references public.workbook_pages, workbook_id uuid references public.workbooks, parent_id uuid,
  question_number int, question_key text, schema_version smallint, package jsonb,
  box_x int, box_y int, box_width int, box_height int, regions jsonb, teaching jsonb
);
create table public.workbook_item_answers (
  workbook_id uuid references public.workbooks, parent_id uuid, child_id uuid, printed_revision text,
  page_id uuid references public.workbook_pages, page_number int, item_id text, question_number int, snapshot_id text,
  sheet_id text, row_id text, attempt int, question_id text, phrasing_id text, scenario_id text,
  engine_version text, shape text, shape_version int, params jsonb, prompt text, answer_kind text, answer_value text,
  accepted_forms jsonb, unit text, parts jsonb, worked_steps jsonb, difficulty bigint, item_hash text
);
create table public.workbook_sheets (
  workbook_id uuid references public.workbooks, parent_id uuid, child_id uuid, sheet_id text, attempt int,
  day int, front_page_number int, back_page_number int, snapshot_id text, starts_day boolean, queue_reason text
);
create table public.workbook_time_logs (
  workbook_id uuid references public.workbooks, parent_id uuid, child_id uuid, day int,
  first_sheet_id text, page_id uuid references public.workbook_pages
);
create table public.assessment_v2_attempts (id uuid primary key);
create table public.workbook_v2_allocations (
  id uuid primary key default gen_random_uuid(), workbook_id uuid not null, parent_id uuid not null, child_id uuid not null,
  workbook_number int not null, request_key text not null, input_hash text not null, input_path text not null,
  allocation jsonb not null, allocated_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp()
);
create table workbook_ops.v2_allocation_state (
  allocation_id uuid primary key references public.workbook_v2_allocations, retired_at timestamptz
);
create table public.bank_levels (id text primary key, status text not null, updated_at timestamptz not null);
create table public.bank_snapshots (
  id uuid primary key, level_id text not null references public.bank_levels, scope text not null,
  version int not null, name text not null, content_hash text not null, manifest_hash text not null
);
create table public.bank_topics (
  code text constraint bank_topics_code_check check (char_length(code) between 1 and 6)
);
create table public.bank_sheets (level_id text, sheet_id text, status text, revision int);
create table public.bank_snapshot_items (snapshot_id uuid, kind text, key text, hash text);
create table public.bank_reviews (id bigint, level_id text, item_kind text, item_key text, revision int, decision text);
create table public.bank_sheet_decisions (review_id bigint, level_id text, sheet_id text, revision int, decision text, inputs_hash text);

\i :publisher_source
\ir ../migrations/20261203190000_calc_level_names.sql
begin;
\ir ../migrations/20261208183257_workbook_v2_families.sql
commit;

create function pg_temp.assert_equal(actual jsonb, expected jsonb, label text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception '%: expected %, found %', label, expected, actual using errcode = 'P0004';
  end if;
end $$;

create temporary table completion_cases (
  approved boolean primary key, full_payload jsonb not null,
  completion_payload jsonb not null, receipt jsonb not null
);
create temporary table prior_payload as
  select (pg_read_file(:'legacy_fixture')::jsonb)->'payload' as body;
do $fixture$
declare
  family uuid := gen_random_uuid();
  release uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  stored_approval jsonb := jsonb_build_object('id','fixture-approval','digest',repeat('a',64),'approvedBy',actor,
    'issue',jsonb_build_object('id','fixture-issue','authorizedBy',actor),
    'release',jsonb_build_object('id',release,'name','fixture-v1','version',1,'contentHash',repeat('b',64),'manifestHash',repeat('c',64)),
    'composition',jsonb_build_object('snapshotHash',repeat('b',64),'owners','[]'::jsonb,'pairsSha256',repeat('7',64)));
  approved boolean;
  child uuid;
  workbook uuid;
  hash text;
  request text;
  allocation jsonb;
  input_path text;
  payload_book jsonb;
  original jsonb := (select body from prior_payload);
begin
  insert into public.parents (id) values (family);
  insert into public.test_accounts values (family);
  insert into public.bank_levels values ('fixture','draft',clock_timestamp());
  insert into public.bank_snapshots values (release,'fixture','full',1,'fixture-v1',repeat('b',64),repeat('c',64));

  foreach approved in array array[true,false] loop
    child := gen_random_uuid();
    workbook := gen_random_uuid();
    hash := repeat(case when approved then 'd' else 'e' end,64);
    request := 'fixture-' || approved;
    input_path := family || '/' || workbook || '/' || hash || '.json';
    allocation := jsonb_build_object('snapshotId','fixture-v1','snapshotHash',repeat('b',64),'inputDigest',repeat('f',64));
    if approved then
      allocation := allocation || jsonb_build_object('approval',stored_approval);
    end if;
    insert into public.children values (child,family);
    insert into public.workbook_v2_allocations (workbook_id,parent_id,child_id,workbook_number,request_key,input_hash,input_path,allocation)
      values (workbook,family,child,1,request,hash,input_path,allocation);
    insert into public.workbooks (id,child_id,number,input_hash,input_path,printed_revision,parent_id)
      values (workbook,child,1,hash,input_path,'fixture-revision',family);
    payload_book := original->'workbook' || jsonb_build_object('id',workbook,'childId',child,'number',1,
      'inputHash',hash,'inputPath',input_path,'bankSnapshotId','fixture-v1','bankSnapshotHash',repeat('b',64));
    insert into completion_cases values (approved,
      jsonb_set(original,'{workbook}',payload_book),
      jsonb_build_object('workbook',payload_book,'confirmApproved',jsonb_build_object('parentId',family,'requestKey',request,'inputDigest',repeat('f',64))),
      jsonb_build_object('status','existing','workbookId',workbook,'printedRevision','fixture-revision'));
  end loop;
end
$fixture$;

grant select on completion_cases to service_role;
create temporary table before_retries as
  select a.workbook_id, to_jsonb(a) as allocation, to_jsonb(w) as book, a.xmin as allocation_xmin, w.xmin as book_xmin
  from public.workbook_v2_allocations a join public.workbooks w on w.id = a.workbook_id;

set role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(full_payload), receipt, 'old publisher returns existing')
  from completion_cases;
-- Run the same exact refusal assertion against the old SQL. It must fail if
-- that SQL still accepts an approved completion with no current authority.
do $red$
declare
  marked_failure boolean := false;
begin
  begin
    perform pg_temp.assert_equal(public.publish_v2_workbook(completion_payload),
      '{"status":"refused","reason":"this approved plan has no current authority to issue"}', 'approved completed-only')
      from completion_cases where approved;
  exception when assert_failure then
    if sqlerrm not like 'approved completed-only:%"status": "existing"%' then
      raise;
    end if;
    marked_failure := true;
  end;
  if not marked_failure then
    raise exception 'red control no longer reproduces the unfenced acceptance';
  end if;
end
$red$;
reset role;

\ir ../migrations/20261211162000_workbook_v2_first_book_allocation.sql
\ir ../migrations/20261211163000_workbook_v2_first_book_publish_authority.sql
\ir ../migrations/20261211164000_workbook_v2_confirm_approved_completion.sql

do $checks$
begin
  if exists (select 1 from workbook_ops.first_book_issue_authority)
    or exists (select 1 from workbook_ops.first_book_freeze_authority) then
    raise exception 'fixture must start with empty authority';
  end if;
end
$checks$;
set role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(completion_payload),
    '{"status":"refused","reason":"this approved plan has no current authority to issue"}', 'approved completed-only')
  from completion_cases where approved;
select pg_temp.assert_equal(public.publish_v2_workbook(full_payload),
    '{"status":"refused","reason":"this approved plan has no current authority to issue"}', 'approved full retry')
  from completion_cases where approved;
select pg_temp.assert_equal(public.publish_v2_workbook(full_payload), receipt, 'ordinary pre-fence completed retry')
  from completion_cases where not approved;
reset role;

-- A positive control distinguishes the completed-only mode from the ordinary
-- early return once the exact private grant records exist.
insert into public.bank_sheets values ('fixture','selected-sheet','draft',1);
insert into public.bank_snapshot_items select id,'sheet','selected-sheet',repeat('4',64) from public.bank_snapshots;
insert into public.bank_reviews values (1,'fixture','sheet','selected-sheet',1,'approved');
insert into public.bank_sheet_decisions values (1,'fixture','selected-sheet',1,'approved',repeat('5',64));
insert into workbook_ops.first_book_freeze_authority (release_id, gate_id, frozen_by, level_version, owners)
select b.id, 'fixture-freeze', (a.allocation #>> '{approval,approvedBy}')::uuid, l.updated_at,
  jsonb_build_object('selected-sheet',jsonb_build_object(
    'sheetId','selected-sheet','revision',1,'decisionId',1,'approvedBy',a.allocation #>> '{approval,approvedBy}',
    'frozenSheetHash',repeat('4',64),'inputsHash',repeat('5',64),'grantId','bind-supplement-grant'))
from public.workbook_v2_allocations a
join public.bank_snapshots b on b.id = (a.allocation #>> '{approval,release,id}')::uuid
join public.bank_levels l on l.id = b.level_id
where a.allocation ? 'approval';
insert into workbook_ops.first_book_issue_authority
  (child_id, parent_id, request_key, workbook_id, input_hash, input_digest, checked_level_version,
   plan_actor, plan_grant_id, issue_actor, issue_grant_id, approval)
select child_id, parent_id, request_key, workbook_id, input_hash, allocation->>'inputDigest', l.updated_at,
  (allocation #>> '{approval,approvedBy}')::uuid, 'fixture-plan',
  (allocation #>> '{approval,issue,authorizedBy}')::uuid, 'fixture-issue', allocation->'approval'
from public.workbook_v2_allocations a
join public.bank_snapshots b on b.id = (a.allocation #>> '{approval,release,id}')::uuid
join public.bank_levels l on l.id = b.level_id
where a.allocation ? 'approval';

set role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(completion_payload),
    receipt || '{"confirmedApproved":true}', 'exact approved completion')
  from completion_cases where approved;
select pg_temp.assert_equal(public.publish_v2_workbook(jsonb_set(completion_payload, '{confirmApproved,inputDigest}', '"wrong"')),
    '{"status":"refused","reason":"the book does not match its allocation"}', 'wrong completion digest')
  from completion_cases where approved;
reset role;

begin;
update public.workbook_v2_allocations
  set allocation = jsonb_set(allocation,'{approval,composition,pairsSha256}',to_jsonb(repeat('9',64)))
  where allocation ? 'approval';
set local role service_role;
select pg_temp.assert_equal(public.publish_v2_workbook(completion_payload),
    '{"status":"refused","reason":"this approved plan has no current authority to issue"}', 'completed-only rejects altered pairs reference')
  from completion_cases where approved;
select pg_temp.assert_equal(public.publish_v2_workbook(full_payload),
    '{"status":"refused","reason":"this approved plan has no current authority to issue"}', 'full completed retry rejects altered pairs reference')
  from completion_cases where approved;
rollback;

do $unchanged$
begin
  if (select count(*) from public.workbook_v2_allocations) <> 2 or (select count(*) from public.workbooks) <> 2
    or exists (
      select 1 from before_retries b
      left join public.workbook_v2_allocations a using (workbook_id)
      left join public.workbooks w on w.id = b.workbook_id
      where to_jsonb(a) is distinct from b.allocation or to_jsonb(w) is distinct from b.book
        or a.xmin is distinct from b.allocation_xmin or w.xmin is distinct from b.book_xmin
    ) then
    raise exception 'a completed retry changed the book or allocation';
  end if;
end
$unchanged$;
\echo completed workbook retries fenced with zero book or allocation writes

\ir workbook_v2_bind_revoke.sql
\ir workbook_v2_bind_retry.sql

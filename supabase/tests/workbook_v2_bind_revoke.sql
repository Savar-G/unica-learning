-- Continue the isolated fixture with the actual owner-side bind and revoke.
\ir ../migrations/20261211165000_workbook_v2_private_bind_revoke.sql

begin;
\ir workbook_v2_bind_fixture.sql

-- Withdraw before binding, so an existing authority row cannot explain the
-- refusal. Roll back this control to reuse the exact case for the positive bind.
savepoint before_bind;
select pg_temp.assert_equal(to_jsonb(workbook_ops.revoke_first_book_grant('bind-publisher-grant', actor, 'bind-revoke-grant')),
    'true', 'revoke before binding')
  from bind_case;
select pg_temp.assert_equal(to_jsonb(workbook_ops.bind_first_book_issue(candidate, actor, 'bind-publisher-grant')),
    'false', 'bind refuses a withdrawn grant without an existing authority row')
  from bind_case;
select pg_temp.assert_equal(to_jsonb(count(*)), '0', 'refused bind inserts zero authority rows')
  from workbook_ops.first_book_issue_authority where binding_grant_id = 'bind-publisher-grant';
rollback to before_bind;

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
rollback;

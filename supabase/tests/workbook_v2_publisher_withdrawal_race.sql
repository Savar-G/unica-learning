-- Use a second local backend and establish the wait before withdrawing the grant.
create extension dblink;
select dblink_connect('publisher_reader', format('host=%s port=%s dbname=%s user=%s',
  current_setting('unix_socket_directories'), current_setting('port'), current_database(), session_user));
select dblink_exec('publisher_reader', 'set role workbook_first_book_publisher');
select dblink_exec('publisher_reader', 'set statement_timeout = ''10s''');

create temporary table publisher_reader_pid as
  select pid from dblink('publisher_reader', 'select pg_backend_pid()') as remote(pid int);
create temporary table publisher_read as
  select format('select workbook_ops.open_first_book_for_publisher(%L,%L,%L,%L,%L,%L) is null',
    child,request,approval_id,actor,'bind-publisher-grant',saved) as command
  from retry_args;
select pg_temp.assert_equal(to_jsonb(remote.denied),'false','same active grant opens before the lock wait')
  from publisher_read q cross join lateral dblink('publisher_reader',q.command) as remote(denied boolean);

begin;
select pg_temp.assert_equal(to_jsonb(workbook_ops.lock_first_book_scope(
  (candidate #>> '{approval,release,id}')::uuid,child,request)),'true','owner holds the exact scope lock')
  from retry_args;
select pg_temp.assert_equal(to_jsonb(dblink_send_query('publisher_reader',command)),'1','start publisher read on second backend')
  from publisher_read;
do $wait$
declare
  reader integer := (select pid from publisher_reader_pid);
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
begin
  while pg_backend_pid() <> all(pg_blocking_pids(reader)) loop
    if clock_timestamp() >= deadline or dblink_is_busy('publisher_reader') <> 1 then
      raise exception 'publisher did not wait for the owner scope lock';
    end if;
    perform pg_sleep(0.01);
  end loop;
end
$wait$;
select pg_temp.assert_equal(to_jsonb(workbook_ops.revoke_first_book_grant(
  'bind-publisher-grant',actor,'bind-revoke-grant')),'true','withdraw the grant while the publisher is blocked')
  from retry_args;
commit;

select pg_temp.assert_equal(to_jsonb(remote.denied),'true','publisher must see the withdrawal committed during its lock wait')
  from dblink_get_result('publisher_reader') as remote(denied boolean);
select dblink_disconnect('publisher_reader');
\echo blocked publisher refused after committed grant withdrawal

/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script, like workbook_start_resume.cjs */
// Run: node supabase/tests/workbook_start_once_locks.cjs [migration file ...]
// Two-session lock checks for UNI-364 (migrations 20261205230300_child_bank_state_one_open_start, then
// 20261205230338_workbook_start_once) on a disposable local cluster. Every file but the last is applied first and
// committed; the last is applied while a child deletion is in flight (check 0).
// Requires pg (the repository dev dependency) and local initdb/pg_ctl (PG_BIN, default /opt/homebrew/bin).
// No connection URL or existing database is accepted. Every run owns its cluster.
// The hosted probe (workbook_start_once_hosted.sql) runs in one rolled-back session, so it cannot hold two sessions'
// locks at once; this script does, with the production tables, fences, claim function and the migration under test.
//   0. Applying the migrations never deadlocks with a child deletion that has cascaded to child_bank_state and then
//      waits on assessment_v2_attempts (the hosted cascade order): the index is built and committed first, so the
//      migration that alters the attempts asks no lock on child_bank_state.
//   1. A claim retry (parent FOR UPDATE, then the attempt) never deadlocks with a start write: the start takes the family
//      lock before the attempt, so a claim holding the parent makes it wait before it holds anything.
//   2. A start write that waits for the family never holds the bank lock: a freeze can take it meanwhile.
//   5. A level cannot leave live through bank_write_level while an open start depends on it, even one whose start write
//      was in flight when the retire began.
// Pass other migration files to compare (the single-file candidate of 51b23227 fails check 0 with 40P01 and check 5; an
// older one fails check 1 with 40P01 and check 2 with the bank lock held).
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Client } = require('pg');

const bin = process.env.PG_BIN ?? '/opt/homebrew/bin';
const root = path.resolve(__dirname, '../..');
const sql = name => readFileSync(path.join(root, 'supabase/migrations', name), 'utf8');
const migrationPaths = process.argv.length > 2 ? process.argv.slice(2).map(file => path.resolve(file))
  : ['20261205230300_child_bank_state_one_open_start.sql', '20261205230338_workbook_start_once.sql'].map(name => path.join(root, 'supabase/migrations', name));
const migrations = migrationPaths.map(file => readFileSync(file, 'utf8'));
const functionSql = (source, name) => {
  const match = source.match(new RegExp(`create(?: or replace)? function public\\.${name}\\([\\s\\S]*?\\$\\$;`));
  assert(match, `Missing production function ${name}`);
  return match[0];
};
const tableSql = (source, name) => {
  const match = source.match(new RegExp(`create table public\\.${name} \\([\\s\\S]*?\\n\\);`));
  assert(match, `Missing production table ${name}`);
  return match[0];
};
const clients = new Set();
let directory;
let started = false;
let passed = 0;
function command(name, args) {
  const result = spawnSync(path.join(bin, name), args, { encoding: 'utf8', timeout: 20000 });
  assert.equal(result.status, 0, `${name}: ${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}
function cleanup() {
  if (!directory) return;
  if (started) {
    const status = spawnSync(path.join(bin, 'pg_ctl'), ['-D', path.join(directory, 'data'), 'status'], { timeout: 5000 });
    if (status.status === 0) command('pg_ctl', ['-D', path.join(directory, 'data'), '-m', 'immediate', '-w', '-t', '10', 'stop']);
    started = false;
  }
  rmSync(directory, { recursive: true, force: true });
  console.log('CLEANUP local cluster stopped and removed', directory);
  directory = null;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  try { cleanup(); } finally { process.exit(130); }
});
async function open(role = false, deadlockTimeout = '100ms') {
  const client = new Client({ host: directory, port: 5432, database: 'postgres', user: 'fixture_owner',
    password: '', connectionTimeoutMillis: 5000, application_name: 'workbook-start-once-locks' });
  clients.add(client);
  await client.connect();
  await client.query("set statement_timeout='12s'");
  await client.query("select set_config('deadlock_timeout',$1,false)", [deadlockTimeout]);
  if (role) await client.query('set role service_role');
  return client;
}
async function close(client) { await client.end(); clients.delete(client); }
const outcome = promise => promise.then(value => ({ value }), error => ({ error }));

const FIXTURE = `
create role anon;
create role authenticated;
create role service_role bypassrls;
-- Supabase's default privileges: every new function in public is callable by these roles unless revoked.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create table public.parents (id uuid primary key, deletion_requested_at timestamptz);
create table public.children (
  id uuid primary key, parent_id uuid not null references public.parents(id), first_name text not null default 'Probe',
  grade integer, province text, country text, subdivision text, learning_goal text, math_feeling text, math_help text,
  unique (id, parent_id)
);
create table public.assessments (id uuid primary key, parent_id uuid, child_id uuid);
create table public.test_accounts (parent_id uuid primary key references public.parents(id));
create table public.workbooks (id uuid primary key default gen_random_uuid(), parent_id uuid, child_id uuid, generator text);
create table public.workbook_drafts (id uuid primary key, parent_id uuid, child_id uuid);
create table public.card_setups (id uuid primary key default gen_random_uuid(), parent_id uuid, child_id uuid, card_saved_at timestamptz);
create table public.child_deletions (child_id uuid primary key, parent_id uuid);
create table public.bank_snapshots (id uuid primary key default gen_random_uuid(), level_id text not null, version integer not null, content_hash text not null);
create table public.bank_snapshot_items (snapshot_id uuid not null, kind text not null, key text not null, position integer not null default 0, content jsonb not null);
-- The old writer the migration revokes: a stub with its signature.
create function public.record_workbook_start(uuid, uuid, text, text, text, text) returns jsonb language sql as $$ select '{}'::jsonb $$;
`;

(async () => {
  for (const file of migrationPaths) console.log('MIGRATION', path.relative(root, file));
  console.log(command('pg_ctl', ['--version']));
  directory = mkdtempSync('/tmp/uni364-pg-');
  command('initdb', ['-D', path.join(directory, 'data'), '-A', 'trust', '--no-locale', '-U', 'fixture_owner']);
  started = true;
  command('pg_ctl', ['-D', path.join(directory, 'data'), '-l', path.join(directory, 'postgres.log'),
    '-o', `-F -k ${directory} -p 5432 -c listen_addresses=''`, '-w', '-t', '10', 'start']);
  const db = await open();
  await db.query(FIXTURE);
  // The production bank working copy and its writer, so a level is retired the way the admin retires it.
  const bank = sql('20261127191913_bank_working_copy.sql');
  for (const name of ['bank_levels', 'bank_topics', 'bank_sheets', 'bank_questions', 'bank_scenarios', 'bank_region_packs']) {
    await db.query(tableSql(bank, name));
  }
  await db.query('alter table public.bank_topics drop constraint bank_topics_code_check');
  await db.query('alter table public.bank_topics add constraint bank_topics_code_check check (char_length(code) between 1 and 12)');
  await db.query(functionSql(sql('20261204193500_assessment_v2_resume_limit_and_bank_guard.sql'), 'bank_write_level'));
  await db.query('grant all on all tables in schema public to service_role');
  // child_bank_state before the attempts, as on the hosted database: a child deletion's cascade reaches it first.
  await db.query(tableSql(sql('20261127205443_child_sheet_results.sql'), 'child_bank_state'));
  await db.query(tableSql(sql('20261204171000_assessment_v2_attempts.sql'), 'assessment_v2_attempts'));
  const family = sql('20261011_add_family_deletion.sql');
  for (const name of ['assert_family_writable', 'fence_family_write']) await db.query(functionSql(family, name));
  await db.query(functionSql(sql('20261105_child_delete.sql'), 'child_delete_row_child'));
  await db.query(functionSql(sql('20261105_child_delete_plan_recovery.sql'), 'fence_child_delete_write'));
  for (const table of ['children', 'assessment_v2_attempts', 'child_bank_state']) {
    await db.query(`create trigger fence_family_write before insert or update on public.${table}
      for each row execute function public.fence_family_write()`);
    if (table !== 'children') await db.query(`create trigger fence_child_delete_write before insert or update on public.${table}
      for each row execute function public.fence_child_delete_write()`);
  }
  await db.query(functionSql(sql('20261204183500_assessment_v2_atomic_ops.sql'), 'assessment_v2_claim_attempt'));
  for (const migration of migrations.slice(0, -1)) await db.query(migration);

  // Live levels whose newest snapshot holds topic P-7 with sheet ps-7a first.
  const level = 'probe-level', level2 = 'probe-level-two', hash = 'a'.repeat(64);
  for (const [id, position] of [[level, 900], [level2, 901]]) {
    await db.query("insert into bank_levels(id,display_name,position,status) values($1,'P',$2,'live')", [id, position]);
    const snapshot = (await db.query('insert into bank_snapshots(level_id,version,content_hash) values($1,1,$2) returning id', [id, hash])).rows[0].id;
    await db.query(`insert into bank_snapshot_items(snapshot_id,kind,key,content) values
      ($1,'topic','probe-topic-7','{"code":"P-7","sheets":["ps-7a","ps-7b"]}'),($1,'sheet','ps-7a','{}'),($1,'sheet','ps-7b','{}')`, [snapshot]);
  }

  /** A test family with one child and a finished, claimed attempt placed on P-7 of the level. */
  async function fixture(levelId = level) {
    const p = randomUUID(), c = randomUUID();
    await db.query('insert into parents(id) values($1)', [p]);
    await db.query('insert into test_accounts(parent_id) values($1)', [p]);
    await db.query("insert into children(id,parent_id,grade) values($1,$2,4)", [c, p]);
    const result = { status: 'placed', start: { levelId, topicId: 'P-7' } };
    const a = (await db.query(`insert into assessment_v2_attempts(access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at)
      values($1,'completed',4,7,'probe','{}','[]',now()+interval '1 day',now(),$2,$3,$4,now()) returning id`, ['f'.repeat(64), result, p, c])).rows[0].id;
    return { p, c, a };
  }
  async function blocked(waiter, holder) {
    const deadline = Date.now() + 5000;
    do {
      const row = (await db.query('select wait_event_type, pg_blocking_pids(pid) blockers from pg_stat_activity where pid=$1', [waiter.processID])).rows[0];
      if (row?.wait_event_type === 'Lock' && row.blockers.includes(holder.processID)) return;
      await new Promise(resolve => setImmediate(resolve));
    } while (Date.now() < deadline);
    throw Error(`Required lock barrier not reached: ${waiter.processID} waits for ${holder.processID}`);
  }
  const commitStart = (client, a) => client.query('select public.assessment_v2_commit_start($1,$2,$3) v', [a, 'ps-7a', hash]).then(r => r.rows[0].v);
  const claimAgain = (client, a, p) => client.query(
    'select public.assessment_v2_claim_attempt($1,$2,now(),20,null,$3,$4,$5,$6,$7,$8,$9) v',
    [a, p, 'Probe', 'BC', 'CA', 'BC', 'catch_up', 'okay', 'parent']).then(r => r.rows[0].v);
  const failed = [];
  async function test(name, run) {
    try { await run(); passed++; console.log('PASS', name); }
    catch (error) { failed.push(name); console.log('FAIL', name, '-', error.code ?? '', error.message); }
  }

  // 0. The last migration is applied while a child deletion is in flight, in the hosted cascade order: the deletion has
  // removed the child's bank state (ROW EXCLUSIVE on child_bank_state) and then deletes the attempts.
  {
    const p = randomUUID(), c = randomUUID();
    await db.query('insert into parents(id) values($1)', [p]);
    await db.query("insert into children(id,parent_id,grade) values($1,$2,4)", [c, p]);
    await db.query("insert into child_bank_state(child_id,parent_id,level_id,start_sheet_id) values($1,$2,$3,'ps-7a')", [c, p, level2]);
    await db.query(`insert into assessment_v2_attempts(access_token_hash,grade,seed,rules_version,rules,ladder_versions,resume_until,parent_id,child_id)
      values($1,4,7,'probe','{}','[]',now()+interval '1 day',$2,$3)`, ['f'.repeat(64), p, c]);
    const deletion = await open(), apply = await open();
    let pendingApply, pendingDelete, applied = false;
    await test('applying the migration while a child deletion is in flight neither deadlocks nor aborts the deletion', async () => {
      try {
        await deletion.query('begin');
        await deletion.query('delete from child_bank_state where child_id=$1', [c]);
        await apply.query('begin');
        pendingApply = outcome(apply.query(migrations.at(-1)));
        // The migration either finishes (holding its locks until commit) or waits for the deletion's child_bank_state lock.
        const first = await Promise.race([pendingApply, new Promise(resolve => setTimeout(() => resolve('waiting'), 500))]);
        pendingDelete = outcome(deletion.query('delete from assessment_v2_attempts where child_id=$1', [c]));
        if (first === 'waiting') {
          const [a, d] = await Promise.all([pendingApply, pendingDelete]);
          throw Error(`the migration waited for child_bank_state: ${a.error?.code ?? 'ok'} / deletion ${d.error?.code ?? 'ok'}`);
        }
        assert.ifError(first.error);
        await blocked(deletion, apply);
        await apply.query('commit');
        applied = true;
        const d = await pendingDelete;
        assert.ifError(d.error);
        assert.equal(d.value.rowCount, 1);
        await deletion.query('commit');
      } finally {
        await deletion.query('rollback').catch(() => undefined);
        await apply.query('rollback').catch(() => undefined);
        await close(deletion); await close(apply);
      }
    });
    // A candidate that failed check 0 is applied plainly, so the later checks still compare it.
    if (!applied) await db.query(migrations.at(-1));
  }

  await test('no role may call the trigger functions; only the service role calls the start write', async () => {
    const rows = (await db.query(`select r.role, f.fn, has_function_privilege(r.role, f.fn, 'EXECUTE') can
      from unnest(array['public','anon','authenticated','service_role']) r(role)
      cross join unnest(array['public.bank_snapshot_keeps_open_starts()','public.bank_level_keeps_open_starts()',
        'public.assessment_v2_commit_start(uuid,text,text)']) f(fn)`)).rows;
    const callers = rows.filter(r => r.can).map(r => `${r.role} ${r.fn}`);
    assert.deepEqual(callers, ['service_role public.assessment_v2_commit_start(uuid,text,text)']);
  });

  await test('a claim retry waits for a start write and neither deadlocks', async () => {
    const f = await fixture();
    const holder = await open(), start = await open(true), claim = await open(true, '8s');
    let pendingStart, pendingClaim;
    try {
      // The holder keeps the child row, so the start write stops at its per-child lock.
      await holder.query('begin');
      await holder.query('select 1 from children where id=$1 for update', [f.c]);
      await start.query('begin');
      pendingStart = outcome(commitStart(start, f.a));
      await blocked(start, holder);
      // A claim retry of the same attempt takes the parent FOR UPDATE, then the attempt.
      await claim.query('begin');
      pendingClaim = outcome(claimAgain(claim, f.a, f.p));
      await blocked(claim, start);
      await holder.query('rollback');
      const s = await pendingStart;
      assert.ifError(s.error);
      assert.deepEqual(s.value, { status: 'decided', committed: true, outcome: 'written', already: false });
      await start.query('commit');
      const c = await pendingClaim;
      assert.ifError(c.error);
      assert.equal(c.value.status, 'already_claimed_by_self');
      await claim.query('commit');
      const rows = (await db.query('select level_id, start_sheet_id from child_bank_state where child_id=$1', [f.c])).rows;
      assert.deepEqual(rows, [{ level_id: level, start_sheet_id: 'ps-7a' }]);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      if (pendingStart) await pendingStart;
      await start.query('rollback').catch(() => undefined);
      if (pendingClaim) await pendingClaim;
      await claim.query('rollback').catch(() => undefined);
      await close(holder); await close(start); await close(claim);
    }
  });

  await test('a start write waiting for the family holds no bank lock, so a freeze is not delayed', async () => {
    const f = await fixture();
    const holder = await open(), start = await open(true), freeze = await open();
    let pendingStart;
    try {
      // The holder keeps the family, as a claim retry or a child deletion request does.
      await holder.query('begin');
      await holder.query('select 1 from parents where id=$1 for update', [f.p]);
      await start.query('begin');
      pendingStart = outcome(commitStart(start, f.a));
      await blocked(start, holder);
      await freeze.query('begin');
      const got = (await freeze.query("select pg_try_advisory_xact_lock(hashtext('unica.bank_freeze_level')) v")).rows[0].v;
      assert.equal(got, true, 'the waiting start write holds the bank lock');
      await freeze.query('rollback');
      await holder.query('rollback');
      const s = await pendingStart;
      assert.ifError(s.error);
      assert.equal(s.value.outcome, 'written');
      await start.query('commit');
    } finally {
      await holder.query('rollback').catch(() => undefined);
      await freeze.query('rollback').catch(() => undefined);
      if (pendingStart) await pendingStart;
      await start.query('rollback').catch(() => undefined);
      await close(holder); await close(start); await close(freeze);
    }
  });

  await test('a family being deleted decides nothing and writes nothing', async () => {
    const f = await fixture();
    await db.query('update parents set deletion_requested_at=now() where id=$1', [f.p]);
    const start = await open(true);
    try {
      assert.deepEqual(await commitStart(start, f.a), { status: 'not_ready' });
    } finally { await close(start); }
    assert.equal((await db.query('select start_outcome from assessment_v2_attempts where id=$1', [f.a])).rows[0].start_outcome, null);
  });

  await test('a freeze that drops an open start sheet is refused; a legacy start whose sheet is absent blocks nothing', async () => {
    // A legacy open start that points to a sheet the current snapshot lacks.
    const legacy = await fixture();
    await db.query("insert into child_bank_state(child_id,parent_id,level_id,start_sheet_id) values($1,$2,$3,'ps-gone')", [legacy.c, legacy.p, level]);
    const freeze = async (version, sheets) => {
      await db.query('begin');
      try {
        const id = (await db.query('insert into bank_snapshots(level_id,version,content_hash) values($1,$2,$3) returning id', [level, version, hash])).rows[0].id;
        await db.query(`insert into bank_snapshot_items(snapshot_id,kind,key,content)
          select $1::uuid,'topic','probe-topic-7',jsonb_build_object('code','P-7','sheets',$2::jsonb) union all
          select $1::uuid,'sheet',k,'{}' from jsonb_array_elements_text($2::jsonb) k`, [id, JSON.stringify(sheets)]);
      } finally { await db.query('rollback'); }
    };
    await freeze(2, ['ps-7a', 'ps-7b']); // keeps every sheet: the legacy row does not block it
    await assert.rejects(() => freeze(2, ['ps-7b']), e => e.code === 'PT409' && /ps-7a/.test(e.message) && !/ps-gone/.test(e.message));
  });

  await test('a level cannot leave live while an open start depends on it, even one written during the retire', async () => {
    // The level as read, with its version to the microsecond (a JavaScript Date would drop the microseconds).
    const retire = (client, id, status) => client.query(`select public.bank_write_level(jsonb_build_object(
      'level', to_jsonb(l) || jsonb_build_object('status', $2::text), 'expected', l.updated_at)) v from bank_levels l where l.id = $1`, [id, status]);
    // The open start of the freeze check sits on probe-level: neither retired nor draft.
    const admin = await open(true);
    try {
      for (const status of ['retired', 'draft']) {
        await assert.rejects(() => retire(admin, level, status), e => e.code === 'PT409' && /open/.test(e.message));
      }
    } finally { await close(admin); }
    assert.equal((await db.query('select status from bank_levels where id=$1', [level])).rows[0].status, 'live');

    // A start write on probe-level-two holds the bank lock; a retire of that level waits for it, then sees its row.
    const f = await fixture(level2);
    const start = await open(true), writer = await open(true);
    let pendingRetire;
    try {
      await start.query('begin');
      assert.equal((await commitStart(start, f.a)).outcome, 'written');
      await writer.query('begin');
      pendingRetire = outcome(retire(writer, level2, 'retired'));
      await blocked(writer, start);
      await start.query('commit');
      const r = await pendingRetire;
      assert.equal(r.error?.code, 'PT409', `the retire passed: ${r.error?.message ?? 'no error'}`);
      await writer.query('rollback');
    } finally {
      await start.query('rollback').catch(() => undefined);
      if (pendingRetire) await pendingRetire;
      await writer.query('rollback').catch(() => undefined);
      await close(start); await close(writer);
    }
    assert.equal((await db.query('select status from bank_levels where id=$1', [level2])).rows[0].status, 'live');

    // Once the child passes the level, it can be retired.
    await db.query("update child_bank_state set level_test_state='passed' where level_id=$1", [level2]);
    const after = await open(true);
    try {
      await retire(after, level2, 'retired');
    } finally { await close(after); }
    assert.equal((await db.query('select status from bank_levels where id=$1', [level2])).rows[0].status, 'retired');
  });

  if (failed.length > 0) throw Error(`${failed.length} of ${passed + failed.length} checks failed`);
  console.log(`PASSED ${passed} checks`);
})().catch(error => {
  console.error('FAILED', error.code ?? '', error.message);
  process.exitCode = 1;
}).finally(async () => {
  for (const client of clients) await client.end().catch(() => undefined);
  cleanup();
});

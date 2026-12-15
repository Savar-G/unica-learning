// Disposable checkout cluster only. Install the production tables and lease functions
// needed here and by workbook_route_lease.sql, without the rest of the publishing stack.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

async function install(db, migration) {
  const runs = migration("20261031_add_workbook_runs.sql");
  const pages = migration("20261031_workbook_run_resume.sql");
  const frames = migration("20261101_workbook_run_frames.sql");
  const checks = migration("20261101_workbook_runner_checks.sql");
  const renew = migration("20261101_workbook_worker_reliability.sql");
  async function section(source, pattern) {
    const match = source.match(pattern);
    assert.ok(match, "Missing migration section " + pattern);
    await db.query(match[0]);
  }
  await db.query("create table workbook_drafts(id uuid primary key, parent_id uuid, child_id uuid)");
  await section(runs, /create table public\.workbook_runs \([\s\S]*?create index workbook_audit_child_idx [^;]+;/);
  await section(pages, /alter table public\.workbook_runs add column draft_key[\s\S]*?create table public\.workbook_run_pages [\s\S]*?\n\);/);
  await section(frames, /create table public\.workbook_run_frames [\s\S]*?\n\);/);
  await section(migration("20261101_workbook_mac_runner.sql"), /alter table public\.workbook_runs add column runner [^;]+;/);
  for (const [source, names] of [
    [runs, ["retry_workbook_run", "fail_workbook_run", "finish_workbook_run", "workbook_run_held"]],
    [checks, ["claim_workbook_run", "resume_workbook_run"]],
    [pages, ["yield_workbook_run", "save_workbook_run_page"]],
    [frames, ["save_workbook_run_frame"]],
    [renew, ["renew_workbook_run"]],
  ]) {
    for (const name of names) await section(source, new RegExp("create function public\\." + name + "\\([\\s\\S]*?\\$\\$;"));
  }
  await db.query(migration("20261101_workbook_route_lease.sql"));
}

module.exports = async function workbookLease({ db, migration, race: { other, contend } }) {
  await install(db, migration);
  const parent = randomUUID(), child = randomUUID(), draft = randomUUID();
  const run = randomUUID(), old = randomUUID(), next = randomUUID();
  await db.query("insert into parents(id) values ($1)", [parent]);
  await db.query("insert into children(id,parent_id) values ($1,$2)", [child, parent]);
  await db.query("insert into test_accounts(parent_id) values ($1)", [parent]);
  await db.query("insert into workbook_drafts values ($1,$2,$3)", [draft, parent, child]);
  await db.query("insert into workbook_runs(id,parent_id,child_id,number,max_attempts) values ($1,$2,$3,1,3)", [run, parent, child]);

  const call = async (client, lease, fn, ...args) => {
    const params = [run, lease, ...args];
    const placeholders = params.map((_, i) => "$" + (i + 1)).join(",");
    return (await client.query(`select public.${fn}(${placeholders}) as result`, params)).rows[0].result;
  };
  const claim = (client, lease) => call(client, lease, "claim_workbook_run", "server");
  assert.deepEqual(await contend(() => claim(db, old), () => claim(other, randomUUID())), [true, false]);
  const resume = () => call(db, next, "resume_workbook_run", 360, "server");
  assert.equal(await resume(), false, "live owner must be protected");
  await db.query("update workbook_runs set heartbeat_at=now()-interval '7 minutes' where id=$1", [run]);
  const stale = (...args) => call(other, old, ...args);
  const owner = (...args) => call(db, next, ...args);
  assert.deepEqual(await contend(resume, () => stale("renew_workbook_run")), [true, false], "blocked renewal after takeover");
  const state = async () => (await db.query("select to_jsonb(r) as state from workbook_runs r where id=$1", [run])).rows[0].state;
  const before = await state();
  assert.equal(before.lease, next);
  assert.equal(before.resumes, 1);
  const finish = ["finish_workbook_run", draft, {}, "[]"];
  for (const args of [
    ["workbook_run_held"], ["yield_workbook_run"], ["save_workbook_run_frame", { source: "old" }],
    ["save_workbook_run_page", 1, { number: 1, source: "old" }], ["retry_workbook_run", "old"],
    ["fail_workbook_run", "old"], finish,
  ]) {
    assert.equal(await stale(...args), false, args[0]);
    assert.deepEqual(await state(), before, args[0]);
  }

  // A repeated page save acknowledges the request but keeps the first bytes.
  assert.equal(await owner("save_workbook_run_frame", { source: "new" }), true);
  for (const source of ["new", "replayed"]) assert.equal(await owner("save_workbook_run_page", 1, { number: 1, source }), true);
  assert.deepEqual((await db.query("select frame from workbook_run_frames where run_id=$1", [run])).rows, [{ frame: { source: "new" } }]);
  assert.deepEqual((await db.query("select page from workbook_run_pages where run_id=$1", [run])).rows, [{ page: { number: 1, source: "new" } }]);
  assert.equal(await owner(...finish), true);
  assert.equal(await owner(...finish), false, "a lost completion reply cannot repeat the write");
  assert.equal((await state()).status, "done");
  assert.deepEqual((await db.query("select revision from workbook_draft_revisions where draft_id=$1", [draft])).rows, [{ revision: 1 }]);
  assert.deepEqual((await db.query("select action from workbook_audit where run_id=$1 order by id", [run])).rows,
    [{ action: "run-resumed" }, { action: "draft-stored" }]);
};

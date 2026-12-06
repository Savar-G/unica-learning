/* eslint-disable @typescript-eslint/no-require-imports -- standalone, like report_checkout_acceptance.cjs */
// Run with node on a disposable PostgreSQL cluster (LC_ALL=C). No connection URL is used.
// This fixture loads the real attempt table, the Workbook 1 plan migration and the preview migration. All writes occur
// in this process's cluster and are discarded after the checks.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Client } = require("pg");

const dir = mkdtempSync("/tmp/uni374-pg-");
const bin = process.env.PG_BIN ?? "/opt/homebrew/bin";
const data = path.join(dir, "data");
const pg = (cmd, args) => {
  const result = spawnSync(path.join(bin, cmd), args, { encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
};
const migration = (name) => readFileSync(path.join(__dirname, "../migrations", name), "utf8");
const clients = [];
const connect = async () => {
  const db = new Client({ host: dir, port: 5432, database: "postgres", user: "fixture_owner" });
  clients.push(db);
  await db.connect();
  await db.query("set statement_timeout = '5s'");
  return db;
};
const fixture = `
  create role anon;
  create role authenticated;
  create role service_role bypassrls;
  create table parents (id uuid primary key, deletion_requested_at timestamptz);
  create table children (id uuid primary key, parent_id uuid references parents, unique (id, parent_id));
  create function public.assert_family_writable(p uuid) returns void language plpgsql as $$
    begin
      if exists (select 1 from public.parents where id = p and deletion_requested_at is not null) then
        raise exception 'family is being deleted' using errcode = 'P0001';
      end if;
    end $$;
  create function public.fence_family_write() returns trigger language plpgsql as $$ begin return new; end $$;
  create function public.fence_child_delete_write() returns trigger language plpgsql as $$ begin return new; end $$;
`;

let started = false;
async function run() {
  pg("initdb", ["-D", data, "-A", "trust", "--no-locale", "-U", "fixture_owner"]);
  pg("pg_ctl", ["-D", data, "-l", path.join(dir, "pg.log"), "-o", `-F -k ${dir} -c listen_addresses=''`, "-w", "start"]);
  started = true;
  const db = await connect();
  await db.query(fixture);
  const attemptTable = migration("20261204171000_assessment_v2_attempts.sql").match(/create table public\.assessment_v2_attempts \([\s\S]*?\n\);/)?.[0];
  assert(attemptTable);
  await db.query(attemptTable);
  await db.query(migration("20261205234810_report_workbook_1_plan.sql"));
  await db.query(migration("20261206052246_report_workbook_preview.sql"));

  const read = async (sql, args, client = db) => (await client.query(sql, args)).rows[0]?.value;
  const plan = { snapshotHash: "probe", start: { code: "topic1" }, books: [] };
  const family = async () => {
    const parent = randomUUID(), child = randomUUID();
    await db.query("insert into parents values ($1)", [parent]);
    await db.query("insert into children values ($1,$2)", [child, parent]);
    return { parent, child };
  };
  const attemptFor = ({ parent, child }) => read(`
    insert into assessment_v2_attempts(access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at,workbook_1_plan)
    values($1,'completed',4,7,'probe','{}','[]',now()+interval '1 day',clock_timestamp(),$2,$3,$4,now(),$5) returning id as value`,
  [randomUUID().replaceAll("-", "").repeat(2), { status: "placed", start: { levelId: "level1", topicId: "topic1" } }, parent, child, plan]);
  const queue = (f, attempt, key = "input-1", client = db) => read(
    "select queue_report_workbook_preview($1,$2,$3,$4,$5) as value", [attempt, f.parent, f.child, key, plan], client);
  const rows = (attempt) => db.query(
    "select id, input_key, failed_at, superseded_at from report_workbook_previews where attempt_id=$1 order by queued_at", [attempt]).then((r) => r.rows);
  const admissions = (f) => read("select count(*)::int as value from report_workbook_preview_admissions where parent_id=$1", [f.parent]);

  // Indexes for the attempt and child cascades.
  const indexes = (await db.query("select indexdef from pg_indexes where tablename='report_workbook_previews'")).rows.map((r) => r.indexdef);
  assert(indexes.some((d) => /\(attempt_id\)$/.test(d) && !/UNIQUE|WHERE/.test(d)), "plain attempt index");
  assert(indexes.some((d) => /\(child_id\)$/.test(d)), "plain child index");
  console.log("PASS plain attempt and child indexes exist");

  // The parent lock is taken first: a family that is being deleted is refused before the attempt row is touched.
  const deleting = await family();
  const deletingAttempt = await attemptFor(deleting);
  await db.query("update parents set deletion_requested_at = now() where id = $1", [deleting.parent]);
  await assert.rejects(queue(deleting, deletingAttempt), /family is being deleted/);
  console.log("PASS a family being deleted cannot queue a preview");

  // A retry after a failed set waits out the delay, then takes a new row without using a new quota slot.
  const f = await family();
  const a = await attemptFor(f);
  const other = await connect();
  const [first, duplicate] = await Promise.all([queue(f, a), queue(f, a, "input-1", other)]);
  assert(first);
  assert.equal(duplicate, first, "concurrent requests for the same input return the same job");
  assert.equal((await rows(a)).length, 1);
  assert.equal(await admissions(f), 1);
  const lease = (client) => read("select claim_report_workbook_preview($1) as value", [first], client);
  assert.equal((await Promise.all([lease(db), lease(other)])).filter(Boolean).length, 1);
  console.log("PASS concurrent requests admit one preview and grant one render lease");
  await db.query("update report_workbook_previews set failed_at = clock_timestamp() where id = $1", [first]);
  assert.equal(await queue(f, a), null, "a fresh failure is not retried yet");
  await db.query("update report_workbook_previews set failed_at = clock_timestamp() - interval '16 minutes' where id = $1", [first]);
  const retry = await queue(f, a);
  assert(retry && retry !== first, "a retryable failure gets a new row");
  const after = await rows(a);
  assert.equal(after.length, 2);
  assert(after.find((r) => r.id === first).superseded_at, "the failed row is superseded");
  assert.equal(after.find((r) => r.id === retry).superseded_at, null);
  assert.equal(await admissions(f), 1, "a retry for an attempt that had a preview adds no admission");
  // The claim works on the new row and refuses the failed one.
  assert.equal(await read("select claim_report_workbook_preview($1) as value", [first]), null);
  assert(await read("select claim_report_workbook_preview($1) as value", [retry]));
  console.log("PASS a failed set is retried on a new row and the old one is superseded");

  // New input for the same attempt (a new snapshot or engine) uses no slot.
  const changed = await queue(f, a, "input-2");
  assert(changed && changed !== retry);
  assert.equal(await admissions(f), 1);
  console.log("PASS a new input for an attempt does not use another slot");

  // The limit counts first previews per attempt: a fourth attempt is refused, earlier attempts still work.
  const attempts = [a];
  for (let i = 0; i < 2; i++) { const next = await attemptFor(f); attempts.push(next); assert(await queue(f, next)); }
  assert.equal(await admissions(f), 3);
  const fourth = await attemptFor(f);
  assert.equal(await queue(f, fourth), null);
  assert(await queue(f, attempts[1], "input-2"), "an admitted attempt can still take a new input at the limit");
  assert.equal(await admissions(f), 3);
  console.log("PASS the limit counts attempts, not inputs or retries");

  // A deleted attempt keeps its admission, so deleting and retaking cannot reset the limit.
  await db.query("delete from assessment_v2_attempts where id = $1", [a]);
  assert.equal(await admissions(f), 3);
  assert.equal(await queue(f, fourth), null);
  console.log("PASS deleting an attempt keeps its admission");
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await Promise.all(clients.map((db) => db.end()));
  if (started) pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  rmSync(dir, { recursive: true, force: true });
});

// Run against a disposable database with the workbook migrations installed and TCP disabled.
// node supabase/tests/workbook_v2_storage_concurrency.mjs /absolute/pg/socket/directory 55449
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import pg from "pg";

const { Pool } = pg;
const [socket, port] = process.argv.slice(2);
assert(socket && isAbsolute(socket) && /^\d+$/.test(port), "Pass the disposable PostgreSQL socket directory and port");
const pool = new Pool({ host: socket, port: Number(port), database: "postgres", max: 3 });
const isolations = ["read uncommitted", "read committed", "repeatable read", "serializable"];

async function checkOverlap(parentId, isolation, simultaneous = false) {
  const workbookId = randomUUID();
  const prefix = parentId + "/" + workbookId + "/";
  const paths = [prefix + "first.png", prefix + "second.png"];
  const insert = "insert into storage.objects(bucket_id,name) values('workbook-pages',$1)";
  const objects = "select name from storage.objects where bucket_id='workbook-pages' and name=any($1) order by name";
  const state = "select 1 from workbook_ops.v2_allocation_state where workbook_id=$1";
  assert.equal((await pool.query(state, [workbookId])).rowCount, 0);
  const a = await pool.connect();
  const b = await pool.connect();
  try {
    await a.query("begin isolation level " + isolation);
    await b.query("begin isolation level " + isolation);
    await Promise.all([a, b].map(client => client.query("set local lock_timeout='800ms'")));
    if (simultaneous) {
      await Promise.all([a, b].map(client => client.query("select pg_current_snapshot()")));
      const inserts = await Promise.allSettled([a.query(insert, [paths[0]]), b.query(insert, [paths[1]])]);
      for (const insert of inserts) {
        if (insert.status === "rejected") throw insert.reason;
        assert.equal(insert.value.rowCount, 1);
      }
    } else {
      await a.query(insert, [paths[0]]);
      await b.query(insert, [paths[1]]);
    }
    await b.query("commit");
    assert.deepEqual((await pool.query(objects, [paths])).rows, [{ name: paths[1] }]);
    assert.equal((await pool.query("select state from pg_stat_activity where pid=$1", [a.processID])).rows[0].state, "idle in transaction");
    await a.query("commit");
    assert.deepEqual((await pool.query(objects, [paths])).rows, paths.map(name => ({ name })));
    assert.equal((await pool.query(state, [workbookId])).rowCount, 0);
    const start = simultaneous ? "simultaneous starts" : "ordered starts";
    console.log(`PASS ${isolation}, ${start}: second object committed while first transaction stayed open`);
  } finally {
    await Promise.all([a.query("rollback"), b.query("rollback")]);
    a.release();
    b.release();
  }
}

const pairCall = "select public.allocate_v2_workbook_pair($1::jsonb,$2::jsonb) as answer";

function volume(parentId, childId, requestKey, sheetId, historyVersion) {
  const workbookId = randomUUID();
  const inputHash = createHash("sha256").update(workbookId).digest("hex");
  return {
    childId, workbookId, requestKey, inputHash, inputPath: parentId + "/" + workbookId + "/" + inputHash + ".json", allocatedAt: "2026-12-03T10:00:00.000Z",
    allocation: {
      format: 1, snapshotHash: "a".repeat(64), pagesPerDay: 2, historyVersion, inputDigest: inputHash, days: [1],
      qrTokens: [inputHash.slice(0, 24), inputHash.slice(24, 48)], book: { bookId: workbookId, childId, sheets: [{ sheetId, attempt: 1 }] },
    },
  };
}

async function waitsForLock(client) {
  for (let i = 0; i < 50; i++) {
    const { rows } = await pool.query("select wait_event_type from pg_stat_activity where pid=$1", [client.processID]);
    if (rows[0]?.wait_event_type === "Lock") return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error("the second pair call did not wait for the first");
}

// Two pair calls race for the same sheets. The winner reserves both volumes; the loser reserves nothing.
async function checkPairRace(parentId, childId, isolation, sameKeys = false) {
  const { rows: [{ version }] } = await pool.query("select public.workbook_v2_history_version($1,$2) as version", [childId, parentId]);
  const tag = "race-" + randomUUID().slice(0, 8);
  const pairs = ["a", "b"].map(side => {
    const key = sameKeys ? tag : tag + "-" + side;
    return [volume(parentId, childId, key + "-1", tag + "-first", version), volume(parentId, childId, key + "-2", tag + "-second", version)];
  });
  const a = await pool.connect();
  const b = await pool.connect();
  try {
    await a.query("begin isolation level " + isolation);
    await b.query("begin isolation level " + isolation);
    await Promise.all([a, b].map(client => client.query("set local lock_timeout='3s'")));
    const won = (await a.query(pairCall, pairs[0])).rows[0].answer;
    assert.equal(won.status, "allocated");
    assert.equal(won.second.workbookNumber, won.first.workbookNumber + 1);
    const losing = b.query(pairCall, pairs[1]).then(result => result.rows[0].answer, error => ({ error: error.code }));
    await waitsForLock(b);
    await a.query("commit");
    const lost = await losing;
    if (sameKeys) assert.deepEqual(lost, { status: "existing", first: { ...won.first, status: "existing" } });
    else if (isolation === "read committed") assert.deepEqual(lost, { status: "refused", reason: "a sheet attempt was already issued or reserved" });
    else assert(lost.status === "refused" || lost.error === "40001", JSON.stringify(lost));
    await b.query(lost.error ? "rollback" : "commit");
    const { rows } = await pool.query("select request_key, workbook_id from public.workbook_v2_allocations where starts_with(request_key,$1) order by workbook_number", [tag]);
    assert.deepEqual(rows, [won.first, won.second].map(v => ({ request_key: v.requestKey, workbook_id: v.workbookId })));
    console.log(`PASS ${isolation}, ${sameKeys ? "same keys" : "different keys"}: the first pair call reserved both volumes and the second reserved none`);
  } finally {
    await Promise.all([a.query("rollback"), b.query("rollback")]);
    a.release();
    b.release();
  }
}

async function main() {
  try {
    const connection = await pool.query("select inet_server_addr() is null and current_setting('listen_addresses')='' as socket_only");
    assert.equal(connection.rows[0].socket_only, true, "Use a disposable local PostgreSQL server with TCP disabled");
    const parentId = randomUUID();
    const email = parentId + "@example.invalid";
    try {
      await pool.query("insert into auth.users(id,email) values($1,$2)", [parentId, email]);
      await pool.query("insert into public.parents(id,name,email,postal) values($1,'Storage concurrency probe',$2,'V6D 1D1')", [parentId, email]);
      for (const isolation of isolations) await checkOverlap(parentId, isolation);
      for (let pair = 0; pair < 12; pair++) await checkOverlap(parentId, "serializable", true);
      const childId = randomUUID();
      await pool.query("insert into public.test_accounts(parent_id,marked_by) values($1,$1)", [parentId]);
      await pool.query("insert into public.children(id,parent_id,first_name,grade,province) values($1,$2,'Probe',3,'BC')", [childId, parentId]);
      for (const isolation of isolations) await checkPairRace(parentId, childId, isolation);
      await checkPairRace(parentId, childId, "read committed", true);
    } finally {
      await pool.query("delete from storage.objects where bucket_id='workbook-pages' and starts_with(name,$1)", [parentId + "/"]);
      await pool.query("delete from public.test_accounts where parent_id=$1", [parentId]);
      await pool.query("delete from public.parents where id=$1", [parentId]);
      await pool.query("delete from auth.users where id=$1", [parentId]);
    }
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

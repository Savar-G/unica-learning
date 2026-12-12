// Run inside report_checkout_acceptance's disposable cluster, before the billing triggers are installed.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

const now = "2026-12-01T00:00:00.000Z";
const later = "2026-12-02T00:00:00.000Z";
const placed = { status: "placed", start: { levelId: "transition-level", topicId: "topic1" } };

async function loadStores(dir) {
  const { bundleScript } = await import("../../scripts/run-script.mjs");
  async function load(name) {
    const file = join(dir, name + ".mjs");
    await bundleScript("src/lib/assessment-v2-attempt/" + name + ".ts", file);
    return import(pathToFileURL(file).href);
  }
  const { memoryAssessmentV2Store } = await load("memory-store");
  const { memoryClaimV2Store } = await load("claim-store");
  const memory = memoryAssessmentV2Store();
  return { memory, claims: memoryClaimV2Store(memory) };
}

async function install(db, migration) {
  // Selected dependencies only. The checkout fixture already installed the attempt table and the R2 start writer.
  const table = (file, name) => {
    const ddl = migration(file).match(new RegExp("create table (?:if not exists )?public\\." + name + " \\([\\s\\S]*?\\n\\);"))?.[0];
    assert(ddl, "missing table " + name);
    return db.query(ddl);
  };
  await table("20261204171000_assessment_v2_attempts.sql", "assessment_v2_answers");
  await db.query(migration("20261204183500_assessment_v2_atomic_ops.sql"));
  await table("20261205204308_assessment_v2_report_claim.sql", "assessment_v2_pending_claims");
  const column = migration("20261206211500_assessment_v2_report_claim_locks.sql")
    .match(/alter table public\.assessment_v2_attempts add column if not exists created_child_on_claim boolean;/)?.[0];
  assert(column);
  await db.query(column);
  await db.query("alter table children add column subdivision text, add column learning_goal text, add column math_feeling text, add column math_help text");
  await db.query(migration("20261209223504_assessment_v2_goal_only_claim.sql"));
}

module.exports = async function transitions({ db, other, observer, migration, read, waitForBlock, tracked, pid, dir }) {
  const { memory, claims } = await loadStores(dir);
  await install(db, migration);
  const primary = await pid(db), secondary = await pid(other);
  // Force a known serialization order and prove the second session really waited for the first.
  async function contend(first, second) {
    await db.query("begin");
    try {
      const winner = await first();
      const pending = tracked(second());
      await waitForBlock(observer, secondary, primary);
      await db.query("commit");
      return [winner, await pending];
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  }

  async function seed() {
    const parent = randomUUID(), child = randomUUID();
    await db.query("insert into parents(id) values ($1)", [parent]);
    await db.query("insert into children(id,parent_id,math_feeling) values ($1,$2,'okay')", [child, parent]);
    claims.children.set(child, { id: child, parent_id: parent, first_name: "Test", grade: 4, created_at: now, math_feeling: "okay" });
    const id = await memory.insertAttempt({ accessTokenHash: "a".repeat(64), grade: 4, seed: 7, rulesVersion: "test",
      rules: {}, ladderVersions: [], startedAt: now, resumeUntil: now });
    await db.query("insert into assessment_v2_attempts(id,access_token_hash,grade,seed,rules_version,rules,ladder_versions,started_at,resume_until) values ($1,repeat('a',64),4,7,'test','{}','[]',$2,$2)", [id, now]);
    return { id, parent, child };
  }
  const insert = (id, position, key, client = db, at = now) => read(
    "select assessment_v2_insert_answer($1,$2,'transition-level','topic1',$3,'[\"2\"]',true,5000,0,0,$4,$4,$5) as value",
    [id, position, key, at, later], client);
  const remember = async (id, position, questionId, at = now) => {
    const saved = await memory.insertAnswer(id, { position, levelId: "transition-level", topicId: "topic1", questionId,
      boxes: ["2"], right: true, timeMs: 5000, awayCount: 0, awayMs: 0, answeredAt: at }, { now: at, resumeUntil: later });
    return saved.ok ? "stored" : saved.reason;
  };
  async function complete(id) {
    assert.equal(await memory.completeAttempt(id, { result: placed, completedAt: now, flags: {} }, null), true);
    assert.equal((await db.query("update assessment_v2_attempts set status='completed',result=$2,completed_at=$3 where id=$1 and status='in_progress'", [id, placed, now])).rowCount, 1);
  }
  const claim = ({ id, parent, child }, client = db) => read(
    "select assessment_v2_claim_attempt($1,$2,$3,4,$4,null,'ON','CA','ON','catch_up',null,null) as value", [id, parent, now, child], client);
  const save = ({ id, parent, child }) => claims.claimAttempt({ attemptId: id, parentId: parent, now, maxChildren: 4,
    child: { existingChildId: child }, profile: { province: "ON", country: "CA", subdivision: "ON", goals: { goal: "catch_up" } } });

  const f = await seed();
  const answers = await contend(() => insert(f.id, 0, "final"), () => insert(f.id, 0, "other", other));
  assert.deepEqual(answers, [await remember(f.id, 0, "final"), await remember(f.id, 0, "other")]);
  assert.deepEqual(answers, ["stored", "duplicate"]);
  assert.equal(await insert(f.id, 1, "final"), await remember(f.id, 1, "final"));
  assert.equal(await read("select assessment_v2_expire_if_due($1,$2) as value", [f.id, later]), await memory.expireAttempt(f.id, later));
  await complete(f.id);
  assert.equal(await insert(f.id, 1, "late"), await remember(f.id, 1, "late"));
  const rows = await db.query('select position,question_id as "questionId",boxes from assessment_v2_answers where attempt_id=$1', [f.id]);
  assert.deepEqual(rows.rows, memory.answers.get(f.id).map(({ position, questionId, boxes }) => ({ position, questionId, boxes })));
  assert.equal(rows.rowCount, 1);
  const expired = await seed();
  assert.equal(await insert(expired.id, 0, "late", db, later), await remember(expired.id, 0, "late", later));
  assert.equal(await read("select status as value from assessment_v2_attempts where id=$1", [expired.id]), "expired");
  console.log("PASS SQL and memory agree on concurrent answers, duplicate questions, expiry and closed attempts");

  const saved = await contend(() => claim(f), () => claim(f, other));
  assert.deepEqual(saved, [await save(f), await save(f)]);
  assert.deepEqual(saved.map(r => r.status), ["claimed", "already_claimed_by_self"]);
  assert.equal(await read("select math_feeling as value from children where id=$1", [f.child]), claims.children.get(f.child).math_feeling);
  const losing = await seed();
  await complete(losing.id);
  const [, refused] = await contend(() => db.query("delete from children where id=$1", [losing.child]), () => claim(losing, other));
  claims.deleteChild(losing.parent, losing.child);
  assert.equal(refused.status, (await save(losing)).status);
  assert.equal(refused.status, "child_not_found");
  assert.equal(await read("select child_id as value from assessment_v2_attempts where id=$1", [losing.id]), null);
  console.log("PASS concurrent claims are idempotent and deletion wins against a blocked claim");

  for (const by of ["child", "parent"]) {
    const row = by === "child" ? f : await seed();
    if (by === "parent") {
      assert.equal(await insert(row.id, 0, "final"), await remember(row.id, 0, "final"));
      await complete(row.id);
      assert.deepEqual(await claim(row), await save(row));
      await db.query("delete from parents where id=$1", [row.parent]);
      claims.deleteParent(row.parent);
    } else {
      await db.query("delete from children where id=$1", [row.child]);
      claims.deleteChild(row.parent, row.child);
    }
    assert.equal(await memory.readAttempt(row.id), null);
    for (const [table, column] of [["attempts", "id"], ["answers", "attempt_id"]]) {
      assert.equal(await read("select count(*)::int as value from assessment_v2_" + table + " where " + column + "=$1", [row.id]), 0, by + " deletion left " + table);
    }
  }
  console.log("PASS deleting a child or parent cascades through the effective attempt and answer tables");

  await db.query("insert into bank_levels values ('transition-level', 'live')");
  async function freeze(version, hash) {
    const id = randomUUID();
    await db.query("insert into bank_snapshots values ($1,'transition-level',$2,$3)", [id, hash, version]);
    await db.query(`insert into bank_snapshot_items values
      ($1,'topic1','topic','{"code":"topic1","sheets":["sheet1"]}'), ($1,'sheet1','sheet','{}')`, [id]);
  }
  await freeze(1, "hash1");
  const fresh = await seed();
  await complete(fresh.id);
  await claim(fresh);
  await db.query("insert into test_accounts values ($1)", [fresh.parent]);
  const start = (hash, client = db) => read("select assessment_v2_commit_start($1,'sheet1',$2) as value", [fresh.id, hash], client);
  const [, stale] = await contend(async () => {
    await db.query("select pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'))");
    await freeze(2, "changed");
  }, () => start("hash1", other));
  assert.equal(stale.status, "snapshot_changed");
  assert.equal(await read("select start_outcome as value from assessment_v2_attempts where id=$1", [fresh.id]), null);
  const starts = await contend(() => start("changed"), () => start("changed", other));
  assert.deepEqual(starts.map(r => [r.outcome, r.already, r.committed]), [["written", false, true], ["written", true, true]]);
  assert.equal(await read("select count(*)::int as value from child_bank_state where child_id=$1", [fresh.child]), 1);
  console.log("PASS a stale freeze is refused and racing retries commit exactly one initial start");
};

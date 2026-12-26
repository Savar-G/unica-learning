import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export default async function checkRetention({ db, migration }) {
  const parent = randomUUID(), other = randomUUID(), attempt = randomUUID(), assessment = randomUUID();
  const read = async (id = parent) => (await db.query(`
    select pg_temp.family_last_activity($1) as activity, pg_temp.family_retention_due($1) as due
  `, [id])).rows[0];
  const candidates = async () => (await db.query("select parent_id from pg_temp.family_retention_candidates(null)")).rows;
  await db.query("begin");
  try {
    await db.query(`
      set local timezone = 'UTC';
      create temp table parents(id uuid);
      create temp table family_deletions(parent_id uuid);
      create temp table test_accounts(parent_id uuid);
      create function pg_temp.family_retention_cards(uuid) returns jsonb language sql as $$select '[]'::jsonb$$;
      create temp table admin_users(user_id uuid);
      create temp table card_setups(parent_id uuid, card_saved_at timestamptz);
      create temp table family_card_operations(parent_id uuid);
      create temp table assessments(id uuid, parent_id uuid, started_at timestamptz, completed_at timestamptz, last_answer_at timestamptz);
      create temp table answers(assessment_id uuid, created_at timestamptz);
      create temp table assessment_facts(assessment_id uuid, started_at timestamptz);
      create temp table fact_answers(assessment_id uuid, created_at timestamptz);
      create temp table assessment_v2_attempts (like pg_temp.assessments, facts jsonb, resume_until timestamptz);
      create temp table assessment_v2_answers(attempt_id uuid, answered_at timestamptz);
    `);
    await db.query(migration("20261226081441_family_retention_v2_activity.sql").replaceAll("public.", "pg_temp."));
    await db.query(migration("20261101_retention_skip_test_families.sql").replaceAll("public.", "pg_temp."));
    await db.query("insert into pg_temp.parents values ($1), ($2)", [parent, other]);
    assert.deepEqual(await read(), { activity: null, due: null });
    assert.deepEqual(await candidates(), []);
    await db.query(`insert into pg_temp.assessment_v2_attempts(id,parent_id,started_at) values
      ($1,$2,now() - interval '12 months'), (gen_random_uuid(),null,now()), (gen_random_uuid(),$3,now())`,
    [attempt, parent, other]);
    assert.equal((await read()).due, true);
    assert.equal((await read(other)).due, false);
    assert.deepEqual(await candidates(), [{ parent_id: parent }]);
    for (const [table, values] of [["admin_users", "$1"], ["card_setups", "$1,now()"], ["family_card_operations", "$1"]]) {
      await db.query(`insert into pg_temp.${table} values (${values})`, [parent]);
      assert.equal((await read()).due, false, table);
      await db.query(`delete from pg_temp.${table}`);
    }
    await db.query("insert into pg_temp.assessments(id,parent_id,started_at) values ($1,$2,now() - interval '2 years')", [assessment, parent]);
    assert.equal((await read()).due, true);
    const factsStart = new Date(Date.now() - 3600000);
    const resumeUntil = new Date(factsStart.getTime() + 600000);
    const saveFacts = (startedAt, answers) => db.query("update pg_temp.assessment_v2_attempts set facts = $2, resume_until = $3 where id = $1",
      [attempt, { startedAt, session: { answers } }, resumeUntil]);
    await saveFacts(factsStart, []);
    assert.deepEqual(await read(), { activity: factsStart, due: false });
    await saveFacts(factsStart, [{ atMs: 1000 }, { atMs: 3500 }]);
    assert.deepEqual(await read(), { activity: new Date(factsStart.getTime() + 3500), due: false });
    assert.deepEqual(await candidates(), []);
    await saveFacts("2026-02-31T12:00:00.000Z", []);
    assert.deepEqual(await read(), { activity: resumeUntil, due: false });
    await saveFacts(factsStart, [{ atMs: "bad" }]);
    assert.deepEqual(await read(), { activity: resumeUntil, due: false });
    let time = Date.now() - 60000;
    for (const [id, statement] of [
      [attempt, "update pg_temp.assessment_v2_attempts set last_answer_at = $2 where id = $1"],
      [attempt, "update pg_temp.assessment_v2_attempts set completed_at = $2 where id = $1"],
      [attempt, "insert into pg_temp.assessment_v2_answers values ($1,$2)"],
      [assessment, "insert into pg_temp.answers values ($1,$2)"],
      [assessment, "insert into pg_temp.assessment_facts values ($1,$2)"],
      [assessment, "insert into pg_temp.fact_answers values ($1,$2)"],
    ]) {
      const activity = new Date(time++);
      await db.query(statement, [id, activity]);
      assert.deepEqual(await read(), { activity, due: false }, statement);
      assert.deepEqual(await candidates(), [], statement);
    }
  } finally {
    await db.query("rollback");
  }
}

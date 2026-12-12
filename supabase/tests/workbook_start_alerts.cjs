// Runs only in the disposable checkout cluster. Freeze time with a single transaction.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function testStartAlerts({ db, migration }) {
  await db.query(`
    create schema workbook_ops;
    alter table assessment_v2_attempts add column retake_of uuid;
    alter table test_accounts add column marked_at timestamptz;
    alter table workbook_v2_families add column added_at timestamptz;
  `);
  const file = "20261212185933_workbook_start_alerts.sql";
  await db.query(migration(file));
  await db.query("begin");
  try {
    const { rows } = await db.query(`select role,
        has_function_privilege(role, 'public.claim_workbook_start_alerts(boolean)', 'execute') as can_claim,
        has_table_privilege(role, 'workbook_ops.start_alert_state', 'select,insert,update,delete') as can_access
      from unnest(array['anon','authenticated','service_role']) role`);
    for (const row of rows) {
      assert.equal(row.can_claim, row.role === "service_role");
      assert.equal(row.can_access, false);
    }
    // Keep other suites' synthetic families outside the eligibility set.
    await db.query("update parents set deletion_requested_at = now()");
    await db.query("insert into bank_levels(id,status) values ('alert-level','live')");
    const parent = randomUUID(), child = randomUUID(), attempt = randomUUID();
    const command = (sql, ...args) => db.query(sql, args);
    await command("insert into parents(id) values ($1)", parent);
    await command("insert into children(id,parent_id) values ($1,$2)", child, parent);
    await command("insert into test_accounts(parent_id, marked_at) values ($1,now()-interval '1 day')", parent);
    await command(`insert into assessment_v2_attempts(id,access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at)
      values ($1,repeat('a',64),'completed',4,7,'alert','{}','[]',now()+interval '1 day',now()-interval '1 day',
      '{"status":"placed","start":{"levelId":"alert-level","topicId":"topic1"}}',$2,$3,now()-interval '14 minutes 59 seconds')`,
    attempt, parent, child);
    const check = async (state, count, reports = true) => {
      const { rows: [{ result }] } = await command("select public.claim_workbook_start_alerts($1) as result", reports);
      assert.deepEqual(result, { state, count, oldest_minutes: count ? 15 : 0, missed: false });
    };
    await check("unchanged", 0);
    await command("update assessment_v2_attempts set claimed_at=now()-interval '15 minutes' where id=$1", attempt);
    await check("opened", 1);
    await check("unchanged", 1);
    await db.query("update workbook_ops.start_alert_state set notified_at=now()-interval '1 day'");
    await check("opened", 1);
    await check("unchanged", 1);
    await command("insert into child_bank_state values ($1,$2,'alert-level','sheet1','not-due','same')", child, parent);
    await check("recovered", 0);
    await check("unchanged", 0);
    await command("delete from child_bank_state where child_id=$1", child);
    await command("insert into workbooks(parent_id,child_id,generator,number) values ($1,$2,'v1',1)", parent, child);
    await check("unchanged", 0);
    await command("delete from workbooks where child_id=$1", child);
    await command("insert into card_setups(id,parent_id,child_id,card_saved_at) values ($1,$2,$3,now())", randomUUID(), parent, child);
    await check("unchanged", 0);
    await command("delete from card_setups where child_id=$1", child);
    await db.query("update bank_levels set status='draft' where id='alert-level'");
    await check("unchanged", 0);
    await db.query("update bank_levels set status='live' where id='alert-level'");
    await command("insert into child_deletions(child_id) values ($1)", child);
    await check("unchanged", 0);
    await command("delete from child_deletions where child_id=$1", child);
    await command("update parents set deletion_requested_at=now() where id=$1", parent);
    await check("unchanged", 0);
    await command("update parents set deletion_requested_at=null where id=$1", parent);
    await command("update assessment_v2_attempts set report_only=true where id=$1", attempt);
    await check("unchanged", 0);
    await command("update assessment_v2_attempts set report_only=false where id=$1", attempt);
    await command(`insert into assessment_v2_answers(attempt_id,position,level_id,topic_id,question_id,boxes,"right",time_ms)
      select $1,i,'alert-level','topic1',i::text,'[]',i>8,3999 from generate_series(1,15) i`, attempt);
    await check("unchanged", 0);
    await check("opened", 1, false);
    await check("recovered", 0);
    await command("update assessment_v2_attempts set retake_of=$1 where id=$2", randomUUID(), attempt);
    await check("opened", 1);
    await command("update assessment_v2_attempts set retake_of=null where id=$1", attempt);
    await check("recovered", 0);
    await command("update assessment_v2_answers set time_ms=4000 where attempt_id=$1 and position=1", attempt);
    await check("opened", 1);
    await command("update assessment_v2_attempts set start_outcome='clear',committed_start=false,start_decided_at=now() where id=$1", attempt);
    await check("recovered", 0);
    await command("delete from test_accounts where parent_id=$1", parent);
    await command("update assessment_v2_attempts set start_outcome='not-test-family' where id=$1", attempt);
    await check("unchanged", 0);
    await command("insert into workbook_v2_families(parent_id,added_at) values ($1,now())", parent);
    await check("unchanged", 0);
    await command("update workbook_v2_families set added_at=now()-interval '16 minutes' where parent_id=$1", parent);
    await check("opened", 1);
    await command("update assessment_v2_attempts set start_outcome='has-start' where id=$1", attempt);
    await check("recovered", 0);
    await db.query("update workbook_ops.start_alert_state set checked_at=now()-interval '46 minutes'");
    const { rows: [{ result }] } = await db.query("select public.claim_workbook_start_alerts(true) as result");
    assert.equal(result.missed, true);
    await check("unchanged", 0);
  } finally {
    await db.query("rollback");
  }
};

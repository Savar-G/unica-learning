import assert from "node:assert/strict";

export default async function checkLateWords({ db, migration }) {
  const sql = migration("20261222210000_maya_call_late_words.sql").replace(/^(begin|commit);$/gm, "");
  await db.query("begin");
  try {
    await db.query("create table if not exists public.maya_calls (id uuid primary key default gen_random_uuid())");
    await db.query(sql);
    await db.query(sql);
    const { rows } = await db.query("select data_type, is_nullable from information_schema.columns where table_schema='public' and table_name='maya_calls' and column_name='late_words'");
    assert.deepEqual(rows, [{ data_type: "jsonb", is_nullable: "YES" }]);
    const checks = await db.query("select count(*)::integer as n from pg_constraint where conrelid='public.maya_calls'::regclass and pg_get_constraintdef(oid) like '%late_words%'");
    assert.equal(checks.rows[0].n, 1);
  } finally {
    await db.query("rollback");
  }
}

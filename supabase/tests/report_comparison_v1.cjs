const assert = require("node:assert/strict");
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const cutoff = "2026-01-02T00:00:00.000Z";

module.exports = async function checkReportComparison({ db, migration }) {
  await db.query("begin");
  try {
    await check(db, migration("20261226010601_report_comparison_v1.sql"));
  } finally {
    await db.query("rollback");
  }
};

async function check(db, sql) {
  await db.query(`
    alter default privileges grant execute on functions to anon, authenticated;
    create temp table parents(id uuid primary key, email text);
    create temp table assessments(id uuid primary key, child_id uuid, parent_id uuid, status text, completed_at timestamptz, placement jsonb);
    grant select on pg_temp.parents, pg_temp.assessments to service_role;
    insert into pg_temp.parents values ('${id(0)}', 'family@local.test'), ('${id(1)}', 'retake@local.test');
    insert into pg_temp.assessments
      select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
        ('00000000-0000-4000-8000-' || lpad((i % 3)::text, 12, '0'))::uuid,
        '${id(0)}', 'completed', '2026-01-01T00:00:00.123999Z',
        '{"grade":4,"workingLevel":3,"levels":[],"flags":[]}'::jsonb
      from generate_series(1, 6) i;
    update pg_temp.assessments set placement = jsonb_set(placement, '{grade}', '5'),
      completed_at = '2026-01-01T00:00:00.123001Z' where id in ('${id(4)}','${id(5)}');
    update pg_temp.assessments set placement = placement - 'flags' where id = '${id(3)}';
    update pg_temp.assessments set parent_id = '${id(1)}' where id = '${id(4)}';
    update pg_temp.assessments set completed_at = '${cutoff}'::timestamptz + interval '1 microsecond' where id = '${id(6)}';
  `);
  await db.query(sql.replaceAll("public.", "pg_temp."));
  const { rows: [schema] } = await db.query("select nspname from pg_namespace where oid = pg_my_temp_schema()");
  await db.query(`grant usage on schema ${schema.nspname} to anon, authenticated, service_role`);
  const read = async (n, at = cutoff) => (await db.query("select pg_temp.report_comparison_v1($1, $2) as result", [id(n), at])).rows[0].result;
  for (const role of ["anon", "authenticated"]) {
    await db.query(`savepoint auth; set local role ${role}`);
    await assert.rejects(read(1), { code: "42501", message: /permission denied for function/ });
    await db.query("rollback to auth");
  }
  await db.query("set local role service_role");
  const earlier = await read(1);
  assert.equal(earlier?.count, 3);
  assert.deepEqual(earlier.tests[1].flags, []);
  assert.equal(earlier.latestId, id(4));
  assert.deepEqual(earlier.tests.map((row) => row.id), [id(1), id(3), id(4)]);
  assert.deepEqual(earlier.tests.map((row) => [row.email, row.grade, row.status]), [
    ["family@local.test", 4, "completed"], ["family@local.test", 4, "completed"], ["retake@local.test", 5, "completed"],
  ]);
  assert.deepEqual((await read(4)).tests.map((row) => row.id), [id(4), id(5)]);
  assert.equal(await read(6), null);
  for (const invalid of [
    "placement = jsonb_set(placement, '{flags}', 'null')",
    "placement = jsonb_set(placement, '{flags}', '{}')",
    "parent_id = null",
    "placement = null",
    "placement = 'null'",
    "completed_at = '-infinity'",
    "placement = jsonb_set(placement, '{grade}', 'null')",
  ]) {
    await db.query(`savepoint old_row; reset role; update pg_temp.assessments set ${invalid} where id = '${id(2)}'; set local role service_role`);
    assert.equal(await read(1), null, invalid);
    await db.query("rollback to old_row");
  }
  await db.query(`
    reset role;
    truncate pg_temp.assessments;
    insert into pg_temp.assessments
      select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, md5(i::text)::uuid,
        '${id(0)}', 'completed', '${cutoff}'::timestamptz + (i - 10000) * interval '1 millisecond',
        '{"grade":4,"workingLevel":3,"levels":[],"flags":[]}'::jsonb
      from generate_series(1, 10001) i;
    set local role service_role;
  `);
  const full = await read(1);
  assert.equal(full.count, 10000);
  assert.equal(full.tests.length, 10000);
  assert.equal(await read(1, "2026-01-02T00:00:00.001Z"), null);
}

// Reuse the disposable checkout cluster and roles. No hosted connection string is accepted.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async function waitlistCompat({ db, other, migration }) {
  await db.query("create function public.is_admin() returns boolean language sql as $$ select false $$");
  await db.query(migration("20261209010649_assessment_waitlist.sql"));
  const call = "select public.join_assessment_waitlist(p_email => $1, p_grade => 8) as accepted";
  // Keep a second session's old prepared call alive across the replacement.
  const request = email => other.query({ name: "original-caller", text: call, values: [email] }).then(r => r.rows[0].accepted);
  const first = "retry@example.invalid";
  assert.equal(await request(first), true);
  await db.query(migration("20261209021135_assessment_waitlist_retry_at_capacity.sql"));
  await db.query("insert into assessment_waitlist(email,grade) select i || '@example.invalid',8 from generate_series(1,118) i");
  const results = await Promise.all([request("first@example.invalid"),
    db.query(call, ["second@example.invalid"]).then(r => r.rows[0].accepted)]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(await request(first), true);
  assert.equal(await request("new@example.invalid"), false);

  const generated = name => readFileSync(join(__dirname, "../../src/lib/database." + name + ".ts"), "utf8");
  const expected = generated("checks").split("\n").filter(line => line.includes('"table":"assessment_waitlist"'))
    .map(line => JSON.parse(line.trim().replace(/,$/, ""))).map(({ name, definition }) => ({ name, definition }));
  const { rows } = await db.query("select conname as name, pg_get_constraintdef(oid) as definition from pg_constraint where conrelid = 'public.assessment_waitlist'::regclass and contype='c' order by conname");
  assert.equal(expected.length, 3);
  assert.deepEqual(rows, expected);
  const { rows: [signature] } = await db.query("select proargnames, pronargdefaults, oidvectortypes(proargtypes) as args, pg_get_function_result(oid) as result from pg_proc where oid = 'public.join_assessment_waitlist(text,integer,text)'::regprocedure");
  assert.deepEqual(signature, { proargnames: ["p_email", "p_grade", "p_promo_code"], pronargdefaults: 1, args: "text, integer, text", result: "boolean" });
  assert.match(generated("types"), /join_assessment_waitlist:\s*\{\s*Args: \{ p_email: string; p_grade: number; p_promo_code\?: string \}\s*Returns: boolean\s*\}/);
  console.log("PASS waitlist old prepared caller, concurrent admission, generated RPC and check constraints");
};

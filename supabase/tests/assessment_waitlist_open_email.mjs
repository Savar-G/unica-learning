// Runs against the checkout fixture's disposable cluster and two independent connections.
import assert from "node:assert/strict";
import { pendingTestOpenRecipients, testOpenLedger } from "../../scripts/assessment-test-open-store.mjs";

export default async function checkAssessmentOpeningEmail({ db, migration, race }) {
  // The compatibility probe installs the current join RPC and fills the waitlist to its hourly limit.
  await db.query("truncate public.assessment_waitlist");
  await db.query(migration("20261213181100_assessment_waitlist_open_email.sql"));
  const { rows: privileges } = await db.query(`select role,
    has_table_privilege(role, 'public.assessment_waitlist_open_email_claims', 'select,insert,update,delete') as allowed
    from unnest(array['anon','authenticated','service_role']) role`);
  assert(privileges.every(({ allowed }) => !allowed));
  for (const grade of [3, 4, 5, 6, 10, 11, 12]) {
    await db.query("select public.join_assessment_waitlist($1, $2)", [`grade-${grade}@example.invalid`, grade]);
  }
  const seven = { email: "a@example.invalid", grade: 7 };
  const eight = { email: "b@example.invalid", grade: 8 };
  const dual = { email: "c@example.invalid", grade: 8 };
  const removed = { email: "d@example.invalid", grade: 8 };
  const nine = { email: "e@example.invalid", grade: 9 };
  for (const row of [seven, eight, { ...dual, grade: 7 }, dual, removed, nine]) {
    await db.query("select public.join_assessment_waitlist($1, $2)", [row.email.toUpperCase(), row.grade]);
  }
  await db.query("update public.assessment_waitlist set created_at = '2026-12-10' where email = $1 and grade = 7", [dual.email]);
  assert.deepEqual(await pendingTestOpenRecipients(db), [seven, eight, dual, removed, nine]);

  const ledger = testOpenLedger(db);
  const concurrent = testOpenLedger(race.other);
  const claims = await Promise.all([ledger.claim(dual), concurrent.claim(dual)]);
  assert.equal(claims.filter(Boolean).length, 1);
  await ledger.sent(claims.find(Boolean), "test-provider-id");
  assert.equal(await ledger.claim({ ...dual, grade: 7 }), null);

  const unknown = await ledger.claim(eight);
  await ledger.unknown(unknown);
  assert.equal(await concurrent.claim(eight), null);
  const refused = await ledger.claim(seven);
  await ledger.refused(refused);
  assert.deepEqual(await pendingTestOpenRecipients(db), [seven, removed, nine]);
  await db.query("delete from public.assessment_waitlist where email = $1", [removed.email]);
  assert.equal(await ledger.claim(removed), null);
  assert.equal(await ledger.claim({ email: "grade-10@example.invalid", grade: 10 }), null);
  assert.deepEqual(await pendingTestOpenRecipients(db), [seven, nine]);
  await ledger.sent(await ledger.claim(nine), "test-provider-id-9");
  assert.equal(await concurrent.claim(nine), null);
  assert.equal(await ledger.claim({ email: "not-joined@example.invalid", grade: 8 }), null);
  assert.deepEqual(await pendingTestOpenRecipients(db), [seven]);
  assert.deepEqual((await db.query("select provider_email_id from public.assessment_waitlist_open_email_claims order by provider_email_id nulls last")).rows,
    [{ provider_email_id: "test-provider-id" }, { provider_email_id: "test-provider-id-9" }, { provider_email_id: null }]);
}

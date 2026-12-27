/* eslint-disable @typescript-eslint/no-require-imports -- disposable PostgreSQL probe */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");

async function checkReportCheckoutAttribution({ db, migration, read, family, completeAttempt, register }) {
  await db.query("create table public.admin_users (user_id uuid primary key)");
  await db.query(migration("20261206051518_report_conversion_events.sql"));
  await db.query(migration("20261206052454_report_call_bookings.sql"));
  await db.query(migration("20261209051458_report_checkout_attribution.sql"));

  const { REPORT_EVENTS } = await import("../../src/lib/report-events.ts");
  const eventCheck = await read(`
    select pg_get_constraintdef(oid) as value from pg_constraint
    where conrelid = 'public.report_events'::regclass and conname = 'report_events_event_check'
  `);
  assert.deepEqual([...eventCheck.matchAll(/'([^']+)'::text/g)].map((match) => match[1]).sort(), [...REPORT_EVENTS].sort());
  console.log("PASS migrated event CHECK matches the app state list");

  const keyFor = ({ parent, attempt }) => read("select report_event_key_for($1,$2) as value", [parent, attempt]);
  const eventCount = (key, event) => read(
    "select count(*)::int as value from report_events where report_key=$1 and event=$2", [key, event]);
  const view = (f, key, daysBefore = 0) => read(
    "select insert_report_event($1,$2,'report_viewed',clock_timestamp()-$3*interval '1 day') as value",
    [f.parent, key, daysBefore]);
  const checkoutFunctions = [
    "public.record_report_checkout_with_events(uuid,text,text,jsonb,text,timestamptz,text,numeric,text)",
    "public.record_report_checkout_failure(uuid,uuid)",
  ];
  const record = (f, session, eventMetadata = {}, version = "v2", report = f.attempt) => read(
    "select record_report_checkout_with_events($1,$2,$3,$4,$5,now(),'one',79.99,$6) as value",
    [f.card, f.customer, session, {
      source: "report", checkout_version: version, report_key: report, parent_id: f.parent, child_id: f.child,
      ...(version === "v2" && { v2_attempt_id: f.attempt }), ...eventMetadata,
    }, "pm_" + session, "seti_" + session]);
  const accepted = (f, session) => read(
    "select count(*)::int as value from report_checkout_acceptance where child_id=$1 and session_id=$2", [f.child, session]);

  for (const role of ["anon", "authenticated"]) {
    for (const fn of checkoutFunctions) {
      assert.equal(await read("select has_function_privilege($1,$2,'execute') as value", [role, fn]), false);
    }
    assert.equal(await read("select has_table_privilege($1,'public.report_events','insert') as value", [role]), false);
  }
  for (const fn of checkoutFunctions) {
    assert.equal(await read("select has_function_privilege('service_role',$1,'execute') as value", [fn]), true);
  }
  assert.equal(await read("select has_table_privilege('service_role','public.report_events','insert') as value"), false);

  const current = await family();
  const key = await keyFor(current);
  assert.ok(key);
  const publicEvent = (owner, event) => read("select record_report_event($1,$2,$3) as value", [owner, key, event]);
  assert.equal(await publicEvent(randomUUID(), "report_viewed"), false);
  assert.equal(await publicEvent(current.parent, "report_plan_started"), false);
  assert.equal(await publicEvent(current.parent, "report_viewed"), true);
  assert.equal(await publicEvent(current.parent, "report_viewed"), false);
  assert.equal(await publicEvent(current.parent, "report_call_clicked"), true);
  const booking = () => read("select record_report_call_booking($1,$2) as value", [key, "ab".repeat(32)]);
  assert.equal(await booking(), "recorded");
  assert.equal(await booking(), "duplicate");
  assert.equal(await eventCount(key, "report_call_booked"), 1);
  assert.equal(await register(current, "attr-exact").then((result) => result.status), "eligible");
  await db.query("set role service_role");
  try {
    assert.deepEqual(await record(current, "attr-exact", { report_event_key: key }), { status: "saved", plan: "one", recorded: true });
  } finally {
    await db.query("reset role");
  }
  assert.deepEqual(await record(current, "attr-exact", { report_event_key: key }), { status: "saved", plan: "one", recorded: false });
  assert.equal(await accepted(current, "attr-exact"), 1);
  assert.equal(await eventCount(key, "report_plan_started"), 1);
  assert.equal(await eventCount(key, "report_call_clicked"), 1);
  const query = readFileSync(path.join(__dirname, "../queries/report_conversion.sql"), "utf8");
  const conversion = () => db.query(query).then(({ rows }) => rows);
  const placedStarts = async () => Number((await conversion()).find(({ status }) => status === "placed").plans_started);
  assert.deepEqual(await conversion(), [{ status: "placed", reports_viewed: "1", plans_started: "1", conversion_rate: "1.00000000000000000000" }]);

  await db.query("update report_checkout_acceptance set accepted_at='2026-03-15 20:00:00+00' where session_id='attr-exact'");
  await db.query("update report_events set created_at='2026-03-15 20:00:00+00' where report_key=$1 and event='report_plan_started'", [key]);
  await db.query("update report_events set created_at='2026-03-01 20:00:00+00' where report_key=$1 and event='report_viewed'", [key]);
  await db.query("set time zone 'America/Vancouver'");
  try {
    assert.equal(await placedStarts(), 1);
    await db.query("update report_events set created_at=created_at-interval '1 microsecond' where report_key=$1 and event='report_viewed'", [key]);
    assert.equal(await placedStarts(), 0);
  } finally {
    await db.query("reset time zone");
  }

  for (const [session, metadata, age, expected] of [
    ["attr-older", {}, 1, 1],
    ["attr-expired", {}, 15, 0],
    ["attr-wrong-key", { report_event_key: key }, 1, 0],
    ["attr-unavailable-key", { report_event_key: "unavailable" }, 1, 0],
  ]) {
    const f = await family();
    const reportKey = await keyFor(f);
    assert.equal(await view(f, reportKey, age), true);
    await register(f, session);
    assert.equal((await record(f, session, metadata)).status, "saved");
    assert.equal(await eventCount(reportKey, "report_plan_started"), expected);
  }
  assert.equal(await eventCount(key, "report_plan_started"), 1);

  const repeatedView = await family();
  const repeatedKey = await keyFor(repeatedView);
  assert.equal(await view(repeatedView, repeatedKey, 15), true);
  assert.equal(await view(repeatedView, repeatedKey, 1), true);
  await register(repeatedView, "attr-first-view-expired");
  assert.equal((await record(repeatedView, "attr-first-view-expired")).status, "saved");
  assert.equal(await eventCount(repeatedKey, "report_plan_started"), 0);

  const olderReport = await family();
  const olderKey = await keyFor(olderReport);
  assert.equal(await view(olderReport, olderKey, 1), true);
  const clearReport = { ...olderReport, attempt: await completeAttempt(olderReport, "clear") };
  const clearKey = await keyFor(clearReport);
  assert.equal(await view(clearReport, clearKey), true);
  const startsBeforeFallback = await placedStarts();
  const latest = { ...olderReport, attempt: await completeAttempt(olderReport, "placed") };
  await register(latest, "attr-prior-report");
  assert.equal((await record(latest, "attr-prior-report")).status, "saved");
  assert.equal(await eventCount(olderKey, "report_plan_started"), 1);
  assert.equal(await eventCount(clearKey, "report_plan_started"), 0);
  assert.equal(await placedStarts(), startsBeforeFallback + 1);

  await completeAttempt(latest, "clear");
  assert.equal(await read("select voided_at is not null as value from report_checkout_acceptance where session_id='attr-prior-report'"), true);
  assert.equal(await eventCount(olderKey, "report_plan_started"), 1);
  assert.equal(await placedStarts(), startsBeforeFallback);

  const replacement = { ...latest, attempt: await completeAttempt(latest, "placed") };
  await register(replacement, "attr-replacement");
  assert.equal((await record(replacement, "attr-replacement")).status, "saved");
  assert.equal(await eventCount(olderKey, "report_plan_started"), 2);
  assert.equal(await placedStarts(), startsBeforeFallback + 1);

  const stale = await family();
  const staleKey = await keyFor(stale);
  await register(stale, "attr-refused");
  await completeAttempt(stale, "placed");
  assert.equal((await record(stale, "attr-refused", { report_event_key: staleKey })).status, "refused");
  assert.equal((await record(stale, "attr-refused", { report_event_key: staleKey })).alerted, false);
  assert.equal(await read("select setup_intent_id as value from card_setup_alerts where checkout_session_id='attr-refused'"), "seti_attr-refused");
  assert.equal(await eventCount(staleKey, "report_plan_failed"), 1);
  assert.equal(await eventCount(staleKey, "report_plan_started"), 0);
  assert.equal((await record(stale, "attr-unregistered")).status, "rejected");
  assert.equal(await eventCount(staleKey, "report_plan_failed"), 1);

  const staff = await family();
  const staffKey = await keyFor(staff);
  await db.query("insert into admin_users values ($1)", [staff.parent]);
  assert.equal(await keyFor(staff), null);
  assert.equal(await view(staff, staffKey), false);
  assert.equal(await read("select record_report_checkout_failure($1,$2) as value", [staff.parent, staffKey]), false);

  const legacy = await family();
  const legacyKey = await keyFor(legacy);
  const legacyReport = randomUUID();
  await view(legacy, legacyKey);
  await db.query("insert into reports values ($1,$2,$3)", [legacyReport, legacy.parent, legacy.child]);
  await register(legacy, "attr-v1", "v1", legacyReport);
  assert.equal((await record(legacy, "attr-v1", {}, "v1", legacyReport)).status, "saved");
  assert.equal(await accepted(legacy, "attr-v1"), 0);
  assert.equal(await eventCount(legacyKey, "report_plan_started"), 0);

  const mismatch = await family();
  const mismatchKey = await keyFor(mismatch);
  await db.query(`update assessment_v2_attempts set ladder_versions = '[{"snapshotId":"00000000-0000-4000-8000-000000000001","levelId":"level1"}]'
    where id=$1`, [mismatch.attempt]);
  await db.query(`insert into bank_snapshots values ('00000000-0000-4000-8000-000000000002','level1','hash2',2);
    insert into bank_snapshot_items values
      ('00000000-0000-4000-8000-000000000002','topic1','topic','{"code":"topic1","sheets":["sheet2","sheet1"]}'),
      ('00000000-0000-4000-8000-000000000002','sheet1','sheet','{}'),
      ('00000000-0000-4000-8000-000000000002','sheet2','sheet','{}')`);
  await register(mismatch, "attr-mismatch");
  assert.equal((await record(mismatch, "attr-mismatch", { report_event_key: mismatchKey })).status, "saved");
  assert.equal(await read("select start_sheet_id as value from child_bank_state where child_id=$1", [mismatch.child]), "sheet2");
  assert.equal(await eventCount(mismatchKey, "report_start_mismatch"), 1);

  const broken = await family();
  const brokenKey = await keyFor(broken);
  await register(broken, "attr-ledger-error");
  await db.query(`create function public.fail_checkout_analytics() returns trigger language plpgsql as $$
    begin raise exception 'intentional test fixture failure'; end $$;
    create trigger fail_checkout_analytics before insert on report_events for each row execute function public.fail_checkout_analytics()`);
  assert.equal((await record(broken, "attr-ledger-error", { report_event_key: brokenKey })).status, "saved");
  assert.equal(await accepted(broken, "attr-ledger-error"), 1);
  assert.equal(await eventCount(brokenKey, "report_plan_started"), 0);

  const unmatchedStarts = await read(`select count(*)::int as value from (
    select e.id
    from public.report_events e
    join public.report_event_keys k on k.report_key = e.report_key
    join public.assessment_v2_attempts a on a.id = k.attempt_id
    left join public.report_checkout_acceptance r on r.child_id = a.child_id
      and r.accepted_at = e.created_at
    where e.event = 'report_plan_started'
    group by e.id having count(r.id) <> 1
  ) mismatches`);
  assert.equal(unmatchedStarts, 0);
  console.log("PASS checkout attribution preserves R7 acceptance, legacy routes, tracking and booking, with owner scope, exact and fallback keys, retry and ledger failure isolation");
}

module.exports = { checkReportCheckoutAttribution };

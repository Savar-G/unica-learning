/* eslint-disable @typescript-eslint/no-require-imports -- standalone, like workbook_start_once_locks.cjs */
// Run with node on a disposable PostgreSQL cluster. No connection URL is used.
// This fixture loads the real attempt table, R2 start writer with UNI-408's family gates, and R7 SQL. All
// writes occur in this process's cluster and are discarded after the checks.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Client } = require("pg");
const { checkReportCheckoutAttribution } = require("./report_checkout_attribution.cjs");

const dir = mkdtempSync("/tmp/uni367-pg-");
const bin = process.env.PG_BIN ?? "/opt/homebrew/bin";
const data = path.join(dir, "data");
const port = 5432;
const pg = (cmd, args) => {
  const result = spawnSync(path.join(bin, cmd), args, { encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
};
const migration = (name) => readFileSync(path.join(__dirname, "../migrations", name), "utf8");
const clients = [];
const connect = async (database = "postgres") => {
  const db = new Client({ host: dir, port, database, user: "fixture_owner" });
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
  create table children (id uuid primary key, parent_id uuid references parents on delete cascade, province text, country text, unique (id, parent_id));
  create table test_accounts (parent_id uuid primary key);
  create table child_deletions (child_id uuid primary key);
  create table family_deletions (parent_id uuid primary key);
  create table reports (id uuid primary key, parent_id uuid, child_id uuid);
  create table workbooks (id uuid default gen_random_uuid() primary key, parent_id uuid, child_id uuid, generator text, number int);
  create table child_plan_states (child_id uuid primary key, parent_id uuid, kind text, event_at timestamptz, monthly_cents int);
  create table card_setups (id uuid primary key, parent_id uuid, child_id uuid unique, stripe_customer_id text unique,
    report_id uuid, card_saved_at timestamptz, plan text default 'one', price numeric default 79.99,
    updated_at timestamptz, workbook_email_checked_at timestamptz);
  create table plan_starts (card_setup_id uuid, generation int, purpose text, state text default 'open',
    payment_method_id text, start_key text, parent_id uuid, monthly_cents int, started_at timestamptz default now(),
    first_charge_at timestamptz, subscription_id text, finished_at timestamptz, email_state text, team_alert_state text,
    family_terms boolean default false, trial_end timestamptz);
  create table family_delete_holds (parent_id uuid, lease_until timestamptz);
  create table child_card_updates (child_id uuid primary key, parent_id uuid, session_id text, session_created_at timestamptz,
    payment_method_id text, applied_at timestamptz, needs_repair boolean not null default false, updated_at timestamptz not null default now());
  create table bank_levels (id text primary key, status text);
  create table bank_snapshots (id uuid primary key, level_id text, content_hash text, version int);
  create table bank_snapshot_items (snapshot_id uuid, key text, kind text, content jsonb);
  create table child_bank_state (child_id uuid, parent_id uuid, level_id text, start_sheet_id text, level_test_state text, pages_request text);
  create unique index child_bank_state_one_open_start on child_bank_state(child_id)
    where start_sheet_id is not null and level_test_state <> 'passed';
  create function public.record_workbook_start(uuid, uuid, text, text, text, text) returns jsonb language sql as $$ select '{}'::jsonb $$;
  insert into bank_levels values ('level1', 'live');
  insert into bank_snapshots values ('00000000-0000-4000-8000-000000000001', 'level1', 'hash1', 1);
  insert into bank_snapshot_items values
    ('00000000-0000-4000-8000-000000000001', 'topic1', 'topic', '{"code":"topic1","sheets":["sheet1"]}'),
    ('00000000-0000-4000-8000-000000000001', 'sheet1', 'sheet', '{}');
`;

let startAttempted = false;
async function run() {
  pg("initdb", ["-D", data, "-A", "trust", "--no-locale", "-U", "fixture_owner"]);
  startAttempted = true;
  pg("pg_ctl", ["-D", data, "-l", path.join(dir, "pg.log"), "-o", `-F -k ${dir} -p ${port} -c listen_addresses=''`, "-w", "start"]);
  const db = await connect();
  const other = await connect();
  await db.query(fixture);
  const attemptTable = migration("20261204171000_assessment_v2_attempts.sql").match(/create table public\.assessment_v2_attempts \([\s\S]*?\n\);/)?.[0];
  assert(attemptTable);
  await db.query(attemptTable);
  await db.query(migration("20261205230338_workbook_start_once.sql"));
  const familyMigration = migration("20261208183257_workbook_v2_families.sql");
  const familyFunction = familyMigration.match(/create or replace function public\.is_v2_family\(p uuid\)[\s\S]*?\$\$;/)?.[0];
  const gateSwap = familyMigration.match(/do \$migration\$[\s\S]*?\$migration\$;/)?.[0];
  const gateLoop = ") as gates(fn, old_gate, new_gate) loop";
  assert(familyFunction && gateSwap?.includes(gateLoop));
  await db.query("create table public.workbook_v2_families (parent_id uuid primary key references public.parents(id))");
  await db.query(familyFunction);
  // Only the R2 writer is present in this fixture. Apply its exact production substitutions.
  await db.query(gateSwap.replace(gateLoop, `${gateLoop}
    continue when g.fn <> 'public.assessment_v2_commit_start(uuid, text, text)';`));
  const read = async (sql, args, client = db) => (await client.query(sql, args)).rows[0]?.value;
  // Preserve a concurrent failure for its await after the blocker releases.
  const tracked = (pending) => {
    void pending.catch(() => undefined);
    return pending;
  };
  const pid = (client) => read("select pg_backend_pid() as value", [], client);
  const waitForBlock = async (observer, waiting, blocker) => {
    const deadline = Date.now() + 2000;
    do {
      if (await read("select $2 = any(pg_blocking_pids($1)) as value", [waiting, blocker], observer)) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    } while (Date.now() < deadline);
    assert.fail("the expected PostgreSQL blocker was not observed");
  };
  const completeAttempt = ({ parent, child }, status, client = db, reportOnly = false) => read(`
    insert into assessment_v2_attempts(access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at,report_only)
    values($1,'completed',4,7,'probe','{}','[]',now()+interval '1 day',clock_timestamp(),$2,$3,$4,now(),$5) returning id as value`,
  [randomUUID().replaceAll("-", "").repeat(2), { status, start: status === "clear" ? null : { levelId: "level1", topicId: "topic1" } }, parent, child, reportOnly], client);
  const family = async ({ test = true } = {}) => {
    const parent = randomUUID(), child = randomUUID(), card = randomUUID(), customer = `cus_${card}`;
    await db.query("insert into parents values ($1)", [parent]);
    await db.query("insert into children values ($1,$2,'ON','CA')", [child, parent]);
    if (test) await db.query("insert into test_accounts values ($1)", [parent]);
    await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values ($1,$2,$3,$4)", [card, parent, child, customer]);
    const attempt = await completeAttempt({ parent, child }, "placed");
    return { parent, child, card, customer, attempt };
  };
  const status = (f) => read("select report_checkout_status($1,$2) as value", [f.parent, f.attempt]);
  const register = (f, session, version = "v2", report = f.attempt) =>
    read("select register_report_checkout($1,$2,$3,$4,$5) as value", [f.card, f.customer, session, version, report]);
  const record = (f, session, payment, client = db, version = "v2", report = f.attempt, savedHoursAgo = 0) => read(
    "select record_report_checkout($1,$2,$3,$4,$5,now() - $6 * interval '1 hour','one',79.99) as value",
    [f.card, f.customer, session, { source: "report", checkout_version: version, report_key: report, parent_id: f.parent, child_id: f.child,
      ...(version === "v2" ? { v2_attempt_id: f.attempt } : {}) }, payment, savedHoursAgo], client);
  const billing = (f) => read("select report_checkout_billing($1) as value", [f.card]);
  const book = (f, generator = "v2") => db.query("insert into workbooks (parent_id,child_id,generator,number) values ($1,$2,$3,1)",
    [f.parent, f.child, generator]);

  const observer = await connect();
  const primaryPid = await pid(db);
  const otherPid = await pid(other);
  // Force a known serialization order and prove the second session really waited for the first.
  async function contend(first, second) {
    await db.query("begin");
    try {
      const winner = await first();
      const pending = tracked(second());
      await waitForBlock(observer, otherPid, primaryPid);
      await db.query("commit");
      return [winner, await pending];
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  }

  await require("./attempt_transitions.cjs")({ db, other, migration, read, contend, dir });

  const offerMigration = migration("20261207180000_card_offer_recheck.sql");
  for (const expression of [
    /create table public\.card_setup_alerts \([\s\S]*?\n\);/,
    /alter table public\.card_setups add column [^;]+;/,
    /create function public\.record_report_card_v1\([\s\S]*?\nend \$\$;/,
  ]) {
    const sql = offerMigration.match(expression)?.[0];
    assert(sql, `missing UNI-360 fixture: ${expression}`);
    await db.query(sql);
  }
  const emailTable = migration("20261101_add_workbook_emails.sql").match(/create table public\.workbook_emails \([\s\S]*?\n\);/)?.[0];
  const familyFence = migration("20261011_add_family_deletion.sql").match(/create function public\.assert_family_writable\([\s\S]*?\nend \$\$;/)?.[0];
  assert(emailTable);
  assert(familyFence);
  await db.query(emailTable);
  await db.query(familyFence);
  // Load the real admission, its lock-taking helper and the tables it writes.
  const controls = migration("20261105234500_plan_controls.sql");
  const pricing = migration("20261109032547_family_plan_pricing.sql");
  const legacy = migration("20261109040516_family_plan_legacy_shape.sql");
  for (const [source, expression] of [
    [controls, /create table public\.child_plan_controls \([\s\S]*?\n\);/],
    [controls, /create table public\.plan_control_operations \([\s\S]*?\n\);/],
    [controls, /create function public\.plan_control_owner\([\s\S]*?\nend \$\$;/],
    [pricing, /create table public\.family_plan_windows \([\s\S]*?\n\);/],
    [pricing, /create table public\.child_plan_prices \([\s\S]*?\n\);/],
    [legacy, /create or replace function public\.family_plan_start_answer\([\s\S]*?\n\$\$;/],
  ]) {
    const sql = source.match(expression)?.[0];
    assert(sql, `missing admission fixture: ${expression}`);
    await db.query(sql);
  }
  await db.query(migration("20261109041204_family_plan_history_admission.sql"));
  const historical = await family();
  await db.query("update card_setups set card_saved_at = now() where id = $1", [historical.card]);
  await db.query(migration("20261207192154_report_checkout_acceptance.sql"));
  assert.deepEqual(await billing(historical), { status: "legacy" });
  // The deployed UNI-360 RPC can record a registered v1 session on a row shared with v2.
  // Its overlapping old-app v2 write is fenced, while a later R7 refusal remains durable.
  const shared = await family();
  const sharedReport = randomUUID();
  await db.query("insert into reports values ($1,$2,$3)", [sharedReport, shared.parent, shared.child]);
  await register(shared, "shared-v2");
  const byOldApp = (session, offered = true) => read(
    "select record_report_card_v1($1,$2,now(),'one',79.99,$3,'seti_test',$4,null,null,null,false,null,null) as value",
    [shared.card, shared.customer, session, offered],
  );
  await assert.rejects(byOldApp("shared-v2"), /report_checkout_record_required/);
  assert.deepEqual(await register(shared, "shared-v1", "v1", sharedReport), { status: "eligible" });
  assert.deepEqual(await register(shared, "shared-v1", "v1", sharedReport), { status: "eligible" });
  await assert.rejects(register(shared, "shared-v2", "v1", sharedReport), /checkout session mismatch/);
  assert.equal((await byOldApp("shared-v1")).recorded, true);
  assert.deepEqual(await billing(shared), { status: "legacy", explicit: true });
  assert.equal((await record(shared, "shared-v2", "pm_loser")).status, "refused");
  assert.equal((await record(shared, "shared-v2", "pm_loser")).alerted, false);
  assert.deepEqual(await billing(shared), { status: "legacy", explicit: true, excludedMethods: ["pm_loser"] });
  await assert.rejects(db.query("insert into plan_starts values ($1,1,'initial','open','pm_loser','refused-v2')", [shared.card]),
    /report_checkout_payment_method_changed/);
  assert.equal(await read("select count(*)::int as value from card_setup_alerts where checkout_session_id = 'shared-v2'"), 1);
  console.log("PASS UNI-360 and R7 handle registered v1 and v2 sessions without a legacy bypass");

  const legacyUpdate = (session, payment, delay) => read(
    "select record_card_update($1,$2,$3,now()+$4*interval '1 minute',$5) as value",
    [shared.parent, shared.card, session, delay, payment]);
  assert.equal((await legacyUpdate("cs_signed_first", "pm_current", 1)).recorded, true);
  await assert.rejects(
    db.query("insert into plan_starts values ($1,1,'initial','open','pm_stale','legacy-one')", [shared.card]),
    /report_checkout_payment_method_changed/,
  );
  await db.query("insert into plan_starts values ($1,1,'initial','open','pm_current','legacy-one')", [shared.card]);
  await assert.rejects(legacyUpdate("cs_signed_next", "pm_new", 2), /report_checkout_plan_start_pending/);
  await db.query("update plan_starts set state = 'started' where card_setup_id = $1", [shared.card]);
  assert.equal((await legacyUpdate("cs_signed_next", "pm_new", 2)).recorded, true);
  console.log("PASS legacy dispatch keeps its admitted method and accepts the deferred update after settlement");

  // Stripe metadata is the only evidence for an unregistered old checkout.
  // A known v2 session must block billing in SQL even if the card has no version.
  await db.query("insert into report_checkout_sessions (session_id, card_setup_id, version, report_key) values ('historical-v2',$1,'v2',$2)",
    [historical.card, historical.attempt]);
  assert.deepEqual(await billing(historical), { status: "refused" });
  await assert.rejects(db.query("insert into plan_starts values ($1,1,'initial','open','pm_old','old-start')", [historical.card]),
    /report_checkout_acceptance_required/);
  console.log("PASS historical saved card without a version cannot start once SQL has v2 session evidence");

  const real = await family({ test: false });
  assert.deepEqual(await status(real), { status: "redirect", reportId: real.attempt });
  assert.deepEqual(await register(real, "prelaunch"), { status: "redirect", reportId: real.attempt });
  await db.query("begin");
  await db.query("insert into workbook_v2_families values ($1)", [real.parent]);
  const enrolledStart = await read("select assessment_v2_commit_start($1,'sheet1','hash1') as value", [real.attempt]);
  assert.equal(enrolledStart.outcome, "written");
  assert.deepEqual(await status(real), { status: "redirect", reportId: real.attempt });
  await db.query("rollback");
  console.log("PASS UNI-408 admits a v2 family to the start writer while R7 checkout stays limited to test families");

  const markedLater = await family({ test: false });
  const decided = await read("select assessment_v2_commit_start($1,'sheet1','hash1') as value", [markedLater.attempt]);
  assert.equal(decided.outcome, "not-test-family");
  await db.query("insert into test_accounts values ($1)", [markedLater.parent]);
  const redirect = { status: "redirect", reportId: markedLater.attempt };
  assert.deepEqual(await status(markedLater), redirect);
  assert.deepEqual(await register(markedLater, "marked-later"), redirect);
  // Even a stale registered session cannot reopen the immutable start decision.
  await db.query("insert into report_checkout_sessions (session_id, card_setup_id, version, report_key) values ('marked-later',$1,'v2',$2)",
    [markedLater.card, markedLater.attempt]);
  const isDue = () => read("select exists(select from due_report_checkouts(2) where id=$1) as value", [markedLater.card]);
  assert.equal(await isDue(), true);
  assert.deepEqual(await record(markedLater, "marked-later", "pm_late"), {
    status: "refused", reportId: markedLater.attempt, alerted: true, saved_before: false,
  });
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [markedLater.card]), null);
  assert.equal(await isDue(), false);
  console.log("PASS a refusal preserves the saved start decision and removes the session from the recovery sweep");

  const retired = await family();
  assert.deepEqual(await register(retired, "retired-level"), { status: "eligible" });
  await db.query("update bank_levels set status = 'retired' where id = 'level1'");
  const ended = { status: "refused", reportId: retired.attempt, alerted: true, saved_before: false };
  assert.deepEqual(await record(retired, "retired-level", "pm_retired"), ended);
  assert.equal(await read("select reason as value from card_setup_alerts where checkout_session_id='retired-level'"), "offer_ended");
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [retired.card]), null);
  assert.equal(await read("select exists(select from report_checkout_acceptance where child_id=$1) as value", [retired.child]), false);
  await db.query("update bank_levels set status = 'live' where id = 'level1'");
  assert.deepEqual(await record(retired, "retired-level", "pm_retired"), { ...ended, alerted: false });
  console.log("PASS a missing live start refuses the registered checkout and records the ended offer once");

  const noWrite = await family();
  assert.deepEqual(await register(noWrite, "start-not-written"), { status: "eligible" });
  // A closed start row is not an active start, but R2 will never overwrite that history.
  await db.query("insert into child_bank_state values ($1,$2,'level1','sheet1','passed','same')", [noWrite.child, noWrite.parent]);
  const noWriteRefusal = { status: "refused", reportId: noWrite.attempt, alerted: true, saved_before: false };
  assert.deepEqual(await record(noWrite, "start-not-written", "pm_no_write"), noWriteRefusal);
  assert.equal(await read("select start_outcome as value from assessment_v2_attempts where id=$1", [noWrite.attempt]), "has-start");
  assert.equal(await read("select refused_payment_method_id as value from report_checkout_sessions where session_id='start-not-written'"), "pm_no_write");
  assert.equal(await read("select reason as value from card_setup_alerts where checkout_session_id='start-not-written'"), "offer_ended");
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [noWrite.card]), null);
  assert.equal(await read("select exists(select from report_checkout_acceptance where child_id=$1) as value", [noWrite.child]), false);
  assert.deepEqual(await record(noWrite, "start-not-written", "pm_no_write"), { ...noWriteRefusal, alerted: false });
  console.log("PASS a start write that declines to commit records one durable refusal without saving the card");

  const retake = await family();
  const committedRetakeStart = await read("select assessment_v2_commit_start($1,'sheet1','hash1') as value", [retake.attempt]);
  assert.equal(committedRetakeStart.outcome, "written");
  const reportOnly = { ...retake, attempt: await completeAttempt(retake, "placed") };
  await db.query("update assessment_v2_attempts set report_only = true where id=$1", [reportOnly.attempt]);
  const reportOnlyResult = { status: "redirect", reportId: reportOnly.attempt };
  assert.deepEqual(await status(retake), reportOnlyResult);
  assert.deepEqual(await status(reportOnly), reportOnlyResult);
  assert.deepEqual(await register(reportOnly, "report-only-retake"), reportOnlyResult);
  // A session an older deployment registered cannot bypass the report-only decision.
  await db.query("insert into report_checkout_sessions (session_id, card_setup_id, version, report_key) values ('report-only-retake',$1,'v2',$2)",
    [retake.card, reportOnly.attempt]);
  assert.deepEqual(await record(reportOnly, "report-only-retake", "pm_retake"),
    { status: "refused", reportId: reportOnly.attempt, alerted: true, saved_before: false });
  assert.equal(await read("select exists(select from report_checkout_acceptance where child_id=$1) as value", [retake.child]), false);
  console.log("PASS a report-only retake stays report-only with an existing start and no workbook");

  const reportOnlyPending = await family();
  await register(reportOnlyPending, "pending-report-only");
  assert.equal((await record(reportOnlyPending, "pending-report-only", "pm_report_only")).status, "saved");
  const latestReportOnly = await completeAttempt(reportOnlyPending, "placed", db, true);
  assert.deepEqual(await status({ ...reportOnlyPending, attempt: latestReportOnly }), { status: "redirect", reportId: latestReportOnly });
  assert.deepEqual(await billing(reportOnlyPending), { status: "refused" });
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [reportOnlyPending.card]), null);
  assert.equal(await read("select voided_at is not null as value from report_checkout_acceptance where child_id=$1", [reportOnlyPending.child]), true);
  await assert.rejects(book(reportOnlyPending), /report_checkout_ineligible/);

  const staleAcceptance = await family();
  await register(staleAcceptance, "stale-report-only");
  assert.equal((await record(staleAcceptance, "stale-report-only", "pm_stale")).status, "saved");
  const latestPlaced = await completeAttempt(staleAcceptance, "placed");
  await db.query("begin");
  // Simulate a historical pending acceptance that the recheck never saw.
  await db.query("alter table assessment_v2_attempts disable trigger recheck_report_checkout_after_attempt");
  await db.query("update assessment_v2_attempts set report_only = true where id=$1", [latestPlaced]);
  assert.equal(await read("select voided_at as value from report_checkout_acceptance where child_id=$1", [staleAcceptance.child]), null);
  await assert.rejects(book(staleAcceptance), /report_checkout_ineligible/);
  await db.query("rollback");
  await db.query("update assessment_v2_attempts set report_only = true where id=$1", [latestPlaced]);
  assert.equal(await read("select voided_at is not null as value from report_checkout_acceptance where child_id=$1", [staleAcceptance.child]), true);
  console.log("PASS a newest report-only placement voids pending consent and independently blocks Workbook 1");

  const moved = await family();
  await register(moved, "moved-session");
  await db.query("update children set country = 'US', province = 'other' where id = $1", [moved.child]);
  assert.equal((await record(moved, "moved-session", "pm_refused")).alerted, true);
  await db.query("update children set country = 'CA', province = 'ON' where id = $1", [moved.child]);
  assert.deepEqual(await record(moved, "moved-session", "pm_refused"), {
    status: "refused", reportId: moved.attempt, alerted: false, saved_before: false,
  });
  await register(moved, "replacement-session");
  assert.equal((await record(moved, "replacement-session", "pm_new")).status, "saved");
  assert.equal(await read("select card_saved_session as value from card_setups where id=$1", [moved.card]), "replacement-session");
  console.log("PASS a refused card stays refused after the offer returns, and a new session can win");

  const f = await family();
  assert.deepEqual(await status(f), { status: "eligible" });
  // An identical checkout returns twice, then the caller loses the response and retries.
  const duplicate = await family();
  await register(duplicate, "duplicate-session");
  const deliver = client => record(duplicate, "duplicate-session", "pm_same", client);
  const saved = { status: "saved", plan: "one", recorded: true };
  const replay = { ...saved, recorded: false };
  assert.deepEqual(await contend(() => deliver(db), () => deliver(other)), [saved, replay]);
  assert.deepEqual(await deliver(other), replay);
  assert.equal(await read("select count(*)::int as value from report_checkout_acceptance where child_id=$1", [duplicate.child]), 1);
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id=$1", [duplicate.child]), "pm_same");
  console.log("PASS simultaneous checkout deliveries and a lost reply record one acceptance");

  await register(f, "tab-one");
  await register(f, "tab-two");
  await db.query("begin");
  assert.deepEqual(await record(f, "tab-one", "pm_first"), { status: "saved", plan: "one", recorded: true });
  const second = tracked(record(f, "tab-two", "pm_second", other));
  await db.query("commit");
  assert.deepEqual(await second, { status: "refused", reportId: f.attempt, alerted: true, saved_before: true });
  assert.deepEqual(await record(f, "tab-one", "pm_first"), { status: "saved", plan: "one", recorded: false });
  assert.equal(await read("select committed_start as value from assessment_v2_attempts where id=$1", [f.attempt]), true);
  assert.equal(await read("select count(*)::int as value from report_checkout_acceptance where child_id=$1", [f.child]), 1);
  assert.deepEqual(await billing(f), { status: "refused" });
  await book(f);
  const final = await billing(f);
  assert.equal(final.status, "final");
  assert.equal(final.paymentMethod, "pm_first");
  await completeAttempt(f, "clear");
  assert.deepEqual(await billing(f), final);
  await assert.rejects(db.query("insert into plan_starts values ($1,1,'initial','open','pm_second','wrong')", [f.card]), /report_checkout_payment_method_changed/);
  // A card saved by an earlier signed-in update cannot override the accepted method.
  // Acceptance left the accepted card on the child's row. Put an older update's card there instead.
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id=$1", [f.child]), "pm_first");
  await db.query("update child_card_updates set payment_method_id='pm_old', session_created_at = now() - interval '1 day' where child_id=$1", [f.child]);
  assert.deepEqual(await billing(f), final);
  await assert.rejects(db.query("insert into plan_starts values ($1,1,'initial','open','pm_old',$2)", [f.card, `report-plan-${final.id}-1`]),
    /report_checkout_payment_method_changed/);
  await db.query("insert into plan_starts values ($1,1,'initial','open','pm_first',$2)", [f.card, `report-plan-${final.id}-1`]);
  // A conflicting update cannot replace the admitted method until the generation settles.
  const updateAfterAcceptance = (client = db) => read("select record_card_update($1,$2,'cs_after_start',now()+interval '1 minute','pm_later') as value",
    [f.parent, f.card], client);
  await assert.rejects(updateAfterAcceptance(), /report_checkout_plan_start_pending/);
  assert.deepEqual(await billing(f), final);
  await db.query("update plan_starts set state = 'started' where card_setup_id = $1", [f.card]);
  assert.equal((await updateAfterAcceptance()).recorded, true);
  assert.deepEqual(await billing(f), { ...final, paymentMethod: "pm_later" });
  await assert.rejects(db.query("insert into plan_starts values ($1,2,'restart','open','pm_first','restart-two')", [f.card]),
    /report_checkout_payment_method_changed/);

  // Admission and card updates serialize on the same parent. Test both orders through the real insert trigger and RPC.
  const admitRestart = (generation, paymentMethod, client) => read(
    "select admit_family_plan_start($1,$2,$3,$4,'restart',7999,'') as value",
    [f.card, generation, `restart-${generation}`, paymentMethod], client);
  await db.query("update plan_starts set parent_id = $2, monthly_cents = 7999 where card_setup_id = $1 and generation = 1", [f.card, f.parent]);
  await db.query("begin");
  const admitted = await admitRestart(2, "pm_later", db);
  assert.equal(admitted.admitted, true);
  assert.equal(admitted.card, "pm_later");
  const updateDuringStart = tracked(assert.rejects(read(
    "select record_card_update($1,$2,'cs_during_restart',now()+interval '2 minutes','pm_latest') as value", [f.parent, f.card], other),
  /report_checkout_plan_start_pending/));
  await waitForBlock(observer, otherPid, primaryPid);
  await db.query("commit");
  await updateDuringStart;
  assert.equal((await billing(f)).paymentMethod, "pm_later");
  await db.query("update plan_starts set state = 'refused' where card_setup_id = $1 and generation = 2", [f.card]);

  await db.query("begin");
  const retry = await read("select record_card_update($1,$2,'cs_during_restart',now()+interval '2 minutes','pm_latest') as value", [f.parent, f.card]);
  assert.equal(retry.recorded, true);
  await other.query("begin");
  const startAfterUpdate = tracked(assert.rejects(admitRestart(3, "pm_later", other), /report_checkout_payment_method_changed/));
  await waitForBlock(observer, otherPid, primaryPid);
  await db.query("commit");
  await startAfterUpdate;
  await other.query("rollback");
  console.log("PASS the production admission RPC fences conflicting card updates and refuses a method that lost the race");
  console.log("PASS two tabs, duplicate completion, atomic R2 start, final acceptance and winning billing method");

  // The comparison (#554) follows the card row, so acceptance makes the accepted card the row's newest card.
  const g = await family();
  await db.query("insert into child_card_updates(child_id,parent_id,session_id,session_created_at,payment_method_id,applied_at) values ($1,$2,'cs_old',now()-interval '1 day','pm_old',now())",
    [g.child, g.parent]);
  await register(g, "tab-g");
  assert.deepEqual(await record(g, "tab-g", "pm_winner"), { status: "saved", plan: "one", recorded: true });
  const row = (await db.query("select session_id, payment_method_id, needs_repair, applied_at from child_card_updates where child_id=$1", [g.child])).rows[0];
  assert.deepEqual(row, { session_id: "tab-g", payment_method_id: "pm_winner", needs_repair: true, applied_at: null });
  await book(g);
  assert.equal((await billing(g)).paymentMethod, "pm_winner");
  const update = (session, created, card) => read("select record_card_update($1,$2,$3,$4,$5) as value", [g.parent, g.card, session, created, card]);
  // An update that began before the acceptance cannot replace it, even when it returns afterwards.
  const earlier = await update("cs_started_before", new Date(Date.now() - 3600_000).toISOString(), "pm_before");
  assert.deepEqual({ recorded: earlier.recorded, card: earlier.payment_method, repair: earlier.needs_repair }, { recorded: false, card: "pm_winner", repair: false });
  // A later signed-in update replaces it, in the row and in billing.
  const later = await update("cs_after", new Date(Date.now() + 3600_000).toISOString(), "pm_after");
  assert.deepEqual({ recorded: later.recorded, card: later.payment_method }, { recorded: true, card: "pm_after" });
  assert.equal((await billing(g)).paymentMethod, "pm_after");
  // With no row at acceptance, an update that began earlier is refused the same way.
  const h = await family();
  await register(h, "tab-h");
  await record(h, "tab-h", "pm_h");
  // Acceptance gives the child a row holding the accepted card, so the start, the webhook and the sweep can repair Stripe's default.
  assert.deepEqual((await db.query("select session_id, payment_method_id, needs_repair, applied_at from child_card_updates where child_id=$1", [h.child])).rows,
    [{ session_id: "tab-h", payment_method_id: "pm_h", needs_repair: true, applied_at: null }]);
  const none = await read("select record_card_update($1,$2,'cs_h_old',$3,'pm_x') as value", [h.parent, h.card, new Date(Date.now() - 3600_000).toISOString()]);
  assert.deepEqual({ recorded: none.recorded, card: none.payment_method }, { recorded: false, card: "pm_h" });
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id=$1", [h.child]), "pm_h");
  console.log("PASS the accepted card is the row's newest card, and only a later signed-in update replaces it");

  // An update that started before a report acceptance, and returns while that acceptance is in flight, waits for it and is refused.
  const race = await family();
  await db.query("insert into child_card_updates(child_id,parent_id,session_id,session_created_at,payment_method_id,applied_at) values ($1,$2,'cs_race_old',now()-interval '1 day','pm_race_old',now())",
    [race.child, race.parent]);
  await register(race, "tab-race");
  await db.query("begin");
  // The acceptance stores its decision time on the card row. The ordinary newest-wins check would also refuse the older
  // update, but only the acceptance cutoff returns needs_repair false.
  assert.deepEqual(await record(race, "tab-race", "pm_race", db, "v2", race.attempt, 2), { status: "saved", plan: "one", recorded: true });
  const early = tracked(read("select record_card_update($1,$2,'cs_race_early',$3,'pm_race_early') as value",
    [race.parent, race.card, new Date(Date.now() - 3600_000).toISOString()], other));
  await waitForBlock(observer, otherPid, primaryPid);
  await db.query("commit");
  const refused = await early;
  assert.deepEqual({ recorded: refused.recorded, card: refused.payment_method, repair: refused.needs_repair },
    { recorded: false, card: "pm_race", repair: false });
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id=$1", [race.child]), "pm_race");
  console.log("PASS a card update that started earlier cannot overwrite an acceptance that was in flight");

  // An acceptance blocked on the attempt uses the decision time, after the lock wait, for the Stripe cutoff.
  const delayed = await family();
  await register(delayed, "tab-delayed");
  await db.query("begin");
  await db.query("select 1 from assessment_v2_attempts where id = $1 for update", [delayed.attempt]);
  await other.query("begin");
  const oldSecond = await read("select date_trunc('second', transaction_timestamp()) as value", [], other);
  const completes = tracked(record(delayed, "tab-delayed", "pm_delayed", other, "v2", delayed.attempt, 2));
  await waitForBlock(observer, otherPid, primaryPid);
  await db.query("select pg_sleep(1.05)");
  await db.query("commit");
  assert.deepEqual(await completes, { status: "saved", plan: "one", recorded: true });
  await other.query("commit");
  const acceptedSecond = await read("select date_trunc('second', accepted_at) as value from report_checkout_acceptance where child_id = $1", [delayed.child]);
  assert(acceptedSecond > oldSecond, "acceptance time follows the lock wait");
  const duringWait = await read("select record_card_update($1,$2,'cs_during_wait',$3,'pm_during_wait') as value", [delayed.parent, delayed.card, oldSecond]);
  assert.deepEqual({ recorded: duringWait.recorded, card: duringWait.payment_method }, { recorded: false, card: "pm_delayed" });
  console.log("PASS an acceptance after a lock wait uses its decision second");

  // Issuance and acceptance use the same clock. Stripe's legacy whole-second value cannot distinguish before/after.
  const sameSec = await family();
  assert.match(String(await read("select card_update_issued_at($1,$2) as value", [sameSec.parent, sameSec.card])), /GMT|UTC/);
  assert.equal(await read("select card_update_issued_at($1,$2) as value", [randomUUID(), sameSec.card]), null);
  await register(sameSec, "tab-second");
  await record(sameSec, "tab-second", "pm_second");
  await db.query(`update report_checkout_acceptance set accepted_at = date_trunc('second', accepted_at) + interval '0.5 seconds'
    where child_id = $1`, [sameSec.child]);
  await db.query(`update child_card_updates u set session_created_at = a.accepted_at
    from report_checkout_acceptance a where a.child_id = u.child_id and u.child_id = $1`, [sameSec.child]);
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id = $1", [sameSec.child]), "pm_second");
  const closeReturn = (session, offset, method) => read(`select record_card_update($1,$2,$4,
    (select date_trunc('second', accepted_at) + $5 * interval '1 microsecond'
      from report_checkout_acceptance where child_id = $3),$6) as value`,
    [sameSec.parent, sameSec.card, sameSec.child, session, offset, method]);
  assert.equal((await closeReturn("cs_rounded", 0, "pm_rounded")).recorded, false);
  assert.equal((await closeReturn("cs_just_before", 499999, "pm_before")).recorded, false);
  assert.equal((await closeReturn("cs_just_after", 500001, "pm_after")).recorded, true);
  await book(sameSec);
  assert.equal((await billing(sameSec)).paymentMethod, "pm_after");
  console.log("PASS an update issued before acceptance loses within the same second, and an update issued after it wins");

  // A family deletion holds the parent and then waits for the checkout lock. A card update takes the parent first, so it
  // never holds the checkout lock while it waits for the parent.
  const lockOrder = await family();
  await db.query("begin");
  await db.query("select 1 from parents where id = $1 for update", [lockOrder.parent]);
  const blocked = tracked(read("select record_card_update($1,$2,'cs_lock_order',now(),'pm_lock_order') as value", [lockOrder.parent, lockOrder.card], other));
  await waitForBlock(observer, otherPid, primaryPid);
  assert.equal(await read("select count(*)::int as value from pg_locks where locktype = 'advisory' and pid = $1", [otherPid], observer), 0,
    "the update holds no checkout lock while it waits for the parent");
  await db.query("select pg_advisory_xact_lock(hashtextextended('report-checkout:' || $1::text, 0))", [lockOrder.child]);
  await db.query("commit");
  assert.equal((await blocked).recorded, true);
  const orphan = randomUUID();
  await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values ($1,$2,$3,$4)", [orphan, lockOrder.parent, randomUUID(), `cus_${orphan}`]);
  assert.deepEqual(await read("select record_card_update($1,$2,'cs_orphan',now(),'pm_orphan') as value", [lockOrder.parent, orphan]), { state: "no_match" });
  console.log("PASS a card update takes the parent and child locks before the checkout lock");

  // The winning session's browser return after a newer report was placed keeps the card and opens the newer report.
  const newer = await completeAttempt(h, "placed");
  assert.deepEqual(await record(h, "tab-h", "pm_h"), { status: "rejected", reportId: newer });
  assert.equal(await read("select count(*)::int as value from report_checkout_acceptance where child_id=$1 and voided_at is null", [h.child]), 1);
  assert.notEqual(await read("select card_saved_at as value from card_setups where id=$1", [h.card]), null);
  console.log("PASS a stale winning-session return redirects without recording it again");

  // Unmarking a test family voids a pending acceptance; a finalized one stays.
  const pending = await family();
  await register(pending, "tab-pending");
  await record(pending, "tab-pending", "pm_pending");
  await db.query("delete from test_accounts where parent_id=$1", [pending.parent]);
  assert.equal(await read("select count(*)::int as value from report_checkout_acceptance where child_id=$1 and voided_at is null", [pending.child]), 0);
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [pending.card]), null);
  // The voided acceptance's card leaves the card row, so the sweep and a later start cannot bring it back.
  assert.equal(await read("select count(*)::int as value from child_card_updates where child_id=$1", [pending.child]), 0);
  // A signed-in update made after the acceptance replaced the row, and stays through a void.
  const keeps = await family();
  await register(keeps, "tab-keeps");
  await record(keeps, "tab-keeps", "pm_keeps");
  await read("select record_card_update($1,$2,'cs_keeps_later',now() + interval '1 hour','pm_keeps_later') as value", [keeps.parent, keeps.card]);
  await db.query("delete from test_accounts where parent_id=$1", [keeps.parent]);
  assert.equal(await read("select count(*)::int as value from report_checkout_acceptance where child_id=$1 and voided_at is null", [keeps.child]), 0);
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id=$1", [keeps.child]), "pm_keeps_later");
  await db.query("delete from test_accounts where parent_id=$1", [g.parent]);
  assert.equal((await billing(g)).status, "final");
  console.log("PASS unmarking a test family voids a pending acceptance and leaves a finalized one");

  const stale = await family();
  await register(stale, "stale");
  await other.query("begin");
  const latest = await completeAttempt(stale, "clear", other);
  const staleCompletion = tracked(record(stale, "stale", "pm_stale"));
  await other.query("commit");
  assert.deepEqual(await staleCompletion, { status: "refused", reportId: latest, alerted: true, saved_before: false });
  assert.deepEqual(await status(stale), { status: "redirect", reportId: latest });
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [stale.card]), null);
  await assert.rejects(book(stale), /report_checkout_ineligible/);
  console.log("PASS Clear retake before acceptance redirects and prevents book creation");

  const voided = await family();
  await register(voided, "voided");
  await record(voided, "voided", "pm_voided");
  await completeAttempt(voided, "placed");
  assert.equal(await read("select voided_at as value from report_checkout_acceptance where child_id=$1", [voided.child]), null);
  await completeAttempt(voided, "clear");
  assert.deepEqual(await billing(voided), { status: "refused" });
  await assert.rejects(book(voided), /report_checkout_ineligible/);
  console.log("PASS later placement retains acceptance, later Clear voids it before Workbook 1");

  const v1AfterVoid = randomUUID();
  await db.query("insert into reports values ($1,$2,$3)", [v1AfterVoid, voided.parent, voided.child]);
  await register(voided, "v1-after-void", "v1", v1AfterVoid);
  assert.equal((await record(voided, "v1-after-void", "pm_v1", db, "v1", v1AfterVoid)).recorded, true);
  assert.deepEqual(await billing(voided), { status: "legacy", explicit: true, excludedMethods: ["pm_voided"] });
  await assert.rejects(db.query("insert into plan_starts values ($1,1,'initial','open','pm_voided','legacy-after-void')", [voided.card]),
    /report_checkout_payment_method_changed/);
  await db.query("insert into plan_starts values ($1,1,'initial','open','pm_v1','legacy-after-void')", [voided.card]);
  console.log("PASS a later legacy billing start excludes the voided method");

  const deleting = await family();
  await register(deleting, "deleting-pending");
  await record(deleting, "deleting-pending", "pm_deleting");
  await db.query(`create function reject_card_write_after_family_fence() returns trigger language plpgsql as $$
    begin
      if exists (select 1 from public.parents where id = new.parent_id and deletion_requested_at is not null) then
        raise exception 'family_unavailable';
      end if;
      return new;
    end $$;
    create trigger reject_card_write_after_family_fence before update on card_setups
      for each row execute function reject_card_write_after_family_fence()`);
  await db.query("update parents set deletion_requested_at = now() where id = $1", [deleting.parent]);
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [deleting.card]), null);
  assert.equal(await read("select count(*)::int as value from report_checkout_acceptance where child_id=$1 and voided_at is not null", [deleting.child]), 1);
  assert.deepEqual(await record(deleting, "deleting-pending", "pm_deleting"), { status: "unavailable" });
  await db.query("update parents set deletion_requested_at = now() where id = $1", [g.parent]);
  assert.equal((await billing(g)).status, "final");
  console.log("PASS a family deletion request voids pending checkout before the write fence and keeps finalized evidence");

  const emailRace = await family();
  await register(emailRace, "email-race");
  await record(emailRace, "email-race", "pm_email_race");
  await db.query("begin");
  await db.query("select id from parents where id = $1 for update", [emailRace.parent]);
  await other.query("set role service_role");
  const claim = tracked(assert.rejects(other.query(
    "select * from claim_workbook_email($1,'welcome',0,'{}','{}',$2)", [emailRace.card, randomUUID()]), /family_unavailable/));
  await waitForBlock(observer, otherPid, primaryPid);
  await db.query("update parents set deletion_requested_at = now() where id = $1", [emailRace.parent]);
  await db.query("commit");
  await claim;
  await other.query("reset role");
  assert.equal(await read("select count(*)::int as value from workbook_emails where card_setup_id = $1", [emailRace.card]), 0);
  assert.equal(await read("select card_saved_at as value from card_setups where id = $1", [emailRace.card]), null);
  console.log("PASS a welcome claim takes the family lock before the card, so deletion wins without a deadlock");

  const ineligible = await family();
  await register(ineligible, "ineligible");
  await record(ineligible, "ineligible", "pm_was_saved");
  await book(ineligible, "v1");
  assert.deepEqual(await billing(ineligible), { status: "refused" });
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [ineligible.card]), null);
  console.log("PASS a v1 book voids an unfinalized v2 acceptance");

  for (const first of ["v1", "v2"]) {
    const mixed = await family();
    const report = randomUUID();
    await db.query("insert into reports values ($1,$2,$3)", [report, mixed.parent, mixed.child]);
    await register(mixed, `mixed-${first}-v1`, "v1", report);
    await register(mixed, `mixed-${first}-v2`);
    for (const version of [first, first === "v1" ? "v2" : "v1"]) {
      await record(mixed, `mixed-${first}-${version}`, `pm_mixed_${version}`, db, version, version === "v1" ? report : mixed.attempt);
    }
    assert.equal(await read("select checkout_version as value from card_setups where id=$1", [mixed.card]), first);
    // A recorded v1 save is authoritative: billing needs no Stripe metadata check. An unversioned save still does (above).
    const legacy = { status: "legacy", explicit: true, excludedMethods: ["pm_mixed_v2"] };
    assert.deepEqual(await billing(mixed), first === "v1" ? legacy : { status: "refused" });
    await book(mixed);
    if (first === "v1") {
      assert.deepEqual(await billing(mixed), legacy);
    } else {
      assert.equal((await billing(mixed)).status, "final");
    }
  }
  console.log("PASS mixed v1/v2 sessions keep the winning version in either order");
  await checkReportCheckoutAttribution({ db, migration, read, family, completeAttempt, register });
  await require("./waitlist_compat.cjs")({ db, other, migration });

  const { installFirstBook } = await import("../../scripts/first-book-fixture.mjs");
  const { runDatabaseTests } = await import("../../scripts/database-tests.mjs");
  await db.query("create database first_book");
  const firstBook = await connect("first_book");
  await installFirstBook(firstBook, migration);
  await runDatabaseTests({ checkout: db, firstBook, migration, checkoutRace: { other, contend } });
}

let cleanupPromise;
function cleanup() {
  return cleanupPromise ??= (async () => {
    await Promise.allSettled(clients.map((db) => db.end()));
    if (startAttempted) {
      const status = spawnSync(path.join(bin, "pg_ctl"), ["-D", data, "status"], { timeout: 5000 });
      if (status.status === 0) pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "-t", "10", "stop"]);
      else assert.equal(status.status, 3, `Unable to confirm the cluster stopped in ${dir}`);
    }
    rmSync(dir, { recursive: true, force: true });
  })();
}

const failed = (error) => { console.error(error); process.exitCode = 1; };
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.on(signal, () => { void cleanup().catch(failed).finally(() => process.exit(code)); });
}
run().catch(failed).finally(cleanup).catch(failed);

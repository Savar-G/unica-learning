/* eslint-disable @typescript-eslint/no-require-imports -- standalone, like workbook_start_once_locks.cjs */
// Run with node on a disposable PostgreSQL cluster. No connection URL is used.
// This fixture loads the real attempt table, R2, R7, R8 and R15. All
// writes occur in this process's cluster and are discarded after the checks.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Client } = require("pg");

const dir = mkdtempSync("/tmp/uni367-pg-");
const bin = process.env.PG_BIN ?? "/opt/homebrew/bin";
const data = path.join(dir, "data");
const pg = (cmd, args) => {
  const result = spawnSync(path.join(bin, cmd), args, { encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
};
const migration = (name) => readFileSync(path.join(__dirname, "../migrations", name), "utf8");
const clients = [];
const connect = async () => {
  const db = new Client({ host: dir, port: 5432, database: "postgres", user: "fixture_owner" });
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
  create table children (id uuid primary key, parent_id uuid references parents, province text, country text, unique (id, parent_id));
  create table test_accounts (parent_id uuid primary key);
  create table admin_users (user_id uuid primary key);
  create table child_deletions (child_id uuid primary key);
  create table reports (id uuid primary key, parent_id uuid, child_id uuid);
  create table workbooks (id uuid default gen_random_uuid() primary key, parent_id uuid, child_id uuid, generator text, number int);
  create table child_plan_states (child_id uuid primary key, parent_id uuid, kind text);
  create table card_setups (id uuid primary key, parent_id uuid, child_id uuid unique, stripe_customer_id text unique,
    report_id uuid, card_saved_at timestamptz, plan text default 'one', price numeric default 79.99,
    updated_at timestamptz, workbook_email_checked_at timestamptz);
  create table plan_starts (card_setup_id uuid, generation int, purpose text, state text, payment_method_id text, start_key text);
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

let started = false;
async function run() {
  pg("initdb", ["-D", data, "-A", "trust", "--no-locale", "-U", "fixture_owner"]);
  pg("pg_ctl", ["-D", data, "-l", path.join(dir, "pg.log"), "-o", `-F -k ${dir} -c listen_addresses=''`, "-w", "start"]);
  started = true;
  const db = await connect();
  const other = await connect();
  await db.query(fixture);
  const attemptTable = migration("20261204171000_assessment_v2_attempts.sql").match(/create table public\.assessment_v2_attempts \([\s\S]*?\n\);/)?.[0];
  assert(attemptTable);
  await db.query(attemptTable);
  await db.query(migration("20261205230338_workbook_start_once.sql"));
  const read = async (sql, args, client = db) => (await client.query(sql, args)).rows[0]?.value;
  const completeAttempt = ({ parent, child }, status, client = db) => read(`
    insert into assessment_v2_attempts(access_token_hash,status,grade,seed,rules_version,rules,ladder_versions,
      resume_until,completed_at,result,parent_id,child_id,claimed_at)
    values($1,'completed',4,7,'probe','{}','[]',now()+interval '1 day',clock_timestamp(),$2,$3,$4,now()) returning id as value`,
  [randomUUID().replaceAll("-", "").repeat(2), { status, start: status === "clear" ? null : { levelId: "level1", topicId: "topic1" } }, parent, child], client);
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

  const historical = await family();
  await db.query("update card_setups set card_saved_at = now() where id = $1", [historical.card]);
  await db.query(migration("20261206015500_report_checkout_acceptance.sql"));
  assert.deepEqual(await billing(historical), { status: "legacy" });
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
  console.log("PASS v2 checkout remains limited to test families before launch");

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
  assert.deepEqual(await record(markedLater, "marked-later", "pm_late"), { status: "rejected", reportId: markedLater.attempt });
  assert.equal(await read("select card_saved_at as value from card_setups where id=$1", [markedLater.card]), null);
  console.log("PASS marking a family as test cannot reopen the saved start decision");

  const f = await family();
  assert.deepEqual(await status(f), { status: "eligible" });
  await register(f, "tab-one");
  await register(f, "tab-two");
  await db.query("begin");
  assert.deepEqual(await record(f, "tab-one", "pm_first"), { status: "saved", plan: "one", recorded: true });
  const second = record(f, "tab-two", "pm_second", other);
  await db.query("commit");
  assert.deepEqual(await second, { status: "rejected", reportId: f.attempt });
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
  // A signed-in update that began after the acceptance is the parent's later choice.
  await db.query("update child_card_updates set payment_method_id = 'pm_later', session_created_at = now() + interval '1 minute' where child_id = $1", [f.child]);
  assert.deepEqual(await billing(f), { ...final, paymentMethod: "pm_later" });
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
  // The report's Checkout was saved two hours ago, so an update that began an hour ago passes the row's own newest-wins
  // comparison and only the acceptance check can refuse it.
  assert.deepEqual(await record(race, "tab-race", "pm_race", db, "v2", race.attempt, 2), { status: "saved", plan: "one", recorded: true });
  const early = read("select record_card_update($1,$2,'cs_race_early',$3,'pm_race_early') as value",
    [race.parent, race.card, new Date(Date.now() - 3600_000).toISOString()], other);
  const waited = await Promise.race([early.then(() => "returned"), new Promise((resolve) => setTimeout(() => resolve("waiting"), 300))]);
  assert.equal(waited, "waiting", "the update must wait for the in-flight acceptance");
  await db.query("commit");
  const refused = await early;
  assert.deepEqual({ recorded: refused.recorded, card: refused.payment_method }, { recorded: false, card: "pm_race" });
  assert.equal(await read("select payment_method_id as value from child_card_updates where child_id=$1", [race.child]), "pm_race");
  console.log("PASS a card update that started earlier cannot overwrite an acceptance that was in flight");

  // A Checkout Session is stamped in whole seconds. An update created in the acceptance's own second began at or after it, so it
  // wins the row check too: the acceptance stores its own time truncated and just below that second.
  const sameSec = await family();
  await register(sameSec, "tab-second");
  await record(sameSec, "tab-second", "pm_second");
  const stored = (await db.query(`select session_created_at < date_trunc('second', a.accepted_at) as below,
      session_created_at >= date_trunc('second', a.accepted_at) - interval '1 second' as near
    from child_card_updates u join report_checkout_acceptance a on a.child_id = u.child_id where u.child_id = $1`, [sameSec.child])).rows[0];
  assert.deepEqual(stored, { below: true, near: true });
  // A Checkout saved earlier keeps its own second, truncated.
  const earlierSave = await family();
  await register(earlierSave, "tab-earlier-save");
  await record(earlierSave, "tab-earlier-save", "pm_earlier_save", db, "v2", earlierSave.attempt, 2);
  assert.equal(await read(`select session_created_at = date_trunc('second', session_created_at) and session_created_at < now() - interval '1 hour' as value
    from child_card_updates where child_id = $1`, [earlierSave.child]), true);
  const sameSecond = await read(`select record_card_update($1,$2,'cs_same_second',
    (select date_trunc('second', accepted_at) from report_checkout_acceptance where child_id=$3),'pm_same_second') as value`,
  [sameSec.parent, sameSec.card, sameSec.child]);
  assert.deepEqual({ recorded: sameSecond.recorded, card: sameSecond.payment_method }, { recorded: true, card: "pm_same_second" });
  await book(sameSec);
  assert.equal((await billing(sameSec)).paymentMethod, "pm_same_second");
  console.log("PASS a card update created in the acceptance's own second is recorded");

  // A family deletion holds the parent and then waits for the checkout lock. A card update takes the parent first, so it
  // never holds the checkout lock while it waits for the parent.
  const lockOrder = await family();
  const updaterPid = await read("select pg_backend_pid() as value", [], other);
  await db.query("begin");
  await db.query("select 1 from parents where id = $1 for update", [lockOrder.parent]);
  const blocked = read("select record_card_update($1,$2,'cs_lock_order',now(),'pm_lock_order') as value", [lockOrder.parent, lockOrder.card], other);
  const parked = await Promise.race([blocked.then(() => "returned"), new Promise((resolve) => setTimeout(() => resolve("waiting"), 300))]);
  assert.equal(parked, "waiting", "the update waits for the parent");
  assert.equal(await read("select count(*)::int as value from pg_locks where locktype = 'advisory' and pid = $1", [updaterPid]), 0,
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
  const staleCompletion = record(stale, "stale", "pm_stale");
  await other.query("commit");
  assert.deepEqual(await staleCompletion, { status: "rejected", reportId: latest });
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
      await record(mixed, `mixed-${first}-${version}`, "pm_mixed", db, version, version === "v1" ? report : mixed.attempt);
    }
    assert.equal(await read("select checkout_version as value from card_setups where id=$1", [mixed.card]), first);
    // A recorded v1 save is authoritative: billing needs no Stripe metadata check. An unversioned save still does (above).
    assert.deepEqual(await billing(mixed), first === "v1" ? { status: "legacy", explicit: true } : { status: "refused" });
  }
  console.log("PASS mixed v1/v2 sessions keep the winning version in either order");
  await db.query(migration("20261206051518_report_conversion_events.sql"));
  const keyFor = (f, client = db) => read("select report_event_key_for($1,$2) as value", [f.parent, f.attempt], client);
  const event = (f, key, name, client = db) => read("select record_report_event($1,$2,$3) as value", [f.parent, key, name], client);
  const events = async (key) => (await db.query(
    "select event from report_events where report_key = $1 order by id", [key],
  )).rows.map((row) => row.event);
  const accepted = (f, session, metadata = {}) => read(
    "select record_report_checkout_with_events($1,$2,$3,$4,'pm_event',now(),'one',79.99) as value",
    [f.card, f.customer, session, { source: "report", checkout_version: "v2", report_key: f.attempt,
      v2_attempt_id: f.attempt, parent_id: f.parent, child_id: f.child, ...metadata }],
  );

  const tracked = await family();
  const [key, sameKey] = await Promise.all([keyFor(tracked), keyFor(tracked, other)]);
  assert(key && key !== tracked.attempt);
  assert.equal(key, sameKey);
  assert.equal(await keyFor({ ...tracked, parent: real.parent }), null);
  assert.equal(await event(real, key, "report_viewed"), false);
  assert.equal(await event(tracked, key, "report_plan_started"), false);
  const views = await Promise.all([event(tracked, key, "report_viewed"), event(tracked, key, "report_viewed", other)]);
  assert.deepEqual(views.sort(), [false, true]);
  await event(tracked, key, "report_call_clicked");
  await event(tracked, key, "report_text_missing");
  await register(tracked, "tracked");
  assert.deepEqual(await accepted(tracked, "tracked", { report_event_key: key }), { status: "saved", plan: "one", recorded: true });
  assert.deepEqual(await accepted(tracked, "tracked", { report_event_key: key }), { status: "saved", plan: "one", recorded: false });
  assert.deepEqual(await events(key), ["report_viewed", "report_call_clicked", "report_text_missing", "report_plan_started"]);

  // Set this after a key exists to prove a newly promoted admin is excluded too.
  const staff = await family();
  const staffKey = await keyFor(staff);
  await db.query("insert into admin_users values ($1)", [staff.parent]);
  assert.equal(await keyFor(staff), null);
  assert.equal(await event(staff, staffKey, "report_viewed"), false);
  assert.equal(await read("select has_table_privilege('authenticated','report_events','select') as value"), false);
  assert.equal(await read("select has_function_privilege('anon','record_report_event(uuid,uuid,text)','execute') as value"), false);
  console.log("PASS opaque concurrent keys, owner and staff gates, duplicate views and replayed accepted setup");

  const fallback = await family();
  const recent = await keyFor(fallback);
  await event(fallback, recent, "report_viewed");
  const latestPlaced = { ...fallback, attempt: await completeAttempt(fallback, "placed") };
  const latestKey = await keyFor(latestPlaced);
  await register(latestPlaced, "fallback");
  await accepted(latestPlaced, "fallback");
  assert.deepEqual(await events(recent), ["report_viewed", "report_plan_started"]);
  assert.deepEqual(await events(latestKey), []);

  const wrong = await family();
  const wrongKey = await keyFor(wrong);
  await event(wrong, wrongKey, "report_viewed");
  await register(wrong, "wrong-key");
  await accepted(wrong, "wrong-key", { report_event_key: key });
  assert.deepEqual(await events(wrongKey), ["report_viewed"]);

  const expired = await family();
  const expiredKey = await keyFor(expired);
  await event(expired, expiredKey, "report_viewed");
  await db.query("update report_events set created_at = now() - interval '15 days' where report_key = $1", [expiredKey]);
  await register(expired, "expired");
  await accepted(expired, "expired");
  assert.deepEqual(await events(expiredKey), ["report_viewed"]);

  const rejected = await family();
  const rejectedKey = await keyFor(rejected);
  await register(rejected, "rejected");
  const clear = { ...rejected, attempt: await completeAttempt(rejected, "clear") };
  const clearKey = await keyFor(clear);
  await event(clear, clearKey, "report_viewed");
  assert.deepEqual(await accepted(rejected, "rejected"), { status: "rejected", reportId: clear.attempt });
  assert.deepEqual(await events(rejectedKey), ["report_plan_failed"]);

  const withPlan = await family();
  const withPlanKey = await keyFor(withPlan);
  await book(withPlan, "v1");
  await event(withPlan, withPlanKey, "report_viewed");
  const movedStart = await family();
  const movedKey = await keyFor(movedStart);
  // A report pinned a different first sheet. Checkout commits the live topic's start.
  const oldSnapshot = randomUUID();
  await db.query("insert into bank_snapshot_items values ($1,'topic1','topic',$2)",
    [oldSnapshot, { code: "topic1", sheets: ["old-sheet"] }]);
  await db.query("update assessment_v2_attempts set ladder_versions = $2 where id = $1",
    [movedStart.attempt, JSON.stringify([{ levelId: "level1", snapshotId: oldSnapshot }])]);
  await register(movedStart, "moved-start");
  await accepted(movedStart, "moved-start", { report_event_key: movedKey });
  assert.deepEqual(await events(movedKey), ["report_plan_started", "report_start_mismatch"]);

  const summary = readFileSync(path.join(__dirname, "../queries/report_conversion.sql"), "utf8");
  const { rows } = await db.query(summary);
  assert.deepEqual(rows.map(({status, reports_viewed, plans_started}) => ({status, reports_viewed, plans_started})),
    [{ status: "placed", reports_viewed: "4", plans_started: "2" }]);
  console.log("PASS exact attribution, current-view fallback, 14-day limit, and Clear/already-has-plan cohort exclusions");

  await db.query(migration("20261206052454_report_call_bookings.sql"));
  const booking = (key, hash, client = db) => read(
    "select record_report_call_booking($1,$2) as value", [key, hash], client,
  );
  const bookingHash = "12".repeat(32);
  assert.equal(await booking(randomUUID(), bookingHash), "unmatched");
  assert.equal(await booking(staffKey, bookingHash), "unmatched");
  assert.deepEqual((await Promise.all([
    booking(key, bookingHash),
    booking(key, bookingHash, other),
  ])).sort(), ["duplicate", "recorded"]);
  assert.equal(await booking(recent, bookingHash), "duplicate");
  assert.equal((await events(key)).filter((name) => name === "report_call_booked").length, 1);
  assert.deepEqual(await events(recent), ["report_viewed", "report_plan_started"]);
  assert.equal(await read("select has_table_privilege('authenticated','report_call_bookings','select') as value"), false);
  assert.equal(await read("select has_function_privilege('anon','record_report_call_booking(uuid,text)','execute') as value"), false);
  await db.query("delete from assessment_v2_attempts where id = $1", [tracked.attempt]);
  assert.equal(await read("select count(*)::int as value from report_call_bookings"), 0);
  assert.deepEqual(await events(key), []);
  assert.equal(await booking(key, bookingHash), "unmatched");
  console.log("PASS concurrent booking replays, staff and unknown keys, permissions, and cascade cleanup");
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await Promise.all(clients.map((db) => db.end()));
  if (started) pg("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
  rmSync(dir, { recursive: true, force: true });
});

// Run only on a disposable Unix-socket database with the UNI-143 fixture.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");

const socket = process.env.SCAN_MARKING_SOCKET;
const database = process.env.SCAN_MARKING_DATABASE;
if (!socket?.startsWith("/tmp/pd457-pg-uni143-") || !database?.startsWith("pd457_uni143_")) {
  throw Error("Use a disposable local UNI-143 database");
}
const prior = process.argv.includes("--prior");
const revision = "a".repeat(28);
const model = "anthropic/claude-sonnet-5.5";
const reading = { state: "read", start: "9:05", finish: "9:23", minutes: 18 };
const printed = {
  day: 1, pageOfDay: 1, layout: { version: 2, side: "front" },
  captures: [{ kind: "time-log", fields: [{ name: "start" }, { name: "finish" }] }],
};
const connect = async () => {
  const db = new Client({ host: socket, database, user: process.env.USER });
  await db.connect();
  await db.query("set statement_timeout='3s'");
  return db;
};
async function family(owner) {
  const parent = randomUUID(), child = randomUUID();
  await owner.query("insert into auth.users(id) values($1)", [parent]);
  await owner.query("insert into parents(id) values($1)", [parent]);
  await owner.query("insert into children(id,parent_id) values($1,$2)", [child, parent]);
  return { parent, child };
}
async function photoFixture(owner, { parent, child }, v2 = true) {
  const [book, page, photo, lease] = Array.from({ length: 4 }, randomUUID);
  const itemId = v2 ? "v2:sheet/1/front/1" : "legacy";
  const identity = { workbookId: book, printedRevision: revision, pageId: page, itemId };
  const expected = { identity, number: 1, method: "code", teaching: { version: 2, sheetId: "sheet", attempt: 1 }, mastery: { eligible: false } };
  const observation = { identity, state: "pending", resultVersion: 1 };
  if (v2) {
    await owner.query(`insert into workbooks(id,parent_id,child_id,status,printed_revision,generator,bank_snapshot_id,
      bank_snapshot_hash,engine_version,renderer_version,font_hashes,input_hash,input_path,pages_per_day)
      values($1,$2,$3,'shipped',$4,'v2','s',repeat('a',64),'e','r','{}',
        repeat(replace($1::uuid::text,'-',''),2),$2::uuid::text||'/'||$1::uuid::text||'/input.json',2)`, [book, parent, child, revision]);
  } else {
    await owner.query("insert into workbooks(id,parent_id,child_id,status,printed_revision) values($1,$2,$3,'shipped',$4)", [book, parent, child, revision]);
  }
  await owner.query(`insert into workbook_pages(id,workbook_id,parent_id,page_number,print_contract,image_width,image_height)
    values($1,$2,$3,1,$4,1000,1400)`, [page, book, parent, v2 ? printed : {}]);
  await owner.query(`insert into workbook_questions(parent_id,workbook_id,page_id,question_number,question_key,package)
    values($1,$2,$3,1,$4,$5)`, [parent, book, page, itemId, { id: itemId }]);
  if (v2) {
    await owner.query(`insert into workbook_sheets(workbook_id,parent_id,child_id,sheet_id,attempt,day,
      front_page_number,back_page_number,snapshot_id,starts_day) values($1,$2,$3,'sheet',1,1,1,2,'s',true)`, [book, parent, child]);
    await owner.query(`insert into workbook_item_answers(workbook_id,parent_id,child_id,printed_revision,page_id,page_number,
      item_id,question_number,snapshot_id,sheet_id,row_id,attempt,engine_version,shape,shape_version,params,prompt,
      answer_kind,answer_value,accepted_forms,parts,worked_steps,difficulty,item_hash)
      values($1,$2,$3,$4,$5,1,'sheet/1/front/1',1,'s','sheet','row',1,'e','fact.add',1,'{}','1 + 1','whole-number','2',
        '["2"]','[{"kind":"whole-number","name":"answer","value":"2"}]','[{"text":"2","marks":[]}]',1,repeat('a',64))`,
    [book, parent, child, revision, page]);
    await owner.query(`insert into workbook_time_logs(workbook_id,parent_id,child_id,day,first_sheet_id,page_id)
      values($1,$2,$3,1,'sheet',$4)`, [book, parent, child, page]);
  }
  await owner.query(`insert into scan_photos(id,parent_id,child_id,workbook_id,page_id,printed_revision,state,
    reserved_bytes,width,height,sent_at) values($1,$2,$3,$4,$5,$6,'saved',0,1000,1400,now())`, [photo, parent, child, book, page, revision]);
  await owner.query(`insert into scan_calibrations(photo_id,parent_id,printed_revision,state,lease_token,lease_until,result)
    values($1,$2,$3,'ready',gen_random_uuid(),now(),'{"parts":["straight"],"sheetCheck":1}')`, [photo, parent, revision]);
  return { parent, page, photo, lease, v2, expected, observation };
}

function marking(db, fixture, action, data = {}) {
  return db.query("select public.scan_marking_command($1,$2,$3,$4,$5) result", [
    action, fixture.parent, fixture.photo, fixture.lease, { v2: fixture.v2, ...data },
  ]).then(({ rows }) => rows[0].result);
}
async function claim(worker, fixture) {
  const { expected, observation, lease } = fixture;
  assert.equal((await marking(worker, fixture, "claim", { hash: "synthetic", items: [{ expected, observation }] })).token, lease);
}
function extract(worker, fixture, timeLog = reading) {
  const answer = { ...fixture.observation, state: "scored", result: "right", readAnswerText: "2" };
  return marking(worker, fixture, "extract", { observations: [answer], model, prompt: "synthetic", timeLog });
}
// A retake: the earlier photo leaves the page's one active slot, then a new photo of the same page is sent.
async function retakePhoto(owner, earlier, child) {
  const [photo, lease] = [randomUUID(), randomUUID()];
  const book = earlier.expected.identity.workbookId;
  await owner.query("update scan_photos set state='deleted',terminal_at=now() where id=$1", [earlier.photo]);
  await owner.query(`insert into scan_photos(id,parent_id,child_id,workbook_id,page_id,printed_revision,state,
    reserved_bytes,width,height,sent_at) values($1,$2,$3,$4,$5,$6,'saved',0,1000,1400,now())`,
  [photo, earlier.parent, child, book, earlier.page, revision]);
  await owner.query(`insert into scan_calibrations(photo_id,parent_id,printed_revision,state,lease_token,lease_until,result)
    values($1,$2,$3,'ready',gen_random_uuid(),now(),'{"parts":["straight"],"sheetCheck":1}')`, [photo, earlier.parent, revision]);
  return { ...earlier, photo, lease };
}
async function finish(worker, fixture) {
  assert.equal(await marking(worker, fixture, "apply", { at: new Date().toISOString(), events: [] }), true);
  assert.equal(await marking(worker, fixture, "finish"), true);
}
const job = (owner, f) => owner.query(`select state,extraction,pending_time_log,
  time_log_retry_at > clock_timestamp()+interval '50 seconds' as backed_off
  from scan_marking_jobs where photo_id=$1`, [f.photo]).then(({ rows }) => rows[0]);
const log = (owner, f) => owner.query(`select reading_state,minutes,xmin::text
  from workbook_time_logs where page_id=$1`, [f.page]).then(({ rows }) => rows[0]);
const ledger = (owner, f) => owner.query(`select d.id,d.attempt,s.reserved_micros,s.charged_micros
  from scan_marking_dispatches d join scan_marking_spend s on s.id=d.id where d.photo_id=$1 order by d.attempt`, [f.photo]).then(({ rows }) => rows);
const due = (owner, f, delay = 1) => owner.query(`update scan_marking_jobs
  set time_log_retry_at=clock_timestamp()-make_interval(secs => $2) where photo_id=$1`, [f.photo, delay]);
const fault = (worker, code) => worker.query("select set_config('uni143.test_time_log_fault',$1,false)", [code]);
const answerQueue = (worker) => worker.query("select public.recover_scan_marking_oldest(1) result").then(({ rows }) => rows[0].result);
const sweep = (worker) => prior ? answerQueue(worker) : worker.query("select public.recover_scan_time_logs() result").then(({ rows }) => rows[0].result);

async function cancellation(owner, worker, blocker, createFamily) {
  const f = await photoFixture(owner, await createFamily());
  await claim(worker, f);
  const dispatch = (await marking(worker, f, "admit", { model })).dispatch;
  assert(dispatch, "Set up the synthetic budget and price before this test");
  assert.equal((await worker.query("select public.scan_marking_command('settle',null,null,$1,'{\"cost\":321}') result",
    [dispatch])).rows[0].result, true);
  const charge = await ledger(owner, f);
  assert.deepEqual(charge, [{ id: dispatch, attempt: 1, reserved_micros: "1000", charged_micros: "321" }]);
  await fault(worker, "57014");
  if (prior) {
    await assert.rejects(extract(worker, f), { code: "57014" });
    assert.deepEqual(await job(owner, f), { state: "running", extraction: null, pending_time_log: null, backed_off: null });
    assert.deepEqual(await ledger(owner, f), charge);
    console.log("RED CR1: 57014 rolled back the answer and capture after one settled synthetic dispatch");
    await fault(worker, "");
    return;
  }

  const notices = [];
  worker.on("notice", (notice) => notices.push(notice.message));
  // An ACCESS EXCLUSIVE lock would block any time-log table access in the extraction or answer transaction.
  await blocker.query("begin");
  await blocker.query("lock table workbook_time_logs in access exclusive mode");
  try {
    assert.equal(await extract(worker, f), true);
    assert.deepEqual((await job(owner, f)).pending_time_log, reading);
    await finish(worker, f);
    assert.equal((await job(owner, f)).state, "finished");
    assert.equal(await sweep(worker), 1);
    assert.equal((await job(owner, f)).backed_off, true);
    assert(notices.some((message) => message.includes("55P03")));
  } finally {
    await blocker.query("rollback");
  }
  assert.equal((await log(owner, f)).reading_state, "pending");

  // Send a real v1 photo through the answer selector while the v2 write would cancel.
  const v1 = await photoFixture(owner, await createFamily(), false);
  await owner.query(`update scan_marking_queue_cursor set after_sent_at=p.sent_at,after_id='00000000-0000-0000-0000-000000000000'
    from scan_photos p where p.id=$1`, [v1.photo]);
  await due(owner, f);
  await blocker.query("begin");
  try {
    assert.equal((await blocker.query("select singleton from scan_time_log_queue_cursor for update")).rowCount, 1);
    assert.equal(await sweep(worker), 0);
    assert.equal((await answerQueue(worker))[0]?.photo, v1.photo);
  } finally {
    await blocker.query("rollback");
  }
  assert.equal((await job(owner, f)).backed_off, false);
  assert.equal(await sweep(worker), 1);
  assert(notices.some((message) => message.includes("57014")));
  assert.equal((await job(owner, f)).backed_off, true);
  assert.deepEqual((await job(owner, f)).pending_time_log, reading);
  assert.equal(await sweep(worker), 0, "A new sweep must honor the one-minute backoff");
  await fault(worker, "");
  await due(owner, f);
  assert.equal(await sweep(worker), 1);
  const saved = await log(owner, f);
  assert.deepEqual([saved.reading_state, saved.minutes], ["read", 18]);
  assert.equal((await job(owner, f)).pending_time_log, null);
  assert.equal(await sweep(worker), 0);
  assert.deepEqual(await log(owner, f), saved, "No second time-log write after recovery");
  assert.deepEqual(await ledger(owner, f), charge);
  const { rows: marks } = await owner.query(`select observation->>'result' result,result_version,original_event
    from scan_marking_items where page_id=$1`, [f.page]);
  assert.deepEqual(marks, [{ result: "right", result_version: 2, original_event: null }]);
  console.log("GREEN CR1/CR3: extraction and marks committed through a table lock, v1 selection worked, 57014 backed off, and the finished job saved 18 minutes once");
  console.log("GREEN ledger: one synthetic dispatch, 1000 reserved and 321 charged micros before and after recovery");
}

async function retake(owner, worker, createFamily) {
  const home = await createFamily();
  const recover = (f) => worker.query("select public.recover_scan_time_log($1,$2) saved", [f.parent, f.photo]).then(({ rows }) => rows[0].saved);
  const entries = (f) => owner.query(`select day,reading_state,start_time,end_time,minutes from workbook_time_logs
    where workbook_id=$1 order by day`, [f.expected.identity.workbookId]).then(({ rows }) => rows);
  const addOtherDay = async (f, child) => {
    const book = f.expected.identity.workbookId, page = randomUUID();
    await owner.query(`insert into workbook_pages(id,workbook_id,parent_id,page_number,print_contract,image_width,image_height)
      values($1,$2,$3,3,$4,1000,1400)`, [page, book, f.parent, { ...printed, day: 2 }]);
    await owner.query(`insert into workbook_sheets(workbook_id,parent_id,child_id,sheet_id,attempt,day,
      front_page_number,back_page_number,snapshot_id,starts_day) values($1,$2,$3,'other-sheet',1,2,3,4,'s',true)`, [book, f.parent, child]);
    await owner.query(`insert into workbook_time_logs(workbook_id,parent_id,child_id,day,first_sheet_id,page_id,
      reading_state,start_time,end_time,minutes) values($1,$2,$3,2,'other-sheet',$4,'read','10:00','10:01',1)`, [book, f.parent, child, page]);
  };
  const send = async (f, timeLog) => {
    await claim(worker, f);
    assert.equal(await extract(worker, f, timeLog), true);
    await finish(worker, f);
  };
  const blank = { state: "blank", start: null, finish: null, minutes: null };
  const unclear = { state: "unclear", start: "9:5", finish: "9:23", minutes: null };
  const later = { state: "read", start: "3:15", finish: "4:45", minutes: 90 };
  // An older worker can queue a read outside TIME_LOG_MINUTES. The database stores it as unclear.
  const long = { state: "read", start: "9:00", finish: "10:31", minutes: 91 };
  const longUnclear = { ...long, state: "unclear", minutes: null };
  const rows = (r) => [
    { day: 1, reading_state: r.state, start_time: r.start, end_time: r.finish, minutes: r.minutes },
    { day: 2, reading_state: "read", start_time: "10:00", end_time: "10:01", minutes: 1 },
  ];
  // Each step: the capture of a new photo of the day's first page, whether it is saved, and the day's one row after it.
  const days = [[
    { capture: unclear, saved: true, kept: unclear },
    { capture: reading, saved: true, kept: reading },
  ], [
    { capture: long, saved: true, kept: longUnclear },
    { capture: blank, saved: true, kept: blank },
    { capture: reading, saved: true, kept: reading },
    { capture: blank, saved: false, kept: reading },
    { capture: unclear, saved: false, kept: reading },
    // Before 20261202045436 a read day refused a later read.
    { capture: later, saved: true, kept: later },
    { capture: long, saved: false, kept: later },
  ]];
  // The last day's final photo carries on below.
  let photo;
  for (const [d, steps] of days.entries()) {
    const family = d === days.length - 1 ? home : await createFamily();
    photo = undefined;
    for (const [n, step] of steps.entries()) {
      const name = `day ${d + 1} step ${n + 1}`;
      photo = photo ? await retakePhoto(owner, photo, family.child) : await photoFixture(owner, family);
      if (n === 0) await addOtherDay(photo, family.child);
      await send(photo, step.capture);
      assert.equal(await recover(photo), step.saved, `${name} saved`);
      assert.equal((await job(owner, photo)).pending_time_log, null, `${name} cleared its capture`);
      assert.equal(await recover(photo), false, `${name} rejected a duplicate recovery`);
      assert.deepEqual(await entries(photo), rows(step.kept), `${name} rows`);
    }
  }

  // A photo whose capture waits when the parent replaces it never writes, even a read.
  const waiting = await retakePhoto(owner, photo, home.child);
  await send(waiting, reading);
  const newest = await retakePhoto(owner, waiting, home.child);
  await send(newest, unclear);
  assert.equal(await recover(newest), false);
  assert.equal(await recover(waiting), false);
  assert.equal((await job(owner, waiting)).pending_time_log, null);
  assert.deepEqual(await entries(newest), rows(later));
  const { rows: marks } = await owner.query(`select observation->>'result' result from scan_marking_items where page_id=$1`, [newest.page]);
  assert.deepEqual(marks, [{ result: "right" }]);
  console.log("GREEN retake: one row for the day; read replaced blank, unclear and read; blank, unclear and a 91-minute read never replaced read; a replaced photo and duplicate recovery wrote nothing, and the other day stayed the same");
}

async function fairness(owner, worker, blocker, createFamily, lock) {
  const locked = await createFamily();
  const fixtures = [];
  await fault(worker, "P0001");
  for (let i = 0; i < 5; i++) {
    const f = await photoFixture(owner, i < 4 ? locked : await createFamily());
    fixtures.push(f);
    await claim(worker, f);
    assert.equal(await extract(worker, f), true);
    await finish(worker, f);
    await due(owner, f, 60 - i);
  }
  await fault(worker, "");
  if (!prior) await owner.query("update scan_time_log_queue_cursor set after_retry_at=null,after_photo_id=null");
  const states = () => Promise.all(fixtures.map((f) => log(owner, f).then((row) => row.reading_state)));
  const pending = Array(5).fill("pending");
  await blocker.query("begin");
  try {
    if (lock === "family advisory") {
      await blocker.query("select pg_advisory_xact_lock(hashtextextended('scan:'||$1::text,0))", [locked.parent]);
    } else {
      const held = await blocker.query("select photo_id from scan_marking_jobs where photo_id=any($1) for update",
        [fixtures.slice(0, 4).map((f) => f.photo)]);
      assert.equal(held.rowCount, 4);
    }
    const first = await sweep(worker);
    if (!prior) assert.equal(first, 4);
    assert.deepEqual(await states(), pending, "The first four misses must still count toward the bound");
    const second = await sweep(worker);
    if (prior) {
      assert.deepEqual(await states(), pending, "The prior queue keeps picking the same four blocked captures");
      console.log(`RED CR2: first four ${lock} misses starved the fifth capture in two sweeps`);
      return;
    }
    assert.equal(second, 4, "A partial batch wraps within the same four-attempt bound");
    assert.deepEqual(await states(), [...pending.slice(0, 4), "read"]);
    assert.equal((await job(owner, fixtures[4])).pending_time_log, null);
  } finally {
    await blocker.query("rollback");
  }
  assert.equal(await sweep(worker), 4);
  assert.deepEqual(await states(), Array(5).fill("read"));
  for (const f of fixtures) {
    assert.equal((await log(owner, f)).minutes, 18);
    assert.equal((await job(owner, f)).pending_time_log, null);
  }
  assert.equal(await sweep(worker), 0);
  console.log(`GREEN CR2: fifth saved with first four under ${lock} locks, queue wrapped and recovered all four after release`);
}

async function main() {
  const [owner, worker, blocker] = await Promise.all([connect(), connect(), connect()]);
  assert.equal((await owner.query("select inet_server_addr() is null as socket")).rows[0].socket, true);
  const parents = [];
  async function createFamily() {
    const f = await family(owner);
    parents.push(f.parent);
    return f;
  }
  try {
    assert.equal((await owner.query("select count(*)::int from scan_marking_jobs where pending_time_log is not null")).rows[0].count, 0);
    await owner.query(`update scan_marking_prices set enabled=true,verified_at=now(),maximum_micros=1000,evidence='synthetic'
      where model=$1`, [model]);
    await owner.query(`create function public.uni143_test_cancel() returns trigger language plpgsql as $$
      declare fault text := current_setting('uni143.test_time_log_fault',true);
      begin
        if fault in ('57014','P0001') then raise exception using errcode=fault,message='synthetic time-log fault'; end if;
        return new;
      end $$;
      create trigger uni143_test_cancel before update on public.workbook_time_logs
        for each row execute function public.uni143_test_cancel()`);
    await worker.query("set role service_role");
    await cancellation(owner, worker, blocker, createFamily);
    // The prior extraction saves its capture inline, so the retake recovery applies only to the current schema.
    if (!prior) await retake(owner, worker, createFamily);
    await fairness(owner, worker, blocker, createFamily, "family advisory");
    if (!prior) await fairness(owner, worker, blocker, createFamily, "job row");
  } finally {
    await owner.query("drop trigger if exists uni143_test_cancel on public.workbook_time_logs");
    await owner.query("drop function if exists public.uni143_test_cancel()");
    await owner.query("delete from auth.users where id=any($1)", [parents]);
    await Promise.all([owner.end(), worker.end(), blocker.end()]);
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

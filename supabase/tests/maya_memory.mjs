import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";

export default async function checkMayaMemory({ db: host, migration }) {
  const database = "maya_memory_test";
  const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database });
  const db = connect(), peer = connect();
  await host.query(`create database ${database}`);
  try {
    await Promise.all([db.connect(), peer.connect()]);
    await check(db, peer, migration);
  } finally {
    await Promise.allSettled([db.end(), peer.end()]);
    await host.query(`drop database ${database} with (force)`);
  }
}

async function waitForBlock(db, peer) {
  for (const end = Date.now() + 3000; Date.now() < end; await delay(10)) {
    const result = await db.query("select $1 = any(pg_blocking_pids($2)) as blocked", [db.processID, peer.processID]);
    if (result.rows[0].blocked) return;
  }
  assert.fail("expected simultaneous first reads to serialize");
}

async function check(db, peer, migration) {
  const [p, c, sibling, other, book, page, call, event] = Array.from({ length: 8 }, () => randomUUID());
  const scalar = async (sql, args = []) => (await db.query("select " + sql + " as value", args)).rows[0]?.value;
  const read = (child = c, owner = p) => scalar("read_maya_memory($1,$2,'2026-12-20','v1')", [owner, child]);
  const target = {
    key: ["subtract", [["ones", false, true, false], ["tens", true, false, false]]],
    standard: "3.3", channel: "chat", item: book + "/1/3",
  };
  const relevant = (focus = target) => scalar("read_maya_memory($1,$2,'2026-12-20','v1',$3)", [p, c, focus]);
  const subtraction = {
    operation: { kind: "subtract" }, skill: { standard: "3.3" }, steps: [
      { kind: "subtract-column", place: "ones", lent: false, regrouped: true, top: 2 },
      { kind: "subtract-column", place: "tens", lent: true, regrouped: false, top: 5 },
    ],
  };
  const save = async (revision, action, owner = p) => Number(await scalar("save_maya_memory($1,$2,'2026-12-20','v1',$3,$4,'brief')", [owner, c, revision, action]));
  await db.query("begin");
  try {
    await db.query(`
      create table parents (id uuid primary key, deletion_requested_at timestamptz);
      create table children (id uuid primary key, parent_id uuid, grade smallint default 3,
        learning_updated_at timestamptz, learning_styles text[], unique(id,parent_id));
      create table workbooks (id uuid primary key, parent_id uuid, child_id uuid, status text, printed_revision text, generator text default 'v1');
      create table workbook_item_answers (workbook_id uuid, parent_id uuid, child_id uuid, printed_revision text,
        page_id uuid, page_number int, question_number int, item_id text, sheet_id text, snapshot_id text, attempt int, prompt text,
        unique(page_id,question_number));
      create table child_profiles (child_id uuid, parent_id uuid, profile jsonb);
      create table maya_notice_acceptances (parent_id uuid, notice_version text, accepted_at timestamptz default now(), primary key(parent_id,notice_version));
      create table workbook_pages (id uuid primary key, workbook_id uuid,parent_id uuid,page_number int, unique(workbook_id,page_number));
      create table workbook_questions (page_id uuid,workbook_id uuid,parent_id uuid,question_number int,package jsonb,schema_version int,teaching jsonb,
        unique(page_id,question_number));
      create table maya_calls (id uuid primary key,parent_id uuid,child_id uuid,kind text,status text,live jsonb,
        created_at timestamptz default clock_timestamp(),ended_at timestamptz,child_turns int default 1, mishearing_corrections int default 0,
        flag text,safety_flag boolean default false,outcome_reason text default 'solved',assistance text default 'guided', highest_hint int,
        learning_event_id uuid,workbook_id uuid,workbook_page int default 1,workbook_question int default 1, package_hash text,
        unique(id,parent_id,child_id));
      create index on maya_calls(child_id,created_at desc);
      create table learning_events (id uuid primary key,parent_id uuid,child_id uuid,source text,evidence_kind text,evidence_id text,
        workbook_id uuid,workbook_page int,workbook_question int,result text,hints int,stuck_step text);
      create table scan_mark_changes (item_id uuid, parent_id uuid, child_id uuid, to_version int, previous jsonb, unique(item_id,to_version));
      create table scan_marking_items (id uuid,parent_id uuid,child_id uuid,workbook_id uuid,printed_revision text,
        page_id uuid,expected jsonb,observation jsonb,evidence_at timestamptz,result_version int,event_id uuid);
      create index on scan_marking_items(child_id,id);
    `);
    await db.query(migration("20261220032853_maya_memory.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query("insert into parents(id) values($1),($2)", [p,other]);
    await db.query("insert into children(id,parent_id) values($1,$3),($2,$3)", [c,sibling,p]);
    assert.equal(await scalar("has_function_privilege('authenticated','read_maya_memory(uuid,uuid,text,text,jsonb)','execute')"), false);
    assert.equal(await scalar("has_schema_privilege('service_role','maya_memory','usage')"), false);
    assert.equal(await save(0, "enable"), 0);
    assert.equal((await read()).notice, false);
    await db.query("insert into maya_notice_acceptances values($1,'2026-11-12')", [p]);
    assert.equal((await read()).enabled, false);
    assert.equal(await scalar("read_maya_memory($1,$2,'2026-11-12','v1')", [p,c]), null);
    assert.equal(await scalar("(select count(*)::integer from maya_memory.settings)"), 0);
    await db.query("insert into maya_notice_acceptances values($1,'2026-12-20')", [p]);
    assert.equal(await save(0, "enable", other), 0);
    await db.query("commit");
    await peer.query("set statement_timeout = '6s'; set role service_role");
    const concurrent = async () => (await peer.query("select read_maya_memory($1,$2,'2026-12-20','v1') as memory", [p,c])).rows[0].memory;
    await db.query("begin");
    const first = await read();
    const pending = concurrent();
    await waitForBlock(db, peer);
    await db.query("commit");
    assert.equal((await pending).revision, first.revision);
    assert.equal(first.enabled, true);
    assert.equal(first.preference, "auto");
    const rev = first.revision;
    assert.ok(rev > 0);
    assert.equal((await read()).revision, rev);
    assert.equal(await save(0, "enable"), 0);
    assert.equal((await read(sibling)).enabled, true);
    const lateChild = randomUUID();
    await db.query("insert into children(id,parent_id,grade) values($1,$2,2)", [lateChild,p]);
    assert.equal(await read(lateChild), null);
    await db.query("update children set grade=3 where id=$1", [lateChild]);
    const lateDefault = await read(lateChild);
    assert.equal(lateDefault.enabled, true);
    assert.ok(await scalar("save_maya_memory($1,$2,'2026-12-20','v1',$3,'disable','auto')", [p,lateChild,lateDefault.revision]));
    assert.equal((await read(lateChild)).enabled, false);
    assert.equal((await read()).revision, rev);
    assert.equal(await read(c,other), null);
    await db.query("insert into workbooks(id,parent_id,child_id,status,printed_revision) values($1,$2,$3,'shipped','A')", [book,p,c]);
    await db.query("insert into workbook_pages values($1,$2,$3,1)", [page,book,p]);
    await db.query("insert into workbook_questions values($1,$2,$3,1,$4,1),($1,$2,$3,2,$4,1)", [page,book,p,subtraction]);
    const open = id => db.query("insert into maya_calls(id,parent_id,child_id,workbook_id,kind,status) values($1,$2,$3,$4,'chat','live')", [id,p,c,book]);
    const close = id => db.query("update maya_calls set status='ended',ended_at=clock_timestamp(),live=$2 where id=$1",
      [id,{package: subtraction, teaching:{ v:1, revision:rev, turns:[{intent:"trade"}] }}]);
    await open(call);
    await close(call);
    assert.equal((await read()).evidence, null);
    await db.query("insert into learning_events values($1,$2,$3,'call','call',$4,$5,1,1,'right_with_help',0,'ones')", [event,p,c,call,book]);
    await db.query("update maya_calls set learning_event_id=$2, live=null where id=$1", [call,event]);
    assert.equal((await read()).evidence[0].turns[0].intent,"trade");
    await db.query("update maya_calls set flag='safety_concern' where id=$1", [call]);
    assert.equal((await read()).evidence, null);
    await db.query("update maya_calls set flag=null where id=$1", [call]);
    await db.query("update maya_memory.settings set agreed_at=clock_timestamp()-interval '3 years' where child_id=$1", [c]);
    await db.query("update maya_calls set created_at=created_at-interval '2 years', ended_at=ended_at-interval '2 years' where id=$1", [call]);
    const mark = { state:"scored", result:"right", resultVersion:1, help:"none", mastery:{eligible:true}, certainty:"certain" };
    await db.query(`insert into scan_marking_items select gen_random_uuid(),$1,$2,$3,'A',$4,jsonb_build_object('number',n),
      $5,clock_timestamp(),1,gen_random_uuid() from generate_series(1,2) n`, [p,c,book,page,mark]);
    assert.deepEqual((await read()).evidence.map(r => r.result).sort(), ["assisted","independent"]);
    await db.query(`insert into scan_mark_changes
      select id,parent_id,child_id,2,jsonb_build_object('evidence_at',evidence_at-interval '1 year') from scan_marking_items`);
    await db.query("update scan_marking_items set result_version=2,observation=$1", [{...mark,resultVersion:2,result:"wrong",state:"parent-checked"}]);
    assert.deepEqual((await read()).evidence.map(r => r.result).sort(), ["assisted","wrong"]);
    await db.query("update workbook_questions set teaching=$1 where question_number=2",[{ itemStep: { skill: "subtract", step: 1 } }]);
    await db.query("insert into child_profiles values ($1,$2,$3)", [c,p,{ assessment: {
      completedAt: "2024-01-01T00:00:00Z", profile: { behaviour: { unreliable: false },
        standards: [{ code: "3.3", total: 4, correct: 3 }] },
    } }]);
    const old = await relevant();
    assert.equal(old.assessment[0].correct, 3);
    const history = await relevant({ mode: "outcomes" });
    assert.equal(history.evidence[0].teaching.itemStep.skill, "subtract");
    assert.equal(history.evidence[0].result, "wrong");
    assert.ok(Date.parse(history.evidence[0].at) < Date.now() - 360 * 86400000);
    assert.deepEqual(old.evidence.map(r => r.result).sort(), ["assisted","wrong"]);
    assert.equal((await relevant({ ...target, key: ["subtract", [["ones",false,false,false]]] })).evidence, null);

    const second = randomUUID(), printed = randomUUID();
    await db.query("insert into workbooks(id,parent_id,child_id,status,printed_revision,generator) values($1,$2,$3,'shipped','B','v2')",[second,p,c]);
    await db.query("insert into workbook_pages values($1,$2,$3,1)",[printed,second,p]);
    await db.query("insert into workbook_questions values($1,$2,$3,1,$4,1)",[printed,second,p,{...subtraction,id:"v2:item",text:"problem"}]);
    const v2 = { version:2, attempt:1, sheetId:"sheet", curriculum:{version:"snapshot"} };
    await db.query(`insert into scan_marking_items values(gen_random_uuid(),$1,$2,$3,'B',$4,$5,$6,clock_timestamp(),1,null)`,
      [p,c,second,printed,{ number:1,identity:{itemId:"v2:item"},teaching:v2 },{...mark,teaching:v2,mastery:{eligible:false}}]);
    assert.equal((await relevant({ mode:"outcomes" })).evidence.length,2);
    await db.query("insert into workbook_item_answers values($1,$2,$3,'B',$4,1,1,'item','sheet','snapshot',1,'problem')",[second,p,c,printed]);
    const sheet = (await relevant({ mode:"outcomes" })).evidence[0];
    assert.equal(sheet.workbook,second);
    assert.deepEqual(sheet.teaching,{sheet:"sheet",snapshot:"snapshot"});
    await db.query("update workbook_item_answers set attempt=2");
    assert.equal((await relevant({ mode:"outcomes" })).evidence.length,2);
    const addition = { operation: { kind: "add" }, skill: { standard: "3.3" }, steps: [
      { kind: "add-column", place: "ones", carryIn: 0, carryOut: 1 },
      { kind: "add-column", place: "tens", carryIn: 1, carryOut: 0 },
    ] };
    await db.query("insert into workbook_pages select gen_random_uuid(),$1,$2,n from generate_series(2,10) n", [book,p]);
    await db.query(`insert into workbook_questions select id,$1,$2,n,$3,1 from workbook_pages cross join generate_series(4,503) n
      where workbook_id=$1`, [book,p,addition]);
    await db.query(`insert into scan_marking_items select gen_random_uuid(),$1,$2,$3,'A',id,jsonb_build_object('number',n),
      $4,clock_timestamp(),1,gen_random_uuid() from workbook_pages cross join generate_series(4,503) n where workbook_id=$3`, [p,c,book,mark]);
    await db.query(`with new_calls as (
      insert into maya_calls(id,parent_id,child_id,workbook_id,workbook_question,kind,status,ended_at,learning_event_id,created_at)
        select gen_random_uuid(),$1,$2,$3,n,'chat','ended',clock_timestamp()-interval '3 months',gen_random_uuid(),
          clock_timestamp()-interval '3 months' from generate_series(4,103) n
        returning *)
      insert into learning_events select learning_event_id,parent_id,child_id,'call','call',id::text,workbook_id,1,
        workbook_question,'right_with_help',1,'ones' from new_calls`, [p,c,book]);
    await db.query(`insert into maya_memory.observations (call_id,child_id,parent_id,turns,topic)
      select id,child_id,parent_id,'[{"request":"brief"}]'::jsonb,
        maya_memory.topic($2) from maya_calls where child_id=$1 and workbook_question in (4,5)`, [c,addition]);
    await db.query(`insert into scan_marking_items select gen_random_uuid(),$1,$2,$3,'A',$4,jsonb_build_object('number',n),
      $5,clock_timestamp(),1,gen_random_uuid() from unnest(array['02','2.0','missing','99999999999999999999']) n`, [p,c,book,page,mark]);
    await db.query("analyze scan_marking_items, workbook_questions, workbook_pages, workbooks, maya_calls, learning_events");
    await db.query("set local statement_timeout = '2s'");
    const pageOne = await relevant({ mode: "outcomes" });
    assert.equal(pageOne.evidence.length, 256);
    const last = pageOne.evidence.at(-1);
    const pageTwo = await relevant({ mode: "outcomes", before: last.at, id: last.id, asOf: pageOne.asOf });
    assert.equal(pageTwo.evidence.length, 256);
    assert.equal(pageTwo.asOf, pageOne.asOf);
    assert.equal(new Set([...pageOne.evidence, ...pageTwo.evidence].map(r => r.id)).size, 512);
    const afterPractice = await relevant();
    assert.deepEqual(afterPractice.evidence.map(r => r.question).sort(), [1,2,4,5]);
    assert.deepEqual((await relevant({ ...target, channel: "voice" })).evidence.map(r => r.question).sort(), [1,2]);
    const next = await relevant({ ...target, key: ["add", [["ones",0,1],["tens",1,0]]] });
    assert.equal(next.evidence.length,40);
    const positions = new Set(next.evidence.map(r => r.sequence));
    for (let i=1;i<=24;i++) assert.ok(positions.has(i));
    assert.ok(next.evidence.some(r => r.channel === "chat" && r.turns === null && r.result === "assisted"));
    const panel = await read();
    assert.equal(panel.evidence.length,80);
    assert.ok(panel.evidence.some(r => r.id === call));
    assert.equal((await read(sibling)).enabled,true);
    assert.equal((await read(sibling)).evidence,null);
    const late = randomUUID();
    await open(late);
    const cleared = await save(rev, "clear");
    assert.ok(cleared > rev);
    await close(late);
    assert.equal((await read()).evidence, null);
    assert.equal((await relevant()).evidence, null);
    assert.equal((await relevant()).assessment, null);
    await db.query("update scan_marking_items set evidence_at=clock_timestamp() where result_version=2");
    assert.equal((await relevant({ mode: "outcomes" })).evidence, null);
    assert.equal(await scalar("(select count(*)::integer from maya_memory.observations)"),0);
    assert.equal(await save(rev, "preference"),0);
    const chosen = await save(cleared, "preference");
    assert.equal((await read()).preference,"brief");
    await db.query("begin");
    const disabled = await save(chosen, "disable");
    const stale = peer.query("select save_maya_memory($1,$2,'2026-12-20','v1',$3,'preference','try') as revision", [p,c,chosen]);
    await waitForBlock(db, peer);
    await db.query("commit");
    assert.equal(Number((await stale).rows[0].revision),0);
    assert.equal((await concurrent()).enabled,false);
    assert.equal((await read()).enabled,false);
    await save(disabled,"enable");
    assert.equal((await read()).evidence,null);
    await db.query("delete from maya_notice_acceptances where parent_id=$1",[p]);
    assert.equal((await read()).enabled,false);
    const withdrawn = await read();
    assert.equal(withdrawn.notice, false);
    await db.query("insert into maya_notice_acceptances values($1,'2026-12-20')", [p]);
    assert.equal((await read()).enabled, true);
    assert.equal((await read(lateChild)).enabled, false);
    assert.equal(await save(withdrawn.revision, "disable"), 0);
    assert.equal((await read()).evidence, null);
    const notice = migration("20261222180000_maya_memory_notice.sql");
    const definition = () => scalar("pg_get_functiondef('read_maya_memory(uuid,uuid,text,text,jsonb)'::regprocedure)");
    await db.query(notice);
    const applied = await definition();
    await db.query(applied.replace("where saved.notice is null or saved.notice < excluded.notice;", "where saved.notice is distinct from excluded.notice;"));
    assert.notEqual(await definition(), applied);
    await db.query(notice);
    await db.query(notice);
    assert.equal(await definition(), applied);
    const live = (child = c) => scalar("read_maya_memory($1,$2,'2026-12-22','v1')", [p, child]);
    const beforeRenewal = await read();
    assert.equal(beforeRenewal.enabled, true);
    assert.equal((await live()).notice, false);
    assert.equal((await read()).revision, beforeRenewal.revision);
    await db.query("insert into maya_notice_acceptances values($1,'2026-12-22')", [p]);
    const renewed = await live();
    assert.equal(renewed.enabled, true);
    assert.equal(renewed.preference, beforeRenewal.preference);
    assert.equal((await live(lateChild)).enabled, false);
    assert.equal(await read(), null);
    assert.equal((await live()).revision, renewed.revision);
    assert.ok(Number(await scalar("save_maya_memory($1,$2,'2026-12-22','v1',$3,'preference','try')", [p, c, renewed.revision])) > 0);
    assert.equal((await live()).preference, "try");
    const both = randomUUID();
    await db.query("insert into children(id,parent_id) values($1,$2)", [both, p]);
    await db.query("begin");
    assert.equal((await live(both)).enabled, true);
    const older = peer.query("select read_maya_memory($1,$2,'2026-12-20','v1') as memory", [p, both]);
    await waitForBlock(db, peer);
    await db.query("commit");
    assert.equal((await older).rows[0].memory, null);
    assert.equal(await scalar("(select notice from maya_memory.settings where child_id=$1)", [both]), "2026-12-22");
    assert.equal(await scalar("has_function_privilege('authenticated','read_maya_memory(uuid,uuid,text,text,jsonb)','execute')"), false);
    await db.query("begin");
    await db.query("delete from children where parent_id=$1", [p]);
    assert.equal(await scalar("(select count(*)::integer from maya_memory.settings)"),0);
  } finally {
    await db.query("rollback");
  }
}

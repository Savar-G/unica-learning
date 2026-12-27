import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { VOICE_NOTICE } from "../../scripts/maya-voice-notice-fixture.mjs";
import { installFamilyPlans as installPlans } from "./family_free_month.mjs";

export const CHANGE = "20261222200000_maya_notice_basis.sql";
const VOICE = "20261222180000_maya_memory_notice.sql";
const NOW = "2026-12-22", MEMORY = "2026-12-20", OLD = "2026-11-12";

export default async function checkMayaNoticeBasis({ db: host, migration }) {
  const run = async (name, test) => {
    const database = "maya_notice_basis_" + name;
    const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database, options: "-c jit=off" });
    const db = connect(), peer = connect();
    await host.query(`create database ${database}`);
    try {
      await Promise.all([db.connect(), peer.connect()]);
      await test(db, peer);
    } finally {
      await Promise.allSettled([db.end(), peer.end()]);
      await host.query(`drop database ${database} with (force)`);
    }
  };
  for (const order of ["voice first", "voice last"]) await run("test", async (db, peer) => {
    await check(db, peer, migration, order);
    await scenarios(db, peer);
  });
  const tables = await Promise.allSettled([run("choices", (db) => choiceTable(db, migration)), run("siblings", (db) => siblingTable(db, migration))]);
  for (const table of tables) if (table.status === "rejected") throw table.reason;
}

const voiceNotice = (migration) => existsSync(new URL(`../migrations/${VOICE}`, import.meta.url)) ? migration(VOICE) : VOICE_NOTICE;

async function install(db, migration) {
  await installPlans(db, migration);
  await db.query(migration("20261222190000_family_free_months.sql"));
  await installMayaNotices(db, migration);
}

export async function installMayaNotices(db, migration) {
  await db.query(`
    alter table children add column grade smallint default 3, add column learning_updated_at timestamptz, add column learning_styles text[];
    alter table child_plan_states drop constraint child_plan_states_kind_check, add constraint child_plan_states_kind_check
      check (kind in ('not_started','free_month','paying','payment_failed','ending','ended','paused'));
    create table test_accounts (parent_id uuid primary key references parents on delete cascade);
    create table workbooks (id uuid primary key, parent_id uuid, child_id uuid, status text, printed_revision text, generator text default 'v1');
    create table workbook_item_answers (workbook_id uuid, parent_id uuid, child_id uuid, printed_revision text, page_id uuid, page_number int,
      question_number int, item_id text, sheet_id text, snapshot_id text, attempt int, prompt text, unique(page_id,question_number));
    create table child_profiles (child_id uuid, parent_id uuid, profile jsonb);
    create table workbook_pages (id uuid primary key, workbook_id uuid, parent_id uuid, page_number int, unique(workbook_id,page_number));
    create table workbook_questions (page_id uuid, workbook_id uuid, parent_id uuid, question_number int, package jsonb, schema_version int, teaching jsonb,
      unique(page_id,question_number));
    create table maya_calls (id uuid primary key, parent_id uuid, child_id uuid, kind text, status text, live jsonb,
      created_at timestamptz default clock_timestamp(), ended_at timestamptz, child_turns int default 1, mishearing_corrections int default 0,
      flag text, safety_flag boolean default false, outcome_reason text default 'solved', assistance text default 'guided', highest_hint int,
      learning_event_id uuid, workbook_id uuid, workbook_page int default 1, workbook_question int default 1, package_hash text, unique(id,parent_id,child_id));
    create table learning_events (id uuid primary key, parent_id uuid, child_id uuid, source text, evidence_kind text, evidence_id text,
      workbook_id uuid, workbook_page int, workbook_question int, result text, hints int, stuck_step text);
    create table scan_mark_changes (item_id uuid, parent_id uuid, child_id uuid, to_version int, previous jsonb, unique(item_id,to_version));
    create table scan_marking_items (id uuid, parent_id uuid, child_id uuid, workbook_id uuid, printed_revision text, page_id uuid, expected jsonb,
      observation jsonb, evidence_at timestamptz, result_version int, event_id uuid);
  `);
  await db.query(migration("20261105_add_maya_notice_acceptances.sql"));
  await db.query(migration("20261220032853_maya_memory.sql"));
}

const CHOICES = ["agree, memory", "agree, no memory", "withdraw", "ask"];
const LATER = [...CHOICES, "agree today", "start", "restart", "start opened before", "start pressed before"];
const orders = (events, length) => length ? orders(events, length - 1).flatMap((done) => events.map((e) => [...done, e])) : [[]];
const permutations = (events) => events.length ? events.flatMap((e, n) => permutations(events.toSpliced(n, 1)).map((rest) => [e, ...rest])) : [[]];

function choiceStories() {
  const stories = new Map();
  const add = (before, after) => stories.set(JSON.stringify([before, after]), { before, after });
  for (let before = 0; before <= 3; before++) for (let after = 0; before + after <= 3; after++) {
    for (const a of orders(CHOICES, before)) for (const b of orders(LATER, after)) add(a, b);
  }
  for (const off of ["withdraw", "ask"]) for (const again of ["agree, memory", "agree, no memory"]) for (const order of permutations(["agree, memory", off, again, "start", "restart"])) {
    for (let cut = 0; cut <= 5; cut++) add(order.slice(0, cut), order.slice(cut));
  }
  return [...stories.values()];
}

async function choiceTable(db, migration) {
  await install(db, migration);
  const scalar = async (sql, args = []) => (await db.query("select " + sql + " as value", args)).rows[0]?.value;
  const stories = choiceStories();
  const addChild = async (f) => {
    const [child, card] = [randomUUID(), randomUUID()];
    await db.query("insert into children(id,parent_id) values($1,$2)", [child, f.p]);
    await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values($1,$2,$3,$4)", [card, f.p, child, "cus_" + card]);
    return { child, card };
  };
  const pastStart = (f, kid, purpose = "initial") => db.query(`insert into plan_starts(card_setup_id,generation,parent_id,start_key,payment_method_id,purpose,monthly_cents,family_terms,state,finished_at,subscription_id)
    values($1,1,$2,$3,'pm',$4,7999,true,'started',now(),'sub_old')`, [kid.card, f.p, randomUUID(), purpose]);
  const page = async (f, kid) => {
    const offer = await scalar("family_plan_offer_v2($1,$2,7999)", [f.p, kid.child]);
    assert.equal(await scalar("record_plan_checkout_terms($1,$2,7999,$3,$4,$5)", [kid.card, "cs_" + kid.card, offer.monthly_cents, offer.window, offer.ends_at]), true);
    await scalar("record_plan_checkout_notice($1,$2)", ["cs_" + kid.card, MEMORY]);
  };
  const press = (kid) => db.query("update card_setups set card_saved_at=clock_timestamp(), card_saved_session=$2 where id=$1", [kid.card, "cs_" + kid.card]);
  const start = async (kid, purpose = "initial", generation = 1, seen = null) => {
    assert.equal((await scalar("claim_agreed_plan_start($1,$2,$3,'pm',$4,7999,'',$5,$6,$7)", [kid.card, generation, randomUUID(), purpose, randomUUID(), MEMORY, seen])).claim, "held");
    assert.equal(await scalar("finish_plan_start($1,$2,'started',$3,now(),false)", [kid.card, generation, "sub_" + randomUUID()]), true);
  };
  const clock = () => scalar("clock_timestamp()::text");
  const BEFORE = {
    "agree, memory": async (f) => {
      await db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by) values($1,$2,$1) on conflict do nothing", [f.p, MEMORY]);
      if (f.reads) await scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, MEMORY]);
    },
    "agree, no memory": (f) => db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by) values($1,$2,$1) on conflict do nothing", [f.p, OLD]),
    withdraw: async (f) => { f.asked = await clock(); await db.query("delete from maya_notice_acceptances where parent_id=$1", [f.p]); },
    ask: async (f) => { f.asked = await clock(); },
    start: async (f) => pastStart(f, await addChild(f)),
    restart: async (f) => pastStart(f, await addChild(f), "restart"),
  };
  const AFTER = {
    "agree, memory": (f) => scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, MEMORY]),
    "agree, no memory": (f) => scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, OLD]),
    "agree today": (f) => scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, NOW]),
    withdraw: (f) => scalar("withdraw_maya_notice($1)", [f.p]),
    ask: async (f) => { f.asked = await clock(); },
    start: async (f) => { const kid = await addChild(f); await page(f, kid); await press(kid); await start(kid); },
    restart: async (f) => { const seen = await scalar("preview_plan_restart($1,$2,$3,$4)", [f.p, f.ended.card, ++f.generation, MEMORY]); assert.equal(await scalar("press_plan_restart($1,$2,clock_timestamp())", [f.p, seen]), true); await start(f.ended, "restart", f.generation, seen); },
    "start opened before": async (f) => { if (f.open) { await press(f.open); await start(f.open); } f.open = null; },
    "start pressed before": async (f) => { if (f.pressed) await start(f.pressed); f.pressed = null; },
  };
  const COVERS = { "agree, memory": MEMORY, "agree, no memory": OLD, "agree today": NOW, start: MEMORY, restart: MEMORY };

  const families = [];
  for (const reads of [true, false]) for (const story of stories) {
    if (!reads && !story.before.includes("agree, memory")) continue;
    const f = { ...story, reads, p: randomUUID(), c: randomUUID(), generation: 1 };
    await db.query("insert into parents(id) values($1)", [f.p]);
    await db.query("insert into children(id,parent_id) values($1,$2)", [f.c, f.p]);
    await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,'paying',now())", [f.c, f.p]);
    f.ended = await addChild(f);
    await pastStart(f, f.ended);
    for (const e of f.before) await BEFORE[e](f);
    families.push(f);
  }
  await db.query(voiceNotice(migration));
  await db.query(migration(CHANGE));
  await db.query("analyze; set enable_seqscan = off");

  const listed = [];
  for (const f of families) {
    let agreed = new Set(), off = false, traced = false, kept = false, marked = false, unrecorded = false;
    const onRecord = new Set();
    for (const e of f.before) {
      if (e === "withdraw") { traced ||= kept; marked = traced; agreed = new Set(); onRecord.clear(); off = true; unrecorded ||= !traced; }
      else if (e === "ask") { agreed = new Set(); off = true; unrecorded = true; }
      else if (COVERS[e] && !["start", "restart"].includes(e) && !onRecord.has(e)) { onRecord.add(e); agreed.add(COVERS[e]); off = false; if (f.reads && e === "agree, memory") { kept = true; marked = false; } }
    }
    if (unrecorded || f.after.includes("ask")) listed.push(f);
    if (f.after.includes("start opened before")) { f.open = await addChild(f); await page(f, f.open); }
    if (f.after.includes("start pressed before")) { f.pressed = await addChild(f); await page(f, f.pressed); await press(f.pressed); }
    let { open, pressed } = f, stale = false;
    for (const e of f.after) {
      if (e === "withdraw" || e === "ask") { agreed = new Set(); off = true; stale = true; }
      else if (e === "start opened before") { if (open) { agreed.add(MEMORY); off = false; } open = null; }
      else if (e === "start pressed before") { if (pressed && !stale) { agreed.add(MEMORY); off = false; } pressed = null; }
      else { agreed.add(COVERS[e]); off = false; }
      await AFTER[e](f);
    }
    Object.assign(f, { off, today: agreed.has(NOW), memory: [...agreed].some((v) => v >= MEMORY), withdrew: marked || listed.includes(f) || f.after.includes("withdraw") });
  }
  const asked = JSON.stringify(listed.map((f) => ({ parent: f.p, asked_at: f.asked })));
  const adds = families.filter((f) => !f.off && !f.today).length;
  const counts = await scalar("carry_over_maya_notice($1::jsonb)", [asked]);
  const wrong = [];
  if (counts.to_add !== adds || counts.turned_off !== families.filter((f) => f.off).length) wrong.push(`counts ${JSON.stringify(counts)}, expected ${adds} to add`);
  await scalar("carry_over_maya_notice($1::jsonb,$2,true,$3)", [asked, NOW, counts.to_add]);
  for (const f of families) {
    const { rows: [row] } = await db.query("select basis from maya_notice_acceptances where parent_id=$1 and notice_version=$2", [f.p, NOW]);
    const memory = await scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, NOW]);
    const got = [row?.basis ?? null, memory.notice ?? memory.enabled, memory.enabled];
    const expected = [f.off ? null : f.today ? "agreed" : "carried_over", !f.off, f.memory];
    const late = f.withdrew ? await scalar("accept_maya_notice($1,$2,$1,'plan_start','2026-01-01')", [f.p, MEMORY]) : "withdrawn";
    if (!f.off && !f.memory) {
      await scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, NOW]);
      got.push((await scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, NOW])).enabled);
      expected.push(true);
    }
    if (JSON.stringify(got) !== JSON.stringify(expected) || late !== "withdrawn") {
      wrong.push(`[${f.before.join(", then ")}] | migration | [${f.after.join(", then ")}]${f.reads ? "" : " unread"}: got ${got} ${late}, expected ${expected}`);
    }
  }
  if (process.env.MATRIX) console.log(`choice table: ${families.length - wrong.length} of ${families.length} follow the latest choice`, process.env.MATRIX === "all" ? wrong : wrong.slice(0, 6));
  assert.equal(wrong.length, 0, `${wrong.length} of ${families.length}: ${wrong.slice(0, 5).join("; ")}`);
}

const KINDS = ["start", "restart", "family agreement"];

async function siblingTable(db, migration) {
  await install(db, migration);
  const scalar = async (sql, args = []) => (await db.query("select " + sql + " as value", args)).rows[0]?.value;
  const now = () => scalar("clock_timestamp()::text");
  const inOrder = (order) => [["press a", "finish a"], ["press b", "finish b"], ["ask", "record"]].every(([x, y]) => !order.includes(y) || order.indexOf(x) < order.indexOf(y));
  const events = ["press a", "finish a", "press b", "finish b", "ask"];
  const orders = [...permutations([...events, "record"]), ...permutations(events)].filter(inOrder);
  const stories = [];
  for (const [n, a] of KINDS.entries()) for (const b of KINDS.slice(n)) for (const order of orders) for (const claims of ["at the press", "at the end"]) for (const agreed of [true, false]) stories.push({ kinds: { a, b }, order, claims, agreed });

  const wrong = [], listed = [];
  let lit = 0;
  for (const f of stories) {
    f.name = `${f.kinds.a} and ${f.kinds.b}, claimed ${f.claims}, ${f.agreed ? "agreed before" : "never agreed"}: ${f.order.join(", ")}`;
    f.p = randomUUID();
    await db.query("insert into parents(id) values($1)", [f.p]);
    const kids = f.kids = {};
    for (const key of ["first", "a", "b"]) {
      const kid = kids[key] = { child: randomUUID(), card: randomUUID(), generation: 1 };
      await db.query("insert into children(id,parent_id) values($1,$2)", [kid.child, f.p]);
      await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id,card_saved_at) values($1,$2,$3,$4,$5)", [kid.card, f.p, kid.child, "cus_" + kid.card, f.kinds[key] === "start" ? null : new Date(0)]);
      if (key === "first" || f.kinds[key] === "restart") await db.query(`insert into plan_starts(card_setup_id,generation,parent_id,start_key,payment_method_id,purpose,monthly_cents,family_terms,state,finished_at,subscription_id)
        values($1,1,$2,$3,'pm','restart',7999,true,'started',now(),'sub_old')`, [kid.card, f.p, "old_" + kid.card]);
    }
    f.child = kids.first.child;
    await db.query("insert into family_plan_windows(parent_id,first_child_id,start_key,started_at,ends_at,confirmed,released) values($1,$2,$3,null,null,true,false)", [f.p, f.child, "old_" + kids.first.card]);
  }
  await db.query(voiceNotice(migration));
  await db.query(migration(CHANGE));
  await db.query("analyze; set enable_seqscan = off");
  for (const f of stories) {
    const { kids } = f, presses = [];
    if (f.agreed) {
      await scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, MEMORY]);
      presses.push(await scalar("(select accepted_at::text from maya_notice_acceptances where parent_id=$1)", [f.p]));
    }
    for (const key of ["a", "b"]) {
      const kid = kids[key];
      if (f.kinds[key] === "start") {
        const offer = await scalar("family_plan_offer_v2($1,$2,7999)", [f.p, kid.child]);
        assert.equal(await scalar("record_plan_checkout_terms($1,$2,7999,$3,$4,$5)", [kid.card, "cs_" + kid.card, offer.monthly_cents, offer.window, offer.ends_at]), true);
        await scalar("record_plan_checkout_notice($1,$2)", ["cs_" + kid.card, MEMORY]);
      }
      if (f.kinds[key] === "restart") { kid.generation = 2; kid.seen = await scalar("preview_plan_restart($1,$2,2,$3)", [f.p, kid.card, MEMORY]); }
    }
    let asked = null, recorded = false;
    const claim = async (key) => {
      const kid = kids[key], purpose = f.kinds[key] === "restart" ? "restart" : "initial";
      const allowed = f.kinds[key] !== "family agreement" || presses.some((at) => !recorded || at > asked);
      const answer = await scalar("claim_agreed_plan_start($1,$2,$3,'pm',$4,7999,'',$5,$6,$7)", [kid.card, kid.generation, randomUUID(), purpose, randomUUID(), MEMORY, kid.seen ?? null])
        .catch((e) => { if (!/plan_start_not_agreed/.test(e.message)) throw e; return null; });
      if (Boolean(answer) !== allowed) wrong.push(`${f.name}: the claim of ${key} is ${answer ? "held" : "refused"}`);
      kid.held = Boolean(answer);
    };
    for (const event of f.order) {
      const at = await now(), [what, key] = event.split(" "), kid = kids[key];
      if (what === "press") {
        kid.pressed = at;
        if (f.kinds[key] === "start") await db.query("update card_setups set card_saved_at=$2, card_saved_session=$3 where id=$1", [kid.card, at, "cs_" + kid.card]);
        if (f.kinds[key] === "restart") assert.equal(await scalar("press_plan_restart($1,$2,$3)", [f.p, kid.seen, at]), true);
        if (f.claims === "at the press") await claim(key);
      } else if (what === "finish") {
        if (f.claims === "at the end") await claim(key);
        if (!kid.held) continue;
        assert.equal(await scalar("finish_plan_start($1,$2,'started',$3,now(),false)", [kid.card, kid.generation, "sub_" + kid.card]), true);
        if (f.kinds[key] !== "family agreement") presses.push(kid.pressed);
      } else if (what === "ask") asked = at;
      else { recorded = true; await scalar("withdraw_maya_notice($1,$2)", [f.p, asked]); }
    }
    f.latest = presses.filter((at) => at > asked).sort().at(-1) ?? null;
    if (!recorded) listed.push({ parent: f.p, asked_at: asked });
  }
  assert.equal((await scalar("carry_over_maya_notice($1::jsonb,$2,true,0)", [JSON.stringify(listed), NOW])).added, 0);
  for (const f of stories) {
    const { rows } = await db.query("select accepted_at::text at from maya_notice_acceptances where parent_id=$1", [f.p]);
    const memory = await scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.child, MEMORY]);
    if ((memory.enabled === true) !== Boolean(f.latest) || Boolean(rows.length) !== Boolean(f.latest)) { lit++; wrong.push(`${f.name}: Maya is ${rows.length ? "on" : "off"}, memory ${memory.enabled}`); }
    else if (f.latest && rows[0].at !== f.latest) wrong.push(`${f.name}: the time is ${rows[0].at}, the parent pressed at ${f.latest}`);
  }
  if (process.env.MATRIX) console.log(`two children: ${stories.length - new Set(wrong.map((w) => w.slice(0, w.lastIndexOf(": ")))).size} of ${stories.length} follow the latest press, ${lit} wrongly on or off`, process.env.MATRIX === "all" ? wrong : wrong.slice(0, 6));
  assert.equal(wrong.length, 0, `${wrong.length}: ${wrong.slice(0, 5).join("; ")}`);
}

async function noDirectChoice(db, scalar, f) {
  for (const role of ["anon", "authenticated", "service_role"]) for (const right of ["insert", "update", "delete", "truncate"]) {
    assert.equal(await scalar(`has_table_privilege('${role}','maya_notice_acceptances','${right}')`), false, `${role} has no ${right}`);
  }
  assert.equal(await scalar("(select column_default from information_schema.columns where table_schema='public' and table_name='maya_notice_acceptances' and column_name='accepted_at')"), null);
  assert.equal(await scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, NOW]), "saved");
  await scalar("withdraw_maya_notice($1)", [f.p]);
  await db.query("set role service_role");
  try {
    await assert.rejects(db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by) values($1,$2,$1) on conflict do nothing", [f.p, NOW]), { code: "42501" }, "the old app cannot save a press that waited behind a request to turn Maya off");
    await assert.rejects(db.query("update maya_notice_acceptances set accepted_at=now() where parent_id=$1", [f.p]), { code: "42501" });
  } finally { await db.query("reset role"); }
  assert.equal(await scalar("(select count(*)::int from maya_notice_acceptances where parent_id=$1)", [f.p]), 0);
  assert.equal(await scalar("maya_notice_turned_off($1)", [f.p]), true);
  await db.query("delete from parents where id=$1", [f.p]);
}

async function check(db, peer, migration, order) {
  await install(db, migration);
  const scalar = async (sql, args = [], on = db) => (await on.query("select " + sql + " as value", args)).rows[0]?.value;
  const family = async (plan = "paying", grade = 3) => {
    const p = randomUUID(), c = randomUUID();
    await db.query("insert into parents(id) values($1)", [p]);
    await db.query("insert into children(id,parent_id,grade) values($1,$2,$3)", [c, p, grade]);
    if (plan) await db.query(`insert into child_plan_states(child_id,parent_id,kind,next_charge_at,ends_at,read_at)
      values($1,$2,$3,now() + interval '9 days',case $3 when 'ending' then now() + interval '9 days' when 'ended' then now() - interval '1 day' end,now())`, [c, p, plan]);
    return { p, c };
  };
  const agree = (p, version) => db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by,accepted_at) values($1,$2,$1,now())", [p, version]);
  const memory = (f, version) => scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, version]);
  const choose = (f, version, revision, action) => scalar("save_maya_memory($1,$2,$3,'v1',$4,$5,'brief')", [f.p, f.c, version, revision, action]);
  const settings = async (f) => (await db.query("select * from maya_memory.settings where child_id=$1", [f.c])).rows[0];
  const row = async (f, version = NOW) => (await db.query("select * from maya_notice_acceptances where parent_id=$1 and notice_version=$2", [f.p, version])).rows[0];
  const carry = (off, apply = false, expect = null, live = NOW) => scalar("carry_over_maya_notice($1::jsonb,$2,$3,$4)", [off && JSON.stringify(off), live, apply, expect]);
  const rows = async () => JSON.stringify((await db.query(`select (select jsonb_agg(a order by parent_id, notice_version) from maya_notice_acceptances a) as a,
    (select jsonb_agg(w order by parent_id) from maya_notice_withdrawals w) as w, (select jsonb_agg(s order by child_id) from maya_memory.settings s) as s`)).rows);

  const traced = await family();
  await agree(traced.p, MEMORY);
  await memory(traced, MEMORY);
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [traced.p]);
  const before = await family();
  await agree(before.p, OLD);

  if (order === "voice first") await db.query(voiceNotice(migration));
  const { paid, card } = await openStarts(db, peer, migration, family, scalar);
  if (order === "voice last") await db.query(voiceNotice(migration));
  assert.equal((await scalar("(select count(*)::int from maya_notice_acceptances where basis='carried_over')")), 0, "the migration adds nobody");
  assert.equal(await scalar("(select before_agreements from plan_starts where card_setup_id=$1)", [card]), true);
  assert.equal(await row(paid), undefined, "a start from before the migration is no agreement");
  await db.query("delete from parents where id=$1", [paid.p]);
  assert.equal((await row(before, OLD)).basis, "agreed", "every earlier row is a real agreement");
  assert.equal(await scalar("(select count(*)::int from maya_notice_withdrawals where parent_id=$1)", [traced.p]), 1, "the old trace becomes a mark");
  for (const f of ["accept_maya_notice(uuid,text,uuid,text,timestamptz)", "withdraw_maya_notice(uuid,timestamptz)", "carry_over_maya_notice(jsonb,text,boolean,integer)", "record_plan_checkout_notice(text,text)",
    "preview_plan_restart(uuid,uuid,integer,text)", "press_plan_restart(uuid,uuid,timestamptz)", "cards_waiting_for_notice(uuid,text)",
    "claim_agreed_plan_start(uuid,integer,text,text,text,integer,text,uuid,text,uuid,integer,boolean,boolean)"]) {
    assert.equal(await scalar(`has_function_privilege('service_role','${f}','execute')`), true);
    for (const role of ["anon", "authenticated"]) assert.equal(await scalar(`has_function_privilege('${role}','${f}','execute')`), false);
  }
  for (const table of ["maya_notice_withdrawals", "maya_notice_checkouts", "maya_notice_restarts"]) {
    assert.equal(await scalar(`has_table_privilege('authenticated','${table}','select')`), false);
    assert.equal(await scalar(`has_table_privilege('service_role','${table}','insert')`), false);
  }
  await noDirectChoice(db, scalar, await family(null));
  assert.equal(await scalar("has_table_privilege('service_role','maya_notice_restarts','select')"), false);

  const parent = await family(null);
  for (const [by, basis] of [[parent.p, "carried_over"], [null, "carried_over"], [null, "agreed"], [null, "plan_start"], [parent.p, "guess"]]) {
    await assert.rejects(db.query("insert into maya_notice_acceptances(parent_id,notice_version,accepted_by,accepted_at,basis) values($1,'x',$2,now(),$3)", [parent.p, by, basis]), { code: "23514" });
  }
  assert.equal(await scalar("(select pronargdefaults::int from pg_proc where proname='accept_maya_notice')"), 0, "nobody can leave out the time of the press");
  const accept = (p, version, basis, at, on = db) => scalar("accept_maya_notice($1,$2,$1,$3,$4)", [p, version, basis, at], on);
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000);
  await assert.rejects(accept(parent.p, NOW, "carried_over", new Date()), { code: "22023" });
  for (const basis of ["plan_start", "agreed"]) await assert.rejects(accept(parent.p, NOW, basis, null), { code: "22023" });
  assert.equal(await accept(randomUUID(), NOW, "agreed", new Date()), "unavailable");
  const saved = ago(3);
  assert.equal(await accept(parent.p, NOW, "plan_start", saved), "saved");
  assert.equal(+(await row(parent)).accepted_at, +saved);
  const later = ago(1);
  for (const at of [later, ago(2), saved]) assert.equal(await accept(parent.p, NOW, "plan_start", at), "saved");
  assert.equal(+(await row(parent)).accepted_at, +later, "the latest press counts, whatever order the presses arrive in");
  assert.equal(await accept(parent.p, NOW, "agreed", await scalar("clock_timestamp()::text")), "saved");
  assert((await row(parent)).accepted_at > later);
  assert.equal((await row(parent)).basis, "agreed");
  assert.equal(await row(parent, MEMORY), undefined, "only the version shown is saved");
  assert.equal((await memory(parent, NOW)).enabled, true, "starting a plan agrees to memory, as the notice says");
  assert.equal(await scalar("withdraw_maya_notice($1)", [parent.p]), true);
  assert.equal(await row(parent), undefined);
  assert.equal(await accept(parent.p, NOW, "plan_start", saved), "withdrawn", "a repeated Stripe message cannot undo a withdrawal");
  assert.equal(await row(parent), undefined);
  await delay(5);
  assert.equal(await accept(parent.p, NOW, "plan_start", new Date()), "saved", "a plan started after the withdrawal is a new agreement");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [parent.p]);
  assert.equal(await accept(parent.p, NOW, "agreed", await scalar("clock_timestamp()::text")), "saved", "I agree always works again");

  const on = {
    never: await family("free_month"), old: before, off: await family(), cleared: await family("paused"), kept: await family("ending"),
    failing: await family("payment_failed"), withdrawn: await family(), listed: await family(), done: await family(), traced,
  };
  const offPlan = [await family(null), await family("ended"), await family("not_started")];
  for (const key of ["off", "cleared", "kept", "withdrawn", "done"]) await agree(on[key].p, MEMORY);
  await agree(on.done.p, NOW);
  await agree(on.listed.p, OLD);
  await choose(on.off, MEMORY, (await memory(on.off, MEMORY)).revision, "disable");
  await choose(on.cleared, MEMORY, (await memory(on.cleared, MEMORY)).revision, "clear");
  await choose(on.kept, MEMORY, (await memory(on.kept, MEMORY)).revision, "preference");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [on.withdrawn.p]);
  const choices = Object.fromEntries(await Promise.all(["off", "cleared", "kept"].map(async (key) => [key, await settings(on[key])])));

  const untouched = await rows();
  const off = [{ parent: on.listed.p, asked_at: new Date().toISOString() }];
  const counts = await carry(off);
  assert.deepEqual(counts, { on_plan: 10, on_plan_test: 0, on_plan_only_paused: 1, on_plan_payment_failed: 1, agreed_earlier: 5, never_agreed: 5,
    already_settled: 1, turned_off: 3, to_add: 6, to_add_test: 0, to_add_only_paused: 1, to_add_payment_failed: 1,
    to_add_memory_starts_off: 3, unknown_ids_in_list: 0, added: 0, skipped: 0 });
  assert.doesNotMatch(JSON.stringify(counts), /[0-9a-f]{8}-/);
  assert.equal(await rows(), untouched, "counting writes nothing");
  await assert.rejects(carry(null), { code: "22023" });
  await assert.rejects(carry(off, true), { code: "22023" });
  await assert.rejects(carry(off, true, 5), { code: "22023" });
  await assert.rejects(carry([...off, { parent: randomUUID(), asked_at: ago(1) }], true, 6), { code: "22023" });
  for (const bad of [{ parent: on.listed.p }, { parent: on.listed.p, asked_at: null }, { asked_at: ago(1) }, { parent: on.listed.p, asked_at: ago(-5) }]) {
    for (const apply of [false, true]) await assert.rejects(carry([bad], apply, apply ? 7 : null), { code: "22023" }, JSON.stringify(bad));
  }
  await assert.rejects(carry({ [on.listed.p]: ago(1) }), { code: "22023" });
  assert.equal(await rows(), untouched, "a refused run writes nothing");

  assert.equal((await carry(off, true, 6)).added, 6);
  const after = await rows();
  for (const list of [off, []]) {
    const again = await carry(list, true, 0);
    assert.deepEqual([again.to_add, again.added], [0, 0]);
    assert.equal(await rows(), after, "running it twice changes nothing");
  }
  for (const key of ["never", "old", "off", "cleared", "kept", "failing"]) {
    const { basis, accepted_by: by } = await row(on[key]);
    assert.deepEqual([basis, by], ["carried_over", null], key);
  }
  assert.equal((await row(on.done)).basis, "agreed");
  for (const f of [on.withdrawn, on.listed, on.traced, ...offPlan]) assert.equal(await row(f), undefined);

  for (const key of ["never", "old", "failing"]) {
    const state = await memory(on[key], NOW);
    assert.deepEqual([state.enabled, state.notice], [false, true], `${key}: memory waits for the parent`);
    assert.ok(Number(await choose(on[key], NOW, state.revision, "enable")) > 0);
    assert.equal((await memory(on[key], NOW)).enabled, true, "the parent can still turn it on");
  }
  assert.deepEqual([(await memory(on.off, NOW)).enabled, (await memory(on.cleared, NOW)).enabled, (await memory(on.kept, NOW)).enabled], [false, true, true]);
  for (const key of ["off", "cleared", "kept"]) {
    const { enabled, preference, cleared_at: cleared, agreed_at: agreed } = await settings(on[key]);
    assert.deepEqual({ enabled, preference, cleared, agreed },
      { enabled: choices[key].enabled, preference: choices[key].preference, cleared: choices[key].cleared_at, agreed: choices[key].agreed_at }, key);
  }
  assert.ok((await settings(on.cleared)).cleared_at);
  assert.equal((await settings(on.kept)).cleared_at, null);
  assert.equal((await settings(on.kept)).preference, "brief");
  assert.equal((await memory(on.withdrawn, NOW)).notice, false);

  await accept(on.never.p, NOW, "plan_start", new Date());
  assert.deepEqual([(await row(on.never)).basis, (await row(on.never)).accepted_by], ["plan_start", on.never.p], "a real agreement replaces a carried-over row");
  await scalar("withdraw_maya_notice($1)", [on.kept.p]);
  assert.equal((await carry([], true, 0)).added, 0, "a carried-over family can turn Maya off for good");
  assert.equal(await row(on.kept), undefined);

  const raced = await family();
  await peer.query("begin");
  await scalar("withdraw_maya_notice($1)", [raced.p], peer);
  const pending = carry([], true, 1);
  for (const end = Date.now() + 3000; ; await delay(10)) {
    if (await scalar(`exists(
      select 1 from pg_locks where pid = $1 and locktype = 'advisory' and not granted
        and $2::int = any(pg_blocking_pids(pid))
    )`, [db.processID, peer.processID], peer)) break;
    assert(Date.now() < end, "carry-over must wait for the withdrawal");
  }
  await peer.query("commit");
  assert.equal((await pending).added, 0);
  assert.equal(await row(raced), undefined, "a withdrawal in progress wins");

  await db.query("update parents set deletion_requested_at=now() where id=$1", [on.cleared.p]);
  assert.equal(await accept(on.cleared.p, NOW, "plan_start", new Date()), "unavailable");
  await db.query("delete from maya_notice_acceptances where parent_id=$1", [on.cleared.p]);
  await db.query("delete from parents where id = any($1)", [[on.cleared.p, on.kept.p, on.old.p]]);
  assert.equal(await scalar("(select count(*)::int from maya_notice_withdrawals where parent_id = any($1))", [[on.cleared.p, on.kept.p, on.old.p]]), 0, "nothing outlives the family");
}

async function openStarts(db, peer, migration, family, scalar) {
  const HOLDERS = {
    "the earlier site, first plan": { purpose: "initial" }, "the earlier site, restart": { purpose: "restart" },
    "held, not sent": { purpose: "initial", held: true }, "held restart, not sent": { purpose: "restart", held: true },
    "sent": { purpose: "initial", held: true, sent: true }, "sent restart": { purpose: "restart", held: true, sent: true },
  };
  const state = async () => (await db.query("select proname, md5(prosrc) from pg_proc where pronamespace = 'public'::regnamespace order by 1, 2")).rows;
  const open = [], untouched = await state();
  for (const [name, { purpose, held, sent }] of Object.entries(HOLDERS)) {
    const paid = await family(), card = randomUUID(), claim = randomUUID(), generation = purpose === "restart" ? 2 : 1;
    await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values($1,$2,$3,$4)", [card, paid.p, paid.c, "cus_" + card]);
    if (purpose === "restart") await db.query(`insert into plan_starts(card_setup_id,generation,parent_id,start_key,payment_method_id,purpose,monthly_cents,family_terms,state,finished_at,subscription_id)
      values($1,1,$2,$3,'pm','initial',7999,true,'started',now(),'sub_old')`, [card, paid.p, randomUUID()]);
    open.push({ name, paid, card, claim, generation, sent });
    const racing = open.length === 1;
    if (racing) await db.query("begin");
    if (held) await scalar("claim_plan_start($1,$2,$3,'pm',$4,7999,'',$5)", [card, generation, randomUUID(), purpose, claim]);
    else await scalar("admit_family_plan_start($1,$2,$3,'pm',$4,7999,'')", [card, generation, randomUUID(), purpose]);
    if (sent) assert.equal(await scalar("send_plan_start($1,$2,$3)", [card, generation, claim]), true);
    const applying = peer.query(migration(CHANGE));
    applying.catch(() => {});
    if (racing) {
      for (const end = Date.now() + 3000; !(await scalar("cardinality(pg_blocking_pids($1)) > 0", [peer.processID])); await delay(10)) assert(Date.now() < end, "the migration waits for a start in progress");
      await db.query("commit");
    }
    await assert.rejects(applying, new RegExp(`^error: ${open.length} plan starts are not settled yet`), name);
    await peer.query("rollback");
    assert.deepEqual(await state(), untouched, `${name}: a refused migration changes nothing`);
  }
  for (const s of open) {
    if (s.claim && s.name.endsWith("not sent")) assert.equal(await scalar("refuse_plan_start($1,$2,$3)", [s.card, s.generation, s.claim]), true);
    else assert.equal(await scalar("finish_plan_start($1,$2,'started',$3,now(),false)", [s.card, s.generation, "sub_" + s.card]), true);
  }
  await db.query(migration(CHANGE));
  for (const s of open) {
    assert.equal(await scalar("send_plan_start($1,$2,$3)", [s.card, s.generation, s.claim]), false, `${s.name}: a request from before the migration sends nothing after it`);
    await assert.rejects(scalar("claim_plan_start($1,$2,$3,'pm','restart',7999,'',$4)", [s.card, s.generation + 1, randomUUID(), randomUUID()]), /plan_start_not_agreed|plan_start_generation_gap/, s.name);
    await assert.rejects(db.query("update plan_starts set state='open', finished_at=null, subscription_id=null where card_setup_id=$1 and generation=$2", [s.card, s.generation]), { constraint: "plan_starts_agreed" }, s.name);
  }
  const [first] = open;
  await db.query("delete from parents where id = any($1)", [open.slice(1).map((s) => s.paid.p)]);
  return first;
}

async function scenarios(db, peer) {
  const scalar = async (sql, args = [], on = db) => (await on.query("select " + sql + " as value", args)).rows[0]?.value;
  const family = async (plan = null) => {
    const p = randomUUID(), c = randomUUID(), card = randomUUID();
    await db.query("insert into parents(id) values($1)", [p]);
    await db.query("insert into children(id,parent_id) values($1,$2)", [c, p]);
    await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values($1,$2,$3,$4)", [card, p, c, "cus_" + card]);
    if (plan) await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,$3,now())", [c, p, plan]);
    return { p, c, card };
  };
  const show = async (f, session, version) => {
    const o = await scalar("family_plan_offer_v2($1,$2,7999)", [f.p, f.c]);
    assert.equal(await scalar("record_plan_checkout_terms($1,$2,7999,$3,$4,$5)", [f.card, session, o.monthly_cents, o.window, o.ends_at]), true);
    if (version) await scalar("record_plan_checkout_notice($1,$2)", [session, version]);
  };
  const saveCard = (f, session, at = new Date()) => db.query("update card_setups set card_saved_at=$2, card_saved_session=$3 where id=$1", [f.card, at, session]);
  const press = (f, seen, at = null, on = db) => scalar("press_plan_restart($1,$2,coalesce($3::timestamptz,clock_timestamp()))", [f.p, seen, at], on);
  const claim = async (f, { purpose = "initial", generation = 1, version = NOW, seen = null, pressed = false, holder = randomUUID() } = {}, on = db) => {
    if (seen && !pressed) await press(f, seen, null, on);
    return scalar("claim_agreed_plan_start($1,$2,$3,'pm',$4,7999,'',$5,$6,$7)", [f.card, generation, randomUUID(), purpose, holder, version, seen], on);
  };
  const starts = async (f) => (await db.query("select generation, state, notice_version from plan_starts where card_setup_id=$1 order by generation", [f.card])).rows;
  const finish = (f, state = "started", generation = 1) => scalar("finish_plan_start($1,$2,$3,$4,$5,false)",
    [f.card, generation, state, state === "refused" ? null : "sub_" + randomUUID(), state === "started" ? new Date() : null]);
  const rows = async (f) => (await db.query("select * from maya_notice_acceptances where parent_id=$1 order by notice_version", [f.p])).rows;
  const agree = (f, version = NOW) => scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, version]);
  const withdraw = (f) => scalar("withdraw_maya_notice($1)", [f.p]);
  const read = (f, version = NOW, on = db) => scalar("read_maya_memory($1,$2,$3,'v1')", [f.p, f.c, version], on);
  const choose = (f, revision, action, version = NOW) => scalar("save_maya_memory($1,$2,$3,'v1',$4,$5,'auto')", [f.p, f.c, version, revision, action]);
  const settings = async (f) => (await db.query("select * from maya_memory.settings where child_id=$1", [f.c])).rows[0];
  const carry = (apply = false, expect = null, live = NOW) => scalar("carry_over_maya_notice('[]'::jsonb,$1,$2,$3)", [live, apply, expect]);
  const preview = (f, version = NOW, generation = 2) => scalar("preview_plan_restart($1,$2,$3,$4)", [f.p, f.card, generation, version]);
  const restart = async (f, generation = 2, version = NOW) => {
    await claim(f, { purpose: "restart", generation, version, seen: await preview(f, version, generation) });
    assert.equal(await finish(f, "started", generation), true);
  };
  const started = async (plan = null, at = "2 days") => {
    const f = await family(plan);
    await saveCard(f, "cs_" + f.card);
    await db.query("alter table plan_starts disable trigger bind_plan_start_agreement");
    await db.query(`insert into plan_starts(card_setup_id,generation,parent_id,start_key,payment_method_id,purpose,monthly_cents,family_terms,state,started_at,finished_at,subscription_id,before_agreements)
      values($1,1,$2,$3,'pm','initial',7999,true,'started',now() - $4::interval,now() - $4::interval,'sub_old',true)`, [f.card, f.p, randomUUID(), at]);
    await db.query("alter table plan_starts enable trigger bind_plan_start_agreement");
    return f;
  };
  const sibling = async (f) => {
    const kid = { p: f.p, c: randomUUID(), card: randomUUID() };
    await db.query("insert into children(id,parent_id) values($1,$2)", [kid.c, f.p]);
    await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values($1,$2,$3,$4)", [kid.card, f.p, kid.c, "cus_" + kid.card]);
    return kid;
  };
  const waits = async (work, waiter = db) => {
    work.catch(() => {});
    for (const end = Date.now() + 3000; Date.now() < end; await delay(10)) {
      if (await scalar("cardinality(pg_blocking_pids($1)) > 0", [waiter.processID], waiter === db ? peer : db)) return;
    }
    assert.fail("expected the other connection to wait");
  };
  const blockedOrDone = (work, waiter = db) => Promise.race([work.catch(() => {}), waits(work, waiter)]);
  const broken = async (code, run) => {
    await db.query(`create function break_agreement() returns trigger language plpgsql as $$ begin raise exception 'broken' using errcode = '${code}'; end $$;
      create trigger break_agreement before insert on maya_notice_acceptances for each row execute function break_agreement()`);
    try { await run(); } finally { await db.query("drop function break_agreement() cascade"); }
  };
  const agreedStart = { basis: "plan_start" };

  const cases = {
    "a saved card is no agreement until the plan starts, and then the original times count": async () => {
      const f = await family();
      await show(f, "cs_start", NOW);
      const clicked = new Date(Date.now() + 5);
      await saveCard(f, "cs_start", clicked);
      const holder = randomUUID();
      await claim(f, { holder });
      assert.deepEqual(await rows(f), []);
      assert.equal(await scalar("refuse_plan_start($1,1,$2)", [f.card, holder]), true);
      assert.deepEqual(await rows(f), [], "a refused payment is no agreement");
      await claim(f, { generation: 2 });
      await delay(10);
      await finish(f, "started", 2);
      const [row] = await rows(f);
      assert.partialDeepStrictEqual(row, { ...agreedStart, notice_version: NOW, accepted_by: f.p });
      assert.equal(+row.accepted_at, +clicked);
      await finish(f, "started", 2);
      await db.query("update plan_starts set state='started' where card_setup_id=$1 and generation=2", [f.card]);
      assert.deepEqual(await rows(f), [row], "a repeat changes nothing");
    },
    "an agreement is never older than the page that showed the notice": async () => {
      const f = await family();
      await show(f, "cs_opened", NOW);
      await saveCard(f, "cs_opened", new Date(Date.now() - 60_000));
      await claim(f);
      await finish(f);
      const [row] = await rows(f);
      assert.equal(+row.accepted_at, +await scalar("(select shown_at from maya_notice_checkouts where session_id='cs_opened')"));
    },
    "a listed request counts from the time the parent asked": async () => {
      const ask = async (f) => { f.asked = await scalar("clock_timestamp()::text"); await delay(5); };
      const run = (list, expect) => scalar("carry_over_maya_notice($1::jsonb,$2,true,$3)", [JSON.stringify(list.map((f) => ({ parent: f.p, asked_at: f.asked }))), NOW, expect]);
      const [earlier, page, screen, gone, today] = [await family("paying"), await family("paying"), await started("paying"), await family("paying"), await family("paying")];
      await agree(gone);
      await agree(today);
      for (const f of [earlier, page, screen, gone, today]) await ask(f);
      await agree(earlier, MEMORY);
      await agree(today);
      assert.equal((await read(earlier, MEMORY)).enabled, true);
      const kid = await sibling(page);
      await show(kid, "cs_after_asking", NOW);
      const seen = await preview(screen);
      const { added, to_add: due } = await run([earlier, page, screen, gone, today], 1);
      assert.deepEqual([due, added], [1, 1], "only the family that agreed again after it asked, to an earlier notice");
      assert.equal((await read(earlier)).enabled, true, "its memory stays visible");
      assert.deepEqual([await rows(gone), (await rows(today)).map((r) => r.basis)], [[], ["agreed"]]);
      await saveCard(kid, "cs_after_asking");
      await claim(kid);
      await finish(kid);
      await claim(screen, { purpose: "restart", generation: 2, seen });
      await finish(screen, "started", 2);
      for (const f of [page, screen]) assert.deepEqual((await rows(f)).map((r) => [r.notice_version, r.basis]), [[NOW, "plan_start"]], "a plan chosen after the request turns Maya on");
      const marks = (await db.query("select parent_id, withdrawn_at::text at from maya_notice_withdrawals")).rows;
      assert.deepEqual(new Map(marks.map((m) => [m.parent_id, m.at])), new Map([earlier, page, screen, gone, today].map((f) => [f.p, f.asked])));
      const twice = await run([gone, { ...gone, asked: "2026-01-01T00:00:00Z" }], 0);
      assert.equal(twice.turned_off, 1);
      assert.equal(await scalar("(select withdrawn_at::text from maya_notice_withdrawals where parent_id=$1)", [gone.p]), gone.asked, "the latest request counts");
      await assert.rejects(scalar("withdraw_maya_notice($1, now() + interval '1 hour')", [gone.p]), { code: "22023" });
      const between = await family("paying"), old = { ...between, asked: "2026-01-01T00:00:00Z" };
      await agree(between, MEMORY);
      await ask(between);
      assert.equal((await run([between, old], 0)).turned_off, twice.turned_off + 1, "a family that asked again after it agreed is off");
      assert.equal(await scalar("(select withdrawn_at::text from maya_notice_withdrawals where parent_id=$1)", [between.p]), between.asked);
      await scalar("withdraw_maya_notice($1,$2)", [earlier.p, earlier.asked]);
      assert.deepEqual((await rows(earlier)).map((r) => r.basis).sort(), ["agreed", "carried_over"], "an older request that is recorded late does not end what the family has now");
    },
    "no first plan starts without the parent's own agreement to the notice of today": async () => {
      const ways = {
        "a page from the earlier site": { page: null },
        "a page with an earlier notice": { page: MEMORY },
        "only the page that did not save the card names the notice": { page: null, other: NOW },
        "the parent agreed to an earlier notice": { page: null, before: (f) => agree(f, MEMORY) },
        "the family was only carried over": { page: null, before: async (f) => {
          await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,'paying',now())", [(await sibling(f)).c, f.p]);
          assert.equal((await carry(true, 1)).added, 1);
        } },
        "the parent agreed and then turned Maya off": { page: null, before: async (f) => { await agree(f); await withdraw(f); } },
        "a page with the notice of today": { page: NOW, open: true },
        "I agree after a page from the earlier site": { page: null, before: agree, open: true },
        "I agree after a page with an earlier notice": { page: MEMORY, before: agree, open: true },
        "a sibling's plan agreed for the family": { page: null, open: true, before: async (f) => {
          const kid = await sibling(f);
          await show(kid, "cs_kid", NOW);
          await saveCard(kid, "cs_kid");
          await claim(kid);
          await finish(kid);
        } },
      };
      for (const [name, { page, other, before, open = false }] of Object.entries(ways)) {
        const f = await family();
        await show(f, "cs_way", page);
        if (other) await show(f, "cs_other_way", other);
        await saveCard(f, "cs_way");
        await before?.(f);
        const agreed = await rows(f);
        assert.deepEqual(await scalar("cards_waiting_for_notice($1,$2)", [f.p, NOW]), open ? [] : [f.card], name);
        if (open) {
          assert.equal((await claim(f)).claim, "held", name);
          assert.equal(await finish(f), true, name);
          assert((await rows(f)).some((r) => r.notice_version === NOW && r.basis !== "carried_over"), name);
          assert.deepEqual(await scalar("cards_waiting_for_notice($1,$2)", [f.p, NOW]), [], name);
        } else {
          await assert.rejects(claim(f), /plan_start_not_agreed/, name);
          assert.deepEqual([await starts(f), await rows(f)], [[], agreed], name);
          assert.equal(await scalar("(select count(*)::int from family_plan_windows where parent_id=$1 and not released and not confirmed)", [f.p]), 0, name);
          await agree(f);
          assert.equal((await claim(f)).claim, "held", `${name}: the parent can agree afterwards`);
        }
        await db.query("delete from parents where id=$1", [f.p]);
      }
    },
    "the functions of the site before this one cannot create a start": async () => {
      const f = await family();
      await show(f, "cs_old_site", NOW);
      await saveCard(f, "cs_old_site");
      await assert.rejects(scalar("admit_family_plan_start($1,1,'k','pm','initial',7999,'')", [f.card]), /plan_start_not_agreed/);
      await assert.rejects(scalar("claim_plan_start($1,1,'k','pm','initial',7999,'',$2)", [f.card, randomUUID()]), /plan_start_not_agreed/);
      await claim(f);
      await assert.rejects(db.query("update plan_starts set notice_version=null where card_setup_id=$1", [f.card]), { code: "23514" });
      const paid = await started();
      await assert.rejects(scalar("claim_plan_start($1,2,'r','pm','restart',7999,'',$2)", [paid.card, randomUUID()]), /plan_start_not_agreed/);
      assert.deepEqual(await starts(paid), [{ generation: 1, state: "started", notice_version: null }]);
    },
    "another plan found at Stripe is no agreement": async () => {
      const f = await family();
      await show(f, "cs_other", NOW);
      await saveCard(f, "cs_other");
      await claim(f);
      await assert.rejects(finish(f, "other"), /plan_start_unresolved/);
      assert.deepEqual([await rows(f), (await starts(f))[0].state], [[], "open"]);
    },
    "only a saved card without a plan waits for the notice": async () => {
      const waiting = async (f) => scalar("cards_waiting_for_notice($1,$2)", [f.p, NOW]);
      const subscribed = await family("ended"), saved = await family("not_started");
      for (const f of [subscribed, saved]) await saveCard(f, "cs_" + f.card);
      assert.deepEqual([await waiting(await started()), await waiting(subscribed), await waiting(await family()), await waiting(saved)], [[], [], [], [saved.card]]);
    },
    "a withdrawal between the page and the start keeps Maya off": async () => {
      const f = await family();
      await show(f, "cs_withdrawn", NOW);
      await saveCard(f, "cs_withdrawn");
      await withdraw(f);
      await claim(f);
      await finish(f);
      assert.deepEqual(await rows(f), []);
      const g = await family();
      await show(g, "cs_pressed_after", NOW);
      await withdraw(g);
      await delay(5);
      await saveCard(g, "cs_pressed_after");
      await claim(g);
      await finish(g);
      assert.deepEqual((await rows(g)).map((r) => r.basis), ["plan_start"], "a page opened before it and used after it is the later choice");
    },
    "a restart counts from the moment the parent pressed, whatever happens around it": async () => {
      const ways = {
        "pressed before the withdrawal": { order: ["press", "withdraw", "claim"], on: false },
        "claimed before the withdrawal": { order: ["press", "claim", "withdraw"], on: false },
        "opened before the withdrawal and pressed after it": { order: ["withdraw", "press", "claim"], on: true },
        "pressed again after the withdrawal while the first press waits": { order: ["press", "claim", "withdraw", "press"], on: true },
      };
      for (const [name, { order, on }] of Object.entries(ways)) {
        const f = await started(), seen = await preview(f);
        let at;
        const steps = {
          press: async () => { at = await scalar("clock_timestamp()::text"); assert.equal(await press(f, seen, at), true); }, withdraw: () => withdraw(f),
          claim: () => claim(f, { purpose: "restart", generation: 2, seen, pressed: true }),
        };
        for (const step of order) await steps[step]();
        await finish(f, "started", 2);
        const got = (await db.query("select accepted_at::text at from maya_notice_acceptances where parent_id=$1", [f.p])).rows.map((r) => r.at);
        assert.deepEqual(got, on ? [at] : [], name);
      }
      const f = await started(), seen = await preview(f), time = () => scalar("(select pressed_at from maya_notice_restarts where id=$1)", [seen]);
      await assert.rejects(claim(f, { purpose: "restart", generation: 2, seen, pressed: true }), /plan_start_not_agreed/, "a screen nobody confirmed");
      await assert.rejects(scalar("press_plan_restart($1,$2,null)", [f.p, seen]), { code: "22023" });
      assert.equal(await press({ p: (await started()).p }, seen), false, "another family");
      assert.equal(await time(), null);
      await press(f, seen, new Date(Date.now() + 3_600_000));
      const last = await time();
      assert(last <= await scalar("clock_timestamp()"), "never in the future");
      await press(f, seen, new Date(0));
      assert.deepEqual(await time(), last, "never moves back");
      const early = await started(), screen = await preview(early);
      await press(early, screen, new Date(0));
      assert.equal(await scalar("(select pressed_at = shown_at from maya_notice_restarts where id=$1)", [screen]), true, "never before the screen");
      const others = await started(), mine = await preview(others), foreign = [await preview(others, MEMORY), await preview(others, NOW, 3)];
      await claim(others, { purpose: "restart", generation: 2, seen: mine });
      await withdraw(others);
      for (const screen of foreign) await press(others, screen);
      await finish(others, "started", 2);
      assert.deepEqual(await rows(others), [], "a press on a screen for another start or notice does not count for this one");
    },
    "the time is when the parent acted, not when a waiting request got its turn": async () => {
      const held = async (first, second) => {
        const f = await family();
        await peer.query("begin");
        await peer.query("select pg_advisory_xact_lock(hashtextextended('maya_notice:' || $1::text, 0))", [f.p]);
        const waiting = first(f);
        await waits(waiting);
        await scalar(second, [f.p], peer);
        await peer.query("commit");
        return [await waiting, (await rows(f)).length];
      };
      assert.deepEqual(await held((f) => withdraw(f), `accept_maya_notice($1,'${NOW}',$1,'agreed',clock_timestamp())`), [true, 1], "the parent agreed after asking to turn Maya off");
      assert.deepEqual(await held((f) => scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, NOW]), "withdraw_maya_notice($1)"), ["withdrawn", 0], "the parent asked after agreeing");
      const f = await family(), at = await scalar("clock_timestamp()::text");
      await scalar("withdraw_maya_notice($1,$2)", [f.p, at]);
      assert.equal(await scalar("accept_maya_notice($1,$2,$1,'plan_start',$3)", [f.p, NOW, at]), "withdrawn", "off wins at the same moment");
    },
    "an agreement that arrives late counts from the press, before or after a withdrawal and through carry-over": async () => {
      const agreeAt = (f, at) => scalar("accept_maya_notice($1,$2,$1,'agreed',$3)", [f.p, NOW, at]);
      const off = (f, at) => scalar("withdraw_maya_notice($1,$2)", [f.p, at]);
      const carried = (f, at) => scalar("carry_over_maya_notice($1::jsonb,$2,true,0)", [JSON.stringify([{ parent: f.p, asked_at: at }]), NOW]);
      const orders = {
        "withdrawal first": async (f, press, ask) => { await off(f, ask); await agreeAt(f, press); },
        "agreement first": async (f, press, ask) => { await agreeAt(f, press); await off(f, ask); },
        "withdrawal in the carry-over": async (f, press, ask) => { await agreeAt(f, press); await carried(f, ask); },
      };
      for (const [name, run] of Object.entries(orders)) for (const on of [false, true]) {
        const f = await family("paying");
        const [first, second] = (await db.query("select (clock_timestamp() - interval '2 minutes')::text a, (clock_timestamp() - interval '1 minute')::text b")).rows.map((r) => [r.a, r.b])[0];
        await (on ? run(f, second, first) : run(f, first, second));
        const kept = await rows(f);
        assert.equal(kept.length, on ? 1 : 0, `${name}, pressed ${on ? "after" : "before"} the request to turn Maya off`);
        if (on) assert.equal(+kept[0].accepted_at, Date.parse(second.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")), name);
        const memory = await read(f);
        assert.equal(memory.notice ?? memory.enabled, on, name);
        await db.query("delete from parents where id=$1", [f.p]);
      }
      const early = await family();
      assert.equal(await agreeAt(early, new Date(Date.now() + 3_600_000)), "saved");
      assert((await rows(early))[0].accepted_at <= await scalar("clock_timestamp()"), "never in the future");
      await withdraw(early);
      assert.deepEqual(await rows(early), [], "a press from the future cannot outlive a withdrawal");
    },
    "a restart screen stays good until its start is used up, however old it is": async () => {
      const f = await started(), old = await preview(f);
      await db.query("update maya_notice_restarts set shown_at = shown_at - interval '25 hours' where id=$1", [old]);
      await preview(f);
      assert.equal((await claim(f, { purpose: "restart", generation: 2, seen: old })).claim, "held");
    },
    "a restart needs the screen of its own family, card, generation and notice": async () => {
      const f = await started(), other = await started();
      const seen = await preview(f), older = await preview(f, MEMORY), next = await preview(f, NOW, 3), foreign = await preview(other);
      for (const [name, asked] of Object.entries({ "no screen": {}, "an unknown screen": { seen: randomUUID() }, "an earlier notice": { seen: older },
        "another generation": { seen: next }, "another family": { seen: foreign }, "the notice moved on": { seen, version: "2027-01-01" }, "no notice": { seen, version: null } })) {
        await assert.rejects(claim(f, { purpose: "restart", generation: 2, ...asked }), /plan_start_not_agreed/, name);
      }
      assert.equal(await preview({ p: other.p, card: f.card }), null);
      assert.equal((await starts(f)).length, 1);
      assert.equal((await claim(f, { purpose: "restart", generation: 2, seen })).claim, "held");
    },
    "two restarts at the same moment: one start, with the agreement it was made with": async () => {
      const f = await started();
      const [mine, yours] = [await preview(f), await preview(f)];
      const holder = randomUUID();
      await peer.query("begin");
      const first = await claim(f, { purpose: "restart", generation: 2, seen: mine, holder }, peer);
      const late = claim(f, { purpose: "restart", generation: 2, seen: yours });
      await waits(late);
      await peer.query("commit");
      assert.deepEqual([first.claim, (await late).claim], ["held", "busy"]);
      const shown = await scalar("(select shown_at from maya_notice_restarts where id=$1)", [mine]);
      assert.deepEqual(await scalar("(select notice_shown_at from plan_starts where card_setup_id=$1 and generation=2)", [f.card]), shown);
      await peer.query("begin");
      assert.equal(await scalar("refuse_plan_start($1,2,$2)", [f.card, holder], peer), true);
      const next = claim(f, { purpose: "restart", generation: 3, seen: yours });
      await blockedOrDone(next);
      await peer.query("commit");
      await assert.rejects(next, /plan_start_not_agreed|plan_start_generation_gap/, "an agreement to start 2 never pays for start 3");
      assert.deepEqual(await starts(f), [{ generation: 1, state: "started", notice_version: null }, { generation: 2, state: "refused", notice_version: NOW }]);
      assert.deepEqual(await rows(f), []);
    },
    "when the notice changes, an unsent start is withdrawn and a sent one only waits for its answer": async () => {
      const make = { restart: started, initial: async () => {
        const f = await family();
        await show(f, "cs_moves", MEMORY);
        await saveCard(f, "cs_moves");
        return f;
      } };
      const idle = (f) => db.query("update plan_starts set claimed_at = claimed_at - interval '61 seconds' where card_setup_id=$1 and claimed_at is not null", [f.card]);
      for (const [purpose, ready] of Object.entries(make)) {
        for (const sent of [false, true]) {
          const name = `${purpose}, ${sent ? "sent" : "not sent"}`, f = await ready(), holder = randomUUID();
          const generation = purpose === "restart" ? 2 : 1;
          const seen = purpose === "restart" ? await preview(f, MEMORY, generation) : null;
          await claim(f, { purpose, generation, version: MEMORY, seen, holder });
          if (sent) assert.equal(await scalar("send_plan_start($1,$2,$3)", [f.card, generation, holder]), true);
          await idle(f);
          const again = claim(f, { purpose, generation });
          if (sent) {
            await assert.rejects(again, /plan_start_agreed_earlier/, name);
            assert.equal(await scalar("(select claim from plan_starts where card_setup_id=$1 and generation=$2)", [f.card, generation]), holder, `${name}: the first request can still settle it`);
            assert.equal(await finish(f, "started", generation), true);
            assert.deepEqual((await rows(f)).map((r) => r.notice_version), [MEMORY], `${name}: it counts for the notice the parent saw`);
          } else {
            assert.equal((await again).claim, "withdrawn", name);
            await assert.rejects(claim(f, { purpose, generation: generation + 1 }), /plan_start_not_agreed/, name);
            assert.equal((await starts(f)).at(-1).state, "refused");
            if (purpose === "restart") await restart(f, generation + 1);
            else {
              await agree(f);
              assert.equal((await claim(f, { generation: generation + 1 })).claim, "held");
            }
          }
          await db.query("delete from parents where id=$1", [f.p]);
        }
      }
    },
    "a plan is not recorded as started before its agreement is saved": async () => {
      const f = await family();
      await show(f, "cs_broken", NOW);
      await saveCard(f, "cs_broken");
      await claim(f);
      for (const code of ["40P01", "P0001"]) {
        await broken(code, async () => { await assert.rejects(finish(f), { code }); });
        assert.deepEqual([(await starts(f))[0].state, await rows(f)], ["open", []]);
      }
      assert.equal(await finish(f), true);
      assert.equal((await rows(f)).length, 1);
    },
    "memory that a parent agreed to survives the new notice in every order": async () => {
      const kept = {
        "never agreed": {}, "only an older notice": { version: OLD }, "memory on": { version: MEMORY }, "memory agreed, not read yet": { version: MEMORY, unread: true },
        "a preference": { version: MEMORY, choice: "preference" }, "cleared": { version: MEMORY, choice: "clear" }, "turned off": { version: MEMORY, choice: "disable" },
      };
      const steps = {
        restart, agree, read,
        carry: async () => { const { to_add: due } = await carry(); await carry(true, due); },
        start: async (f) => {
          const kid = await sibling(f), session = "cs_" + kid.card;
          await show(kid, session, NOW);
          await saveCard(kid, session);
          await claim(kid);
          await finish(kid);
        },
      };
      const orders = [["carry", "read"], ["read", "carry"]];
      for (const real of ["restart", "start", "agree"]) {
        orders.push([real, "carry", "read"], [real, "read", "carry"], ["carry", real, "read"], ["carry", "read", real], ["read", real, "carry"], ["read", "carry", real]);
      }
      const wrong = [];
      for (const [name, { version, choice, unread }] of Object.entries(kept)) {
        for (const order of orders) {
          const f = await started("paying");
          await db.query("update children set learning_styles = '{pictures}', learning_updated_at = now() - interval '1 day' where id=$1", [f.c]);
          await db.query("insert into child_profiles(child_id,parent_id,profile) values($1,$2,$3)", [f.c, f.p, { assessment: {
            completedAt: new Date(Date.now() - 86_400_000).toISOString(), profile: { behaviour: { unreliable: false }, standards: [{ code: "3.OA.1", total: 4, correct: 3 }] } } }]);
          if (version) await agree(f, version);
          if (version === MEMORY && !unread) {
            const first = await read(f, MEMORY);
            if (choice) await choose(f, first.revision, choice, MEMORY);
          }
          const before = await settings(f);
          for (const step of order) await steps[step](f);
          const now = await read(f), after = await settings(f);
          const told = order.some((step) => ["restart", "start", "agree"].includes(step));
          const expected = {
            enabled: choice === "disable" ? false : version === MEMORY || told,
            preference: before?.preference ?? "auto", cleared: before?.cleared_at ?? null,
            history: choice === "disable" || (version !== MEMORY && !told) ? undefined : choice !== "clear",
          };
          const got = { enabled: now?.enabled, preference: after.preference, cleared: after.cleared_at, history: now?.enabled ? now.assessment !== null && now.styles !== null : undefined };
          try { assert.deepEqual(got, expected); } catch { wrong.push(`${name}: ${order.join(", ")}: ${JSON.stringify(got)}`); }
          await db.query("delete from parents where id=$1", [f.p]);
        }
      }
      assert.deepEqual(wrong, []);
    },
    "memory waits for the parent, and a parent's own choice always wins": async () => {
      const kin = async (prepare = async () => {}) => {
        const f = await family("paying");
        await prepare(f);
        await carry(true, 1);
        return f;
      };
      const waiting = await kin();
      const first = await read(waiting);
      assert.equal(first.enabled, false);
      await agree(waiting, OLD);
      assert.equal((await read(waiting)).enabled, false, "an older notice said nothing about memory");
      const on = await choose(waiting, first.revision, "enable");
      await choose(waiting, on, "disable");
      await agree(waiting);
      assert.equal((await read(waiting)).enabled, false, "a parent who turned memory off keeps it off");
      const off = await kin(async (f) => { await agree(f, MEMORY); await choose(f, (await read(f, MEMORY)).revision, "disable", MEMORY); });
      await agree(off);
      assert.equal((await read(off)).enabled, false);
      const back = await kin();
      await read(back);
      await withdraw(back);
      await agree(back);
      assert.equal((await read(back)).enabled, true, "waiting is not a choice, so a new agreement starts memory");
    },
    "an agreement in progress and a first read cannot miss each other": async () => {
      const f = await family("paying");
      await carry(true, 1);
      await peer.query("begin");
      assert.equal((await read(f, NOW, peer)).enabled, false);
      const pending = agree(f);
      await waits(pending);
      await peer.query("commit");
      assert.equal(await pending, "saved");
      assert.equal((await read(f)).enabled, true);
    },
    "after a withdrawal memory starts again only with a new agreement, and never with the old history": async () => {
      const again = { restart, agree, start: async (f) => {
        const kid = await sibling(f), session = "cs_" + kid.card;
        await show(kid, session, NOW);
        await saveCard(kid, session);
        await claim(kid);
        await finish(kid);
      } };
      for (const [name, step] of Object.entries(again)) {
        for (const off of [false, true]) {
          const f = await started("paying");
          await agree(f, MEMORY);
          if (off) await choose(f, (await read(f, MEMORY)).revision, "disable", MEMORY);
          else await read(f, MEMORY);
          await withdraw(f);
          assert.equal((await carry(true, 0)).added, 0);
          assert.equal((await read(f)).notice, false, name);
          await delay(5);
          const { at } = (await db.query("select clock_timestamp() as at")).rows[0];
          await step(f);
          assert.equal((await carry(true, 0)).added, 0);
          assert.equal((await read(f)).enabled, !off, `${name}, off ${off}`);
          assert((await settings(f)).cleared_at >= at, name);
          await db.query("delete from parents where id=$1", [f.p]);
        }
      }
    },
    "an agreement to an earlier memory notice and a first read of the new one cannot miss each other": async () => {
      for (const first of ["read", "agree"]) {
        const f = await family("paying");
        await carry(true, 1);
        await peer.query("begin");
        await (first === "read" ? read(f, NOW, peer) : scalar("accept_maya_notice($1,$2,$1,'agreed',clock_timestamp())", [f.p, MEMORY], peer));
        const second = first === "read" ? agree(f, MEMORY) : read(f);
        await blockedOrDone(second);
        await peer.query("commit");
        await second;
        assert.partialDeepStrictEqual(await settings(f), { enabled: true, waiting: false }, `${first} first`);
        await db.query("delete from parents where id=$1", [f.p]);
      }
    },
    "carry-over reads the clock after it waited for the plan": async () => {
      const f = await family("paying");
      await db.query("update child_plan_states set kind='ending', ends_at=clock_timestamp() + interval '700 milliseconds' where child_id=$1", [f.c]);
      await peer.query("begin");
      await peer.query("select 1 from child_plan_states where child_id=$1 for update", [f.c]);
      const pending = carry(true, 1);
      await waits(pending);
      await delay(800);
      await peer.query("commit");
      assert.partialDeepStrictEqual(await pending, { to_add: 1, added: 0, skipped: 1 });
      assert.deepEqual(await rows(f), []);
    },
    "carry-over checks the plan again under its locks and reports who was skipped": async () => {
      const ends = await family("paying"), stays = await family("paying");
      await peer.query("begin");
      await peer.query("update child_plan_states set kind='ended', ends_at=now() where child_id=$1", [ends.c]);
      const pending = carry(true, 2);
      await waits(pending);
      await peer.query("commit");
      assert.partialDeepStrictEqual(await pending, { to_add: 2, added: 1, skipped: 1 });
      assert.deepEqual([(await rows(ends)).length, (await rows(stays)).length], [0, 1]);
    },
    "carry-over leaves out children and families that wait for deletion": async () => {
      const child = await family("paying"), whole = await family("paying"), queued = await family("paying");
      await db.query("insert into child_deletions(child_id) values($1)", [child.c]);
      await db.query("insert into family_deletions(parent_id) values($1)", [whole.p]);
      await db.query("update parents set deletion_requested_at=now() where id=$1", [queued.p]);
      assert.partialDeepStrictEqual(await carry(), { on_plan: 0, to_add: 0 });
    },
    "carry-over writes only while the live site uses the same notice": async () => {
      const f = await family("paying");
      for (const live of [null, MEMORY, "2027-01-01"]) await assert.rejects(carry(true, 1, live), { code: "22023" });
      assert.deepEqual(await rows(f), []);
      assert.equal((await carry(false, null, null)).to_add, 1, "counting needs no live site");
      assert.equal((await carry(true, 1)).added, 1);
    },
    "carry-over counts test, paused and unpaid families apart": async () => {
      const test = await family("paying"), both = await family("paused"), mixed = await family("paused");
      await family("payment_failed");
      const admin = await family("paying");
      await db.query("insert into test_accounts(parent_id) values($1),($2)", [test.p, both.p]);
      await db.query("insert into admin_users(user_id) values($1)", [admin.p]);
      const sibling = randomUUID();
      await db.query("insert into children(id,parent_id) values($1,$2)", [sibling, mixed.p]);
      await db.query("insert into child_plan_states(child_id,parent_id,kind,read_at) values($1,$2,'paying',now())", [sibling, mixed.p]);
      await agree(test);
      assert.partialDeepStrictEqual(await carry(), { on_plan: 5, on_plan_test: 3, on_plan_only_paused: 1, on_plan_payment_failed: 1,
        to_add: 4, to_add_test: 2, to_add_only_paused: 1, to_add_payment_failed: 1 });
      await db.query("delete from admin_users");
    },
    "an older notice cannot read or reset memory that follows a newer one": async () => {
      const f = await family();
      await agree(f, MEMORY);
      await agree(f, NOW);
      const first = await read(f);
      assert.equal(first.enabled, true);
      const kept = await settings(f);
      assert.equal(await read(f, MEMORY), null);
      assert.deepEqual(await settings(f), kept);
      const g = await family();
      await agree(g, MEMORY);
      await agree(g, NOW);
      await peer.query("begin");
      await read(g, NOW, peer);
      const late = read(g, MEMORY);
      await waits(late);
      await peer.query("commit");
      assert.equal(await late, null);
      assert.equal((await settings(g)).notice, NOW);
    },
  };
  const failures = [];
  for (const [name, run] of Object.entries(cases)) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue;
    await db.query("delete from parents");
    try { await run(); } catch (error) {
      failures.push(`${name}: ${error.message.split("\n").slice(0, 6).join(" ")}`);
      for (const on of [peer, db]) await on.query("rollback").catch(() => {});
    }
  }
  assert.deepEqual(failures, []);
}

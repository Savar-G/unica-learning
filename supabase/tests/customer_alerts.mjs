import assert from 'node:assert/strict';
import { Client } from 'pg';

const CHANGE = '20261227093000_customer_alerts.sql';
const SCANS = '20261230052225_scan_activity_alerts.sql';
const JOB_ALERTS = '20261120035121_workbook_job_alerts.sql';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export default async function checkCustomerAlerts({ db: host, migration }) {
  const database = 'customer_alerts_test';
  const db = new Client({ host: host.host, port: host.port, user: host.user, database });
  await host.query(`create database ${database}`);
  try {
    await db.connect();
    await db.query(`
      do $$ declare r text; begin
        foreach r in array array['anon', 'authenticated', 'service_role'] loop
          if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
        end loop;
      end $$;
      create schema cron; create table cron.calls(name text, schedule text, command text);
      create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.calls values(a,b,c); select 1::bigint $$;
      create table parents(id uuid primary key, name text, created_at timestamptz default now()-interval '9 days', deletion_requested_at timestamptz);
      create table children(id uuid primary key, parent_id uuid references parents on delete cascade, first_name text, grade smallint, created_at timestamptz default now()-interval '9 days');
      create table admin_users(user_id uuid primary key); create table test_accounts(parent_id uuid primary key);
      create table child_deletions(child_id uuid primary key); create table family_deletions(parent_id uuid primary key);
      create table waitlist_joins(id uuid, parent_id uuid, child_id uuid, created_at timestamptz);
      create table assessment_waitlist(email text, grade int, created_at timestamptz);
      create table assessment_v2_attempts(id uuid primary key, parent_id uuid, child_id uuid, grade int, status text, started_at timestamptz default now(), last_answer_at timestamptz, completed_at timestamptz);
      create table assessment_v2_answers(attempt_id uuid, answered_at timestamptz);
      create table assessments(id uuid primary key, parent_id uuid, child_id uuid, grade smallint, status text, created_at timestamptz default now(), last_answer_at timestamptz, completed_at timestamptz);
      create table answers(assessment_id uuid, created_at timestamptz);
      create table report_events(id bigserial, report_key uuid, event text, created_at timestamptz); create table report_event_keys(attempt_id uuid, report_key uuid);
      create table report_retries(assessment_id uuid, gave_up_at timestamptz);
      create table card_setups(id uuid primary key, parent_id uuid, child_id uuid, card_saved_at timestamptz);
      create table card_setup_alerts(id uuid, parent_id uuid, child_id uuid, created_at timestamptz, resolved_at timestamptz);
      create table plan_starts(card_setup_id uuid, generation int, purpose text, state text, parent_id uuid, started_at timestamptz, finished_at timestamptz);
      create table plan_control_operations(id uuid, kind text, state text, weeks int, parent_id uuid, child_id uuid, finished_at timestamptz);
      create table child_plan_states(child_id uuid primary key, parent_id uuid, kind text, event_id text, event_at timestamptz);
      create table workbooks(id uuid primary key, number int);
      create table scan_photos(id uuid primary key, parent_id uuid, child_id uuid, workbook_id uuid, page_id uuid, state text, sent_at timestamptz,
        created_at timestamptz default now(), expires_at timestamptz default now()+interval '90 days', send_undone_at timestamptz,
        terminal_at timestamptz, reject_reason text, photo_check jsonb, printed_revision text default 'v1');
      create table scan_marking_jobs(photo_id uuid primary key, state text, blocked_reason text, created_at timestamptz default now());
      create table scan_marking_items(workbook_id uuid, child_id uuid, page_id uuid, observation jsonb, expected jsonb, model text,
        printed_revision text default 'v1', evidence_at timestamptz default now(), id uuid default gen_random_uuid());
      create table scan_calibrations(photo_id uuid primary key, state text, result jsonb, finished_at timestamptz default now(), printed_revision text default 'v1');
      create table scan_mark_changes(id bigserial, parent_id uuid, child_id uuid, item_id uuid, actor text, changed_at timestamptz default now());
      create view customer_activity_history as
        select 'photo:'||id as key, created_at as at, parent_id, child_id, workbook_id, 'scan' as type, 'parent' as actor,
          null::uuid actor_id, 'Photo upload recorded' as label, '/admin/scans' as href, null::text as note from scan_photos
        union all select 'account:'||id, created_at, id, null, null, 'account', 'parent', null, 'Account', '/', null from parents;
      create table scan_manual_reviews(photo_id uuid, parent_id uuid, requested_at timestamptz, placed_at timestamptz, dismissed_at timestamptz);
      create table workbook_delivery_receipts(workbook_id uuid, parent_id uuid, child_id uuid, number int, delivered_at timestamptz, recorded_at timestamptz);
      create table workbook_scan_receipts(workbook_id uuid);
      create table maya_calls(id uuid, parent_id uuid, child_id uuid, status text, kind text, mode text, outcome_reason text, child_turns int, connected_seconds int, call_seconds int, ended_at timestamptz, flag text, flagged_at timestamptz);
      create table feedback(id uuid, parent_id uuid, child_id uuid, product text, created_at timestamptz);
      create table workbook_runs(id uuid, child_id uuid, runner text, status text, created_at timestamptz default now(), heartbeat_at timestamptz, finished_at timestamptz, stopped_by_email text);
      create table workbook_edits(id uuid, child_id uuid, runner text, status text, created_at timestamptz default now(), heartbeat_at timestamptz, finished_at timestamptz);
      create table workbook_first_pages(like workbook_edits); create table workbook_workers(note text, seen_at timestamptz);
      create function fence_family_write() returns trigger language plpgsql as $$ begin return new; end $$;
      create function fence_child_delete_write() returns trigger language plpgsql as $$ begin return new; end $$;
      insert into parents(id,name) values('${id(1)}','Priya Sharma'),('${id(2)}','Savar Test'),('${id(3)}','Renewing Parent');
      insert into children(id,parent_id,first_name,grade) values('${id(11)}','${id(1)}','Arjun',4),('${id(12)}','${id(2)}','Robo',5),('${id(13)}','${id(3)}','Kai',5);
      insert into test_accounts values('${id(2)}');
      insert into child_plan_states values('${id(13)}','${id(3)}','paying','evt_old',now()-interval '1 day');
      insert into feedback values('${id(900)}','${id(1)}','${id(11)}','maya',now()-interval '1 hour');
    `);
    await db.query(migration(JOB_ALERTS));
    await db.query(migration(CHANGE));
    await db.query("update customer_alert_epoch set installed_at=now()-interval '30 minutes'");

    const queue = async () => (await db.query('select queue_customer_alerts() waiting')).rows[0].waiting;
    const claim = async () => (await db.query('select * from claim_customer_alerts()')).rows;
    const finish = (rows) => db.query('select finish_customer_alerts($1)', [rows.map((r) => r.key)]);
    const next = async () => { await queue(); const rows = await claim(); await finish(rows); return rows; };
    const kinds = (rows) => rows.map((r) => r.kind).sort();

    assert.equal(await queue(), false, 'history from before the install stays silent');
    await db.query("update child_plan_states set event_id='evt_renewal', event_at=now()");
    assert.equal(await queue(), false, 'a renewal is not a new paying customer');

    const book = id(50), photo = (n, ago, child = 11, parent = 1) =>
      db.query(`insert into scan_photos values($1,$2,$3,$4,$5,'saved',now()-$6::interval)`, [id(100 + n), id(parent), id(child), book, id(200 + n), ago]);
    const job = (n, state, blocked = null) => db.query('insert into scan_marking_jobs values($1,$2,$3) on conflict(photo_id) do update set state=$2, blocked_reason=$3', [id(100 + n), state, blocked]);
    await db.query('insert into workbooks values($1,2)', [book]);
    for (const n of [1, 2, 3]) await photo(n, `${4 + n} minutes`);
    await job(1, 'finished'); await job(2, 'finished', 'unfinished'); await job(3, 'running');
    assert.equal(await queue(), false, 'a batch waits while marking still runs');
    await job(3, 'finished');
    await db.query(`insert into scan_marking_items values($1,$2,$3,'{"state":"pending","certainty":"unsure"}','{"method":"code"}','m'),($1,$2,$3,'{"state":"final","result":"right"}','{"method":"code"}','m')`, [book, id(11), id(203)]);
    let rows = await next();
    assert.deepEqual(kinds(rows), ['scan']);
    assert.deepEqual(rows[0].detail, { pages: 3, book: 2, blank: 1, late: 0, waiting: 1 });
    assert.deepEqual([rows[0].parent_name, rows[0].child_name, rows[0].test], ['Priya', 'Arjun', false]);
    assert.equal(await queue(), false, 'a sent batch is not sent again');
    await photo(4, '1 minute'); await job(4, 'finished');
    assert.equal(await queue(), false, 'two quiet minutes first');
    await db.query("update scan_photos set sent_at=now()-interval '3 minutes' where id=$1", [id(104)]);
    rows = await next();
    assert.equal(rows[0].detail.pages, 1, 'the next batch counts only new pages');
    await db.query("update customer_alerts set at=now()-interval '29 minutes' where kind='scan'");
    await db.query("delete from scan_photos"); await photo(5, '16 minutes'); await job(5, 'queued');
    assert.equal((await next())[0].detail.late, 1, 'late marking is reported after 15 minutes');

    await db.query(migration(SCANS));
    assert.equal(await queue(), false, 'no replay of the previous scan alerts');
    await db.query("delete from scan_photos; delete from scan_marking_items; delete from scan_marking_jobs; update scan_alerts.installation set at=now()-interval '28 minutes'");
    const stages = (rows) => rows.map(r => r.detail.stage).sort();
    const upload = (n, state, age = 4, reason = null) => db.query(`insert into scan_photos
      (id, parent_id, child_id, workbook_id, page_id, state, created_at, reject_reason)
      values ($1,$2,$3,$4,$5,$6, now()-make_interval(mins => $7),$8)`,
      [id(100 + n), id(1), id(11), book, id(200 + n), state, age, reason]);
    await upload(1, 'saved', 17); await upload(2, 'pending'); await upload(3, 'rejected', 4, 'qr');
    await upload(4, 'saved', 19); await upload(5, 'processing', 17); await upload(6, 'deleted', 17);
    await db.query("update scan_photos set send_undone_at=now() where id=$1", [id(104)]);
    for (let n = 10; n < 40; n++) {
      await upload(n, n % 2 ? 'saved' : 'deleted');
      await db.query(`insert into scan_calibrations values($1,'refused','{"reason":"retake","details":{"secret":"private"}}')`, [id(100 + n)]);
    }
    rows = await next();
    assert.equal(rows.filter(r => r.detail.stage === 'alignment').length, 30, 'the claim includes the whole batch, even replaced attempts');
    assert.deepEqual(stages(rows.filter(r => r.detail.stage !== 'alignment')), ['interrupted','saved','saved','unmatched','unsent','uploaded']);
    assert.ok(rows.every(r => !JSON.stringify(r).includes('private')));
    assert.equal(await queue(), false, 'no repeats after a busy session');
    const history = async n => (await db.query("select label from customer_activity_history where key=$1", [n])).rows.map(r => r.label);
    assert.deepEqual(await history('photo:' + id(101)), ['Page saved but not sent for marking.']);
    assert.deepEqual(await history('photo:' + id(110)), ['Retake requested. The page did not line up.']);
    assert.deepEqual(await history('account:' + id(1)), ['Account']);
    await db.query("update scan_photos set sent_at=now()-interval '16 minutes' where id=$1", [id(101)]);
    assert.deepEqual(stages(await next()), ['no_job', 'submitted']);
    assert.match((await history('submission:' + id(101)))[0], /No marking job/);
    await job(1, 'queued', 'budget');
    assert.deepEqual(stages(await next()), ['blocked']);
    await job(1, 'running');
    assert.deepEqual(stages(await next()), ['late']);
    await job(1, 'finished');
    assert.equal(await queue(), false, 'a finished job without marks is not success');
    await db.query(`insert into scan_marking_items values($1,$2,$3,'{"state":"pending","certainty":"uncertain"}','{"method":"code"}','m')`, [book,id(11),id(201)]);
    rows = await next();
    assert.deepEqual(stages(rows), ['team']);
    assert.equal(rows[0].detail.waiting, 1);
    await job(1, 'finished', 'attempts');
    assert.deepEqual(stages(await next()), ['failed']);
    await db.query(`update scan_marking_items set observation='{"state":"parent-checked","actor":"admin","result":"right"}', evidence_at=now();
      insert into scan_mark_changes(parent_id,child_id,item_id,actor) select '${id(1)}',child_id,id,'admin' from scan_marking_items`);
    assert.deepEqual(stages(await next()), ['complete','manual'], 'a later team mark closes a previously failed page');
    assert.match((await history('submission:' + id(101)))[0], /complete/);
    await db.query("insert into scan_manual_reviews values($1,$2,now(),null,null),($3,$2,now(),null,now())", [id(103), id(1), id(110)]);
    assert.deepEqual(stages(await next()), ['dismissed','requested','requested']);
    await db.query("update scan_manual_reviews set placed_at=now() where photo_id=$1", [id(103)]);
    await db.query("update scan_photos set state='saved',reject_reason=null,sent_at=now() where id=$1", [id(103)]);
    await job(3, 'finished', 'unfinished');
    assert.deepEqual(stages(await next()), ['placed','submitted','unfinished']);
    await photo(7, '1 minute'); await job(7, 'finished');
    await db.query(`insert into scan_marking_items values($1,$2,$3,'{"state":"scored","result":"right","regions":[{"regionId":"a"}]}','{"method":"code","scoredRegions":["a"]}','m','v1'),
      ($1,$2,$3,'{"state":"parent-pending"}','{"method":"parent"}','m','old')`, [book, id(11), id(207)]);
    assert.deepEqual(stages(await next()), ['complete','submitted'], 'ignore old print revisions');
    await photo(8, '1 minute'); await job(8, 'queued', 'pending');
    assert.deepEqual(stages(await next()), ['deferred', 'submitted']);
    await job(8, 'finished');
    await db.query(`insert into scan_marking_items values($1,$2,$3,'{"state":"scored","result":"right","regions":[{"regionId":"a"}]}','{"method":"code","scoredRegions":["a","b"]}','m')`, [book, id(11), id(208)]);
    assert.equal(await queue(), false, 'a partial reading is not a complete page');
    await db.query("update scan_photos set sent_at=now()-interval '16 minutes' where id=$1", [id(108)]);
    assert.deepEqual(stages(await next()), ['late']);
    await db.query(`update scan_marking_items set observation='{"state":"scored","result":"right","regions":[{"regionId":"b"},{"regionId":"a"}]}' where page_id=$1`, [id(208)]);
    assert.deepEqual(stages(await next()), ['complete']);
    const obstacle = (parent, reason) => db.query('select queue_scan_obstacle($1,$2,$3)', [id(parent), id(11), reason]);
    await obstacle(2, 'size'); await obstacle(1, 'sensitive'); await obstacle(1, 'size'); await obstacle(1, 'size'); await obstacle(1, 'send_closed');
    assert.deepEqual(stages(await next()), ['send_closed','size']);
    await upload(9, 'saved', 1500);
    assert.equal(await queue(), false, 'an old unsent page stays quiet at install');
    await db.query(`insert into scan_calibrations values($1,'refused','{"reason":"marks-missing"}')`, [id(109)]);
    assert.deepEqual(stages(await next()), ['alignment'], 'a fresh check can fail on a previously uploaded photo');
    await db.query("update scan_calibrations set state='ready', result='{}', finished_at=now() where photo_id=$1", [id(109)]);
    assert.deepEqual(stages(await next()), ['saved'], 'a recovered check makes an old saved page available again');
    await upload(40, 'saved');
    await db.query(`insert into scan_calibrations values($1,'ready','{"review":"retake"}')`, [id(140)]);
    assert.deepEqual(stages(await next()), ['review_ready'], 'a reviewable retake needs an explicit send');
    assert.match((await history('photo:' + id(140)))[0], /tap Send/);
    assert.equal(await queue(), false);

    await db.query("insert into parents(id,name,created_at) values($1,'  Mei   Lin ',now()-interval '3 minutes'),($2,'Omar',now()-interval '20 minutes')", [id(4), id(5)]);
    await db.query("insert into children values($1,$2,'Leo',3,now()-interval '3 minutes'),($3,$2,'Ana',5,now()-interval '3 minutes'+interval '1 second'),($4,$5,'Zed',6,now()-interval '1 minute')", [id(14), id(4), id(15), id(16), id(5)]);
    rows = await next();
    assert.deepEqual(rows.map((r) => [r.kind, r.parent_name, r.child_name]).sort(), [['account', 'Mei', 'Leo'], ['account', 'Omar', null], ['child_added', 'Mei', 'Ana'], ['child_added', 'Omar', 'Zed']]);

    await db.query("insert into assessment_v2_attempts values($1,null,null,5,'in_progress',now(),now(),null),($2,$3,$4,4,'completed',now()-interval '1 day',now(),now()),($5,null,null,6,'in_progress',now(),null,null)", [id(20), id(21), id(1), id(11), id(22)]);
    await db.query("insert into assessment_v2_answers values($1,now()),($2,now()-interval '2 days')", [id(20), id(21)]);
    rows = await next();
    assert.deepEqual(rows.map((r) => [r.kind, r.child_name]).sort(), [['test_finished', 'Arjun'], ['test_started', null]]);
    await db.query("update assessment_v2_attempts set last_answer_at=now()-interval '121 minutes' where id=$1", [id(20)]);
    assert.deepEqual(kinds(await next()), ['test_stopped']);
    await db.query('insert into report_event_keys values($1,$2)', [id(21), id(23)]);
    await db.query("insert into report_events(report_key,event,created_at) values($1,'report_viewed',now()),($1,'report_viewed',now()),($1,'report_call_booked',now()),($1,'report_call_clicked',now())", [id(23)]);
    assert.deepEqual(kinds(await next()), ['call_booked', 'report_opened']);

    const maya = (n, kind, reason, turns, parent = 1, child = 11, flag = null) => db.query("insert into maya_calls values($1,$2,$3,'ended',$4,'voice',$5,$6,360,null,now(),$7,case when $7::text is null then null else now() end)", [id(n), id(parent), id(child), kind, reason, turns, flag]);
    await maya(30, 'family', 'solved', 5); await maya(31, 'family', 'child_stopped', 0); await maya(32, 'admin_test', 'child_stopped', 3);
    await maya(33, 'family', 'technical_issue', 4, 2, 12); await maya(35, 'family', 'technical_issue', 0); await maya(34, 'family', 'safety', 2, 1, 11, 'safety_concern');
    rows = await next();
    assert.deepEqual(rows.map((r) => [r.kind, r.detail.id, r.test]).sort(), [['maya', id(30), false], ['maya', id(32), true], ['maya', id(33), true], ['maya', id(34), false], ['maya_flag', id(34), false]]);

    await db.query("insert into card_setups values($1,$2,$3,now())", [id(40), id(1), id(11)]);
    await db.query("insert into plan_starts values($1,1,'initial','started',$2,now(),now()),($1,2,'restart','open',$2,now()-interval '1445 minutes',null)", [id(40), id(1)]);
    await db.query("insert into plan_control_operations values($1,'pause','applied',3,$3,$4,now()),($2,'cancel','refused',0,$3,$4,now())", [id(41), id(42), id(1), id(11)]);
    await db.query("insert into child_plan_states values($1,$2,'payment_failed','evt_1',now())", [id(11), id(1)]);
    assert.deepEqual(kinds(await next()), ['card_saved', 'payment_failed', 'plan_paused', 'plan_started', 'plan_unclear']);
    await db.query("update child_plan_states set event_id='evt_2',event_at=now() where child_id=$1", [id(11)]);
    assert.equal(await queue(), false, 'Stripe retries do not repeat the message');

    await db.query("insert into workbook_delivery_receipts values($1,$2,$3,7,now()-interval '5761 minutes',now()-interval '4 days'),($4,$2,$3,2,now()-interval '5761 minutes',now()-interval '4 days')", [id(51), id(1), id(11), book]);
    await db.query("insert into scan_photos values($1,$2,$3,$4,$5,'deleted',null)", [id(190), id(1), id(11), id(51), id(191)]);
    rows = await next();
    assert.deepEqual(kinds(rows), ['quiet']);
    assert.equal(rows.find((r) => r.kind === 'quiet').detail.book, 7);

    await db.query("insert into admin_users values($1)", [id(3)]);
    await db.query(`insert into workbook_runs(id,child_id,runner,status,finished_at) values($1,$2,'server','failed',now()),($3,$4,'server','failed',now()),($5,$6,'server','failed',now())`, [id(80), id(11), id(81), id(12), id(82), id(13)]);
    await db.query("insert into workbook_edits(id,child_id,runner,status,created_at) values($1,$2,'server','queued',now()-interval '31 minutes')", [id(83), id(11)]);
    const jobs = async () => (await db.query('select * from claim_workbook_job_alerts_v2() order by reason, job_count')).rows;
    assert.deepEqual(await jobs(), [{ reason: 'failed', job_count: 1, test: false }, { reason: 'failed', job_count: 2, test: true }, { reason: 'waiting', job_count: 1, test: false }], 'test accounts are counted apart from real families');
    assert.deepEqual(await jobs(), [], 'a job problem is claimed once');

    await db.query("insert into feedback values($1,$2,$3,'maya',now())", [id(70), id(1), id(11)]);
    assert.equal(await queue(), true);
    assert.equal((await claim()).length, 1);
    assert.equal((await claim()).length, 0, 'a claimed message is not handed out twice');
    const retry = () => db.query("update customer_alerts set claimed_at=now()-interval '2 minutes' where sent_at is null");
    for (let i = 0; i < 8; i++) {
      await retry();
      assert.equal((await claim()).length, 1, 'an unsent message is tried again all day');
    }
    await db.query("insert into customer_alerts(key,kind,at) select 'feedback:refused' || n, 'feedback', now()-interval '1 hour' from generate_series(1,20) n");
    assert.equal((await claim()).length, 20);
    await retry();
    await db.query("insert into customer_alerts(key,kind,at) values('feedback:new','feedback',now())");
    assert.ok((await claim()).some((r) => r.key === 'feedback:new'), 'refused messages do not hold back a new one');
    await db.query("update customer_alerts set created_at=now()-interval '25 hours' where sent_at is null");
    await retry();
    assert.equal((await claim()).length, 0, 'a message is dropped after a day');
    assert.equal(await queue(), false);

    await db.query("insert into feedback values($1,$2,$3,'maya',now())", [id(71), id(1), id(11)]);
    await queue();
    await db.query('update parents set deletion_requested_at=now() where id=$1', [id(1)]);
    assert.equal((await claim()).length, 0, 'nothing about a family that is being deleted');
    await db.query('delete from parents where id=$1', [id(1)]);
    assert.equal((await db.query('select count(*)::int n from customer_alerts where parent_id=$1', [id(1)])).rows[0].n, 0);

    assert.equal((await db.query("select string_agg(column_name,',') c from information_schema.columns where table_name='customer_alerts'")).rows[0].c.includes('name'), false);
    await db.query('set role service_role');
    await assert.rejects(db.query('select * from scan_alerts.photos'), /permission denied/);
    await assert.rejects(db.query('select * from customer_activity_history'), /permission denied/);
    await assert.rejects(db.query('select * from customer_alerts'), /permission denied/);
    await assert.rejects(db.query('select queue_customer_alerts()'), /permission denied/);
    await db.query('select claim_customer_alerts()');
    await db.query('select claim_workbook_job_alerts_v2()');
    await db.query('set role authenticated');
    await assert.rejects(obstacle(1, 'busy'), /permission denied/);
    await assert.rejects(db.query('select claim_workbook_job_alerts_v2()'), /permission denied/);
    await assert.rejects(db.query('select claim_customer_alerts()'), /permission denied/);
    await db.query('reset role');
    assert.deepEqual((await db.query('select name, schedule from cron.calls')).rows, [{ name: 'customer-alerts', schedule: '*/2 * * * *' }]);
  } finally {
    await db.end().catch(() => {});
    await host.query(`drop database if exists ${database} with (force)`);
  }
}

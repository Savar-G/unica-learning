import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { Window } from "happy-dom";

async function visitClient() {
  const bundle = await build({
    stdin: {
      contents: `
        export { setConsent } from "./src/lib/consent";
        export { assessmentSourceHeader, captureAssessmentSource, readAssessmentSource } from "./src/lib/assessment-acquisition";
      `,
      resolveDir: process.cwd(),
    },
    format: "iife", globalName: "client", bundle: true, write: false,
  });
  return async (landing, choice) => {
    const window = new Window({ url: "https://family.invalid" + landing + "?utm_source=chatgpt.com&name=private" });
    try {
      const client = runInNewContext(bundle.outputFiles[0].text + "\nclient", {
        window, document: window.document, location: window.location, sessionStorage: window.sessionStorage,
        URL, URLSearchParams, Event: window.Event,
      });
      const stop = client.captureAssessmentSource(landing);
      client.setConsent(choice);
      stop();
      for (const path of ["/sample-report", "/start/test"]) {
        window.history.replaceState({}, "", path);
        client.captureAssessmentSource(path)();
      }
      const headers = new Headers({ ...client.assessmentSourceHeader(), cookie: window.document.cookie });
      assert(!JSON.stringify([...headers]).includes("private"));
      return client.readAssessmentSource(headers);
    } finally {
      await window.happyDOM.close();
    }
  };
}

export default async function checkAcquisition({ db, migration }) {
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
  const value = async (sql, args) => (await one(sql, args)).v;
  await db.query("begin");
  try {
    await db.query(`
      create schema if not exists auth;
      create table if not exists auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create table if not exists public.family_finish_claims(user_id uuid, claim uuid, claimed_at timestamptz);
      create table if not exists public.admin_users(user_id uuid);
      create table if not exists public.waitlist_joins(v2_attempt_id uuid, parent_id uuid, child_id uuid);
      alter table public.parents add column if not exists name text, add column if not exists email text,
        add column if not exists postal text, add column if not exists source jsonb,
        add column if not exists created_at timestamptz default now();
      update public.parents set created_at = now() - interval '1 year';
      alter table public.children alter column id set default gen_random_uuid(),
        add column if not exists first_name text, add column if not exists grade smallint;
    `);
    await db.query(migration("20261012_add_family_admission.sql"));
    const claims = migration("20261206211500_assessment_v2_report_claim_locks.sql");
    for (const name of ["assessment_v2_claim_by_link", "assessment_v2_save_report"]) {
      const start = claims.indexOf("function public." + name + "(");
      assert(start > 0);
      await db.query("create or replace " + claims.slice(start, claims.indexOf("\n$$;", start) + 4));
    }
    await db.query(migration("20261219011900_assessment_acquisition.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261219023415_assessment_outcome_consent.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261219064335_assessment_revenue.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261219174210_assessment_subscription_window.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261219175223_assessment_receipt_claims.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261219214500_assessment_family_pages.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261221005720_assessment_placement_pages.sql").replace(/^begin;|commit;\s*$/g, ""));
    await db.query(migration("20261221022845_ontario_assessment_page.sql").replace(/^begin;|commit;\s*$/g, ""));
    const observe = (id, parent, event) => value("select observe_assessment_outcome($1,$2,$3) v", [id, parent, event]);
    for (const role of ["anon", "authenticated", "service_role"]) {
      assert.equal(await value("select has_table_privilege($1,'assessment_metrics.sources','select, insert, update') v", [role]), false);
      for (const fn of ["assessment_revenue_due(uuid)", "assessment_revenue_summary(boolean)", "save_assessment_receipts(uuid,uuid,text,timestamptz,jsonb)", "observe_assessment_outcome(uuid,uuid,text)", "assessment_acquisition_summary()", "capture_assessment_source(uuid,text,text,text)", "open_assessment_report(uuid,uuid,boolean)"]) {
        assert.equal(await value("select has_function_privilege($1,$2,'execute') v", [role, fn]), role === "service_role");
      }
    }
    const start = async () => value(`insert into assessment_v2_attempts(access_token_hash,grade,seed,rules_version,rules,ladder_versions,resume_until)
      values($1,4,7,'probe','{}','[]',now()+interval '1 day') returning id v`, [randomUUID().replaceAll("-", "").repeat(2)]);
    const visit = await visitClient();
    const workbook = "/resources/math-workbook-placement";
    const ontario = "/math-assessment/ontario-grade-5";
    assert.equal(await visit(ontario, "denied"), null);
    const us = "/math-assessment/us";
    assert.equal(await visit(us, "denied"), null);
    assert.equal(await visit(workbook, "denied"), null);
    const open = (id, parent, offer) => value("select open_assessment_report($1,$2,$3) v", [id, parent, offer]);
    for (const [method, path, landing] of [["report", workbook, workbook], ["link", us, us], ["existing", "/math-assessment", "assessment"]]) {
      const id = await start(), parent = randomUUID(), claim = randomUUID(), email = parent + "@example.invalid";
      const source = await visit(path, "granted");
      assert.equal(source.landing, landing);
      assert.equal(await value("select capture_assessment_source($1,$2,$3,$4) v", [id, source.channel, source.evidence, source.landing]), true);
      assert.equal(await value("select capture_assessment_source($1,'unknown','none','start') v", [id]), false);
      await db.query("update assessment_v2_attempts set status='completed', completed_at=now(), result='{}' where id=$1", [id]);
      await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [parent, email]);
      if (method === "existing") await db.query(`insert into parents(id,source,created_at) values($1,'{"utm_source":"original"}',now()-interval '1 day')`, [parent]);
      let result;
      if (method === "link") {
        const token = randomUUID().replaceAll("-", "").repeat(2);
        await db.query(`insert into assessment_v2_pending_claims(attempt_id,link_token_hash,link_expires_at,email,first_name,province,country,subdivision,learning_goal,math_feeling,math_help)
          values($1,$2,now()+interval '1 day',$3,'Test','other','US','WA','catch_up','okay','parent')`, [id, token, email]);
        result = await value("select assessment_v2_claim_by_link($1,$2,$3,now(),4,null,'Test Parent') v", [token, parent, email]);
      } else {
        await db.query("insert into family_finish_claims(user_id,claim,claimed_at) values($1,$2,now())", [parent, claim]);
        result = await value(`select assessment_v2_save_report($1,$2,now(),4,null,'Test','BC','CA','BC','catch_up',null,null,$3,'Test Parent',true,$4) v`, [id, parent, email, claim]);
      }
      assert.equal(result.status, "claimed");
      if (method === "existing") assert.deepEqual(await value("select source v from parents where id=$1", [parent]), { utm_source: "original" });
      assert.deepEqual(await one("select claim_method, market, completions, saves from assessment_acquisition_summary()"), {
        claim_method: "unsaved", market: "unknown", completions: "0", saves: "0",
      }, "a grant at start alone must not attribute later outcomes");
      assert.equal(await observe(id, parent, "finish"), true);
      assert.equal(await observe(id, parent, "finish"), false);
      assert.equal(await observe(id, randomUUID(), "save"), false);
      if (method !== "link") assert.equal(await observe(id, parent, "save"), true);
      const offer = method !== "link";
      assert.equal(await open(id, randomUUID(), true), false);
      assert.equal(await open(id, parent, offer), true);
      assert.equal(await open(id, parent, offer), false);
      if (!offer) await db.query("insert into waitlist_joins(v2_attempt_id,parent_id,child_id) values($1,$2,$3)", [id, parent, result.childId]);
      assert.equal(await value("select joins::int v from assessment_acquisition_summary()"), 0);
      assert.equal(await observe(id, randomUUID(), "join"), false);
      assert.equal(await observe(id, parent, "join"), !offer);
      assert.deepEqual(await one("select * from assessment_acquisition_summary() where claim_method=$1", [method]), {
        channel: "chatgpt", evidence: "tag", landing, claim_method: method, market: offer ? "CA" : "US",
        attempts: "1", completions: "1", saves: "1", opens: "1", offers: offer ? "1" : "0", joins: offer ? "0" : "1", subscriptions: "0",
      });
      if (method === "report") {
        const card = randomUUID(), acceptance = randomUUID();
        const plans = () => value("select subscriptions::int v from assessment_acquisition_summary() where claim_method='report'");
        await db.query("insert into card_setups(id,parent_id,child_id,stripe_customer_id) values ($1,$2,$3,$4)", [card, parent, result.childId, "cus_" + card]);
        await db.query(`insert into plan_starts(card_setup_id,generation,purpose,state,payment_method_id,start_key,parent_id,subscription_id)
          values($1,1,'initial','started','pm_previous','previous',$2,'sub_previous')`, [card, parent]);
        await db.query("insert into report_checkout_sessions(session_id,card_setup_id,version,report_key) values('acquisition-test',$1,'v2',$2)", [card, id]);
        await db.query(`insert into report_checkout_acceptance(id,attempt_id,child_id,report_key,card_setup_id,session_id,payment_method_id,plan_inputs_hash,finalized_at)
          values($1,$2,$3,$2,$4,'acquisition-test','pm_current','probe',now())`, [acceptance, id, result.childId, card]);
        assert.equal(await observe(null, parent, "subscriptions"), false);
        assert.equal(await plans(), 0, "an earlier subscription on the same card belongs to a different checkout");
        await db.query(`insert into plan_starts(card_setup_id,generation,purpose,state,payment_method_id,start_key,parent_id,subscription_id)
          values($1,2,'initial','started','pm_current',$2,$3,'sub_current')`, [card, "report-plan-" + acceptance + "-2", parent]);
        assert.equal(await plans(), 0, "no new linkage without another consented observation");
        assert.equal(await observe(null, randomUUID(), "subscriptions"), false);
        await db.query("savepoint early_visit");
        assert.equal(await observe(null, parent, "subscriptions"), true);
        assert.equal(await observe(null, parent, "subscriptions"), false);
        assert.equal(await plans(), 1);
        await db.query("rollback to early_visit");
        await db.query("update assessment_v2_attempts set started_at=now()-interval '61 days' where id=$1", [id]);
        assert.equal(await one("select * from assessment_revenue_due($1)", [parent]), undefined);
        assert.equal(await observe(null, parent, "subscriptions"), true, "a first consented visit after 60 days still links the plan");
        assert.equal(await observe(null, parent, "subscriptions"), false);
        assert.equal(await one("select * from assessment_acquisition_summary()"), undefined, "the funnel still only includes recent starts");
        const nextRefresh = () => one("select * from assessment_revenue_due($1)", [parent]);
        const duringDeletion = async check => {
          await db.query("savepoint deleting");
          await db.query("update parents set deletion_requested_at=now() where id=$1", [parent]);
          await check("parent");
          await db.query("rollback to deleting");
          await db.query("insert into child_deletions(child_id) values($1)", [result.childId]);
          await check("child");
          await db.query("rollback to deleting");
          await db.query("release deleting");
        };
        await duringDeletion(async who => assert.equal(await nextRefresh(), undefined, who + " deletion blocks Stripe reads"));
        await db.query("savepoint failed_lookup");
        assert.equal((await nextRefresh()).attempt, id);
        assert.equal(await nextRefresh(), undefined);
        await db.query("update assessment_metrics.sources set refresh_claimed_at=now()-interval '7 hours' where attempt_id=$1", [id]);
        assert.equal((await nextRefresh()).attempt, id, "a failed lookup can retry after six hours");
        await db.query("rollback to failed_lookup");
        const due = await nextRefresh();
        assert.equal(await nextRefresh(), undefined, "a second visit cannot duplicate a pending Stripe read");
        assert.equal(due.attempt, id);
        assert.equal(due.subscription, "sub_current");
        assert.equal(due.customer, "cus_" + card);
        const income = () => one("select * from assessment_revenue_summary(false)");
        assert.equal(await income(), undefined, "trial alone is not payment");
        const save = (owner, sub, amount) => value(`select save_assessment_receipts($1,$2,$3,now(),jsonb_build_array(
          jsonb_build_object('invoice','in_1','paid_at',greatest(now()-interval '1 minute',date_trunc('month',now(),'America/Vancouver')),'net_cents',$4::int),
          jsonb_build_object('invoice','in_2','paid_at',greatest(now()-interval '1 minute',date_trunc('month',now(),'America/Vancouver')),'net_cents',2000))) v`, [owner, id, sub, amount]);
        await duringDeletion(async who => assert.equal(await save(parent, "sub_current", 7999), false, who + " deletion blocks deferred writes"));
        assert.equal(await save(randomUUID(), "sub_current", 7999), false);
        assert.equal(await save(parent, "sub_previous", 7999), false);
        assert.equal(await save(parent, "sub_current", 7999), true);
        assert.equal(await save(parent, "sub_current", 7999), false);
        assert.deepEqual(await income(), { channel: "chatgpt", evidence: "tag", landing: workbook, paying_families: "1", first_payments: "1", net_cents: "9999" });
        assert.equal(await one("select * from assessment_revenue_summary(true)"), undefined);
        await db.query("update assessment_metrics.receipts set paid_at=date_trunc('month',now(),'America/Vancouver')-interval '1 second' where invoice='in_1'");
        const previous = await one("select * from assessment_revenue_summary(true)");
        assert.equal(previous.net_cents, "7999");
        assert.equal(previous.first_payments, "1");
        await db.query("update assessment_metrics.sources set checked_at=now()-interval '1 day' where attempt_id=$1", [id]);
        assert.equal(await save(parent, "sub_current", 0), false, "a new refresh requires a fresh claim");
        assert.equal((await nextRefresh()).attempt, id);
        assert.equal(await save(parent, "sub_current", 0), true);
        assert.equal((await income()).net_cents, "2000");
        await db.query("update assessment_metrics.receipts set net_cents=0 where invoice='in_2'");
        assert.equal(await income(), undefined);
        await db.query("update assessment_metrics.receipts set net_cents=1000 where invoice='in_2'");
      }
      await db.query("insert into test_accounts(parent_id) values($1)", [parent]);
      assert.equal(await value("select count(*)::int v from assessment_acquisition_summary()"), 0);
      assert.equal(await value("select count(*)::int v from assessment_revenue_summary(false)"), 0);
    }
    for (const path of [ontario, "/math-gap-checker", "/resources/high-school-math-assessment"]) {
      const attempt = await start();
      assert.equal(await value("select capture_assessment_source($1,'chatgpt','tag',$2) v", [attempt, path]), true);
      assert.equal(await value("select landing v from assessment_metrics.sources where attempt_id=$1", [attempt]), path);
    }
    const abandoned = await start();
    assert.equal(await value("select capture_assessment_source($1,'chatgpt','tag','/resources/kumon-cost-bc') v", [abandoned]), true);
    await db.query("delete from assessment_v2_attempts where id=$1", [abandoned]);
    assert.equal(await value("select count(*)::int v from assessment_metrics.sources where attempt_id=$1", [abandoned]), 0);
  } finally {
    await db.query("rollback");
  }
}

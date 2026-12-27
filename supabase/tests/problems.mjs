import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";

const CHANGE = "20261226230000_problems.sql";

export default async function checkProblems({ db: host, migration }) {
  const database = "problems_test";
  const clients = [];
  const connect = async () => {
    const db = new Client({ host: host.host, port: host.port, user: host.user, password: host.password, database });
    clients.push(db);
    await db.connect();
    return db;
  };
  await host.query(`create database ${database}`);
  try {
    const db = await connect();
    await db.query(`
      do $$ declare r text; begin
        foreach r in array array['anon', 'authenticated', 'service_role'] loop
          if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
        end loop;
      end $$;
      create schema auth;
      grant usage on schema auth, public to anon, authenticated, service_role;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.admin_users (user_id uuid primary key, name text not null);
      create function public.is_admin() returns boolean language sql stable security definer set search_path = '' as
        $$ select exists (select 1 from public.admin_users where user_id = auth.uid()) $$;
    `);
    await db.query(migration(CHANGE));
    await check(db, await connect());
  } finally {
    await Promise.allSettled(clients.map((db) => db.end()));
    await host.query(`drop database ${database} with (force)`);
  }
}

async function check(db, other) {
  const record = async (key, { count = 1, on = db, source = "app" } = {}) =>
    (await on.query("select * from public.record_problem($1, $2, 'photos', 'Photo checks are failing', 'A check failed.', $3)", [key, source, count])).rows[0];
  const row = async (id) => (await db.query("select * from public.problems where id = $1", [id])).rows[0];
  const age = (id, interval) => db.query("update public.problems set alerted_at = now() - $2::interval where id = $1", [id, interval]);
  const as = async (user, sql, args = []) => {
    await db.query("begin");
    try {
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? ""]);
      const { rows } = await db.query(sql, args);
      await db.query("commit");
      return rows;
    } catch (e) { await db.query("rollback"); throw e; }
  };
  const act = async (user, id, action) => (await as(user, "select public.admin_update_problem($1, $2) ok", [id, action]))[0].ok;
  const [ana, ben] = [randomUUID(), randomUUID()];
  await db.query("insert into public.admin_users values ($1, 'Ana'), ($2, 'Ben')", [ana, ben]);

  const first = await record("scan.check_failed");
  assert.deepEqual([first.alert, first.was_held], [true, 0], "a new problem alerts at once");
  for (let i = 0; i < 3; i++) assert.equal((await record("scan.check_failed")).alert, false, "a repeat within the hour stays quiet");
  await age(first.problem_id, "61 minutes");
  assert.deepEqual(await record("scan.check_failed", { count: 5 }), { problem_id: first.problem_id, alert: true, was_held: 3 });
  let saved = await row(first.problem_id);
  assert.deepEqual([saved.seen, saved.held, saved.status], ["9", 0, "new"], "repeats add to one row");

  assert.equal(await act(ana, first.problem_id, "take"), true);
  assert.equal(await act(ana, first.problem_id, "take"), false, "taking it twice changes nothing");
  await age(first.problem_id, "2 hours");
  assert.equal((await record("scan.check_failed")).alert, false, "a problem somebody is fixing alerts once a day");
  await age(first.problem_id, "25 hours");
  assert.equal((await record("scan.check_failed")).alert, true);
  assert.equal(await act(ben, first.problem_id, "take"), true, "somebody else can take it over");
  assert.equal((await row(first.problem_id)).owner_id, ben);

  await db.query("update public.problems set cause = 'Large photos', fix = 'Shrink them', fix_url = 'https://github.com/Savar-G/unica-learning/pull/1', looked_at = now() where id = $1", [first.problem_id]);
  assert.equal(await act(ana, first.problem_id, "fixed"), true);
  assert.equal(await act(ana, first.problem_id, "fixed"), false);
  assert.equal(await act(ana, first.problem_id, "take"), false, "a fixed problem is reopened, not taken");
  saved = await row(first.problem_id);
  assert.deepEqual([saved.status, saved.owner_id, saved.fixed_at !== null], ["fixed", ben, true]);
  assert.equal((await record("scan.check_failed")).alert, true, "a fixed problem that returns alerts at once");
  saved = await row(first.problem_id);
  assert.deepEqual([saved.status, saved.fixed_at, saved.fix_url, saved.looked_at, saved.cause, saved.reopened_at !== null],
    ["new", null, null, null, "Large photos", true], "it opens again and the old fix is dropped");
  assert.equal(await act(ana, first.problem_id, "take"), true);
  assert.equal(await act(ana, first.problem_id, "release"), true);
  saved = await row(first.problem_id);
  assert.deepEqual([saved.status, saved.owner_id], ["new", null]);

  const together = await Promise.all(Array.from({ length: 20 }, (_, i) => record("maya.failed", { on: i % 2 ? db : other })));
  assert.equal(new Set(together.map((r) => r.problem_id)).size, 1);
  assert.equal(together.filter((r) => r.alert).length, 1, "failures that arrive together send one alert");
  assert.equal((await row(together[0].problem_id)).seen, "20");

  const reported = (await as(ana, "select public.admin_report_problem('Print does nothing', 'workbooks') id"))[0].id;
  assert.equal(await act(ben, reported, "fixed"), true);
  assert.equal((await row(reported)).owner_id, ben, "whoever marks it fixed owns it when nobody did");
  let list = await as(ana, "select title, status, owner_name, reporter_name from public.admin_problems()");
  assert.deepEqual(list.at(-1), { title: "Print does nothing", status: "fixed", owner_name: "Ben", reporter_name: "Ana" });
  assert.equal(list.length, 3);
  await db.query("update public.problems set fixed_at = now() - interval '31 days' where id = $1", [reported]);
  assert.equal((await as(ana, "select 1 from public.admin_problems()")).length, 2, "old fixed problems leave the list");
  assert.equal(await act(ana, reported, "reopen"), true);
  assert.equal(await act(ana, randomUUID(), "fixed"), false);

  for (const sql of ["select * from public.admin_problems()", "select public.admin_report_problem('x', 'photos')", `select public.admin_update_problem('${reported}', 'fixed')`]) {
    for (const user of [null, randomUUID()]) await assert.rejects(as(user, sql), /not_admin/, sql);
  }
  for (const sql of ["select * from public.problems", "update public.problems set seen = 1", "select * from public.record_problem('x', 'app', 'photos', 'x', null)"]) {
    await assert.rejects(as(ana, sql), /permission denied/, sql);
  }
  await assert.rejects(act(ana, reported, "delete"), /problem_action/);
  await assert.rejects(record("x", { source: "team" }), /problem_source/);
  await assert.rejects(db.query("update public.problems set fix_url = 'https://example.com/pull/1'"), /problems_fix_url_check/);

  await db.query("delete from public.admin_users where user_id = $1", [ben]);
  assert.equal((await db.query("select count(*)::int n from public.problems")).rows[0].n, 3, "problems outlive the admin who had them");
}

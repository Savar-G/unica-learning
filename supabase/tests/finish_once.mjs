import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";

export default async function checkFinishOnce({ db: host, migration }) {
  const database = "finish_once_test";
  const connect = () => new Client({ host: host.host, port: host.port, user: host.user, database });
  const first = connect(), second = connect();
  await host.query(`create database ${database}`);
  try {
    await Promise.all([first.connect(), second.connect()]);
    await check(first, second, migration);
  } finally {
    await Promise.allSettled([first.end(), second.end()]);
    await host.query(`drop database ${database} with (force)`);
  }
}

async function check(first, second, migration) {
  const id = randomUUID();
  await first.query(`create table assessments (id uuid primary key, status text not null, completed_at timestamptz, route text, placement jsonb, help text);
    create table answers (assessment_id uuid, position integer, question_id text, response text, time_ms integer);`);
  await first.query(migration("20261221230027_finish_once.sql"));
  await first.query("insert into assessments values ($1, 'in_progress')", [id]);
  await first.query("insert into answers values ($1, 0, 'q1', '7', 900)", [id]);

  const finish = async (db, at, help, answers = [["q1", "7", 900]]) =>
    (await db.query("select complete_test_v2($1, $2, '{\"route\":\"up\"}', $3, $4) as answer", [id, at, help, JSON.stringify(answers)])).rows[0].answer;
  const at = "2026-12-21T12:00:00Z";
  assert.equal(await finish(first, at, "no", []), "changed");

  await first.query("begin");
  assert.equal(await finish(first, at, "no"), "done");
  const late = finish(second, at, "yes");
  await blocked(first, second);
  await first.query("commit");
  assert.equal(await late, "changed");
  assert.deepEqual((await first.query("select status, help from assessments")).rows, [{ status: "completed", help: "no" }]);
}

async function blocked(holder, waiter) {
  for (const end = Date.now() + 3000; Date.now() < end; await delay(10)) {
    const { rows } = await holder.query("select $1 = any(pg_blocking_pids($2)) as blocked", [holder.processID, waiter.processID]);
    if (rows[0].blocked) return;
  }
  assert.fail("expected the second finish to wait for the first");
}

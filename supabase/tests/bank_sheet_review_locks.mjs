import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const comment = `insert into public.bank_sheet_comments(level_id, sheet_id, revision, author, body)
  values ('sample-level', 'sample-sheet', $1, 'Probe', 'Synthetic comment')`;

async function waitForBlock(holder, waiter) {
  for (const end = Date.now() + 3000; Date.now() < end; await delay(10)) {
    const result = await holder.query("select $1 = any(pg_blocking_pids($2)) as blocked", [holder.processID, waiter.processID]);
    if (result.rows[0].blocked) return;
  }
  assert.fail("expected one session to wait on the other");
}

async function install(db, migration) {
  await db.query(`create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[])`);
  for (const file of [
    "20261127191913_bank_working_copy.sql",
    "20261127202034_bank_child_version_trigger.sql",
    "20261127203021_bank_write_level_restore_flag.sql",
    "20261127205833_bank_freeze_snapshots.sql",
    "20261127224116_bank_freeze_review_repair.sql",
    "20261127231335_bank_freeze_integrity.sql",
    "20261205230126_bank_sheet_review.sql",
  ]) await db.query(migration(file));

  const probe = await db.query(read("bank_sheet_review_hosted.sql"));
  assert.equal(probe.flatMap((result) => result.rows)[0]?.status, "passed");
  await db.query(`
    insert into bank_levels(id, display_name, position) values ('sample-level', '98', 98);
    insert into bank_topics(level_id, id, code, position, title) values ('sample-level', 'topic', '98-1', 0, 'Topic');
    insert into bank_sheets(sheet_id, level_id, topic_id, position, first_page, kind, content)
      values ('sample-sheet', 'sample-level', 'topic', 0, 1, 'practice', '{"front":{},"back":{}}')`);
}

function manualEditWithKey() {
  const example = read("../migrations/LOCK_ORDER.md").match(/## Editing a bank sheet by hand.*?```sql\n(.*?)\n```/s)?.[1];
  assert.ok(example, "missing manual sheet transaction");
  const edit = example.replace("set content", "set sheet_id = sheet_id, content");
  assert.notEqual(edit, example);
  return edit;
}

async function commentFirst(reviewer, editor, edit) {
  await reviewer.query("begin; select id from bank_levels where id = 'sample-level' for share");
  const [results] = await Promise.all([
    editor.query(edit),
    waitForBlock(reviewer, editor).then(async () => {
      await reviewer.query(comment, [1]);
      await reviewer.query("commit");
    }),
  ]);
  assert.deepEqual(results.find((r) => r.command === "UPDATE")?.rows, [{ sheet_id: "sample-sheet", revision: 2 }]);
}

async function editFirst(reviewer, editor, edit) {
  const update = edit.indexOf("update public.bank_sheets");
  assert.ok(update > 0);
  await editor.query(edit.slice(0, update));
  await Promise.all([
    assert.rejects(reviewer.query(comment, [2]), { code: "PT409" }),
    waitForBlock(editor, reviewer).then(() => editor.query(edit.slice(update).replace("and revision = 1", "and revision = 2"))),
  ]);
  await reviewer.query(comment, [3]);
  const saved = await reviewer.query("select revision from bank_sheet_comments order by id");
  assert.deepEqual(saved.rows, [{ revision: 1 }, { revision: 3 }]);
}

export default async function run({ db, migration }) {
  const database = "bank_sheet_review_locks";
  const connect = () => new Client({ host: db.host, port: db.port, user: db.user, database });
  const reviewer = connect();
  const editor = connect();
  await db.query(`create database ${database}`);
  try {
    await reviewer.connect();
    await editor.connect();
    await install(editor, migration);
    for (const session of [reviewer, editor]) {
      await session.query("set statement_timeout = '6s'; set deadlock_timeout = '200ms'; set role service_role");
    }

    const edit = manualEditWithKey();
    await commentFirst(reviewer, editor, edit);
    await editFirst(reviewer, editor, edit);
  } finally {
    await Promise.allSettled([reviewer.end(), editor.end()]);
    await db.query(`drop database ${database} with (force)`);
  }
}

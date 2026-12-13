// Seeds the disposable parent-journey database through the app's own bank code: three synthetic live levels whose
// placement questions are all multiplication and division, and one signed-in parent with a saved Grade 4 child.
// Writes RUN/seed.json: every question the test can ask, with its level, topic, form and right answer. The journey
// answers from that file, never from the screen it is checking.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { levelDraft, levelIdOf } from "@/lib/assessment-v2-attempt/attempt.fixtures";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { freezeLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { approveAll, QUICK_FREEZE } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { supabaseBankStore } from "@/lib/workbook-v2-bank/supabase-store";
import { FIXTURE } from "./config.mjs";
import { reportTopicLabel } from "@/lib/assessment-v2-report/topic-labels";
import { withSql } from "./sql.mjs";
import { kindOf, LEVELS, PARENT, minQuestions, rowsFor } from "./plan.mjs";

type Rec = Record<string, unknown>;
import { checkedRow, type TestRow } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";

/** One placement question as the bank's row check gives it: the prompt the server sends and the answer it marks. */
interface SeedQuestion { id: string; key: string; prompt: string; form: string; answer: string[]; kind: string; topicCode: string; topicTitle: string }
const promptKey = (prompt: string) => prompt.replace(/\s+/g, "");
const run = process.argv[2];
if (!run) throw new Error("usage: seed RUN_DIR");

const db = createClient<Database>(FIXTURE.gatewayOrigin, FIXTURE.secretKey, {
  auth: { persistSession: false, autoRefreshToken: false }, db: { schema: "public" },
});
const must = <T>(reply: { data: T; error: { message: string } | null }, what: string): T => {
  if (reply.error) throw new Error(`${what}: ${reply.error.message}`);
  return reply.data;
};

async function seedBank(): Promise<{ questions: SeedQuestion[]; topics: Rec[] }> {
  const bank = supabaseBankStore(db);
  const questions: SeedQuestion[] = [];
  const topics: Rec[] = [];
  for (const level of LEVELS) {
    // The repository's full synthetic level, renamed; topic 8 builds on the last topic of the level below.
    const draft = levelDraft(`journey${level}`, level, { 8: [`${level}-7`, `${Number(level) - 1}-20`] });
    (draft.topics as Rec[]).forEach((topic, index) => {
      const rows = rowsFor(Number(level), index + 1);
      topic.test = rows;
      const asked = rows.flatMap((row) => {
        const checked = checkedRow(row as TestRow, SHAPES);
        if (!checked.ok) throw new Error(`${row.id}: ${checked.problem}`);
        return checked.questions.map((q) => ({ id: q.id, key: promptKey(q.prompt), prompt: q.prompt, form: q.form, answer: [...q.boxes],
          kind: kindOf(index + 1), topicCode: String(topic.code), topicTitle: reportTopicLabel(String(topic.code), String(topic.title)) }));
      });
      if (asked.length < minQuestions(index + 1)) throw new Error(`topic ${String(topic.code)} has only ${asked.length} questions`);
      questions.push(...asked);
      topics.push({ level, code: topic.code, title: reportTopicLabel(String(topic.code), String(topic.title)) });
    });
    // As the launch gate's live levels: imported, every item approved, frozen with the repository's fake renderer.
    const imported = await importDraft(draft, bank);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    await approveAll(bank, levelIdOf(draft));
    const frozen = await freezeLevel(bank, levelIdOf(draft), { renderer: fakeRenderer(), frozenBy: "Test admin", checks: QUICK_FREEZE });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    must(await db.from("bank_levels").update({ status: "live" }).eq("id", levelIdOf(draft)).select("id"), `level ${level} live`);
  }
  if (new Set(questions.map(({ id }) => id)).size !== questions.length) throw new Error("two questions share an id");
  if (new Set(questions.map(({ key }) => key)).size !== questions.length) throw new Error("two questions share a prompt");
  return { questions, topics };
}

/** A returning parent: a confirmed sign-in address, a family row and one saved child. */
async function seedParent() {
  const id = randomUUID();
  // The fixture's auth.users stands in for Supabase Auth. The gateway signs this address in with an emailed code.
  await withSql((sql) => sql.query("insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())", [id, PARENT.email]));
  must(await db.from("parents").insert({ id, name: PARENT.name, email: PARENT.email }).select("id"), "parent");
  const [child] = must(await db.from("children").insert({ parent_id: id, first_name: PARENT.child, grade: PARENT.grade,
    province: PARENT.subdivision, country: PARENT.country, subdivision: PARENT.subdivision }).select("id"), "child") ?? [];
  if (!child) throw new Error("child: no row");
  return { parentId: id, childId: child.id };
}

async function main() {
  const started = Date.now();
  const { questions, topics } = await seedBank();
  const bankMs = Date.now() - started;
  const family = await seedParent();
  writeFileSync(join(run, "seed.json"), JSON.stringify({ questions, topics, family, bankMs }, null, 1));
  console.log(`seeded ${LEVELS.length} live levels and ${questions.length} questions in ${bankMs} ms`);
}

await main();

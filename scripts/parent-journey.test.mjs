// Pure checks of the parent-journey pilot's fixture plan (UNI-412). The browser journey itself runs in its CI job.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { ANSWER_PLAN, LEVELS, plannedAnswer, questionsFor, QUESTIONS_PER_TOPIC, wrongAnswer } from "./parent-journey/plan.mjs";
import { CRON_FILES, migrationOrder } from "./parent-journey/schema.mjs";
import { differingPixels } from "./parent-journey/visual.mjs";

const migrations = readdirSync(new URL("../supabase/migrations", import.meta.url)).filter(name => name.endsWith(".sql"));

test("every migration is applied exactly once, same-day dependencies first", () => {
  const order = migrationOrder(migrations);
  assert.deepEqual([...order].sort(), [...migrations].sort());
  const at = name => order.indexOf(name);
  assert.ok(at("20261105_card_update_lock.sql") < at("20261105_card_row_reconcile.sql"));
  assert.ok(at("20261010_add_parents_children.sql") < at("20261010_add_assessments.sql"));
  // A date-only file sorts before timestamped files of the same day.
  assert.ok(at("20261108_plan_start_reread.sql") < at("20261108014727_scan_marking_cron.sql"));
  for (const name of CRON_FILES) assert.ok(order.includes(name), name);
  assert.throws(() => migrationOrder(migrations.filter(name => name !== "20261105_card_update_lock.sql")), /missing/);
});

test("the bank holds 16 different multiplication and division questions a topic, with arithmetic that checks out", () => {
  const all = LEVELS.flatMap(level => Array.from({ length: 20 }, (_, i) => questionsFor(Number(level), i + 1)));
  assert.ok(all.every(topic => topic.length === QUESTIONS_PER_TOPIC));
  const questions = all.flat();
  assert.equal(new Set(questions.map(q => q.prompt)).size, questions.length, "prompts are unique across the bank");
  assert.equal(new Set(questions.map(q => q.id)).size, questions.length);
  for (const q of questions) {
    const numbers = q.prompt.match(/\d+/g).map(Number);
    if (q.kind.startsWith("multiply")) assert.equal(Number(q.answer[0]), numbers[0] * numbers[1], q.prompt);
    else {
      const [dividend, divisor] = q.prompt.includes(")") ? [numbers[1], numbers[0]] : numbers;
      assert.equal(Number(q.answer[0]), Math.floor(dividend / divisor), q.prompt);
      if (q.kind === "divide-remainder") {
        assert.equal(Number(q.answer[1]), dividend % divisor, q.prompt);
        assert.ok(Number(q.answer[1]) > 0);
        assert.match(q.prompt, /□ R □/);
      } else assert.equal(dividend % divisor, 0, q.prompt);
    }
  }
  assert.deepEqual(new Set(questions.map(q => q.kind)), new Set(["multiply-line", "multiply-column", "divide-remainder", "divide-exact"]));
});

test("exact divisions alternate a blank R with an explicit 0, and a miss keeps the answer's shape", () => {
  const [exact] = questionsFor(4, 4);
  assert.equal(exact.kind, "divide-exact");
  assert.deepEqual(plannedAnswer(exact, "4-4", 0, 0).boxes, [exact.answer[0], ""]);
  assert.deepEqual(plannedAnswer(exact, "4-4", 0, 1).boxes, [exact.answer[0], "0"]);
  const [remainder] = questionsFor(4, 2);
  assert.deepEqual(wrongAnswer(remainder), [String(Number(remainder.answer[0]) + 1), remainder.answer[1]]);
  assert.equal(plannedAnswer(remainder, "4-9", 0, 0).right, false);
  assert.equal(ANSWER_PLAN["4-6"], "miss-first");
  assert.equal(plannedAnswer(remainder, "4-6", 0, 0).right, false);
  assert.equal(plannedAnswer(remainder, "4-6", 1, 0).right, true);
});

test("the visual check counts pixels beyond the channel tolerance and refuses a size change", () => {
  const image = (pixels, width = pixels.length / 4) => ({ data: Uint8Array.from(pixels), width, height: 1 });
  assert.equal(differingPixels(image([0, 0, 0, 255, 10, 10, 10, 255]), image([20, 0, 0, 255, 90, 10, 10, 255])).count, 1);
  assert.equal(differingPixels(image([0, 0, 0, 255]), image([0, 0, 0, 255, 0, 0, 0, 255])).count, Infinity);
});

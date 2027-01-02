import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import test from "node:test";
import { FIXTURE } from "./parent-journey/config.mjs";
import { assessmentScreen } from "./parent-journey/journey.mjs";
import { ANSWER_PLAN, LEVELS, plannedAnswer, rowsFor, wrongAnswer } from "./parent-journey/plan.mjs";
import { CRON_FILES, migrationOrder } from "./parent-journey/schema.mjs";
import { differingPixels } from "./parent-journey/visual.mjs";

const migrations = readdirSync(new URL("../supabase/migrations", import.meta.url)).filter(name => name.endsWith(".sql"));

test("the three fixture listeners stay distinct and below the default Linux outgoing port range", () => {
  const ports = Object.values(FIXTURE.ports);
  assert.equal(new Set(ports).size, 3);
  for (const port of ports) assert.ok(port >= 1024 && port < 32768, `listener port ${port}`);
});

test("the offline app can reach its own listeners but refuses other ports and external origins", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async url => String(url);
  await import("./parent-journey/offline-fetch.cjs");
  for (const port of [FIXTURE.ports.app, FIXTURE.ports.gateway]) {
    const url = `http://127.0.0.1:${port}/start/test`;
    assert.equal(await fetch(url), url);
  }
  await assert.rejects(fetch(`http://127.0.0.1:${FIXTURE.ports.postgrest}/`), /Fixture refused/);
  await assert.rejects(fetch("https://example.org/"), /Fixture refused/);
  const mail = "https://api.resend.com/emails";
  assert.throws(() => fetch(mail), /without the local key/);
  assert.equal(await fetch(mail, { headers: { authorization: `Bearer ${FIXTURE.mailKey}` } }), `${FIXTURE.gatewayOrigin}/fixture/mail`);
});

test("a completed answer waits for the end screen while the old submit button is still visible", () => {
  const visible = new Set(["button.pv2-submit"]);
  const view = { document: { querySelector: selector => visible.has(selector) }, __pjQuestion: "first" };
  assert.equal(assessmentScreen(null, view), "question");
  assert.equal(assessmentScreen("first", view), false);
  view.__pjQuestion = null;
  assert.equal(assessmentScreen("first", view), false);
  visible.clear();
  assert.equal(assessmentScreen("first", view), false);
  visible.add("[data-part=end-celebration]");
  assert.equal(assessmentScreen("first", view), "end");
});

test("the next question needs both a fresh question id and a submit button", () => {
  const view = { document: { querySelector: () => null }, __pjQuestion: "second" };
  assert.equal(assessmentScreen("first", view), false);
  view.document.querySelector = selector => selector === "button.pv2-submit";
  assert.equal(assessmentScreen("first", view), "question");
});

test("every migration is applied exactly once, same-day dependencies first", () => {
  const order = migrationOrder(migrations);
  assert.deepEqual([...order].sort(), [...migrations].sort());
  const at = name => order.indexOf(name);
  assert.ok(at("20261105_card_update_lock.sql") < at("20261105_card_row_reconcile.sql"));
  assert.ok(at("20261010_add_parents_children.sql") < at("20261010_add_assessments.sql"));
  assert.ok(at("20261108_plan_start_reread.sql") < at("20261108014727_scan_marking_cron.sql"));
  for (const name of CRON_FILES) assert.ok(order.includes(name), name);
  assert.throws(() => migrationOrder(migrations.filter(name => name !== "20261105_card_update_lock.sql")), /missing/);
});

test("every topic is one multiplication or division shape, multiplication in its own number window", () => {
  const rows = LEVELS.flatMap(level => Array.from({ length: 20 }, (_, i) => rowsFor(Number(level), i + 1))).flat();
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  assert.deepEqual(new Set(rows.map(row => row.shape)), new Set(["mul.line", "mul.column", "div.remainder", "div.fact"]));
  const multiplication = rows.filter(row => row.shape.startsWith("mul."));
  const windows = multiplication.map(row => JSON.stringify([row.shape, row.limits.a]));
  assert.equal(new Set(windows).size, multiplication.length, "no two multiplication rows share a shape and number window");
  const division = rows.filter(row => row.shape.startsWith("div."));
  const cells = division.map(row => JSON.stringify([row.shape, row.limits.divisors, row.limits.form, row.limits.quotient]));
  assert.equal(new Set(cells).size, division.length, "no two division rows share a cell");
  assert.equal(rowsFor(4, 20).length, 2, "the key exact-division topic has two cells");
});

test("exact divisions alternate a blank R with an explicit 0, and a miss keeps the answer's shape", () => {
  const exact = { kind: "divide-exact", answer: ["9"] };
  assert.deepEqual(plannedAnswer(exact, "4-4", 0).boxes, [exact.answer[0], ""]);
  assert.deepEqual(plannedAnswer(exact, "4-4", 1).boxes, [exact.answer[0], "0"]);
  const remainder = { kind: "divide-remainder", answer: ["9", "1"] };
  assert.deepEqual(wrongAnswer(remainder), [String(Number(remainder.answer[0]) + 1), remainder.answer[1]]);
  assert.equal(plannedAnswer(remainder, "4-9", 0).right, false);
  assert.equal(ANSWER_PLAN["3-13"], "wrong");
  assert.equal(plannedAnswer(remainder, "4-7", 0).right, true);
});

test("the visual check counts pixels beyond the channel tolerance and refuses a size change", () => {
  const image = (pixels, width = pixels.length / 4) => ({ data: Uint8Array.from(pixels), width, height: 1 });
  assert.equal(differingPixels(image([0, 0, 0, 255, 10, 10, 10, 255]), image([20, 0, 0, 255, 90, 10, 10, 255])).count, 1);
  assert.equal(differingPixels(image([0, 0, 0, 255]), image([0, 0, 0, 255, 0, 0, 0, 255])).count, Infinity);
});

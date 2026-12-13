// The browser half of the parent-journey pilot. A signed-in parent with a saved Grade 4 child takes the placement test
// with the pinned mixed answer set, opens the placed report, joins the waitlist once with Start Plan and gets one
// results email. Answers and expectations come from plan.mjs, expected.json and the seeded bank, never from the screen.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import puppeteer from "puppeteer-core";
import { FIXTURE, pgConfig } from "./config.mjs";
import { PARENT, plannedAnswer } from "./plan.mjs";
import { compareWithBaseline } from "./visual.mjs";

const EXPECTED = JSON.parse(readFileSync(join(import.meta.dirname, "expected.json"), "utf8"));
const MAC_BROWSERS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"];
const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 1 };
const PHONE_WIDTH = 390;
const STEADY_CSS = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
const PRINTED_BLANKS = /[□☐▢]/;
const possessive = name => `${name}’s`;

async function chromium() {
  if (process.env.CHROMIUM_PATH) return { executablePath: process.env.CHROMIUM_PATH, args: [] };
  if (process.platform === "linux") {
    const { default: sparticuz } = await import("@sparticuz/chromium");
    return { executablePath: await sparticuz.executablePath(), args: sparticuz.args };
  }
  const local = MAC_BROWSERS.find(path => existsSync(path));
  if (!local) throw Error("No Chromium found. Set CHROMIUM_PATH.");
  return { executablePath: local, args: [] };
}

/** Only the app and the fixture gateway. Anything else is refused and listed, so a new outside call shows up. */
async function loopbackOnly(page, refused) {
  await page.setRequestInterception(true);
  page.on("request", request => {
    const url = request.url();
    if (/^(data|blob):/.test(url) || url.startsWith(FIXTURE.appOrigin + "/") || url.startsWith(FIXTURE.gatewayOrigin + "/")) {
      return void request.continue();
    }
    refused.add(new URL(url).origin);
    void request.abort("blockedbyclient");
  });
}

async function steady(page) {
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument(css => {
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
    });
  }, STEADY_CSS);
}

const textOf = (page, selector) => page.$eval(selector, el => el.innerText);
async function clickText(page, selector, text, timeout = 15_000) {
  const handle = await page.waitForFunction((sel, want) => [...document.querySelectorAll(sel)]
    .find(el => el.innerText.replace(/\s+/g, " ").trim().startsWith(want) && !el.disabled), { timeout }, selector, text);
  await handle.asElement().click();
}

function mailOf(run) {
  const file = join(run, "mail.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}
async function waitForMail(run, match, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const found = mailOf(run).filter(match);
    if (found.length || Date.now() > deadline) return found;
    await new Promise(r => setTimeout(r, 250));
  }
}

async function signIn(page, run) {
  await page.goto(`${FIXTURE.appOrigin}/sign-in?next=/start/test`, { waitUntil: "networkidle0" });
  await clickText(page, "button", "Email me a sign-in code instead");
  await page.waitForSelector("#s-email");
  await page.type("#s-email", PARENT.email);
  await clickText(page, "button[type=submit]", "Email me a code");
  await page.waitForSelector("#s-code");
  const [code] = await waitForMail(run, m => m.kind === "otp" && m.to[0] === PARENT.email);
  assert.ok(code, "the sign-in code reached the local mail sink");
  await page.type("#s-code", code.otp);
  await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), clickText(page, "button[type=submit]", "Sign in")]);
}

/**
 * UNI-411: a signed-in parent with a saved child picks that child and is not asked to type the name again.
 * Until that change is on main the start screen still asks, so the check is recorded as a pending gap. The expectation
 * itself is unchanged: when the name field disappears this throws, so the pending marker must be removed.
 */
const UNI_411_PENDING = true;
async function startScreen(page, findings) {
  await page.waitForSelector('[role=radiogroup][aria-label="Current grade"]');
  const asksName = (await page.$("#pv2-child-name")) !== null;
  if (UNI_411_PENDING) {
    if (!asksName) throw Error("UNI-411 is fixed: the start screen no longer asks for the saved child's name. Set UNI_411_PENDING to false.");
    findings.pending.push("UNI-411: signed-in parent with a saved child is still asked for the child's first name on /start/test");
    await page.type("#pv2-child-name", PARENT.child);
  } else {
    assert.equal(asksName, false, "a signed-in parent with a saved child is not asked for the name again");
  }
  await clickText(page, "button.pv2-grade[role=radio]", String(PARENT.grade));
  await clickText(page, "button[type=submit].pv2-btn", "Continue");
  await clickText(page, "button", "I understand. Start the warm-up");
  await clickText(page, "button.pv2-quiet", "End warm-up");
  await clickText(page, "button", "Continue");
}

/** What the screen shows for the current question, read for the checks only. */
const readQuestion = page => page.evaluate(() => {
  const screen = document.querySelector(".pv2-question")?.closest("form, section, main, div[data-part]") ?? document.body;
  const boxes = [...document.querySelectorAll("button[data-pv2-box]")].map(b => b.getAttribute("aria-label"));
  const math = [...document.querySelectorAll("[aria-label$=' times '], [aria-label*=' times '], [aria-label*=' divided by ']")]
    .map(el => el.getAttribute("aria-label"));
  const rem = document.querySelector('.pv2-rem[aria-label="Quotient and remainder"]');
  return { text: screen.innerText, boxes, math, remainderR: rem?.querySelector(".pv2-rem-r")?.textContent ?? null,
    submitDisabled: document.querySelector("button.pv2-submit")?.disabled ?? null };
});

async function typeBoxes(page, values) {
  const boxes = await page.$$("button[data-pv2-box]");
  for (const [i, value] of values.entries()) {
    if (value === "") continue;
    await boxes[i].click();
    await page.keyboard.type(value);
  }
}

async function takeTest(page, seed, current, findings) {
  const byId = new Map(seed.questions.map(q => [q.id, q]));
  const seenInTopic = new Map();
  let exactDivisions = 0;
  let checkedEmptyBoxes = false;
  const ledger = [];
  for (let n = 1; n <= 80; n++) {
    await page.waitForFunction(() => document.querySelector("button.pv2-submit") || document.querySelector("[data-part=parent-details], [data-part=claim-details], .pv2-ask"), { timeout: 15_000 });
    if (!(await page.$("button.pv2-submit")) || !current.question) break;
    const questionId = current.question.id;
    const question = byId.get(questionId.split("/").at(-1));
    assert.ok(question, `question ${questionId} is one the fixture seeded`);
    const shown = await readQuestion(page);
    // Real answer boxes, never a printed square, on every multiplication and division prompt.
    assert.equal(PRINTED_BLANKS.test(shown.text), false, `no printed square shows on ${question.id}: ${JSON.stringify(shown.text)}`);
    assert.equal(/\bblank\b/.test(shown.text), false, `no "blank" stand-in shows on ${question.id}`);
    if (question.kind.startsWith("multiply")) {
      const [a, b] = question.prompt.replace("= □", "").split(/\n?×/).map(s => s.trim());
      assert.ok(shown.math.includes(`${a} times ${b}`), `${question.id} reads as ${a} times ${b}`);
      assert.deepEqual(shown.boxes, ["answer, empty"], `${question.id} has one answer box`);
    } else {
      const [dividend, divisor] = question.prompt.includes(")")
        ? question.prompt.split("\n")[1].split(")").reverse()
        : question.prompt.split(" = ")[0].split(" ÷ ");
      assert.ok(shown.math.includes(`${dividend} divided by ${divisor}`) || shown.text.includes(`${divisor})${dividend}`) || shown.text.includes(dividend),
        `${question.id} shows ${dividend} ÷ ${divisor}`);
      assert.equal(shown.remainderR, "R", `${question.id} shows the R box`);
      assert.deepEqual(shown.boxes, ["quotient, empty", "remainder, empty"], `${question.id} has quotient and remainder boxes`);
      if (!checkedEmptyBoxes) {
        assert.equal(shown.submitDisabled, true, "Submit stays off while both division boxes are empty");
        checkedEmptyBoxes = true;
      }
    }
    const nth = seenInTopic.get(question.topicCode) ?? 0;
    seenInTopic.set(question.topicCode, nth + 1);
    const planned = plannedAnswer(question, question.topicCode, nth, exactDivisions);
    if (question.kind === "divide-exact") exactDivisions++;
    await typeBoxes(page, planned.boxes);
    const before = questionId;
    await page.click("button.pv2-submit");
    await page.waitForFunction(id => !document.querySelector("button.pv2-submit") || window.__pjQuestion !== id, { timeout: 15_000 }, before)
      .catch(() => { throw Error(`no next question after ${question.id}`); });
    ledger.push({ n, id: question.id, level: question.id.split("-")[1], topicCode: question.topicCode, topicTitle: question.topicTitle,
      kind: question.kind, prompt: question.prompt, typed: planned.boxes, right: planned.right });
  }
  findings.ledger = ledger;
  return ledger;
}

/** The parent's steps after the last answer, for a signed-in parent with one saved child. */
async function finishAsParent(page) {
  // Country and province, the goal questions, then the child choice: each screen is answered with the saved child's facts.
  for (let step = 0; step < 12; step++) {
    await page.waitForFunction(() => document.querySelector(".pv2-ask-h, .pv2-parent-h2, article.report-v2-card"), { timeout: 15_000 });
    if (await page.$("article.report-v2-card")) return;
    const heading = await page.$eval(".pv2-ask-h, .pv2-parent-h2", el => el.innerText.trim());
    if (/Where do you live/.test(heading)) {
      await clickText(page, '[aria-label=Country] button', "Canada");
      await page.select("select", PARENT.subdivision).catch(() => undefined);
      await clickText(page, "button", "Next");
    } else if (/Which child is this report for/.test(heading)) {
      await clickText(page, '[role=radiogroup][aria-label="Choose a child"] label, [role=radiogroup][aria-label="Choose a child"] [role=radio]', PARENT.child);
      await clickText(page, "button", "Continue");
    } else if (/Opening the report/.test(heading)) {
      await page.waitForSelector("article.report-v2-card", { timeout: 20_000 });
    } else {
      // A goal question: its first card.
      await page.click(".pv2-cards button");
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw Error("the parent steps did not reach the report");
}

async function reportChecks(page, ledger, findings) {
  const reportUrl = page.url();
  const attemptId = new URL(reportUrl).pathname.split("/").at(-1);
  // The road: visible, with the approved step grouping.
  await page.waitForSelector(".report-v2-road", { visible: true });
  const road = await page.$$eval(".report-v2-road-step", steps => steps.map(step => ({
    number: step.querySelector(".report-v2-road-step-number")?.innerText.trim(),
    meta: step.querySelector(".report-v2-road-step-meta")?.innerText.replace(/\s+/g, " ").trim(),
  })));
  findings.road = road;
  assert.deepEqual(road, EXPECTED.road, "the road shows the approved steps");

  // Needs work: exactly the expected topics, each a topic the ledger missed or an explained omission.
  const work = await page.$$eval("[data-report-section=found]", ([found]) => {
    const heading = [...found.querySelectorAll("h3, h4, p, div")].find(el => /needs to work on/.test(el.innerText) && el.children.length === 0);
    const column = heading?.parentElement;
    return column ? [...column.querySelectorAll("li")].map(li => li.innerText.replace(/\s+/g, " ").trim()) : [];
  });
  findings.work = work;
  assert.deepEqual(work, EXPECTED.needsWork, "Needs work lists the expected topics");
  const missedTopics = [...new Set(ledger.filter(row => !row.right).map(row => row.topicTitle))];
  for (const title of missedTopics) {
    const shown = EXPECTED.needsWork.some(line => line.includes(title));
    const omitted = EXPECTED.omittedFromNeedsWork[title];
    assert.ok(shown || omitted, `missed topic "${title}" is in Needs work or has a documented omission`);
  }

  // Full results: every miss in the ledger is accounted for under its topic.
  await page.$eval('details[data-report-open="full-results"]', el => { el.open = true; });
  const full = await page.$eval('[data-report-section="full"]', el => el.innerText);
  findings.fullResults = full.slice(0, 4000);
  for (const title of missedTopics) assert.ok(full.includes(title), `Full results lists missed topic "${title}"`);
  return attemptId;
}

async function startPlan(page, sql, ids, attemptId, out, visuals) {
  const cta = '[data-report-section="next"]';
  const button = `${cta} button.report-v2-action`;
  await page.waitForSelector(button, { visible: true });
  assert.equal((await textOf(page, button)).replace(/\s+/g, " ").trim(), `Start ${possessive(PARENT.child)} Plan`);
  for (const width of [PHONE_WIDTH, DESKTOP.width]) {
    await page.setViewport({ ...DESKTOP, width });
    const section = await page.$(cta);
    await section.scrollIntoView();
    visuals.push(await compareWithBaseline(`start-plan-cta-${width}`, await section.screenshot({ type: "png" }), out));
  }
  await page.setViewport(DESKTOP);
  await page.click(button);
  const joined = `${cta} [role=status].report-v2-plan-feedback`;
  await page.waitForSelector(joined, { visible: true });
  assert.ok((await textOf(page, joined)).includes("You’re on the waitlist."));
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector(joined, { visible: true });
  assert.ok(await page.$(`${joined} svg`), "the checkmark stays after reload");
  assert.equal(await page.$(button), null, "Start Plan does not show again after reload");
  const joins = await sql.query("select child_id, v2_attempt_id from waitlist_joins where child_id = $1", [ids.childId]);
  assert.deepEqual(joins.rows, [{ child_id: ids.childId, v2_attempt_id: attemptId }], "one matching waitlist join");
  const cards = await sql.query("select count(*)::int as n from card_setups where parent_id = $1", [ids.parentId]);
  assert.equal(cards.rows[0].n, 0, "no card setup");
}

async function resultsEmail(browser, run, attemptId, out, visuals) {
  const subject = `${possessive(PARENT.child).replace("’", "'")} math results are ready`;
  const sent = await waitForMail(run, m => m.kind === "parent" && /math results are ready/.test(m.subject));
  assert.equal(sent.length, 1, "one results email");
  const [mail] = sent;
  assert.deepEqual(mail.to, [PARENT.email]);
  assert.equal(mail.subject, EXPECTED.email.subject ?? subject);
  assert.equal(mail.from, EXPECTED.email.from);
  const actions = [...mail.html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map(([, href, label]) => ({ href, label: label.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() }))
    .filter(a => !/unsubscribe|mailto:/i.test(a.href));
  assert.equal(actions.length, 1, `the email has one action: ${JSON.stringify(actions)}`);
  assert.equal(actions[0].label, EXPECTED.email.action);
  assert.equal(new URL(actions[0].href).pathname, `/account/report/${attemptId}`);
  const page = await browser.newPage();
  await loopbackOnly(page, new Set());
  await steady(page);
  for (const width of [PHONE_WIDTH, DESKTOP.width]) {
    await page.setViewport({ ...DESKTOP, width });
    await page.setContent(mail.html, { waitUntil: "load" });
    await page.addStyleTag({ content: STEADY_CSS });
    const height = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height }, captureBeyondViewport: true });
    visuals.push(await compareWithBaseline(`results-email-${width}`, png, out));
  }
  await page.close();
  return mail;
}

export async function journey({ run, out, timing }) {
  mkdirSync(out, { recursive: true });
  const seed = JSON.parse(readFileSync(join(run, "seed.json"), "utf8"));
  const findings = { pending: [], refused: [] };
  const refused = new Set();
  const visuals = [];
  const sql = new pg.Client(pgConfig());
  await sql.connect();
  const launchStarted = Date.now();
  const browser = await puppeteer.launch({ ...(await chromium()), headless: true, defaultViewport: DESKTOP });
  timing("browser-launch", Date.now() - launchStarted);
  const page = await browser.newPage();
  const current = { question: null };
  try {
    await loopbackOnly(page, refused);
    await steady(page);
    // The question the server last sent, from its own replies: the journey looks it up in the seed by id.
    page.on("response", async response => {
      if (!/\/api\/assessment-v2\/attempts\b/.test(response.url()) || !response.ok()) return;
      const body = await response.json().catch(() => null);
      const question = body?.question?.question;
      current.question = body?.status === "in_progress" && question ? question : body?.status ? null : current.question;
      await page.evaluate(id => { window.__pjQuestion = id; }, current.question?.id ?? null).catch(() => undefined);
    });
    let started = Date.now();
    await signIn(page, run);
    await page.goto(`${FIXTURE.appOrigin}/start/test`, { waitUntil: "networkidle0" });
    await startScreen(page, findings);
    const ledger = await takeTest(page, seed, current, findings);
    timing("browser-test", Date.now() - started, `${ledger.length} questions`);
    started = Date.now();
    await finishAsParent(page);
    const attemptId = await reportChecks(page, ledger, findings);
    timing("browser-report", Date.now() - started);
    started = Date.now();
    await startPlan(page, sql, seed.family, attemptId, out, visuals);
    await resultsEmail(browser, run, attemptId, out, visuals);
    timing("screenshots-and-email", Date.now() - started, visuals.map(v => `${v.name}:${v.status}`).join(", "));
    const failed = visuals.filter(v => v.status === "different" || v.status === "missing");
    assert.deepEqual(failed.map(v => v.message), [], "clipped CTA and email renders match their reviewed baselines");
  } catch (error) {
    await page.screenshot({ path: join(out, "failure.jpg"), type: "jpeg", quality: 70, fullPage: true }).catch(() => undefined);
    throw error;
  } finally {
    findings.refused = [...refused];
    findings.visuals = visuals;
    writeFileSync(join(out, "findings.json"), JSON.stringify(findings, null, 1));
    for (const note of findings.pending) console.log(`PENDING ${note}`);
    await browser.close();
    await sql.end();
  }
}

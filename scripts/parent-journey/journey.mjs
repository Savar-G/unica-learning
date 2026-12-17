// The browser half of the parent-journey pilot. A signed-in parent with a saved Grade 4 child takes the placement test
// from the public start with the pinned mixed answer set. The public start is for a new child (2026-12-12: saved children
// start from Account), so the report is saved to a new child of the typed name. The parent opens the placed report, joins
// the waitlist once with Start Plan and gets one results email. Answers and expectations come from plan.mjs, expected.json and the seeded bank, never from the screen.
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
// The approved report wording writes the possessive with a straight apostrophe ("Start [child]'s Plan").
const possessive = name => `${name}'s`;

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

/** The parent declines optional cookies once, so the banner never covers a button. */
async function declineCookies(page) {
  const banner = await page.waitForSelector("[data-cookie-banner]", { visible: true, timeout: 5_000 }).catch(() => null);
  if (!banner) return;
  await clickText(page, "[data-cookie-banner] button", "Reject optional cookies");
  await page.waitForSelector("[data-cookie-banner]", { hidden: true });
}

async function signIn(page, run) {
  await page.goto(`${FIXTURE.appOrigin}/sign-in?next=/start/test`, { waitUntil: "networkidle0" });
  await declineCookies(page);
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
 * The public start asks every parent for the new child's first name, a signed-in parent with saved children too: saved
 * children start their test from Account, never from here (2026-12-12, which replaced UNI-411's chooser at this start).
 */
async function startScreen(page) {
  await page.waitForSelector('[role=radiogroup][aria-label="Current grade"]');
  assert.ok(await page.$("#pv2-child-name"), "the public start asks for the new child's first name");
  await page.type("#pv2-child-name", PARENT.child);
  await clickText(page, "button.pv2-grade[role=radio]", String(PARENT.grade));
  await clickText(page, "button[type=submit].pv2-btn", "Continue");
  await clickText(page, "button", "I understand. Start the warm-up");
  await clickText(page, "button.pv2-quiet", "End warm-up");
  await clickText(page, "button", "Continue");
}

/**
 * What the screen shows for the current question, read for the checks only. It waits for the question in hand to
 * settle on screen (one question, fresh empty boxes), since the last one slides away first.
 */
const readQuestion = (page, numbers) => page.waitForFunction(want => {
  const questions = [...document.querySelectorAll(".pv2-question")];
  if (questions.length !== 1) return null;
  const [question] = questions;
  const label = question.getAttribute("aria-label") ?? "";
  if (!want.every(n => label.includes(n))) return null;
  const boxes = [...document.querySelectorAll("button[data-pv2-box]")].map(b => b.getAttribute("aria-label"));
  if (!boxes.length || boxes.some(b => !b.endsWith(", empty"))) return null;
  const screen = question.closest("form, section, main, div[data-part]") ?? document.body;
  const text = screen.innerText;
  if (!text.trim()) return null;
  const rem = document.querySelector('.pv2-rem[aria-label="Quotient and remainder"]');
  return { text, questionText: question.innerText, boxes, math: [label], remainderR: rem?.querySelector(".pv2-rem-r")?.textContent ?? null,
    submitDisabled: document.querySelector("button.pv2-submit")?.disabled ?? null };
}, { timeout: 10_000 }, numbers).then(handle => handle.jsonValue());

async function typeBoxes(page, values) {
  const boxes = await page.$$("button[data-pv2-box]");
  for (const [i, value] of values.entries()) {
    if (value === "") continue;
    await boxes[i].click();
    await page.keyboard.type(value);
  }
}

async function takeTest(page, seed, current, findings) {
  // Every seeded prompt is distinct across the live levels (the freeze requires it), so the prompt names the question.
  const lookup = served => {
    const same = seed.questions.filter(q => q.key === String(served.prompt).replace(/\s+/g, ""));
    return same.length === 1 ? same[0] : null;
  };
  let exactDivisions = 0;
  let checkedEmptyBoxes = false;
  const ledger = [];
  for (let n = 1; n <= 80; n++) {
    await page.waitForFunction(() => document.querySelector("button.pv2-submit") || document.querySelector("[data-part=end-celebration]"), { timeout: 15_000 });
    if (!(await page.$("button.pv2-submit"))) break;
    await page.waitForFunction(() => window.__pjQuestion, { timeout: 15_000 });
    const questionId = current.question.id;
    const question = lookup(current.question);
    assert.ok(question, `question ${questionId} ${JSON.stringify(current.question.prompt)} is one seeded question`);
    assert.ok(!/\bfixture\b/i.test(current.question.prompt), "walkthrough served a placeholder prompt");
    const shown = await readQuestion(page, question.prompt.match(/\d+/g)).catch(() => {
      throw Error(`question ${question.key} did not settle on screen`);
    });
    // Real answer boxes, never a printed square, on every multiplication and division prompt.
    const label = question.key;
    assert.equal(PRINTED_BLANKS.test(shown.text), false, `no printed square shows on ${label}: ${JSON.stringify(shown.text)}`);
    // The word may appear in the R hint under the question, never in the question itself.
    assert.equal(/\bblank\b/i.test(shown.questionText), false, `no "blank" stand-in shows on ${label}: ${JSON.stringify(shown.questionText)}`);
    const numbers = question.prompt.match(/\d+/g);
    if (question.kind.startsWith("multiply")) {
      assert.ok(shown.math.includes(`${numbers[0]} times ${numbers[1]}`), `${label} reads as ${numbers[0]} times ${numbers[1]}: ${shown.math}`);
      assert.deepEqual(shown.boxes, ["answer, empty"], `${label} has one answer box`);
    } else {
      const [dividend, divisor] = question.prompt.includes(")") ? [numbers[1], numbers[0]] : numbers;
      assert.ok(shown.math.includes(`${dividend} divided by ${divisor}`) || shown.text.replace(/\s+/g, "").includes(`${divisor})${dividend}`),
        `${label} shows ${dividend} ÷ ${divisor}: ${shown.math} ${JSON.stringify(shown.text)}`);
      assert.equal(shown.remainderR, "R", `${label} shows the R box`);
      assert.deepEqual(shown.boxes, ["quotient, empty", "remainder, empty"], `${label} has quotient and remainder boxes`);
      if (!checkedEmptyBoxes) {
        assert.equal(shown.submitDisabled, true, "Submit stays off while both division boxes are empty");
        checkedEmptyBoxes = true;
      }
    }
    const planned = plannedAnswer(question, question.topicCode, exactDivisions);
    if (question.kind === "divide-exact") exactDivisions++;
    await typeBoxes(page, planned.boxes);
    const before = questionId;
    await page.click("button.pv2-submit");
    await page.waitForFunction(id => !document.querySelector("button.pv2-submit") || window.__pjQuestion !== id, { timeout: 15_000 }, before)
      .catch(() => { throw Error(`no next question after ${label}`); });
    ledger.push({ n, key: question.key, level: question.topicCode.split("-")[0], topicCode: question.topicCode, topicTitle: question.topicTitle,
      kind: question.kind, prompt: question.prompt, typed: planned.boxes, right: planned.right });
  }
  findings.ledger = ledger;
  return ledger;
}

/** The parent's steps after the last answer, for a signed-in parent with one saved child. */
async function finishAsParent(page, findings) {
  // The child's screen is the celebration only. The parent's card opens from its button.
  await page.waitForSelector("[data-part=end-celebration]", { timeout: 15_000 });
  assert.equal(await page.$(".pv2-parent-card"), null, "the child's End screen shows no parent card");
  await clickText(page, "button.pv2-btn", "I'm the parent");
  // The report email, country and province, the goal question: each answered with the saved facts. The saved child is
  // never offered here; the report goes to a new child of the typed name.
  const steps = [];
  findings.parentSteps = steps;
  for (let step = 0; step < 12; step++) {
    await page.waitForFunction(() => document.querySelector(".pv2-ask-h, .pv2-parent-h2, article.report-v2-card"), { timeout: 15_000 });
    if (await page.$("article.report-v2-card")) return;
    const heading = await page.$$eval(".pv2-ask-h, .pv2-parent-h2", els => els.map(el => el.innerText.replace(/\s+/g, " ").trim()).join(" | "));
    if (steps.at(-1) !== heading) steps.push(heading);
    if (/Where should we send/.test(heading)) {
      assert.equal(await page.$eval('input[type=email]', el => el.value), PARENT.email, "the signed-in parent's email is filled in");
      // The phone number sits under the email (#1684). The seeded parent has none saved, so the parent types one.
      const phone = await page.$("input[type=tel]");
      if (phone && !(await phone.evaluate(el => el.value))) await phone.type(PARENT.phone);
      await clickText(page, "button[type=submit], button.pv2-btn", "Continue");
    } else if (/Where do you live/.test(heading)) {
      await clickText(page, "[aria-label=Country] button", "Canada");
      await page.select("select.pv2-select", PARENT.subdivision);
      await clickText(page, "button.pv2-btn", "Next");
    } else if (/placement report is ready/.test(heading)) {
      await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), clickText(page, "a.pv2-btn", "See the report")]);
    } else if (/Opening the report/.test(heading)) {
      // The claim is in flight: it opens the report.
      assert.equal(await page.$("[role=radiogroup]"), null, "the save step never lists the saved children");
    } else if (await page.$(".pv2-cards button:not([disabled])")) {
      // The goal question: its first card.
      await page.click(".pv2-cards button");
    }
    await page.waitForFunction(seen => {
      const now = [...document.querySelectorAll(".pv2-ask-h, .pv2-parent-h2")].map(el => el.innerText.replace(/\s+/g, " ").trim()).join(" | ");
      return document.querySelector("article.report-v2-card") || now !== seen;
    }, { timeout: 20_000 }, heading).catch(() => { throw Error(`the parent step "${heading}" did not move on`); });
  }
  throw Error(`the parent steps did not reach the report: ${steps.join(" → ")}`);
}

async function reportChecks(page, ledger, findings) {
  const attemptId = new URL(page.url()).pathname.split("/").at(-1);
  // Everything is read first, so a failed run's findings show the whole report.
  await page.waitForSelector(".report-v2-road", { visible: true });
  findings.road = await page.$$eval(".report-v2-road-step", steps => steps.map(step => ({
    name: step.querySelector(":scope > strong")?.innerText.trim(),
    meta: step.querySelector(".report-v2-road-step-meta")?.innerText.replace(/\s+/g, " ").trim(),
  })));
  findings.work = await page.$$eval("[data-report-section=found] .report-v2-columns > div", columns => {
    const column = columns.find(el => /needs to work on/.test(el.querySelector(":scope > h3")?.innerText ?? ""));
    return [...(column?.querySelectorAll(":scope > ul.report-v2-findings > li") ?? [])].map(li => ({
      title: li.querySelector("h4")?.firstChild?.textContent?.trim(),
      grade: li.querySelector("h4 small")?.innerText.trim() ?? null,
      score: li.querySelector(".report-v2-score")?.innerText.trim(),
    }));
  });
  await page.$eval('details[data-report-open="full-results"]', el => { el.open = true; });
  const full = (await page.$eval('[data-report-section="full"]', el => el.innerText)).replace(/\s+/g, " ");
  findings.fullResults = full.slice(0, 6000);
  const topics = new Map();
  for (const row of ledger) {
    const topic = topics.get(row.topicTitle) ?? { title: row.topicTitle, code: row.topicCode, right: 0, asked: 0 };
    topic.asked++;
    if (row.right) topic.right++;
    topics.set(row.topicTitle, topic);
  }
  const missed = [...topics.values()].filter(topic => topic.right < topic.asked);
  findings.ledgerCounts = Object.fromEntries([...topics.values()].map(({ code, asked, right }) => [code, { asked, right }]));

  // The ledger itself, against counts pinned apart from the app: a skipped or extra topic fails here.
  assert.equal(ledger.length, EXPECTED.ledger.total, "the test asks the pinned number of questions");
  assert.deepEqual(findings.ledgerCounts, EXPECTED.ledger.topics, "each topic asks and is answered as pinned");
  // The division cases: a blank R, an explicit R 0 and a nonzero R, each marked as planned.
  const exact = ledger.filter(row => row.kind === "divide-exact" && row.right);
  assert.ok(exact.some(row => row.typed[1] === ""), "a right exact division with a blank R");
  assert.ok(exact.some(row => row.typed[1] === "0"), "a right exact division with an explicit R 0");
  assert.ok(ledger.some(row => row.kind === "divide-remainder" && row.right && Number(row.typed[1]) > 0), "a right division with a nonzero R");
  findings.missedTopics = missed.map(topic => topic.title);

  // The road: visible, with the approved step grouping.
  assert.deepEqual(findings.road, EXPECTED.road, "the road shows the approved steps");
  // Needs work: exactly the expected topics. Every missed topic is there or follows a documented omission rule.
  assert.deepEqual(findings.work, EXPECTED.needsWork, "Needs work lists the expected topics");
  const later = full.split(/Later in Grade \d+/).slice(1).join(" ");
  for (const topic of missed) {
    if (EXPECTED.needsWork.some(row => row.title === topic.title)) continue;
    const rule = EXPECTED.omittedFromNeedsWork[topic.code];
    assert.ok(rule, `missed topic ${topic.code} "${topic.title}" is in Needs work or has a documented omission`);
    assert.equal(rule.title, topic.title);
    if (rule.listedUnder === "later") assert.ok(later.includes(topic.title), `${topic.code} is listed under "Later in Grade" in Full results`);
  }
  // Full results: the exact ledger, topic by topic, and one "Incorrect" per miss.
  for (const topic of topics.values()) {
    assert.ok(full.includes(`${topic.title} ${topic.right} of ${topic.asked} right`),
      `Full results shows ${topic.code} "${topic.title}" ${topic.right} of ${topic.asked} right`);
  }
  assert.equal(full.match(/\bIncorrect\b/g)?.length ?? 0, ledger.filter(row => !row.right).length, "one Incorrect per missed question");
  return attemptId;
}

async function checkPhoneResultRows(page) {
  const rows = await page.$$eval(".report-v2-result-table tbody tr", rows => rows.map(row => {
    const [question, submitted, , answer] = [...row.cells].map(cell => cell.getBoundingClientRect());
    return {
      prompt: row.querySelector(".report-v2-result-prompt").textContent,
      stacked: getComputedStyle(row).display === "grid"
        && Math.abs(question.width - row.getBoundingClientRect().width) < 1
        && submitted.top >= question.bottom - 1 && answer.top >= question.bottom - 1,
    };
  }));
  assert.ok(rows.length > 0, "the phone report has Full Results rows");
  assert.deepEqual(rows.filter(row => !row.stacked).map(row => row.prompt), [], "every phone Full Results question fills its row above the answers");
}

async function startPlan(page, sql, ids, attemptId, out, visuals) {
  const cta = '[data-report-section="next"]';
  const button = `${cta} button.report-v2-action`;
  await page.waitForSelector(button, { visible: true });
  assert.equal((await textOf(page, button)).replace(/\s+/g, " ").trim(), `Start ${possessive(PARENT.child)} Plan`);
  for (const width of [PHONE_WIDTH, DESKTOP.width]) {
    await page.setViewport({ ...DESKTOP, width });
    if (width === PHONE_WIDTH) await checkPhoneResultRows(page);
    const section = await page.$(cta);
    await section.scrollIntoView();
    visuals.push(await compareWithBaseline(`start-plan-cta-${width}`, await section.screenshot({ type: "png" }), out));
  }
  await page.setViewport(DESKTOP);
  await page.click(button);
  // The confirmation follows the Next step section. The button stays: a second press only focuses the confirmation.
  const joined = "[role=status].report-v2-plan-feedback";
  await page.waitForSelector(joined, { visible: true });
  assert.ok((await textOf(page, joined)).includes("You’re on the waitlist."));
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector(joined, { visible: true });
  assert.ok(await page.$(`${joined} svg`), "the checkmark stays after reload");
  // The public start saved the report to a new child of the typed name, next to the seeded one.
  const saved = await sql.query("select c.id, c.first_name from assessment_v2_attempts a join children c on c.id = a.child_id where a.id = $1", [attemptId]);
  assert.equal(saved.rows.length, 1, "the report is saved to a child");
  const [{ id: childId, first_name: firstName }] = saved.rows;
  assert.notEqual(childId, ids.childId, "the public start adds a new child, never the saved one");
  assert.equal(firstName, PARENT.child, "the new child has the typed name");
  const joins = await sql.query("select child_id, v2_attempt_id from waitlist_joins where parent_id = $1", [ids.parentId]);
  assert.deepEqual(joins.rows, [{ child_id: childId, v2_attempt_id: attemptId }], "one matching waitlist join");
  const cards = await sql.query("select count(*)::int as n from card_setups where parent_id = $1", [ids.parentId]);
  assert.equal(cards.rows[0].n, 0, "no card setup");
}

async function resultsEmail(browser, run, attemptId, out, visuals) {
  const sent = await waitForMail(run, m => m.kind === "parent" && /math results are ready/.test(m.subject));
  assert.equal(sent.length, 1, "one results email");
  const [mail] = sent;
  assert.deepEqual(mail.to, [PARENT.email]);
  assert.equal(mail.subject, EXPECTED.email.subject);
  assert.equal(mail.from, EXPECTED.email.from);
  const page = await browser.newPage();
  await loopbackOnly(page, new Set());
  await steady(page);
  await page.setContent(mail.html, { waitUntil: "load" });
  // The email's links as a mail client shows them; unsubscribe and mailto links are not actions.
  const actions = (await page.$$eval("a[href]", links => links.map(a => ({ href: a.href, label: a.innerText.replace(/\s+/g, " ").trim() }))))
    .filter(a => !/unsubscribe|^mailto:/i.test(a.href));
  assert.equal(actions.length, 1, `the email has one action: ${JSON.stringify(actions)}`);
  assert.equal(actions[0].label, EXPECTED.email.action);
  assert.equal(new URL(actions[0].href).pathname, `/account/report/${attemptId}`);
  for (const width of [PHONE_WIDTH, DESKTOP.width]) {
    // A short viewport, so the clip is the email's own height rather than the window's.
    await page.setViewport({ ...DESKTOP, width, height: 100 });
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
      // Facts and claim replies carry no question; only a finished test clears it.
      if (body?.status === "in_progress" && question) current.question = question;
      else if (body?.status === "completed" || body?.status === "expired") current.question = null;
      await page.evaluate(id => { window.__pjQuestion = id; }, current.question?.id ?? null).catch(() => undefined);
    });
    let started = Date.now();
    await signIn(page, run);
    await page.goto(`${FIXTURE.appOrigin}/start/test`, { waitUntil: "networkidle0" });
    await startScreen(page);
    const ledger = await takeTest(page, seed, current, findings);
    timing("browser-test", Date.now() - started, `${ledger.length} questions`);
    started = Date.now();
    await finishAsParent(page, findings);
    await page.$eval('details[data-report-open="full-results"]', el => { el.open = true; }).catch(() => undefined);
    await page.screenshot({ path: join(out, "report.jpg"), type: "jpeg", quality: 60, fullPage: true });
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

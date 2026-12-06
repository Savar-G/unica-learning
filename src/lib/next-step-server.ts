import "server-only";
import { after } from "next/server";
import type Stripe from "stripe";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { gradeName, withFamilyCardOperation, type Province } from "@/lib/assessment";
import { emailConfigProblem, sendEmail } from "@/lib/email-delivery";
import type { SendTag } from "@/lib/email-send-kinds";
import { SUPPORT_EMAIL, BOOKING_URL } from "@/lib/contact";
import { waitlistEmail } from "@/lib/founder-emails";
import type { CardCheckResult, CardResult, NextStepError, ReportSrc, WaitlistResult } from "@/lib/next-step";
import { REPORT_PLANS, reportPath, type PlanOption } from "@/lib/report-view";
import { CURRICULA, curriculumOf } from "@/lib/signup";
import { priceWithOffer, type PlanId } from "@/lib/site";
import { reportCardCustomer, reportCardCheckout, stripe, type ReportCardSetup } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase-auth";
import { checkCard, chooseCardPlan, completeSavedCard, type CardEvidence } from "@/lib/saved-card";
import { savedCards } from "@/lib/saved-card-server";
import { beginCardOperation, endCardOperation } from "@/lib/family-deletion-store";
import { sendQueuedWorkbookWelcome } from "@/lib/workbook-email-server";
import { registerReportCheckout, ReportCheckoutRefused, reportCheckoutStatus } from "@/lib/report-checkout-store";
import { recordReportEvent, reportEventKey } from "@/lib/report-events-server";
import { supabaseV2ChildReader } from "@/lib/assessment-v2-report/child-reader";
import { supabaseAssessmentV2Store } from "@/lib/assessment-v2-attempt/supabase-store";

// The report's next step (#66), on the server. The routes pass the signed-in parent from the session cookie, never
// from the request body, and every read here is filtered by that parent, so a parent can act only on their own report.
// One row per child in card_setups and in waitlist_joins: a second click updates or finds that row, never a new one.

type Fail = { ok: false; error: NextStepError; status: number };
const fail = (error: NextStepError, status: number): Fail => ({ ok: false, error, status });

/** The report with what the next step needs, read with the secret key for this parent only. */
interface ReportRow {
  id: string;
  child_id: string;
  /** Null for a v2 report, whose id is the attempt's (UNI-324). */
  assessment_id: string | null;
  cta: string | null;
  assessment: { province: Province; grade: number } | null;
  child: { first_name: string } | null;
  v2?: boolean;
}

interface ParentRow {
  name: string;
  email: string;
  /** Null when the parent signed up on a phone (D-134). */
  postal: string | null;
}

async function load(admin: SupabaseClient<Database>, parentId: string, reportId: string, cta: "card" | "waitlist"): Promise<{ report: ReportRow; parent: ParentRow } | Fail> {
  const [{ data: report, error }, { data: parent, error: parentError }] = await Promise.all([
    admin.from("reports")
      .select("id, child_id, assessment_id, cta:model->>callToAction, assessment:assessments(province, grade), child:children(first_name)")
      .eq("id", reportId).eq("parent_id", parentId).maybeSingle(),
    admin.from("parents").select("name, email, postal").eq("id", parentId).maybeSingle(),
  ]);
  if (error || parentError) {
    console.error("[next-step] load failed", error?.message ?? parentError?.message);
    return fail("store_failed", 502);
  }
  if (!parent) return fail("not_found", 404);
  let found: ReportRow | null = report;
  if (!report) {
    try { found = await v2ReportRow(admin, parentId, reportId); }
    catch (e) {
      console.error("[next-step] v2 load failed", e instanceof Error ? e.message : String(e));
      return fail("store_failed", 502);
    }
  }
  if (!found?.assessment || !found.child) return fail("not_found", 404);
  // The report decides the path: a v1 report's model (card for BC, the waitlist for every other province), a v2
  // report's purchase step (card in every province, never the waitlist).
  if (found.cta !== cta) return fail("invalid", 409);
  return { report: found, parent };
}

/**
 * The identity of a finished v2 attempt this parent claimed. Eligibility is
 * read separately so an old or ineligible report can return the current report.
 */
async function v2ReportRow(admin: SupabaseClient<Database>, parentId: string, attemptId: string): Promise<ReportRow | null> {
  const attempt = (await supabaseAssessmentV2Store(admin).readAttempt(attemptId))?.attempt;
  if (!attempt || attempt.parentId !== parentId || !attempt.childId || attempt.status !== "completed" || !attempt.result) return null;
  const child = await supabaseV2ChildReader(admin)(parentId, attempt.childId);
  if (!child) return null;
  return {
    id: attempt.id, child_id: attempt.childId, assessment_id: null, v2: true, cta: "card",
    assessment: { province: curriculumOf(child.province), grade: attempt.grade }, child: { first_name: child.firstName ?? "your child" },
  };
}

/**
 * The report opened without a stored saved card: asks the saved-card module, which asks Stripe and records a card it
 * finds there. Only for a report of this parent with the card step. It opens no payment page, so it takes no family
 * card operation; the record it may write is guarded by the row's ref and customer.
 */
export async function checkReportCard(parentId: string, reportId: string): Promise<CardCheckResult | Fail> {
  const admin = adminClient();
  if (!admin) return { state: "unknown" };
  const loaded = await load(admin, parentId, reportId, "card");
  if ("ok" in loaded) return loaded;
  if (loaded.report.v2) {
    const status = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
    if (!status || status.status === "not_found") return { state: "unknown" };
    if (status.status === "redirect") return { state: "redirect", reportUrl: reportPath(status.reportId) };
  }
  const checked = await checkCard({ parentId, childId: loaded.report.child_id }, savedCards(admin, stripe()));
  if (loaded.report.v2 && checked.state === "saved") {
    // The card read and this read are not one snapshot. Claim a save only when the second read confirms it.
    const status = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
    if (status?.status === "redirect") return { state: "redirect", reportUrl: reportPath(status.reportId) };
    if (status?.status !== "saved") return { state: "unknown" };
  }
  return checked;
}

/**
 * A parent chose a plan on the report (a BC v1 report, or a v2 report in any province: UNI-324). Records the choice,
 * then returns Stripe's page to save the card. Without a Stripe key, or when Stripe fails, the choice stays recorded
 * and Savar gets an alert to email a link by hand.
 */
export async function startCard(parentId: string, reportId: string, plan: PlanId, src: ReportSrc, origin: string): Promise<CardResult | Fail> {
  const db = adminClient();
  if (!db) return fail("store_failed", 503);
  const token = randomUUID();
  let started = false;
  try {
    return await withFamilyCardOperation({
      async begin() {
        const held = await beginCardOperation(db, parentId, token);
        started = true;
        return held;
      },
      async end() { await endCardOperation(db, token); },
    }, () => startCardHeld(parentId, reportId, plan, src, origin));
  } catch {
    // Keep an uncertain external result fenced until an operator reconciles it. Do not retry it here.
    return started ? { ok: true, state: "later" } : fail("store_failed", 503);
  }
}

async function startCardHeld(parentId: string, reportId: string, plan: PlanId, src: ReportSrc, origin: string): Promise<CardResult | Fail> {
  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const loaded = await load(admin, parentId, reportId, "card");
  if ("ok" in loaded) return loaded;
  const { report, parent } = loaded;
  if (report.v2) {
    // A failed read settles here, before any Stripe work: the hold is released and a retry can start cleanly.
    const decision = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
    if (!decision) return fail("store_failed", 502);
    if (decision.status === "redirect") return { ok: true, state: "redirect", reportUrl: reportPath(decision.reportId) };
    if (decision.status === "not_found") return fail("not_found", 404);
  }
  const option = REPORT_PLANS.find((p) => p.plan === plan);
  if (!option || (report.v2 && plan !== "one")) return fail("invalid", 400);
  const eventKey = report.v2 ? await reportEventKey(admin, parentId, report.id) : null;
  const planFailed = () => {
    if (eventKey) after(async () => { await recordReportEvent(admin, parentId, eventKey, "report_plan_failed"); });
  };

  // A saved card stays on the plan it was saved for, and a second card is never asked for. Stripe is the record: a
  // card saved without a visit to /thank-you is found there, before this click changes the plan. When the site cannot
  // tell, it opens no payment page.
  const s = stripe();
  const chosen = await chooseCardPlan({ parentId, childId: report.child_id }, { reportId: report.v2 ? null : report.id, plan, price: option.price }, savedCards(admin, s));
  if (chosen.state === "saved") {
    if (report.v2) {
      // Claim a save only when this read confirms it. Anything else is retryable and claims nothing.
      const decision = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
      if (!decision) { planFailed(); return fail("store_failed", 502); }
      if (decision.status === "redirect") return { ok: true, state: "redirect", reportUrl: reportPath(decision.reportId) };
      if (decision.status !== "saved") return { ok: true, state: "unknown" };
    }
    return { ok: true, state: "saved", plan: chosen.plan };
  }
  if (chosen.state === "unknown" || chosen.state === "absent") return { ok: true, state: "unknown" };
  if (chosen.state === "failed") {
    planFailed();
    console.error("[next-step] card row save failed", report.child_id);
    return fail("store_failed", 502);
  }
  const { row } = chosen;

  const setup: ReportCardSetup = {
    ref: row.id,
    name: parent.name,
    email: parent.email,
    postal: parent.postal,
    plan,
    subject: option.subject,
    price: option.price,
    grade: report.assessment!.grade,
    curriculum: report.assessment!.province,
    parentId,
    childId: report.child_id,
    assessmentId: report.assessment_id,
    reportId: report.v2 ? null : report.id,
    v2AttemptId: report.v2 ? report.id : null,
    ...(eventKey && { reportEventKey: eventKey }),
    customerId: row.stripe_customer_id,
    origin,
    cancelPath: `${reportPath(report.id)}?card=cancelled#rpt-next`,
  };
  const alert = (reason: string) => after(() => alertSavar(cardAlert(setup, report, option, src, reason, origin), { kind: "card_link_alert", parentId, childId: report.child_id }));

  if (!s) {
    planFailed();
    alert("STRIPE_SECRET_KEY is not set");
    return { ok: true, state: "later" };
  }
  try {
    const customer = await reportCardCustomer(s, setup);
    if (!row.stripe_customer_id) {
      const { error: setError } = await admin.from("card_setups").update({ stripe_customer_id: customer }).eq("id", row.id).is("stripe_customer_id", null);
      // Never return an untracked Checkout. Retention must be able to find and close every open session.
      if (setError) throw new Error("Customer id save failed");
    }
    const session = await reportCardCheckout(s, customer, setup);
    if (!session.url) {
      planFailed();
      alert("Stripe returned no Checkout page");
      return { ok: true, state: "later" };
    }
    let registered: Awaited<ReturnType<typeof registerReportCheckout>>;
    try {
      registered = await registerReportCheckout(admin, {
        cardId: row.id, customer, sessionId: session.id, version: report.v2 ? "v2" : "v1", reportId,
      });
    } catch (e) {
      // The database answered and refused, so the link was never issued. Close it and settle with a retryable error.
      // A lost answer is uncertain: the fence stays.
      if (e instanceof ReportCheckoutRefused && await closeUnissued(s, session.id)) { planFailed(); return fail("store_failed", 502); }
      throw e;
    }
    if (registered.status !== "eligible") {
      // Not registered, so the link is not issued. Release the hold only once Stripe confirms it is closed.
      if (!await closeUnissued(s, session.id)) throw new Error("Unissued Checkout page was not confirmed closed");
      if (registered.status === "redirect") return { ok: true, state: "redirect", reportUrl: reportPath(registered.reportId) };
      if (registered.status === "saved") return { ok: true, state: "saved", plan };
      return fail("not_found", 404);
    }
    return { ok: true, state: "stripe", cardUrl: session.url };
  } catch (e) {
    planFailed();
    const message = e instanceof Error ? e.message : String(e);
    console.error("[next-step] stripe failed", row.id, message);
    alert(`Stripe failed: ${message.slice(0, 200)}`);
    throw e;
  }
}

/** Expires a Checkout page whose URL was never returned. True only when Stripe confirms it; any doubt keeps the family fence. */
async function closeUnissued(s: Stripe, sessionId: string): Promise<boolean> {
  try {
    const closed = await s.checkout.sessions.expire(sessionId);
    return closed.status === "expired";
  } catch {
    return false;
  }
}

/**
 * /thank-you confirmed a saved card with Stripe for a Checkout session from the report: marks the child's row saved,
 * on the plan of that session, so the report shows the saved card. The ref and the customer must both match the row,
 * and the first confirmation stays: a second tab cannot move a saved row to a plan the card was not saved for.
 */
export async function recordCardSaved(evidence: CardEvidence) {
  const admin = adminClient();
  if (!admin) return { state: "unknown" } as const;
  if (!/^[0-9a-f-]{36}$/i.test(evidence.ref)) return { state: "rejected", reportId: null } as const;
  const recorded = await completeSavedCard(evidence, savedCards(admin, stripe()));
  if (recorded.state === "unknown") console.error("[next-step] card saved record failed", evidence.ref);
  if (recorded.state === "saved" && recorded.recorded && !emailConfigProblem()) after(async () => {
    try { await sendQueuedWorkbookWelcome(admin, evidence.ref); }
    catch { console.error("[workbook email] welcome remains queued", evidence.ref); }
  });
  return recorded;
}

/** A parent outside BC joined the waitlist from the report. One row per child: a second click finds the first. */
export async function joinWaitlist(parentId: string, reportId: string, origin: string): Promise<WaitlistResult | Fail> {
  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const loaded = await load(admin, parentId, reportId, "waitlist");
  if ("ok" in loaded) return loaded;
  const { report, parent } = loaded;
  const province = report.assessment!.province;
  const { data, error } = await admin.from("waitlist_joins")
    .upsert({ parent_id: parentId, child_id: report.child_id, report_id: report.id, province }, { onConflict: "child_id", ignoreDuplicates: true })
    .select("id");
  if (error) {
    console.error("[next-step] waitlist save failed", error.message);
    return fail("store_failed", 502);
  }
  if (!data?.length) return { ok: true, state: "already" };
  // The founders' note (D-225): once per child, like the row.
  const note = waitlistEmail({
    parentName: parent.name, childName: report.child!.first_name, curriculum: province === "other" ? null : CURRICULA[province],
    reportUrl: `${origin}${reportPath(report.id)}`, bookingUrl: BOOKING_URL || null,
  });
  after(() => sendToParent(parent.email, note, "waitlist", { kind: "waitlist_note", parentId, childId: report.child_id }));
  after(() => alertSavar({
    subject: `Waitlist from a report: ${parent.name} (${CURRICULA[province]})`,
    replyTo: parent.email,
    text: [
      `Waitlist (${CURRICULA[province]} curriculum), joined from the report: ${parent.name} <${parent.email}>`,
      `Child: ${report.child!.first_name}, school ${gradeName(report.assessment!.grade)}`,
      ...(parent.postal ? [`Postal code: ${parent.postal}`] : []),
      `Report: ${origin}${reportPath(report.id)}`,
    ].join("\n"),
  }, { kind: "waitlist_alert", parentId, childId: report.child_id }));
  return { ok: true, state: "joined" };
}

/** A founders' email to a parent, sent without a send key: its caller's row is the guard. Never throws. */
async function sendToParent(to: string, email: { subject: string; text: string; html: string }, label: string, log: SendTag) {
  const outcome = await sendEmail({ sender: { to: "parent", from: "founders" }, to, replyTo: SUPPORT_EMAIL, ...email, log });
  if (outcome.status !== "sent") console.error(`[next-step] ${label} email failed`, outcome.status, outcome.error);
}

function cardAlert(setup: ReportCardSetup, report: ReportRow, option: PlanOption, src: ReportSrc, reason: string, origin: string) {
  return {
    subject: `Card link needed: ${setup.name} (${option.subject}, ${gradeName(setup.grade)})`,
    replyTo: setup.email,
    text: [
      `Plan chosen from the report, but ${reason}: email them a link to add a card.`,
      `Parent: ${setup.name} <${setup.email}>`,
      `Plan: ${option.subject}, ${priceWithOffer(option.price)}`,
      `Child: ${report.child!.first_name}, school ${gradeName(setup.grade)}`,
      ...(setup.postal ? [`Postal code: ${setup.postal}`] : []),
      `Opened from: ${src === "email" ? "the report email" : "the account"}`,
      `Ref (card_setups.id; Stripe metadata ref): ${setup.ref}`,
      `Report: ${origin}${reportPath(report.id)}`,
    ].join("\n"),
  };
}

/**
 * Emails Savar from EMAIL_FROM (refused when it is not set). Sent
 * without a send key (spec #143): a second click on a plan can alert again, as before.
 */
async function alertSavar(email: { subject: string; text: string; replyTo: string }, log: SendTag) {
  const to = process.env.SIGNUP_NOTIFY_EMAIL;
  if (!to) return;
  const outcome = await sendEmail({ sender: { to: "savar" }, to, replyTo: email.replyTo, subject: email.subject, text: email.text, log });
  if (outcome.status === "sent") console.info("[next-step] alert sent:", email.subject.split(":")[0]);
  else console.error("[next-step] alert failed", outcome.status, outcome.error);
}

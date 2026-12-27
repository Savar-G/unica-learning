import "server-only";
import { after } from "next/server";
import type Stripe from "stripe";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ReportEnrolment } from "@/lib/assessment-v2-report/planning";
import { purchaseCurrency } from "@/lib/assessment-v2-report/purchase";
import { gradeName, withFamilyCardOperation, type Province } from "@/lib/assessment";
import { emailConfigProblem, sendEmail } from "@/lib/email-delivery";
import type { SendTag } from "@/lib/email-send-kinds";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { waitlistEmail } from "@/lib/founder-emails";
import type { CardCheckResult, CardResult, NextStepError, ReportSrc, WaitlistResult } from "@/lib/next-step";
import { reportPath, reportPlans, type PlanOption } from "@/lib/report-view";
import { CURRICULA, curriculumOf } from "@/lib/signup";
import { priceWithOffer, type PlanCurrency, type PlanId } from "@/lib/site";
import { reportCardCustomer, reportCardCheckout, stripe, type ReportCardSetup } from "@/lib/stripe";
import { signupPauseState } from "@/lib/signup-pause-server";
import { adminClient } from "@/lib/supabase-auth";
import { checkCard, chooseCardPlan, recordSavedCard, type CardEvidence, type CardUnavailable, type RecordedCard } from "@/lib/saved-card";
import { savedCards } from "@/lib/saved-card-server";
import { beginCardOperation, endCardOperation } from "@/lib/family-deletion-store";
import { sendQueuedWorkbookWelcome } from "@/lib/workbook-email-server";
import { registerReportCheckout, ReportCheckoutRefused, reportCheckoutStatus } from "@/lib/report-checkout-store";
import { recordReportCheckoutFailure, reportEventKey } from "@/lib/report-events-server";
import { tellFamilyPlanOffer, recordCheckoutTerms } from "@/lib/family-plan-offer-server";
import { MAYA_NOTICE_VERSION } from "@/lib/maya-notice";
import { recordCheckoutNotice } from "@/lib/plan-agreement-server";
import { v2Offer } from "@/lib/card-offer-server";
import { newestLower } from "@/lib/lower-placement";

type Fail = { ok: false; error: NextStepError; status: number };
const fail = (error: NextStepError, status: number): Fail => ({ ok: false, error, status });

export type ReadEnrolment = (db: SupabaseClient<Database>, owner: { parentId: string; childId: string }) => Promise<ReportEnrolment>;

async function refuseEnrolled(admin: SupabaseClient<Database>, parentId: string, report: ReportRow, readEnrolment: ReadEnrolment, step: "card" | "waitlist"): Promise<Fail | null> {
  if (!report.v2 && !report.lowerWaitlistAttemptId) return null;
  try {
    return await readEnrolment(admin, { parentId, childId: report.child_id }) === "none" ? null : fail("invalid", 409);
  } catch (error) {
    console.error(`[next-step] ${step} enrolment read failed`, error instanceof Error ? error.message : String(error));
    return fail("store_failed", 502);
  }
}

interface ReportRow {
  id: string;
  child_id: string;
  assessment_id: string | null;
  cta: string | null;
  assessment: { province: Province; grade: number } | null;
  child: { first_name: string; country?: string | null } | null;
  v2?: boolean;
  cardOffered?: boolean;
  planOpen?: boolean;
  lowerWaitlistAttemptId?: string;
}

interface ParentRow {
  name: string;
  email: string;
  postal: string | null;
}

async function load(admin: SupabaseClient<Database>, parentId: string, reportId: string, cta: "card" | "waitlist"): Promise<{ report: ReportRow; parent: ParentRow } | Fail> {
  const [{ data: report, error }, { data: parent, error: parentError }] = await Promise.all([
    admin.from("reports")
      .select("id, child_id, assessment_id, cta:model->>callToAction, assessment:assessments(province, grade), child:children(first_name, country)")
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
  if (!found.v2 && found.cta === "card") {
    try {
      const lower = await newestLower(admin, found.child_id);
      if (lower) found = { ...found, cta: "waitlist", lowerWaitlistAttemptId: lower.attemptId };
    } catch {
      console.error("[next-step] newest placement read failed");
      return fail("store_failed", 502);
    }
  }
  if (found.cta !== cta) return fail("invalid", 409);
  return { report: found, parent };
}

async function v2ReportRow(admin: SupabaseClient<Database>, parentId: string, attemptId: string): Promise<ReportRow | null> {
  const offer = await v2Offer(admin, parentId, attemptId);
  if (!offer) return null;
  const { attempt, child } = offer;
  return {
    id: attempt.id, child_id: attempt.childId, assessment_id: null, v2: true,
    cta: offer.purchase.kind === "waitlist" ? "waitlist" : "card", cardOffered: offer.card,
    planOpen: purchaseCurrency(child) !== null,
    assessment: { province: curriculumOf(child.province), grade: attempt.grade }, child: { first_name: child.firstName ?? "your child", country: child.country },
  };
}

export async function checkReportCard(parentId: string, reportId: string): Promise<CardCheckResult | Fail> {
  const admin = adminClient();
  if (!admin) return { state: "unknown" };
  const loaded = await load(admin, parentId, reportId, "card");
  if ("ok" in loaded) return loaded;
  if (loaded.report.v2) {
    const status = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
    if (!status || status.status === "not_found") return { state: "unknown" };
    if (status.status === "redirect") return { state: "redirect", reportUrl: reportPath(status.reportId) };
    if (!loaded.report.cardOffered) return { state: "unknown" };
  }
  const checked = await checkCard({ parentId, childId: loaded.report.child_id }, savedCards(admin, stripe()));
  if (loaded.report.v2 && checked.state === "saved") {
    const status = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
    if (status?.status === "redirect") return { state: "redirect", reportUrl: reportPath(status.reportId) };
    if (status?.status !== "saved") return { state: "unknown" };
  }
  return checked;
}

export async function startCard(parentId: string, reportId: string, plan: PlanId, src: ReportSrc, origin: string, readEnrolment: ReadEnrolment): Promise<CardResult | Fail> {
  const db = adminClient();
  if (!db) return fail("store_failed", 503);
  const pause = await signupPauseState(parentId, { db });
  if (pause !== "open") return pause === "paused" ? fail("not_found", 404) : fail("store_failed", 503);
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
    }, () => startCardHeld(parentId, reportId, plan, src, origin, readEnrolment));
  } catch {
    return started ? { ok: true, state: "later" } : fail("store_failed", 503);
  }
}

async function startCardHeld(parentId: string, reportId: string, plan: PlanId, src: ReportSrc, origin: string, readEnrolment: ReadEnrolment): Promise<CardResult | Fail> {
  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const loaded = await load(admin, parentId, reportId, "card");
  if ("ok" in loaded) return loaded;
  const { report, parent } = loaded;
  if (report.v2) {
    const decision = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
    if (!decision) return fail("store_failed", 502);
    if (decision.status === "redirect") return { ok: true, state: "redirect", reportUrl: reportPath(decision.reportId) };
    if (decision.status === "not_found") return fail("not_found", 404);
    if (!report.cardOffered) return fail("invalid", 409);
  }
  const currency: PlanCurrency = report.child?.country === "US" ? "USD" : "CAD";
  if (!report.v2 && currency !== "CAD") return fail("invalid", 409);
  const option = reportPlans(currency).find((p) => p.plan === plan);
  if (!option || (report.v2 && plan !== "one")) return fail("invalid", 400);
  const enrolled = await refuseEnrolled(admin, parentId, report, readEnrolment, "card");
  if (enrolled) return enrolled;

  const eventKey = report.v2 && process.env.REPORT_V2_ENABLED === "on"
    ? reportEventKey(admin, parentId, report.id) : null;
  const planFailed = () => {
    if (eventKey) after(async () => {
      const key = await eventKey;
      if (key) await recordReportCheckoutFailure(admin, parentId, key);
    });
  };

  const s = stripe();
  const chosen = await chooseCardPlan({ parentId, childId: report.child_id }, { reportId: report.v2 ? null : report.id, plan, price: option.price, currency }, savedCards(admin, s));
  if (chosen.state === "saved") {
    if (report.v2) {
      const decision = await reportCheckoutStatus(admin, parentId, reportId).catch(() => null);
      if (!decision) {
        planFailed();
        return fail("store_failed", 502);
      }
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
  const offer = await tellFamilyPlanOffer(admin, parentId, report.child_id).catch(() => null);
  if (!offer || (offer.currency ?? "CAD") !== currency) {
    planFailed();
    console.error(offer ? "[next-step] plan offer in another currency" : "[next-step] plan offer unread", row.id);
    return fail("store_failed", 502);
  }
  const key = await eventKey;

  const setup: ReportCardSetup = {
    ref: row.id,
    name: parent.name,
    email: parent.email,
    postal: parent.postal,
    plan,
    subject: option.subject,
    price: option.price,
    currency,
    grade: report.assessment!.grade,
    curriculum: report.assessment!.province,
    parentId,
    childId: report.child_id,
    assessmentId: report.assessment_id,
    reportId: report.v2 ? null : report.id,
    v2AttemptId: report.v2 ? report.id : null,
    ...(key && { reportEventKey: key }),
    customerId: row.stripe_customer_id,
    origin,
    offer,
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
      if (e instanceof ReportCheckoutRefused && await closeUnissued(s, session.id)) {
        planFailed();
        return fail("store_failed", 502);
      }
      throw e;
    }
    if (registered.status !== "eligible") {
      if (!await closeUnissued(s, session.id)) throw new Error("Unissued Checkout page was not confirmed closed");
      if (registered.status === "redirect") return { ok: true, state: "redirect", reportUrl: reportPath(registered.reportId) };
      if (registered.status === "saved") return { ok: true, state: "saved", plan };
      return fail("not_found", 404);
    }
    const told = await (async () => {
      if (!await recordCheckoutTerms(admin, { cardId: row.id, sessionId: session.id, offer })) return false;
      await recordCheckoutNotice(admin, session.id, MAYA_NOTICE_VERSION);
      return true;
    })().catch((e: unknown) => {
      console.error("[next-step] checkout terms not saved", row.id, e instanceof Error ? e.message : String(e));
      return false;
    });
    if (!told) {
      if (!await closeUnissued(s, session.id)) throw new Error("Checkout page without saved terms was not confirmed closed");
      planFailed();
      return fail("store_failed", 502);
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

async function closeUnissued(s: Stripe, sessionId: string): Promise<boolean> {
  try {
    const closed = await s.checkout.sessions.expire(sessionId);
    return closed.status === "expired";
  } catch {
    return false;
  }
}

export async function recordCardSaved(evidence: CardEvidence): Promise<RecordedCard | CardUnavailable> {
  const admin = adminClient();
  if (!admin || !/^[0-9a-f-]{36}$/i.test(evidence.ref)) return { state: "unknown" };
  const recorded = await recordSavedCard(evidence, savedCards(admin, stripe()));
  if (recorded.state === "refused") console.warn("[next-step] card saved for a plan the report no longer offers", evidence.ref, recorded.removed ? "removed" : "kept");
  else if (recorded.state === "unavailable") console.warn("[next-step] card not recorded: the family or child is being deleted", evidence.ref);
  else if (recorded.state === "unknown") console.error("[next-step] card saved record failed", evidence.ref);
  if (recorded.state === "saved" && !emailConfigProblem()) after(async () => {
    try { await sendQueuedWorkbookWelcome(admin, evidence.ref); }
    catch { console.error("[workbook email] welcome remains queued", evidence.ref); }
  });
  return recorded;
}

export async function joinWaitlist(
  parentId: string,
  reportId: string,
  origin: string,
  readEnrolment: ReadEnrolment,
): Promise<WaitlistResult | Fail> {
  const admin = adminClient();
  if (!admin) return fail("store_failed", 503);
  const pause = await signupPauseState(parentId, { db: admin });
  if (pause !== "open") return pause === "paused" ? fail("not_found", 404) : fail("store_failed", 503);
  const loaded = await load(admin, parentId, reportId, "waitlist");
  if ("ok" in loaded) return loaded;
  const { report, parent } = loaded;
  const enrolled = await refuseEnrolled(admin, parentId, report, readEnrolment, "waitlist");
  if (enrolled) return enrolled;
  const province = report.assessment!.province;
  const lower = await newestLower(admin, report.child_id).catch(() => {
    console.error("[next-step] waitlist newest placement read failed");
    return null;
  });
  const v2AttemptId = lower?.attemptId ?? report.lowerWaitlistAttemptId ?? (report.v2 ? report.id : null);
  const joinedReport = `${origin}${reportPath(v2AttemptId ?? report.id)}`;
  const { data, error } = await admin.from("waitlist_joins")
    .upsert({ parent_id: parentId, child_id: report.child_id, report_id: v2AttemptId ? null : report.id, v2_attempt_id: v2AttemptId, province }, { onConflict: "child_id", ignoreDuplicates: true })
    .select("id");
  if (error) {
    console.error("[next-step] waitlist save failed", error.message);
    return fail("store_failed", 502);
  }
  if (!data?.length) return { ok: true, state: "already" };
  const note = waitlistEmail({
    parentName: parent.name, childName: report.child!.first_name, curriculum: province === "other" ? null : province === "BC" ? "BC" : CURRICULA[province],
    planOpen: report.planOpen, reportUrl: joinedReport,
  });
  after(() => sendToParent(parent.email, note, "waitlist", { kind: "waitlist_note", parentId, childId: report.child_id }));
  after(() => alertSavar({
    subject: `Waitlist from a report: ${parent.name} (${CURRICULA[province]})`,
    replyTo: parent.email,
    text: [
      `Waitlist (${CURRICULA[province]} curriculum), joined from the report: ${parent.name} <${parent.email}>`,
      `Child: ${report.child!.first_name}, school ${gradeName(report.assessment!.grade)}`,
      ...(parent.postal ? [`Postal code: ${parent.postal}`] : []),
      `Report: ${joinedReport}`,
    ].join("\n"),
  }, { kind: "waitlist_alert", parentId, childId: report.child_id }));
  return { ok: true, state: "joined" };
}

async function sendToParent(to: string, email: { subject: string; text: string; html: string }, label: string, log: SendTag) {
  const outcome = await sendEmail({ sender: { to: "parent", from: "results-founders" }, to, replyTo: SUPPORT_EMAIL, ...email, log });
  if (outcome.status !== "sent") console.error(`[next-step] ${label} email failed`, outcome.status, outcome.error);
}

function cardAlert(setup: ReportCardSetup, report: ReportRow, option: PlanOption, src: ReportSrc, reason: string, origin: string) {
  return {
    subject: `Card link needed: ${setup.name} (${option.subject}, ${gradeName(setup.grade)})`,
    replyTo: setup.email,
    text: [
      `Plan chosen from the report, but ${reason}: email them a link to add a card.`,
      `Parent: ${setup.name} <${setup.email}>`,
      `Plan: ${option.subject}, up to ${priceWithOffer(setup.offer.monthly, setup.currency)}`,
      `Child: ${report.child!.first_name}, school ${gradeName(setup.grade)}`,
      ...(setup.postal ? [`Postal code: ${setup.postal}`] : []),
      `Opened from: ${src === "email" ? "the report email" : "the account"}`,
      `Ref (card_setups.id; Stripe metadata ref): ${setup.ref}`,
      `Report: ${origin}${reportPath(report.id)}`,
    ].join("\n"),
  };
}

async function alertSavar(email: { subject: string; text: string; replyTo: string }, log: SendTag) {
  const to = process.env.SIGNUP_NOTIFY_EMAIL;
  if (!to) return;
  const outcome = await sendEmail({ sender: { to: "savar" }, to, replyTo: email.replyTo, subject: email.subject, text: email.text, log });
  if (outcome.status === "sent") console.info("[next-step] alert sent:", email.subject.split(":")[0]);
  else console.error("[next-step] alert failed", outcome.status, outcome.error);
}

import { loadFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { isUuid } from "@/lib/assessment-store";
import { fromRow, LEARNING_COLUMNS, type LearningAnswers } from "@/lib/learning-style";
import { pageMetadata } from "@/lib/metadata";
import { loadReportView } from "@/lib/report-loading";
import { parentReportReader } from "@/lib/report-loading-server";
import { reportPath, reportReturnPath } from "@/lib/report-view";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { recordReportEmailClick } from "@/lib/email-clicks";
import { firstPagesForReport } from "@/lib/first-pages-server";
import { progressPreview } from "@/lib/progress-preview";
import { TrackOnce } from "@/components/account";
import { ParentReport } from "@/components/parent-assessment";
import { ReportCard, type NewTestOffer, type ReportNextContext } from "@/components/report";
import { ReportRushNotice } from "@/components/report-rush-notice";
import { reportRushState, rushPresentation } from "@/lib/assessment-v2-report/rush-server";
import { acknowledgeRushedReport, startReportRetake } from "./rush-actions";
import { PlacementReportCard } from "@/components/report-v2-card";
import { V2ReportCard } from "@/components/report-v2";
import { ChildRegionForm } from "@/components/account-child-region";
import { regionHint } from "@/components/child-region-fields";
import { loadV2ReportView, type LoadedV2Report } from "@/lib/assessment-v2-report/server";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import { opensCardPage } from "@/lib/assessment-v2-report/purchase";
import { reportCheckoutStatus } from "@/lib/report-checkout-store";
import { recordReportEvent, reportEventKey } from "@/lib/report-events-server";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import type { ReportSrc } from "@/lib/next-step";
import { cardStep } from "@/lib/report-view";
import { curriculumOf } from "@/lib/signup";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { startPath } from "@/lib/sign-in-link";
import { childSwitchPath } from "@/lib/parent-shell";
import { parentRetakeState } from "@/lib/test-attempt-server";
import { ReportNextActions, type NextStepStart } from "@/components/report-next";
import { SupportPage } from "@/components/support-page";

export const metadata = pageMetadata({
  path: "/account/report",
  title: "Math report",
  description: "Your child's math placement report.",
  index: false,
});

// One child's report (#65), read with the parent's own session through the report-loading module (#161): row-level
// security returns only their reports, so another family's report id finds nothing, and the work drawings (#67, in a
// private bucket) are signed with the parent's session, so storage checks that each file is in their folder. The report
// email links here; a signed-out parent signs in and comes back. The child sees it with the parent, on the same account
// (D-082).
export default async function ReportPage({ params, searchParams }: PageProps<"/account/report/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const query = await searchParams;
  // "email" when the parent came from the report email, for the report_open event.
  const src = query.src === "email" ? "email" : "account";
  // The email's next step link (#66): the plan choice or the waitlist. Sign-in comes back to the same step.
  const step = query.step === "plan" || query.step === "waitlist" ? query.step : null;
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(reportReturnPath(id, { src, step }))}`);

  // #198: the learner profile is read with the secret key, filtered on this parent's own test; only its parent's part
  // (strengths, struggles, the workbook 1 preview) reaches the page.
  const report = await loadReportView(parentReportReader(db, { admin: adminClient(), parentId: parent }), id);
  if (!report) return v2Report(db, parent, id, { src, asked: step !== null, cancelled: query.card === "cancelled" });
  const { childId } = report;
  const offersPlan = report.view.model.level.working !== null && report.view.model.callToAction === "card";
  const view = { ...report.view, planOffer: offersPlan ? await loadFamilyPlanOffer(parent, childId) : null };

  // The dashboard (#551, #552), for the families its switch opens to; everyone else gets the page below, as it was.
  const shown = (await parentDashboard())?.children.find((c) => c.id === childId) ?? null;
  const [start, learning, newTest, pages] = await Promise.all([
    nextStepStart(db, childId),
    learningStart(db, childId),
    view.model.reliability || shown ? newTestOffer(parent, childId) : null,
    // The v1 first-pages preview does not use the v2 starting point.
    offersPlan && !view.model.workbookStart ? firstPagesForReport(parent, report.assessmentId) : null,
  ]);
  const firstPages = pages ? { pages } : null;
  // Back from the payment page without a card: not a new report open.
  const cancelled = query.card === "cancelled";
  // The click on the report email's button (D-105), counted after the page is sent. Only for this parent's own report.
  if (src === "email" && !cancelled) {
    after(async () => {
      const admin = adminClient();
      if (admin) await recordReportEmailClick(admin, parent, id);
    });
  }
  const next: ReportNextContext = {
    src,
    asked: step !== null,
    start: { ...start, cancelled },
    // #126: how the child learns, asked above the plan choice; the parent can skip it.
    learning: { childId, start: learning },
  };
  if (shown) {
    const alerts = { password: query.password === "1", pin: query.pin === "1", deskError: query.desk === "error", existing: query.existing === "1" };
    return <ParentReport view={view} child={shown} next={next} newTest={newTest} learning={learning} alerts={alerts} tracked={!cancelled} src={src} firstPages={firstPages} progress={progressPreview(view)} />;
  }
  return (
    <SupportPage label="" title="" wide>
      {!cancelled && <TrackOnce event="report_open" props={{ src }} />}
      <p className="small rpt-back"><Link href="/account">← Your account</Link></p>
      <ReportCard view={view} next={next} newTest={newTest} firstPages={firstPages} progress={progressPreview(view)} />
    </SupportPage>
  );
}

/**
 * UNI-323: an id that is no v1 report may be a v2 attempt this parent claimed; any other id is not found. A read that
 * failed is not a missing report: the parent sees a calm note to try again, never a 404.
 * UNI-324: a child with a start topic in any province or state gets the card step when the report offers Workbook 1
 * (src/lib/assessment-v2-report/purchase.ts). A "Clear" child gets no step and no sample pages; the v2 report never
 * shows the v1 first pages.
 * UNI-346: a child whose region is not known (no country and province "other", from Add child before it asked) gets the
 * region form, whatever the result: Clear, report only, or a start topic. A saved region reloads the report, with the
 * card step when the report offers Workbook 1 in Canada.
 */
async function v2Report(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, id: string, ctx: { src: ReportSrc; asked: boolean; cancelled: boolean }) {
  const admin = adminClient();
  // The first report slice is only for test families, even with the redesign switched on.
  const test = process.env.REPORT_V2_ENABLED === "on" && admin
    ? await admin.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle()
    : null;
  const redesigned = test?.data?.parent_id === parent;
  const rush = redesigned && admin ? await reportRushState(admin, parent, id) : null;
  if (rush?.state && rush.state.latest !== id) redirect(reportPath(rush.state.latest));
  // Behind the rushed card nothing is planned or stored: the attempt may be retaken, so its report plan waits.
  const gated = Boolean(rush?.rushed && rush.state?.available && !rush.state.seen);
  const v2 = rush?.unavailable ? { status: "unavailable" as const }
    : gated ? await loadV2ReportView(admin, parent, id, undefined, { plan: false })
    : redesigned && !ctx.asked && !ctx.cancelled ? await loadV2ReportView(admin, parent, id, { src: ctx.src })
    : await loadV2ReportView(admin, parent, id);
  if (v2.status === "not_found") notFound();
  const words = rush?.rushed && rush.state && v2.status === "found" ? rushPresentation(v2.report.view.childName, rush.state) : null;
  const notice = words && <ReportRushNotice words={words} retake={startReportRetake.bind(null, id)} seeAnyway={acknowledgeRushedReport.bind(null, id)} />;
  let next = null;
  let redesignedCard: ReportCardView | undefined;
  let saved = null;
  if (v2.status === "found" && !words?.gate) {
    const { report } = v2;
    // The redesigned card with a known region reads the checkout decision here, for its plan button and a saved card. Any
    // other report asks for its region or shows the card step, as v2CardStep does for every report.
    const own = Boolean(report.card && report.regionKnown);
    const started = admin && own ? v2Checkout(db, admin, parent, report, false) : null;
    const [checkout, key, step] = await Promise.all([
      started?.status ?? null,
      admin ? reportEventKey(admin, parent, id) : null,
      own ? null : v2CardStep(db, parent, report, ctx),
    ]);
    const booking = safeBookingUrl(BOOKING_URL);
    const callHref = key ? `/r/call?key=${key}` : booking;
    if (report.card) {
      const { next: actions } = report.card;
      redesignedCard = {
        ...report.card,
        next: {
          ...actions,
          plan: checkout && checkout !== "failed" && checkout.status === "eligible" ? actions.plan : null,
          call: actions.call && { ...actions.call, href: callHref },
          clearCall: actions.clearCall && { ...actions.clearCall, href: callHref },
        },
      };
    }
    const card = step;
    const call = booking && ((report.regionKnown && card) || report.view.status === "clear")
      ? <a href={callHref} target="_blank" rel="noreferrer">Book a call</a>
      : null;
    next = (card || call) ? <>{card}{call && <p>{call}</p>}</> : null;
    // A saved card before the workbook is delivered: the redesigned card has no plan to start and no dashboard yet, so say it is saved.
    // A checkout read that failed offers a retry and no plan button.
    if (redesignedCard && started && checkout === "failed") saved = await v2StepFor(db, parent, report, ctx, checkout, null);
    else if (redesignedCard && started && checkout && checkout !== "failed" && checkout.status === "saved") {
      const child = report.view.childName ?? "your child";
      saved = <>
        {await v2StepFor(db, parent, report, ctx, checkout, null)}
        <p><Link href={childSwitchPath(report.childId)}>Go to {child}&apos;s dashboard</Link></p>
      </>;
    }

    // Record only the full results. The rushed retake offer (UNI-372) belongs
    // before this point. Next may request the report even before a real visit.
    if (admin && key) {
      const request = await headers();
      const prefetch = request.get("next-router-prefetch") === "1"
        || request.get("purpose") === "prefetch" || request.get("sec-purpose")?.includes("prefetch");
      if (!prefetch) after(async () => {
        await recordReportEvent(admin, parent, key, "report_viewed");
        if (report.missingText) await recordReportEvent(admin, parent, key, "report_text_missing");
      });
    }
  }
  return (
    <SupportPage label="" title="" wide>
      <p className="small rpt-back"><Link href="/account">← Your account</Link></p>
      {words?.gate ? <div className="report-v2-card">{notice}</div>
        : v2.status === "found"
          ? redesignedCard
            ? <>{!v2.report.regionKnown && next}<PlacementReportCard view={redesignedCard} notice={notice} reading={{ status: v2.report.view.status }} />{saved}</>
            : <>{notice && <div className="report-v2-card">{notice}</div>}<V2ReportCard view={v2.report.view} next={next} /></>
          : <p role="status">We could not load this report right now. Please try again in a moment.</p>}
    </SupportPage>
  );
}

/**
 * Ask for a region independently of purchase eligibility. With a known region, checkout
 * decides whether the report can offer a card step or show an already-saved card.
 */
async function v2CardStep(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, report: LoadedV2Report, ctx: { src: ReportSrc; asked: boolean; cancelled: boolean }) {
  if (!report.regionKnown) {
    const name = report.view.childName ?? "your child";
    return <ChildRegionForm childId={report.childId} region={null} snapshot={crypto.randomUUID()} hint={regionHint(name)} />;
  }
  const admin = adminClient();
  if (!admin) return null;
  const { status, prefetched } = v2Checkout(db, admin, parent, report, true);
  return v2StepFor(db, parent, report, ctx, await status, prefetched);
}

/**
 * The checkout decision, with the offer read started beside it for a candidate card page. A failed read is not a refusal:
 * checkout stays off and the parent can ask again.
 */
function v2Checkout(db: Awaited<ReturnType<typeof sessionClient>>, admin: NonNullable<ReturnType<typeof adminClient>>, parent: string, report: LoadedV2Report, speculate: boolean) {
  const status = reportCheckoutStatus(admin, parent, report.attemptId).catch(() => "failed" as const);
  const prefetched = speculate && opensCardPage(report.purchase) ? v2CardDetails(db, parent, report.childId) : null;
  // The checkout decision can leave the speculative read unused.
  void prefetched?.catch(() => undefined);
  return { status, prefetched };
}

async function v2StepFor(
  db: Awaited<ReturnType<typeof sessionClient>>, parent: string, report: LoadedV2Report, ctx: { src: ReportSrc; asked: boolean; cancelled: boolean },
  status: Awaited<ReturnType<typeof reportCheckoutStatus>> | "failed", prefetched: ReturnType<typeof v2CardDetails> | null,
) {
  if (status === "failed") {
    return <p role="status">We could not check your plan options right now. <a href={reportReturnPath(report.attemptId, { src: ctx.src, step: null })}>Try again</a></p>;
  }
  if (status.status !== "eligible" && status.status !== "saved") return null;
  const [start, offer] = await (prefetched ?? v2CardDetails(db, parent, report.childId));
  const name = report.view.childName ?? "your child"; // UNI-343: a blank first name reads "your child", as the report does
  const step = cardStep(name, offer);
  return <ReportNextActions reportId={report.attemptId}
    step={{ ...step, plans: step.plans.map((plan) => ({ ...plan, label: `Start ${name}'s plan` })) }} childName={name} province={curriculumOf(report.province)}
    src={ctx.src} asked={ctx.asked} start={{ ...start, saved: status.status === "saved" ? start.saved : null, cancelled: ctx.cancelled }} />;
}

function v2CardDetails(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, childId: string) {
  return Promise.all([nextStepStart(db, childId), loadFamilyPlanOffer(parent, childId)]);
}

/**
 * #189: when the child's next test opens after a result that may not be reliable, by the same start rules as the start
 * screen: at once (at most once per 30 days, D-108), with the button; otherwise the day it opens. Null when that cannot
 * be read: the note then shows no button and names no time.
 */
async function newTestOffer(parent: string, childId: string): Promise<NewTestOffer | null> {
  const state = await parentRetakeState(parent, childId);
  if (!state) return null;
  const href = startPath(childId);
  if (state.kind === "opens") return { state, href, label: "" };
  return { state: { kind: "open" }, href, label: state.resume ? "Continue the new test" : "Start a new test" };
}

/** The parent's answers about how this child learns (#126), read with the parent's session; null when none. */
async function learningStart(db: Awaited<ReturnType<typeof sessionClient>>, childId: string): Promise<LearningAnswers | null> {
  const { data } = await db.from("children").select(LEARNING_COLUMNS).eq("id", childId).maybeSingle();
  return data ? fromRow(data) : null;
}

/** A card saved or a waitlist join for this child, read with the parent's session (#66). */
async function nextStepStart(db: Awaited<ReturnType<typeof sessionClient>>, childId: string): Promise<Omit<NextStepStart, "cancelled">> {
  const [card, wait] = await Promise.all([
    db.from("card_setups").select("plan, card_saved_at").eq("child_id", childId).maybeSingle(),
    db.from("waitlist_joins").select("child_id").eq("child_id", childId).maybeSingle(),
  ]);
  return { saved: card.data?.card_saved_at ? card.data.plan : null, joined: !!wait.data };
}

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
import { signupPauseState } from "@/lib/signup-pause-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { recordReportEmailClick } from "@/lib/email-clicks";
import { firstPagesForReport } from "@/lib/first-pages-server";
import { progressPreview } from "@/lib/progress-preview";
import { TrackOnce } from "@/components/account";
import { ParentReport } from "@/components/parent-assessment";
import { ReportCard, type NewTestOffer, type ReportNextContext } from "@/components/report";
import { PlacementReportCard } from "@/components/report-v2-card";
import { ReportRushNotice } from "@/components/report-rush-notice";
import { PlacementFlaggedOnce } from "@/components/placement-funnel-flagged";
import { reportRushState, rushPresentation } from "@/lib/assessment-v2-report/rush-server";
import { acknowledgeRushedReport, startReportRetake } from "./rush-actions";
import { V2ReportCard, V2ReportReady } from "@/components/report-v2";
import { ChildRegionForm } from "@/components/account-child-region";
import { regionHint } from "@/components/child-region-fields";
import { loadV2ReportView, type LoadedV2Report } from "@/lib/assessment-v2-report/server";
import { previewRequestable, queueWorkbookPreview, workbookPreviewFor } from "@/lib/assessment-v2-report/preview-server";
import { opensCardPage } from "@/lib/assessment-v2-report/purchase";
import { isReportPrefetch } from "@/lib/report-events";
import { recordReportEvent, reportEventKey } from "@/lib/report-events-server";
import type { ReportSrc } from "@/lib/next-step";
import { cardStep, waitlistStep, type NextStepKey } from "@/lib/report-view";
import { curriculumOf } from "@/lib/signup";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { startPath } from "@/lib/sign-in-link";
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
  const [report, pause] = await Promise.all([
    loadReportView(parentReportReader(db, { admin: adminClient(), parentId: parent }), id),
    signupPauseState(parent, { db }),
  ]);
  const paused = pause !== "open";
  if (!report) return v2Report(db, parent, id, { src, step, cancelled: query.card === "cancelled", ready: query.ready === "1", paused });
  if (paused) {
    return <SupportPage label="" title="" wide>
      <ReportCard view={report.view} readOnly actionBeside />
    </SupportPage>;
  }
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
 * UNI-345: `ready` (?ready=1) when the parent's last step after the test opened it: the banner goes over the report. It
 * never says a copy is in the inbox: the address is not a server fact about the email (review finding 12).
 * UNI-346: a child whose region is not known (no country and province "other", from Add child before it asked) gets the
 * region form, whatever the result: Clear, report only, or a start topic. A saved region reloads the report, with the
 * card step when the report offers Workbook 1 in Canada.
 */
async function v2Report(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, id: string, ctx: { src: ReportSrc; step: NextStepKey | null; cancelled: boolean; ready: boolean; paused: boolean }) {
  const admin = adminClient();
  const reportEnabled = process.env.REPORT_V2_ENABLED === "on";
  const test = reportEnabled && admin
    ? await admin.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle()
    : null;
  const testFamily = !test?.error && test?.data?.parent_id === parent;
  const redesigned = reportEnabled && (testFamily || process.env.REPORT_V2_PUBLIC === "on");
  const waitlistReturn = ctx.step === "waitlist" && process.env.REPORT_V2_WORKBOOK_WAITLIST === "on";
  const showRedesign = !ctx.paused && redesigned && (ctx.step === null || waitlistReturn) && !ctx.cancelled;
  const rush = testFamily && admin ? await reportRushState(admin, parent, id) : null;
  if (rush?.state && rush.state.latest !== id) redirect(reportPath(rush.state.latest));
  const gated = Boolean(rush?.rushed && rush.state?.available && !rush.state.seen);
  const v2 = rush?.unavailable ? { status: "unavailable" as const }
    : gated ? await loadV2ReportView(admin, parent, id, undefined, { plan: false })
    : ctx.paused ? await loadV2ReportView(admin, parent, id, undefined, { plan: "saved-start" })
    : showRedesign ? await loadV2ReportView(admin, parent, id, { src: ctx.src })
    : await loadV2ReportView(admin, parent, id);
  if (v2.status === "not_found") notFound();
  const words = rush?.rushed && rush.state && v2.status === "found" ? rushPresentation(v2.report.view.childName, rush.state) : null;
  const notice = words && <ReportRushNotice words={ctx.paused ? { ...words, retake: null } : words} retake={startReportRetake.bind(null, id)} seeAnyway={acknowledgeRushedReport.bind(null, id)} />;
  const card = !gated && v2.status === "found" ? v2.report.card : undefined;
  const waitlistReport = !gated && !ctx.paused && v2.status === "found" && v2.report.purchase.kind === "waitlist" ? v2.report : null;
  const track = admin && testFamily && showRedesign && card && !isReportPrefetch(await headers());
  const [preview, reportKey, joined] = await Promise.all([
    admin && testFamily && card && v2.status === "found"
      ? workbookPreviewFor(admin, parent, id, v2.report.planning?.plan ?? null) : null,
    admin && track ? reportEventKey(admin, parent, id) : null,
    waitlistReport ? waitlistJoined(db, waitlistReport.childId) : false,
  ]);
  const waitlist = waitlistReport ? v2WaitlistStep(waitlistReport, ctx.src, ctx.step !== null, joined) : null;
  // No planning or dispatch while a failed set waits for its retry delay or the account is at the limit.
  const requestPreview = admin && testFamily && card && !preview && await previewRequestable(admin, parent, id);
  if (admin && reportKey) {
    after(async () => { await recordReportEvent(admin, parent, reportKey, "report_viewed"); });
  }
  if (requestPreview) after(() => queueWorkbookPreview(parent, id));
  return (
    <SupportPage label="" title="" wide>
      <p className="small rpt-back"><Link href="/account">← Your account</Link></p>
      {words && <PlacementFlaggedOnce reportId={id} status={gated ? "gated" : "noted"} />}
      {v2.status === "found" && ctx.ready && !ctx.paused && !gated && <V2ReportReady childName={v2.report.view.childName} />}
      {gated && notice ? <div className="report-v2-card">{notice}</div>
        : v2.status === "found"
          ? v2.report.card
            ? <PlacementReportCard view={v2.report.card} notice={notice} previewPages={preview} reading={{ status: v2.report.view.status }} waitlist={waitlist}
                reportCallHref={reportKey ? `/r/call?key=${reportKey}` : undefined} />
            : <>{notice && <div className="report-v2-card">{notice}</div>}<V2ReportCard view={v2.report.view} next={ctx.paused ? null : waitlist ?? await v2CardStep(db, parent, v2.report, { ...ctx, asked: ctx.step !== null })} /></>
          : <p role="status">We could not load this report right now. Please try again in a moment.</p>}
    </SupportPage>
  );
}

function v2WaitlistStep(report: LoadedV2Report, src: ReportSrc, asked: boolean, joined: boolean) {
  const name = report.view.childName ?? "your child";
  const province = curriculumOf(report.province);
  return <ReportNextActions reportId={report.attemptId} step={waitlistStep(name, province)} childName={name}
    province={province} src={src} asked={asked} start={{ saved: null, joined, cancelled: false }} />;
}

/**
 * The next step of a v2 report: the region form while the child's region is not known (apart from the purchase step,
 * which stays as it is); else the card step, or nothing when the report offers no Workbook 1 (or no card page for its
 * currency).
 */
async function v2CardStep(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, report: LoadedV2Report, ctx: { src: ReportSrc; asked: boolean; cancelled: boolean }) {
  if (!report.regionKnown) {
    const name = report.view.childName ?? "your child";
    return <ChildRegionForm childId={report.childId} region={null} snapshot={crypto.randomUUID()} hint={regionHint(name)} />;
  }
  if (!opensCardPage(report.purchase)) return null;
  const [start, offer] = await Promise.all([nextStepStart(db, report.childId), loadFamilyPlanOffer(parent, report.childId)]);
  const name = report.view.childName ?? "your child"; // UNI-343: a blank first name reads "your child", as the report does
  return <ReportNextActions reportId={report.attemptId} step={cardStep(name, offer)} childName={name} province={curriculumOf(report.province)}
    src={ctx.src} asked={ctx.asked} start={{ ...start, cancelled: ctx.cancelled }} />;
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
    waitlistJoined(db, childId),
  ]);
  return { saved: card.data?.card_saved_at ? card.data.plan : null, joined: wait };
}

async function waitlistJoined(db: Awaited<ReturnType<typeof sessionClient>>, childId: string) {
  const { data } = await db.from("waitlist_joins").select("child_id").eq("child_id", childId).maybeSingle();
  return Boolean(data);
}

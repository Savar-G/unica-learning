import { TeacherSummary } from "@/components/teacher-summary";
import { showFamilyPlanOffer } from "@/lib/family-plan-offer-server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import { isUuid } from "@/lib/assessment-store";
import { fromRow, LEARNING_COLUMNS, type LearningAnswers } from "@/lib/learning-style";
import { pageMetadata } from "@/lib/metadata";
import { lowerPlacementForReport } from "@/lib/lower-placement-server";
import { loadReportView } from "@/lib/report-loading";
import { parentReportReader } from "@/lib/report-loading-server";
import { fullReportPath, reportPath, reportReturnPath, type NextStepKey } from "@/lib/report-view";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { signupPauseState } from "@/lib/signup-pause-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { recordReportEmailClick } from "@/lib/email-clicks";
import { firstPagesForReport } from "@/lib/first-pages-server";
import { progressPreview } from "@/lib/progress-preview";
import { TrackOnce } from "@/components/track-once";
import { ParentReport, Reliability } from "@/components/parent-assessment";
import { AssessmentBookPicture } from "@/components/assessment-book-picture";
import { AssessmentStart, type AssessmentStartProps } from "@/components/assessment-start";
import { AssessmentSummaryPage } from "@/components/assessment-summary";
import { cardBookPicture, cardStartCopy, cardSummary, reportSummary, waitlistCopy } from "@/lib/assessment-summary";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import { ReportCard, type NewTestOffer, type ReportNextContext } from "@/components/report";
import { PlacementReportCard, ReportAccountNavigation } from "@/components/report-v2-card";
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
import { reportCheckoutStatus } from "@/lib/report-checkout-store";
import { AssessmentReportVisit } from "@/components/assessment-report-visit";
import { acquisitionAllowed } from "@/lib/assessment-acquisition";
import { isReportPrefetch } from "@/lib/report-events";
import { recordReportEvent, reportEventKey } from "@/lib/report-events-server";
import type { ReportSrc } from "@/lib/next-step";
import { cardStep, waitlistStep } from "@/lib/report-view";
import { curriculumOf } from "@/lib/signup";
import { parentDashboard } from "@/lib/parent-dashboard-server";
import { startPath } from "@/lib/sign-in-link";
import { parentRetakeState } from "@/lib/test-attempt-server";
import { ReportNextActions, type NextStepStart } from "@/components/report-next";
import { readV2ReportEnrolment } from "@/lib/assessment-v2-report/planning-store";
import { ReportPlanWaitlist, type ReportPlanWaitlistState } from "@/components/report-plan-waitlist";
import { fillWording, fixedWording } from "@/lib/report-wording";
import { SupportPage } from "@/components/support-page";
import { ParentPage } from "@/components/parent-ui";
import type { ReactNode } from "react";

export const metadata = pageMetadata({
  path: "/account/report",
  title: "Math report",
  description: "Your child's math placement report.",
  index: false,
});

export default async function ReportPage({ params, searchParams }: PageProps<"/account/report/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const query = await searchParams;
  const src = query.src === "email" ? "email" : "account";
  const full = query.view === "full";
  const cancelled = query.card === "cancelled";
  const step = query.step === "plan" || query.step === "waitlist" ? query.step : null;
  const db = await sessionClient();
  const parent = await parentId(db);
  if (!parent) redirect(`/sign-in?next=${encodeURIComponent(reportReturnPath(id, { src, step, full, cancelled }))}`);

  const [report, pause] = await Promise.all([
    loadReportView(parentReportReader(db, { admin: adminClient(), parentId: parent }), id),
    signupPauseState(parent, { db }),
  ]);
  const paused = pause !== "open";
  if (!report) return v2Report(db, parent, id, { src, step, cancelled, ready: query.ready === "1", paused, full });
  const shell = (await parentDashboard()) !== null;
  const reportTitle = reportPageTitle(report.view.childName);
  const readOnly = reportFrame(shell, reportTitle, <ReportCard view={report.view} readOnly actionBeside />);
  if (paused) return readOnly;
  if (src === "email" && !cancelled) {
    after(async () => {
      const admin = adminClient();
      if (admin) await recordReportEmailClick(admin, parent, id);
    });
  }
  const { childId } = report;
  const offersPlan = report.view.model.level.working !== null && report.view.model.callToAction === "card";
  const lower = offersPlan ? await lowerPlacementForReport(childId) : "none";
  if (lower === "unread") return readOnly;
  if (lower === "lower") {
    const admin = adminClient();
    const enrolment = admin && await readV2ReportEnrolment(admin, { parentId: parent, childId }).catch(() => null);
    if (enrolment !== "none") return readOnly;
    const child = report.view.childName;
    const waitlist: ReportPlanWaitlistState = { reportId: id, province: report.view.province, src, joined: await waitlistJoined(db, childId) };
    if (shell && !full) {
      return <AssessmentSummaryPage summary={reportSummary(report.view)} fullHref={fullReportPath(id)} notice={<Reliability view={report.view} newTest={null} />}
        start={<AssessmentStart {...waitlist} kind="waitlist" asked={step !== null} plan={null} callHref={safeBookingUrl(BOOKING_URL)}
          copy={waitlistCopy(child)} start={{ saved: null, joined: waitlist.joined, cancelled: false }} />} />;
    }
    const nextSlot = <ReportPlanWaitlist
      state={waitlist}
      id="legacy-report-waitlist" title={null}
      heading={fillWording("next.head", { child })} label={fixedWording("next.waitlistJoin")} joinedTitle={fixedWording("next.waitlistJoined")}
      joinedMessage={fillWording("next.waitlistAvailability", { child })}
    />;
    return reportFrame(shell, reportTitle, <ReportCard view={report.view} readOnly nextSlot={nextSlot} />, id);
  }
  const [start, region] = await Promise.all([
    nextStepStart(db, childId),
    offersPlan ? db.from("children").select("country").eq("id", childId).maybeSingle() : null,
  ]);
  if (region && !start.saved && (region.error || region.data?.country === "US")) {
    const newTest = await newTestOffer(parent, childId);
    if (newTest?.state.kind !== "open") return readOnly;
    return reportFrame(shell, reportTitle, <ReportCard view={report.view} readOnly nextSlot={<Link className="btn" href={newTest.href}>{newTest.label}</Link>} />);
  }
  const view = { ...report.view, planOffer: offersPlan ? await showFamilyPlanOffer(parent, childId) : null };

  const shown = (await parentDashboard())?.children.find((c) => c.id === childId) ?? null;
  const [learning, newTest, pages] = await Promise.all([
    learningStart(db, childId),
    view.model.reliability || shown ? newTestOffer(parent, childId) : null,
    offersPlan && !view.model.workbookStart ? firstPagesForReport(parent, report.assessmentId) : null,
  ]);
  const firstPages = pages ? { pages } : null;
  const next: ReportNextContext = {
    src,
    asked: step !== null,
    start: { ...start, cancelled },
    learning: { childId, start: learning },
  };
  if (shown) {
    const alerts = { password: query.password === "1", pin: query.pin === "1", deskError: query.desk === "error", existing: query.existing === "1" };
    return <ParentReport view={view} child={shown} next={next} newTest={newTest} learning={learning} alerts={alerts} tracked={!cancelled && !full} src={src} full={full} firstPages={firstPages} progress={progressPreview(view)} />;
  }
  return (
    <SupportPage title="" wide>
      {!cancelled && <TrackOnce event="report_open" props={{ src }} />}
      <p className="small rpt-back"><Link href="/account">← Your account</Link></p>
      <ReportCard view={view} next={next} newTest={newTest} firstPages={firstPages} progress={progressPreview(view)} />
    </SupportPage>
  );
}

async function v2Report(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, id: string, ctx: { src: ReportSrc; step: NextStepKey | null; cancelled: boolean; ready: boolean; paused: boolean; full: boolean }) {
  const admin = adminClient();
  const reportEnabled = process.env.REPORT_V2_ENABLED === "on";
  const test = reportEnabled && admin
    ? await admin.from("test_accounts").select("parent_id").eq("parent_id", parent).maybeSingle()
    : null;
  const testFamily = !test?.error && test?.data?.parent_id === parent;
  const redesigned = reportEnabled && (testFamily || process.env.REPORT_V2_PUBLIC === "on");
  const waitlistReturn = ctx.step === "waitlist" && process.env.REPORT_V2_WORKBOOK_WAITLIST === "on";
  const showRedesign = !ctx.paused && redesigned && (ctx.step === null || waitlistReturn) && !ctx.cancelled;
  const shell = (await parentDashboard()) !== null;
  const mayShorten = shell && !ctx.paused && redesigned && !ctx.full;
  const rush = testFamily && admin ? await reportRushState(admin, parent, id) : null;
  if (rush?.state && rush.state.latest !== id) redirect(reportPath(rush.state.latest));
  const gated = Boolean(rush?.rushed && rush.state?.available && !rush.state.seen);
  const v2 = rush?.unavailable ? { status: "unavailable" as const }
    : gated ? await loadV2ReportView(admin, parent, id, undefined, { plan: false })
    : ctx.paused ? await loadV2ReportView(admin, parent, id, undefined, { plan: "saved-start" })
    : showRedesign || mayShorten ? await loadV2ReportView(admin, parent, id, { src: ctx.src })
    : await loadV2ReportView(admin, parent, id);
  if (v2.status === "not_found") notFound();
  const words = rush?.rushed && rush.state && v2.status === "found" ? rushPresentation(v2.report.view.childName, rush.state) : null;
  const notice = words && <ReportRushNotice words={ctx.paused ? { ...words, retake: null } : words} retake={startReportRetake.bind(null, id)} seeAnyway={acknowledgeRushedReport.bind(null, id)} />;
  const loadedCard = !gated && v2.status === "found" ? v2.report.card : undefined;
  const waitlistReport = !gated && !ctx.paused && v2.status === "found" && v2.report.purchase.kind === "waitlist" ? v2.report : null;
  const checkout = admin && loadedCard?.next.plan && !waitlistReport
    ? reportCheckoutStatus(admin, parent, id).catch(() => "failed" as const) : null;
  const track = admin && testFamily && (showRedesign || mayShorten) && loadedCard && !isReportPrefetch(await headers());
  const [preview, reportKey, checkoutStatus, joined] = await Promise.all([
    admin && testFamily && loadedCard && v2.status === "found"
      ? workbookPreviewFor(admin, parent, id, v2.report.planning?.plan ?? null) : null,
    admin && track ? reportEventKey(admin, parent, id) : null,
    checkout,
    waitlistReport ? waitlistJoined(db, waitlistReport.childId) : false,
  ]);
  if (checkoutStatus && checkoutStatus !== "failed" && checkoutStatus.status === "redirect" && checkoutStatus.reportId !== id) {
    redirect(reportPath(checkoutStatus.reportId));
  }
  const eligible = !!checkoutStatus && checkoutStatus !== "failed" && checkoutStatus.status === "eligible";
  const short = mayShorten && !!loadedCard && (!!waitlistReport || eligible);
  const candidateCard = showRedesign || short ? loadedCard : undefined;
  const waitlist = waitlistReport ? {
    reportId: waitlistReport.attemptId,
    childName: waitlistReport.view.childName ?? "your child",
    province: curriculumOf(waitlistReport.province),
    src: ctx.src,
    joined,
  } : undefined;
  const checkoutFailed = checkoutStatus === "failed";
  const card = candidateCard?.next.plan && (checkoutFailed || checkoutStatus?.status !== "eligible")
    ? { ...candidateCard, next: { ...candidateCard.next, plan: null } }
    : candidateCard;
  const shortStart = short && card && v2.status === "found"
    ? await v2Start(parent, v2.report, card, { ...ctx, joined, callHref: card.next.call && (reportKey ? `/r/call?key=${reportKey}` : card.next.call.href) }) : null;
  let eligibleOffer = shortStart ? shortStart.plan !== null : !!card?.next.plan && !waitlist;
  const next = !card && !gated && !ctx.paused && v2.status === "found"
    ? waitlistReport ? v2WaitlistStep(waitlistReport, ctx.src, ctx.step !== null, joined)
      : await v2CardStep(db, parent, v2.report, { ...ctx, checkout: checkoutStatus }, () => { eligibleOffer = true; })
    : null;
  const offered = eligibleOffer;
  async function recordOpen() {
    "use server";
    const request = await headers();
    if (!acquisitionAllowed(request) || isReportPrefetch(request)) return;
    if (await parentId(await sessionClient()) !== parent) return;
    const client = adminClient();
    if (!client) return;
    const { error } = await client.rpc("open_assessment_report", { p_parent: parent, p_attempt: id, p_offer: offered });
    if (error) console.error("[assessment] report count unavailable");
  }
  const requestPreview = admin && testFamily && card && !preview && await previewRequestable(admin, parent, id);
  if (admin && reportKey && card && !ctx.cancelled) {
    after(async () => { await recordReportEvent(admin, parent, reportKey, "report_viewed"); });
  }
  if (requestPreview) after(() => queueWorkbookPreview(parent, id));
  const recordVisit = admin && !testFamily && !gated && v2.status === "found" && <AssessmentReportVisit key={id} recordAction={recordOpen} />;
  if (shortStart && card && v2.status === "found") {
    const { view } = v2.report;
    return <AssessmentSummaryPage fullHref={fullReportPath(id)} start={<AssessmentStart {...shortStart} />}
      summary={cardSummary({ card, childName: view.childName, earlySign: view.earlySignNote, questions: view.factsLine, date: view.dateLabel })}
      notice={notice && <div className="report-v2-card">{notice}</div>}
      hidden={<>
        {recordVisit}
        {words && <PlacementFlaggedOnce reportId={id} status="noted" />}
        {ctx.ready && <V2ReportReady childName={view.childName} visuallyHidden />}
      </>} />;
  }
  const beforePlan = shell && ctx.full && !!card && !!(waitlist || card.next.plan || checkoutFailed);
  const content = (
    <>
      {recordVisit}
      {beforePlan ? null : card ? <ReportAccountNavigation view={card} dashboard /> : <p className="small rpt-back"><Link href="/account">← Your account</Link></p>}
      {!gated && v2.status === "found" && <TeacherSummary view={v2.report.view} rushed={!!rush?.rushed} />}
      {words && <PlacementFlaggedOnce reportId={id} status={gated ? "gated" : "noted"} />}
      {v2.status === "found" && ctx.ready && !ctx.paused && !gated && <V2ReportReady childName={v2.report.view.childName} visuallyHidden={!!card} />}
      {gated && notice ? <div className="report-v2-card">{notice}</div>
        : v2.status === "found"
          ? card
            ? <PlacementReportCard view={card} notice={<>{notice}{checkoutFailed && checkoutRetry(id, ctx)}</>} previewPages={preview} reading={{ status: v2.report.view.status }} waitlist={waitlist}
                reportCallHref={reportKey ? `/r/call?key=${reportKey}` : undefined} />
            : <>{notice && <div className="report-v2-card">{notice}</div>}<V2ReportCard view={v2.report.view} next={next} /></>
          : <p role="status">We could not load this report right now. Please try again in a moment.</p>}
    </>
  );
  if (shell) return reportFrame(true, reportPageTitle(v2.status === "found" ? v2.report.view.childName : null), content, beforePlan ? id : null);
  return <SupportPage title="" wide headerActions={card && <ReportAccountNavigation view={card} />}>{content}</SupportPage>;
}

function reportPageTitle(childName: string | null | undefined) {
  return childName ? `${childName}'s report` : "Report";
}

function reportFrame(shell: boolean, title: string, content: ReactNode, fullOf: string | null = null) {
  if (!shell) return <SupportPage title="" wide>{content}</SupportPage>;
  return <ParentPage title={fullOf ? "Full report" : title} parent={fullOf ? { label: "Assessment", href: reportPath(fullOf) } : undefined} className="prp"><div className="pd-legacy support-page prp-report">{content}</div></ParentPage>;
}

function checkoutUnavailable() {
  return <p role="status">This report does not offer a plan right now.</p>;
}

function checkoutRetry(id: string, ctx: { src: ReportSrc; step: NextStepKey | null; full?: boolean }) {
  return <p role="status">We could not check your plan options right now. <a href={reportReturnPath(id, ctx)}>Try again</a></p>;
}

async function v2Start(parent: string, report: LoadedV2Report, card: ReportCardView, ctx: { src: ReportSrc; step: NextStepKey | null; cancelled: boolean; joined: boolean; callHref: string | null }): Promise<AssessmentStartProps> {
  const name = report.view.childName ?? "your child";
  const shared = {
    reportId: report.attemptId, province: curriculumOf(report.province), src: ctx.src, asked: ctx.step !== null, callHref: ctx.callHref,
    picture: <AssessmentBookPicture {...cardBookPicture(card, report.view.childName)} />,
  };
  if (report.purchase.kind === "waitlist") {
    return { ...shared, kind: "waitlist", plan: null, copy: waitlistCopy(name, card), start: { saved: null, joined: ctx.joined, cancelled: false } };
  }
  const offer = await showFamilyPlanOffer(parent, report.childId);
  return { ...shared, kind: "card", plan: cardStep(name, offer).plans[0] ?? null, copy: cardStartCopy(card, name, offer),
    start: { saved: null, joined: false, cancelled: ctx.cancelled } };
}

function v2WaitlistStep(report: LoadedV2Report, src: ReportSrc, asked: boolean, joined: boolean) {
  const name = report.view.childName ?? "your child";
  const province = curriculumOf(report.province);
  return <ReportNextActions reportId={report.attemptId} step={waitlistStep(name, province)} childName={name}
    province={province} src={src} asked={asked} start={{ saved: null, joined, cancelled: false }} />;
}

async function v2CardStep(db: Awaited<ReturnType<typeof sessionClient>>, parent: string, report: LoadedV2Report, ctx: { src: ReportSrc; step: NextStepKey | null; cancelled: boolean; checkout: Awaited<ReturnType<typeof reportCheckoutStatus>> | "failed" | null }, onOffer: () => void) {
  if (!report.regionKnown) {
    const name = report.view.childName ?? "your child";
    return <ChildRegionForm childId={report.childId} region={null} snapshot={crypto.randomUUID()} hint={regionHint(name)} />;
  }
  if (report.purchase.kind === "none") {
    if (report.purchase.reason === "report-only") return null;
    if (report.purchase.reason === "clear") return ctx.step === "plan" ? checkoutUnavailable() : null;
  }
  const admin = adminClient();
  if (!admin) return null;
  const details = () => Promise.all([nextStepStart(db, report.childId), showFamilyPlanOffer(parent, report.childId)]);
  const checkout = ctx.checkout ?? reportCheckoutStatus(admin, parent, report.attemptId).catch(() => "failed" as const);
  const prefetched = !ctx.checkout && opensCardPage(report.purchase) ? details() : null;
  void prefetched?.catch(() => undefined);
  const status = await checkout;
  if (status === "failed") return checkoutRetry(report.attemptId, ctx);
  if (status.status !== "eligible" && status.status !== "saved") {
    if (status.status === "redirect" && status.reportId !== report.attemptId) {
      redirect(reportPath(status.reportId));
    }
    return ctx.step === "plan" ? checkoutUnavailable() : null;
  }
  const [start, offer] = await (prefetched ?? details());
  const name = report.view.childName ?? "your child";
  if (status.status === "eligible" && offer !== null) onOffer();
  const step = cardStep(name, offer);
  return <ReportNextActions reportId={report.attemptId}
    step={{ ...step, plans: step.plans.map((plan) => ({ ...plan, label: `Start ${name}'s plan` })) }} childName={name} province={curriculumOf(report.province)}
    src={ctx.src} asked={ctx.step !== null} start={{ ...start, saved: status.status === "saved" ? start.saved : null, cancelled: ctx.cancelled }} />;
}

async function newTestOffer(parent: string, childId: string): Promise<NewTestOffer | null> {
  const state = await parentRetakeState(parent, childId);
  if (!state) return null;
  const href = startPath(childId);
  if (state.kind === "opens") return { state, href, label: "" };
  return { state: { kind: "open" }, href, label: state.resume ? "Continue the new test" : "Start a new test" };
}

async function learningStart(db: Awaited<ReturnType<typeof sessionClient>>, childId: string): Promise<LearningAnswers | null> {
  const { data } = await db.from("children").select(LEARNING_COLUMNS).eq("id", childId).maybeSingle();
  return data ? fromRow(data) : null;
}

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

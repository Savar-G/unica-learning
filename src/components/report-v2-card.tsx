import Image from "next/image";
import Link from "next/link";
import { ReportPrintMenu } from "@/components/report-print-menu";
import { ReportPrintQr } from "@/components/report-print-qr";
import { ReportWorkbookPreview } from "@/components/report-workbook-preview";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { NEXT_STEP_ANCHOR } from "@/lib/report-anchors";
import { fillWording, fixedWording } from "@/lib/report-wording";
import type { ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import { ReportReading } from "@/components/report-reading";
import { ReportCardLayout, ReportRoadTopics } from "@/components/report-v2-card-layout";
import { ReportCardSection } from "@/components/report-v2-section";
import { ReportPlanWaitlist, type ReportPlanWaitlistState } from "@/components/report-plan-waitlist";
import "./report-v2-print.css";

// Generic exercises from the report illustration, separate from the owned workbook preview.
const SAMPLE_WORKSHEETS = [
  {
    title: "Adding three fractions",
    example: "1/2 + 1/4 + 1/8 = 7/8",
    exercises: ["1/3 + 1/6 + 1/2", "1/4 + 1/8 + 1/2", "2/5 + 1/10 + 1/2", "1/6 + 1/3 + 1/4", "3/8 + 1/4 + 1/8"],
  },
  {
    title: "Adding mixed numbers",
    example: "1 1/2 + 2 1/4 = 3 3/4",
    exercises: ["1 1/3 + 2 1/6", "2 1/4 + 1 3/8", "3 1/2 + 1 1/3", "1 2/5 + 2 1/10", "2 3/4 + 1 1/2"],
  },
];

function SampleExpression({ expression }: { expression: string }) {
  return <span className="report-v2-sample-expression">
    {expression.split(" ").map((token, index) => {
      const [numerator, denominator] = token.split("/");
      return denominator ? <span className="report-v2-sample-fraction" key={index}>
        <span>{numerator}</span><span>{denominator}</span>
      </span> : <span key={index}>{token}</span>;
    })}
  </span>;
}

function SampleWorksheets() {
  return <div className="report-v2-paper-stack">
    {SAMPLE_WORKSHEETS.map(({ title, example, exercises }) => <div className="report-v2-sample-sheet" key={title}>
      <div className="report-v2-sample-heading">Workbook 1</div>
      <div className="report-v2-sample-title">{title}</div>
      <div className="report-v2-sample-example"><SampleExpression expression={example} /></div>
      <ol>{exercises.map((exercise, index) => <li key={exercise}>
        <span>{index + 1}.</span><SampleExpression expression={exercise} /><span>=</span><span className="report-v2-sample-answer" />
      </li>)}</ol>
    </div>)}
  </div>;
}

function IncludedVisual({ item }: { item: string }) {
  switch (item) {
    case "workbook":
      return <div className="report-v2-included-visual" data-product="workbook" aria-hidden="true">
        <SampleWorksheets />
      </div>;
    case "marking":
      return <div className="report-v2-included-visual" data-product="marking" aria-hidden="true">
        <span className="report-v2-photo-crop"><Image src="/whats-included/app-marked.png" alt="" width={412} height={872} /></span>
      </div>;
    case "maya":
      return <div className="report-v2-included-visual" data-product="maya" aria-hidden="true">
        <div className="report-v2-maya-board">
          <span className="report-v2-maya-sum"><span>300</span><span>− 128</span><span>172</span></span>
          <span className="report-v2-maya-demo"><Image src="/whats-included/maya.png" alt="" width={240} height={240} /><span>Maya</span></span>
        </div>
      </div>;
    case "dashboard":
      return <div className="report-v2-included-visual" data-product="dashboard" aria-hidden="true">
        <span className="report-v2-dashboard-crop"><Image src="/whats-included/dash.jpg" alt="" width={1080} height={860} /></span>
      </div>;
    default:
      return null;
  }
}

/** The existing report actions share the site header, or sit beneath the parent dashboard header. */
export function ReportAccountNavigation({ view, dashboard = false }: { view: ReportCardView; dashboard?: boolean }) {
  const { plan } = view.next;
  return <nav className={dashboard ? "report-v2-nav report-v2-dashboard-nav" : "report-v2-nav"} aria-label="Report">
    <Link href="/account">Your account</Link>
    <Link href="/contact">{view.help}</Link>
    {plan && <Link className="report-v2-action" href={plan.href}>{plan.label}</Link>}
  </nav>;
}

type ReportWaitlist = ReportPlanWaitlistState & { childName: string; afterLevelEight: boolean };

export function LevelEightClearWaitlist({ state, callHref }: { state: ReportWaitlist; callHref?: string }) {
  const child = state.childName;
  const booking = safeBookingUrl(BOOKING_URL);
  const href = callHref ?? booking;
  const callLabel = fixedWording("next.clearButton");
  return <ReportPlanWaitlist key={state.reportId} state={state}
    id={NEXT_STEP_ANCHOR} title={fixedWording("next.band")}
    heading={fillWording("next.clearWaitlistHead", { child })}
    description={fillWording("next.clearWaitlistBody", { child })}
    label={fillWording("next.start", { child }) ?? fillWording("next.start", { child: "your child" })!}
    joinedTitle={fixedWording("next.waitlistJoined")}
    joinedMessage={fillWording("next.waitlistAvailability", { child }) ?? fillWording("next.waitlistAvailability", { child: "your child" })}>
    {href && <p className="report-v2-call">
      <a className="report-v2-screen-call" href={href}>{callLabel}</a>
      {booking && <span className="report-v2-print-only">{callLabel} <a href={booking}>{booking.slice("https://".length)}</a></span>}
    </p>}
  </ReportPlanWaitlist>;
}

/** `reading`: the report's status and key, for the reading events. Left out where no analytics belong (tests, previews). */
export function PlacementReportCard({ view, notice, previewPages, reading, reportCallHref, waitlist }: {
  view: ReportCardView;
  notice?: ReactNode;
  previewPages?: readonly { href: string; title: string }[] | null;
  reading?: { status: string; reportKey?: string | null };
  reportCallHref?: string;
  waitlist?: ReportWaitlist;
}) {
  const { reach, next, included } = view;
  const booking = safeBookingUrl(BOOKING_URL);
  const call = next.call && <p className="report-v2-call">{next.call.ask} <a className="report-v2-screen-call" href={reportCallHref ?? next.call.href}>{next.call.label}</a>
    {booking && <span className="report-v2-print-only">{next.call.label} <a href={booking}>{booking.slice("https://".length)}</a></span>}
  </p>;
  const waitlistCard = waitlist?.afterLevelEight
    ? <LevelEightClearWaitlist state={waitlist} callHref={reportCallHref ?? next.clearCall?.href} />
    : waitlist && next.startLabel && <ReportPlanWaitlist key={waitlist.reportId} state={waitlist}
      id={next.id} title={next.title} heading={next.heading} label={next.startLabel}
      joinedTitle={fixedWording("next.waitlistJoined")}
      joinedMessage={fillWording("next.waitlistAvailability", { child: waitlist.childName })
        ?? fillWording("next.waitlistAvailability", { child: "your child" })}>
      {call}
    </ReportPlanWaitlist>;
  return <ReportCardLayout view={view} notice={notice}
    headerActions={<ReportPrintMenu label={fixedWording("header.print")} summary={fixedWording("header.printShort")} full={fixedWording("header.printFull")} />}
    roadLink={reach && <Link href="/curriculum">{reach.curriculum}</Link>}
    afterRoad={<>
        {waitlistCard || (next.plan || next.call || next.clearCall || next.dashboard) && <ReportCardSection id={next.id} name="next" title={next.title} tone="action">
          {next.plan ? <div className="report-v2-next">
            <h3>{next.heading}</h3>
            <Link className="report-v2-action" href={next.plan.href}>{next.plan.label}</Link>
            <ReportPrintQr href={next.plan.href} />
            {call}
          </div> : call}
          {next.clearCall && <>
            <h3>{next.clearCall.heading}</h3>
            <a className="report-v2-action" href={reportCallHref ?? next.clearCall.href}>{next.clearCall.label}</a>
          </>}
          {next.dashboard && <p><Link className={next.clearCall ? undefined : "report-v2-action"} href={next.dashboard.href}>{next.dashboard.label}</Link></p>}
        </ReportCardSection>}
        {included && <ReportCardSection id="report-v2-included" name="included" title={included.title} tone="quiet">
          <ul className="report-v2-contents">{included.items.map(({ id, title, description }) => <li key={id}>
            <IncludedVisual item={id} />
            <h3>{title}</h3><p>{description}</p>
            {id === "workbook" && (previewPages?.length && included.previewLabel
              ? <ReportWorkbookPreview view={{
                label: included.previewLabel, close: included.close, previous: included.previous, next: included.next,
                pages: previewPages.map((page, i) => ({
                  ...page, caption: fillWording("included.viewerPage", { i: i + 1, n: previewPages.length }) ?? "",
                })),
              }} />
              : null)}
            {id === "workbook" && !!previewPages?.length && <div className="report-v2-print-only report-v2-print-pages">
              {previewPages.slice(0, 3).map(({ href, title }) => <Image key={href} src={href} alt={title} width={900} height={1165} loading="eager" unoptimized />)}
            </div>}
          </li>)}</ul>
        </ReportCardSection>}
        {reach && reach.topicGroups.length > 0 && <section className="report-v2-print-only report-v2-print-topics" aria-labelledby="report-v2-print-topics">
          <h2 id="report-v2-print-topics">{reach.seeEvery}</h2>
          <ReportRoadTopics reach={reach} />
        </section>}
    </>}
  >
    {reading && <ReportReading status={reading.status} reportKey={reading.reportKey} />}
  </ReportCardLayout>;
}

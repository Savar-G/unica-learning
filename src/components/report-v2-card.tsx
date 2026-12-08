import Image from "next/image";
import Link from "next/link";
import { ReportPrintMenu } from "@/components/report-print-menu";
import { ReportPrintQr } from "@/components/report-print-qr";
import { ReportWorkbookPreview } from "@/components/report-workbook-preview";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { fillWording, fixedWording } from "@/lib/report-wording";
import type { CSSProperties, ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import type { Finding, ReportQuestion } from "@/lib/assessment-v2-report/findings";
import { ReportReading } from "@/components/report-reading";
import type { ReportSection } from "@/lib/report-reading";
import { BRAND } from "@/lib/site";
import "./report-v2-card.css";
import "./report-v2-print.css";

function Section({ id, name, title, tone, children }: {
  id: string;
  name: ReportSection;
  title: string | null;
  tone: "findings" | "road" | "action" | "quiet";
  children: ReactNode;
}) {
  return <section className="report-v2-section" data-report-section={name} data-tone={tone} aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    <div className="report-v2-section-body">{children}</div>
  </section>;
}

function ReportRoad({ reach, goal }: { reach: NonNullable<ReportCardView["reach"]>; goal: string | null }) {
  const sizes = reach.steps.map(({ size }) => `minmax(0,${size}fr)`).join(" ");
  const style: CSSProperties & { "--report-road-proportions": string } = { "--report-road-proportions": sizes };
  const grades = new Map<string, number>();
  for (const { grade, size } of reach.steps) if (grade) grades.set(grade, (grades.get(grade) ?? 0) + size);
  const after = reach.topics.filter(({ label }) => !grades.has(label)).slice(0, 2);
  return <div className="report-v2-road" style={style}>
    <div className="report-v2-road-climb">
      <div className="report-v2-road-grade-headings" style={{ gridTemplateColumns: [...grades.values()].map((size) => `minmax(0,${size}fr)`).join(" ") }}>
        {[...grades.keys()].map((grade) => <p key={grade} className="report-v2-road-grade">
          <strong>{grade}</strong> {grade === reach.schoolGrade.grade && <span>{reach.schoolGrade.label}</span>}
        </p>)}
      </div>
      <div className="report-v2-road-flags">
        <span>{reach.startMarker}</span>
        <span>{reach.goalMarker}{goal && <> · {goal}</>}</span>
      </div>
      <ol className="report-v2-track">
        {reach.steps.map(({ name, label, grade }, index) => <li key={index}>
          <span className="report-v2-road-point" aria-hidden="true">{index + 1}</span>
          {grade && grade !== reach.steps[index - 1]?.grade && <p className="report-v2-road-grade report-v2-road-grade-mobile">
            <strong>{grade}</strong> {grade === reach.schoolGrade.grade && <span>{reach.schoolGrade.label}</span>}
          </p>}
          <div><strong>{name}</strong><span>{label}</span></div>
        </li>)}
      </ol>
    </div>
    <div className="report-v2-road-ahead">
      {after.map(({ label }, index) => <p key={label} className="report-v2-road-grade">
        <strong>{label}</strong> {index === 0 && <span>{reach.aheadOfSchool}</span>}
      </p>)}
      <p>{reach.afterGoal}</p>
    </div>
  </div>;
}

function RoadTopics({ reach }: { reach: NonNullable<ReportCardView["reach"]> }) {
  return <>{reach.topics.map(({ label, topics }) => <div key={label}>
    <h4>{label}</h4>
    <ul>{topics.map(({ code, title }) => <li key={code}>{title}</li>)}</ul>
  </div>)}{reach.nextLevel && <p>{reach.nextLevel}</p>}</>;
}

function IncludedVisual({ item }: { item: string }) {
  switch (item) {
    case "workbook":
      return <div className="report-v2-included-visual" data-product="workbook" aria-hidden="true">
        <span className="report-v2-paper-stack"><i /><i /><i /></span>
      </div>;
    case "marking":
      return <div className="report-v2-included-visual" data-product="marking" aria-hidden="true">
        <span className="report-v2-photo-crop"><Image src="/whats-included/app-marked.png" alt="" width={412} height={872} /></span>
      </div>;
    case "maya":
      return <div className="report-v2-included-visual" data-product="maya" aria-hidden="true">
        <Image src="/whats-included/maya.png" alt="" width={240} height={240} />
      </div>;
    case "dashboard":
      return <div className="report-v2-included-visual" data-product="dashboard" aria-hidden="true">
        <span className="report-v2-dashboard-crop"><Image src="/whats-included/app-progress.png" alt="" width={412} height={872} /></span>
      </div>;
    default:
      return null;
  }
}

function Questions({ questions, copy }: { questions: ReportQuestion[]; copy: ReportCardView["question"] }) {
  return <ol className="report-v2-questions">{questions.map((question) => <li key={question.id}>
    <p><strong>{copy.label}</strong> {question.prompt}</p>
    <p><strong>{copy.wrote}</strong> {question.wrote || "—"} <span>({question.right ? copy.right : copy.incorrect})</span></p>
    {!question.right && <p><strong>{copy.answer}</strong> {question.answer}</p>}
    {question.note && <p>{question.note}</p>}
  </li>)}</ol>;
}

function FindingRow({ row, copy, examples }: { row: Finding; copy: ReportCardView["question"]; examples: boolean }) {
  const wrong = examples ? row.questions.filter((question) => !question.right).slice(0, 3) : [];
  return <li>
    <h4>{row.title}{row.grade && <small> {row.grade}</small>}</h4>
    <div className="report-v2-score">
      <span className="report-v2-segments" aria-hidden="true">{Array.from({ length: row.asked }, (_, index) => (
        <i key={index} data-right={index < row.right} />
      ))}</span>
      <span>{row.caption}</span>
    </div>
    {row.note && <p>{row.note}</p>}
    {wrong.length > 0 && <details data-report-open="question" data-report-print-expand>
      <summary>{wrong.length === 1 ? copy.seeOne : copy.seeMany}</summary>
      <Questions questions={wrong} copy={copy} />
    </details>}
  </li>;
}

function ResultRows({ rows, copy }: { rows: Finding[]; copy: ReportCardView["question"] }) {
  return <ul className="report-v2-results">{rows.map((row) => <li key={row.id}>
    <h4>{row.title}</h4>
    <p>{row.caption}</p>
    <Questions questions={row.questions} copy={copy} />
  </li>)}</ul>;
}

/** `reading`: the report's status and key, for the reading events. Left out where no analytics belong (tests, previews). */
export function PlacementReportCard({ view, notice, previewPages, reading, reportCallHref, waitlist }: {
  view: ReportCardView;
  notice?: ReactNode;
  previewPages?: readonly { href: string; title: string }[] | null;
  reading?: { status: string; reportKey?: string | null };
  reportCallHref?: string;
  waitlist?: ReactNode;
}) {
  const { placement, found, reach, next, included, full, question } = view;
  const booking = safeBookingUrl(BOOKING_URL);
  return <article className="report-v2-card" aria-labelledby="report-v2-title">
    <nav className="report-v2-bar" aria-labelledby="report-v2-title">
      <span>{view.topTitle}</span>
      <div>
        <Link href="/contact">{view.help}</Link>
        {next.plan && <Link className="report-v2-action" href={next.plan.href}>{next.plan.label}</Link>}
      </div>
    </nav>
    <header className="report-v2-header">
      <div>
        <span className="report-v2-brand">{BRAND}</span>
        <h1 id="report-v2-title">{view.title}</h1>
      </div>
      <div className="report-v2-meta">
        <p>{view.schoolGrade}</p><p>{view.date}</p>
        <ReportPrintMenu label={fixedWording("header.print")} summary={fixedWording("header.printShort")} full={fixedWording("header.printFull")} />
      </div>
    </header>
    {notice}
    <section id="report-v2-placement" className="report-v2-placement" data-report-section="placement" aria-label={placement.title ?? undefined}>
      <div className="report-v2-placement-halves" data-goal={!!placement.goal}>
        <div className="report-v2-placement-start">
          <h2>{placement.label}</h2>
          <div className="report-v2-placement-value-row">
            <p className="report-v2-value">{placement.level}</p>
            {placement.goal && <span className="report-v2-connector-space" aria-hidden="true">
              <svg className="report-v2-connector" height="14" fill="none" stroke="currentColor"
                strokeLinecap="round" strokeLinejoin="round">
                <line x1="0" y1="7" x2="100%" y2="7" />
                <svg x="100%" width="1" height="14" overflow="visible">
                  <path d="M-5 3 0 7-5 11" />
                </svg>
              </svg>
            </span>}
          </div>
          {placement.subline && <p className="report-v2-placement-subline">{placement.subline}</p>}
          {placement.schoolLine && <p className="report-v2-comparison">{placement.schoolLine}</p>}
          {placement.clearLine && <p className="report-v2-comparison">{placement.clearLine}</p>}
          {placement.foundations && <p className="report-v2-comparison">{placement.foundations}</p>}
        </div>
        {placement.goal && <div className="report-v2-goal">
          <h2>{placement.goalLabel}</h2>
          <p className="report-v2-value">{placement.goal}</p>
          {placement.timing && <p className="report-v2-placement-subline">{placement.timing}</p>}
        </div>}
      </div>
    </section>
    <Section id="report-v2-found" name="found" title={found.title} tone="findings">
      <div className="report-v2-columns">
        {found.strong.length > 0 && <div className="report-v2-strong">
          <h3>{found.strongTitle}</h3>
          <ul className="report-v2-findings">{found.strong.map((row) => <FindingRow key={row.id} row={row} copy={question} examples={false} />)}</ul>
        </div>}
        <div>
          <h3>{found.workTitle}</h3>
          {found.work.length > 0
            ? <ul className="report-v2-findings">{found.work.map((row) => <FindingRow key={row.id} row={row} copy={question} examples />)}</ul>
            : <p>{found.emptyWork}</p>}
          {(found.cause || found.causeDetail) && <div className="report-v2-cause">
            {found.cause && <p>{found.cause}</p>}
            {found.causeDetail && <p>{found.causeDetail}</p>}
          </div>}
        </div>
      </div>
    </Section>
    {reach && <Section id="report-v2-reach" name="reach" title={reach.title} tone="road">
      {reach.heading && <h3>{reach.heading}</h3>}
      {reach.goalLine && <p className="report-v2-road-goal">{reach.goalLine}</p>}
      {reach.steps.length > 0 && <ReportRoad reach={reach} goal={placement.goal} />}
      {reach.start && <p className="report-v2-start">{reach.start}</p>}
      {reach.below && <p>{reach.below}</p>}
      {reach.topics.length > 0 && <details className="report-v2-screen-topics" data-report-open="every-topic">
        <summary>{reach.seeEvery}</summary>
        <RoadTopics reach={reach} />
      </details>}
      <Link href="/curriculum">{reach.curriculum}</Link>
    </Section>}
    {(waitlist || next.plan || next.call || next.clearCall || next.dashboard) && <Section id={next.id} name="next" title={next.title} tone="action">
      {waitlist && <div className="report-v2-waitlist">{waitlist}</div>}
      {next.plan && <div className="report-v2-next">
        <h3>{next.heading}</h3>
        <Link className="report-v2-action" href={next.plan.href}>{next.plan.label}</Link>
        <ReportPrintQr href={next.plan.href} />
      </div>}
      {next.call && <p className="report-v2-call">{next.call.ask} <a className="report-v2-screen-call" href={reportCallHref ?? next.call.href}>{next.call.label}</a>
        {booking && <span className="report-v2-print-only">{next.call.label} <a href={booking}>{booking.slice("https://".length)}</a></span>}</p>}
      {next.clearCall && <>
        <h3>{next.clearCall.heading}</h3>
        <a className="report-v2-action" href={reportCallHref ?? next.clearCall.href}>{next.clearCall.label}</a>
      </>}
      {next.dashboard && <p><Link className={next.clearCall ? undefined : "report-v2-action"} href={next.dashboard.href}>{next.dashboard.label}</Link></p>}
    </Section>}
    {included && <Section id="report-v2-included" name="included" title={included.title} tone="quiet">
      <ul className="report-v2-contents">{included.items.map(({ id, title, description }) => <li key={id}>
        <h3>{title}</h3><p>{description}</p>
        <IncludedVisual item={id} />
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
    </Section>}
    {reach && reach.topics.length > 0 && <section className="report-v2-print-only report-v2-print-topics" aria-labelledby="report-v2-print-topics">
      <h2 id="report-v2-print-topics">{reach.seeEvery}</h2>
      <RoadTopics reach={reach} />
    </section>}
    <Section id="report-v2-full" name="full" title={full.title} tone="quiet">
      <p>{full.lead}</p>
      <details data-report-open="full-results" data-report-print-expand>
        <summary>{full.open}</summary>
        <p>{full.adapts}</p>
        {full.groups.map(({ id, title, rows }) => <div key={id}>
          <h3>{title}</h3>
          <ResultRows rows={rows} copy={question} />
        </div>)}
        {full.laterGroups.map(({ id, title, rows }) => <div key={id}>
          <h3>{title}</h3>
          <p>{full.laterNote}</p>
          <ResultRows rows={rows} copy={question} />
        </div>)}
      </details>
    </Section>
    <footer className="report-v2-footer">{view.footer}</footer>
    {reading && <ReportReading status={reading.status} reportKey={reading.reportKey} />}
  </article>;
}

import Link from "next/link";
import { ReportWorkbookPreview } from "@/components/report-workbook-preview";
import { fillWording } from "@/lib/report-wording";
import type { ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import type { Finding, ReportQuestion } from "@/lib/assessment-v2-report/findings";
import { BRAND } from "@/lib/site";
import "./report-v2-card.css";

function Section({ id, title, children }: { id: string; title: string | null; children: ReactNode }) {
  return <section className="report-v2-section" aria-labelledby={id}>
    <h2 id={id}>{title}</h2>
    {children}
  </section>;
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
    {wrong.length > 0 && <details>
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

export function PlacementReportCard({ view, previewPages }: {
  view: ReportCardView;
  previewPages?: readonly { href: string; title: string }[] | null;
}) {
  const { placement, found, reach, next, included, full, question } = view;
  return <article className="report-v2-card" aria-labelledby="report-v2-title">
    <header className="report-v2-section">
      <p>{BRAND}</p>
      <h1 id="report-v2-title">{view.title}</h1>
      <p>{view.schoolGrade}</p>
      <p>{view.date}</p>
    </header>
    <Section id="report-v2-placement" title={placement.title}>
      <div className="report-v2-columns">
        <div>
          <h3>{placement.label}</h3>
          <p className="report-v2-value">{placement.level}</p>
          <p>{placement.line}</p>
          <p>{placement.comparison}</p>
        </div>
        {placement.goal && <div>
          <h3>{placement.goalLabel}</h3>
          <p className="report-v2-value">{placement.goal}</p>
          <p>{placement.goalLine}</p>
        </div>}
      </div>
    </Section>
    <Section id="report-v2-found" title={found.title}>
      <div className="report-v2-columns">
        {found.strong.length > 0 && <div>
          <h3>{found.strongTitle}</h3>
          <ul className="report-v2-findings">{found.strong.map((row) => <FindingRow key={row.id} row={row} copy={question} examples={false} />)}</ul>
        </div>}
        <div>
          <h3>{found.workTitle}</h3>
          {found.work.length > 0
            ? <ul className="report-v2-findings">{found.work.map((row) => <FindingRow key={row.id} row={row} copy={question} examples />)}</ul>
            : <p>{found.emptyWork}</p>}
          {found.cause && <p>{found.cause}</p>}
          {found.causeDetail && <p>{found.causeDetail}</p>}
        </div>
      </div>
    </Section>
    <Section id="report-v2-reach" title={reach.title}>
      {reach.heading && <h3>{reach.heading}</h3>}
      {reach.steps.length > 0 && <>
        <p>{reach.startMarker} → {reach.goalMarker}</p>
        <ol className="report-v2-track">{reach.steps.map(({ name, label, size }, index) => (
          <li key={index} style={{ flexGrow: size }}><strong>{name}</strong><br />{label}</li>
        ))}</ol>
        <p>{reach.afterGoal}</p>
      </>}
      <p><strong>{reach.start}</strong></p>
      {reach.below && <p>{reach.below}</p>}
      {reach.topics.length > 0 && <details>
        <summary>{reach.seeEvery}</summary>
        {reach.topics.map(({ label, topics }) => <div key={label}>
          <h4>{label}</h4>
          <ul>{topics.map(({ code, title }) => <li key={code}>{title}</li>)}</ul>
        </div>)}
        {reach.nextLevel && <p>{reach.nextLevel}</p>}
      </details>}
      <Link href="/curriculum">{reach.curriculum}</Link>
    </Section>
    <Section id={next.id} title={next.title}>
      {next.plan && <>
        <h3>{next.heading}</h3>
        <Link className="report-v2-action" href={next.plan.href}>{next.plan.label}</Link>
      </>}
      {next.call && <p>{next.call.ask} <a href={next.call.href}>{next.call.label}</a></p>}
    </Section>
    <Section id="report-v2-included" title={included.title}>
      <ul className="report-v2-contents">{included.items.map(({ id, title, description }) => <li key={id}>
        <h3>{title}</h3><p>{description}</p>
        {id === "workbook" && (previewPages?.length && included.previewLabel
          ? <ReportWorkbookPreview view={{
            label: included.previewLabel, close: included.close, previous: included.previous, next: included.next,
            pages: previewPages.map((page, i) => ({
              ...page, caption: fillWording("included.viewerPage", { i: i + 1, n: previewPages.length }) ?? "",
            })),
          }} />
          : <div className="report-preview-sample" aria-hidden="true" />)}
      </li>)}</ul>
    </Section>
    <Section id="report-v2-full" title={full.title}>
      <p>{full.lead}</p>
      <details>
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
    <footer>{view.footer}</footer>
  </article>;
}

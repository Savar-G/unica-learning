import type { CSSProperties, ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import type { Finding, ReportQuestion } from "@/lib/assessment-v2-report/findings";
import type { ReportSection } from "@/lib/report-reading";
import { BRAND } from "@/lib/site";
import "./report-v2-card.css";

export function ReportCardSection({ id, name, title, tone, children }: {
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
      <span className="report-v2-road-flag" data-end="start">
        <svg aria-hidden="true" viewBox="0 0 20 30"><path fill="currentColor" d="M0 0h2v30H0zM2 1h16l-4 5 4 5H2z" /></svg>
        {reach.startMarker}
      </span>
      <span className="report-v2-road-flag" data-end="goal">
        <svg aria-hidden="true" viewBox="0 0 20 30">
          <path fill="currentColor" d="M18 0h2v30h-2z" /><path fill="white" stroke="currentColor" d="M1 1h17v12H1z" />
          <path fill="currentColor" d="M1 1h4v4H1zM9 1h4v4H9zM5 5h4v4H5zM13 5h5v4h-5zM1 9h4v4H1zM9 9h4v4H9z" />
        </svg>
        {reach.goalMarker}{goal && <> · {goal}</>}
      </span>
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

export function ReportRoadTopics({ reach }: { reach: NonNullable<ReportCardView["reach"]> }) {
  return <>{reach.topics.map(({ label, topics }) => <div key={label}>
    <h4>{label}</h4>
    <ul>{topics.map(({ code, title }) => <li key={code}>{title}</li>)}</ul>
  </div>)}{reach.nextLevel && <p>{reach.nextLevel}</p>}</>;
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
    <div className="report-v2-finding-description">
      <h4>{row.title}{row.grade && <small> {row.grade}</small>}</h4>
      {row.note && <p>{row.note}</p>}
    </div>
    <div className="report-v2-score">
      <span className="report-v2-segments" aria-hidden="true">{Array.from({ length: row.asked }, (_, index) => (
        <i key={index} data-right={index < row.right} />
      ))}</span>
      <span>{row.caption}</span>
    </div>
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

/** Shared presentation. The owning route supplies actions and private media after its own checks. */
export function ReportCardLayout({ view, notice, topActions, headerActions, roadLink, afterRoad, children }: {
  view: ReportCardView;
  notice?: ReactNode;
  topActions?: ReactNode;
  headerActions?: ReactNode;
  roadLink?: ReactNode;
  afterRoad?: ReactNode;
  children?: ReactNode;
}) {
  const { placement, found, reach, full, question } = view;
  return <article className="report-v2-card" aria-labelledby="report-v2-title">
    {topActions && <nav className="report-v2-bar" aria-labelledby="report-v2-title">
      <span>{view.topTitle}</span>
      <div>{topActions}</div>
    </nav>}
    <header className="report-v2-header">
      <div>
        <span className="report-v2-brand">{BRAND}</span>
        <h1 id="report-v2-title"><span>{view.title}</span><svg viewBox="0 0 28 28" aria-hidden="true">
          <rect width="28" height="28" rx="1" fill="currentColor" />
          {["#ffd23f", "#fff", "#3366f0", "#fff", "#ff6430", "#fff", "#08965f", "#fff", "#d4d4d8"].map((fill, i) => (
            <rect key={i} x={1 + (i % 3) * 9} y={1 + Math.floor(i / 3) * 9} width="8" height="8" rx=".5" fill={fill} />
          ))}
        </svg></h1>
      </div>
      <div className="report-v2-meta">
        <dl>{[view.schoolGrade, view.date].flatMap((row) => {
          if (!row) return [];
          const [label, value] = row.split(": ", 2);
          return [<dt key={`${label}-label`}>{label}</dt>, <dd key={label}>{value}</dd>];
        })}</dl>
        {headerActions}
      </div>
    </header>
    {notice}
    <section id="report-v2-placement" className="report-v2-placement" data-report-section="placement" aria-labelledby="report-v2-where">
      <h2 id="report-v2-where" className="report-v2-where">{placement.title}</h2>
      <div className="report-v2-placement-halves" data-goal={!!placement.goal}>
        <div className="report-v2-placement-start">
          <h3 className="report-v2-placement-label">{placement.label}</h3>
          <p className="report-v2-value">{placement.level}</p>
          {placement.subline && <p className="report-v2-placement-subline">{placement.subline}</p>}
          {placement.schoolLine && <p className="report-v2-comparison">{placement.schoolLine}</p>}
          {placement.clearLine && <p className="report-v2-comparison">{placement.clearLine}</p>}
          {placement.earlySign && <p className="report-v2-comparison">{placement.earlySign}</p>}
          {placement.foundations && <p className="report-v2-comparison">{placement.foundations}</p>}
          {placement.goal && <span className="report-v2-connector" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 8h13m-5-5 5 5-5 5" />
            </svg>
          </span>}
        </div>
        {placement.goal && <div className="report-v2-goal">
          <h3 className="report-v2-placement-label">{placement.goalLabel}</h3>
          <p className="report-v2-value">{placement.goal}</p>
          {placement.timing && <p className="report-v2-placement-subline">{placement.timing}</p>}
        </div>}

      </div>
    </section>
    <ReportCardSection id="report-v2-found" name="found" title={found.title} tone="findings">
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
    </ReportCardSection>
    {reach && <ReportCardSection id="report-v2-reach" name="reach" title={reach.title} tone="road">
      {reach.heading && <h3>{reach.heading}</h3>}
      {reach.goalLine && <p className="report-v2-road-goal">{reach.goalLine}</p>}
      {reach.steps.length > 0 && <ReportRoad reach={reach} goal={placement.goal} />}
      {reach.start && <p className="report-v2-start">{reach.start}</p>}
      {reach.below && <p>{reach.below}</p>}
      {reach.topics.length > 0 && <details className="report-v2-screen-topics" data-report-open="every-topic">
        <summary>{reach.seeEvery}</summary>
        <ReportRoadTopics reach={reach} />
      </details>}
      {roadLink}
    </ReportCardSection>}
    {afterRoad}
    <ReportCardSection id="report-v2-full" name="full" title={full.title} tone="quiet">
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
    </ReportCardSection>
    {headerActions && <div className="report-v2-mobile-print">{headerActions}</div>}
    <footer className="report-v2-footer">{view.footer}</footer>
    {children}
  </article>;
}

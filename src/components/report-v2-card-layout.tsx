import type { ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import type { Finding, ReportQuestion } from "@/lib/assessment-v2-report/findings";
import { keepLevelNumber } from "@/lib/assessment-v2-report/headline";
import { fillWording } from "@/lib/report-wording";
import { BRAND } from "@/lib/site";
import { graphPrompt } from "@/lib/workbook-v2/graph-spec";
import { PlacementGraph } from "./placement-graph";
import { PlacementMath } from "./placement-math";
import { ReportCatchUpRoad, ReportRoad } from "./report-v2-road";
import { ReportCardSection } from "./report-v2-section";
import "./report-v2-card.css";

export function ReportRoadTopics({ reach }: { reach: NonNullable<ReportCardView["reach"]> }) {
  return <>{reach.topicGroups.map((group) => {
    const { label, topics } = group;
    const items = topics.map(({ code, title }) => <li key={code}>{title}</li>);
    return <div key={label}>
      <h4>{label}</h4>
      {"firstTopic" in group && typeof group.firstTopic === "number"
        ? <ol start={group.firstTopic}>{items}</ol>
        : <ul>{items}</ul>}
    </div>;
  })}{reach.nextLevel && <p>{reach.nextLevel}</p>}</>;
}

function Cause({ found }: { found: ReportCardView["found"] }) {
  if (!found.cause && !found.causeDetail) return null;
  const split = found.causeHasGap ? (found.cause?.indexOf(":") ?? -1) + 1 : 0;
  return <p className="report-v2-cause" data-evidence={found.causeHasGap}>
    {split > 0 && <strong>{found.cause?.slice(0, split)}</strong>}
    {found.cause?.slice(split)}
    {found.causeDetail && <span>{found.causeDetail}</span>}
  </p>;
}

// Printed answer slots have no field in a report. Preserve blanks inside the question itself.
function reportPrompt(text: string) {
  return text.replace(/\s*[=:]\s*[□☐▢](?:\s*[R/⁄]\s*[□☐▢])?\s*$/, "").trimEnd();
}

/** The question as the child saw it. A graph question stores its graph in words, so draw the graph again. */
export function QuestionPrompt({ text }: { text: string }) {
  const graph = graphPrompt(text);
  if (!graph) return <PlacementMath text={reportPrompt(text)} />;
  return <>{graph.question}<PlacementGraph spec={graph.spec} description={graph.description} inline /></>;
}

function Questions({ questions, copy, missed }: { questions: ReportQuestion[]; copy: ReportCardView["question"]; missed: boolean }) {
  return <ol className="report-v2-questions">{questions.map((question) => {
    const details = <>
      <p><strong>{copy.label}</strong> <QuestionPrompt text={question.prompt} /></p>
      <p><strong>{copy.wrote}</strong> <PlacementMath text={question.wrote || "—"} /> <span>({question.right ? copy.right : copy.incorrect})</span></p>
      {!question.right && <p><strong>{copy.answer}</strong> <PlacementMath text={question.answer} /></p>}
      {question.note && <p><PlacementMath text={question.note} /></p>}
    </>;
    return <li key={question.id}>{missed ? <div className="report-v2-missed-example">{details}</div> : details}</li>;
  })}</ol>;
}

function FindingRow({ row, copy, missedExamples }: { row: Finding; copy: ReportCardView["question"]; missedExamples?: boolean }) {
  const multiplication = row.levelId === null && row.id === "multiplication";
  const examples = multiplication ? row.questions : missedExamples ? row.questions.filter((question) => !question.right).slice(0, 3) : [];
  const label = multiplication ? copy.seeMultiplication : examples.length === 1 ? copy.seeOne : copy.seeMany;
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
    {examples.length > 0 && <details className={multiplication ? "report-v2-fact-examples" : undefined} data-report-open="question" data-report-print-expand={!multiplication || undefined}>
      <summary>{label}</summary>
      <Questions questions={examples} copy={copy} missed={!multiplication} />
    </details>}
  </li>;
}

function strengthRows(rows: Finding[]): Finding[] {
  const counts = new Map<string, number>();
  const singleQuestionGrade = ({ grade, asked, right }: Finding) =>
    asked === 1 && right === 1 && grade?.startsWith("Grade ") ? grade : null;

  for (const row of rows) {
    const grade = singleQuestionGrade(row);
    if (grade) counts.set(grade, (counts.get(grade) ?? 0) + 1);
  }
  const grouped = [...counts].filter(([, count]) => count > 1)
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  if (!grouped.length) return rows;

  const quickChecks = new Map<string, Finding>();
  for (const [grade, count] of grouped) {
    const title = fillWording("found.quickCheck", { W: grade });
    if (!title) continue;
    quickChecks.set(grade, {
      id: `quick-check-${grade}`, levelId: null, grade: null, title, right: count, asked: count,
      caption: fillWording("found.right", { r: count, a: count }),
      note: fillWording("found.noteProbe", { count }),
      questions: [],
    });
  }
  return [
    ...rows.filter(({ levelId }) => levelId === null),
    ...quickChecks.values(),
    ...rows.filter((row) => {
      const grade = singleQuestionGrade(row);
      return row.levelId !== null && (!grade || !quickChecks.has(grade));
    }),
  ];
}

function ResultRows({ rows, copy }: { rows: Finding[]; copy: ReportCardView["full"] }) {
  return <ul className="report-v2-results">{rows.map((row) => <li key={row.id}>
    <div className="report-v2-result-heading"><h4>{row.title}</h4><p>{row.caption}</p></div>
    <table className="report-v2-result-table" role="table" aria-label={row.title}>
      <colgroup><col /><col /><col className="report-v2-result-status-col" /><col /></colgroup>
      <thead role="rowgroup"><tr role="row">
        <th role="columnheader" scope="col">{copy.prompt}</th><th role="columnheader" scope="col">{copy.yourAnswer}</th>
        <th role="columnheader" scope="col"><span className="sr-only">{copy.resultLabel}</span></th><th role="columnheader" scope="col">{copy.answer}</th>
      </tr></thead>
      <tbody role="rowgroup">{row.questions.map((question) => <tr role="row" key={question.id} data-right={question.right}>
        <td role="cell">
          <span className="report-v2-result-label" aria-hidden="true">{copy.prompt}</span>
          <span className="report-v2-result-prompt"><QuestionPrompt text={question.prompt} /></span>
          {question.note && <small><PlacementMath text={question.note} /></small>}
        </td>
        <td role="cell">
          <span className="report-v2-result-label" aria-hidden="true">{copy.yourAnswer}</span>
          <PlacementMath text={question.wrote || "—"} />
        </td>
        <td role="cell" className="report-v2-result-status">{question.right ? copy.right : copy.incorrect}</td>
        <td role="cell">{!question.right && <>
          <span className="report-v2-result-label" aria-hidden="true">{copy.answer}</span>
          <PlacementMath text={question.answer} />
        </>}</td>
      </tr>)}</tbody>
    </table>
  </li>)}</ul>;
}

/** Shared presentation. The owning route supplies actions and private media after its own checks. */
export function ReportCardLayout({ view, notice, headerActions, roadLink, afterRoad, children }: {
  view: ReportCardView;
  notice?: ReactNode;
  headerActions?: ReactNode;
  roadLink?: ReactNode;
  afterRoad?: ReactNode;
  children?: ReactNode;
}) {
  const { placement, found, reach, full, question } = view;
  return <article className="report-v2-card" aria-labelledby="report-v2-title">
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
          <p className="report-v2-value">{placement.level && keepLevelNumber(placement.level)}</p>
          {placement.subline && <p className="report-v2-placement-subline">{placement.subline}</p>}
          {placement.startReason && <p className="report-v2-comparison">{placement.startReason}</p>}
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
          <p className="report-v2-value">{keepLevelNumber(placement.goal)}</p>
          {placement.timing && <p className="report-v2-placement-subline">{placement.timing}</p>}
        </div>}

      </div>
    </section>
    <ReportCardSection id="report-v2-found" name="found" title={found.title} tone="findings">
      <div className="report-v2-columns">
        {found.strong.length > 0 && <div className="report-v2-strong">
          <h3>{found.strongTitle}</h3>
          <ul className="report-v2-findings">{strengthRows(found.strong).map((row) => <FindingRow key={row.id} row={row} copy={question} />)}</ul>
        </div>}
        <div>
          <h3>{found.workTitle}</h3>
          {found.work.length > 0
            ? <ul className="report-v2-findings">{found.work.map((row) => <FindingRow key={row.id} row={row} copy={question} missedExamples />)}</ul>
            : <p>{found.emptyWork}</p>}
          <Cause found={found} />
        </div>
      </div>
    </ReportCardSection>
    {reach && <ReportCardSection id="report-v2-reach" name="reach" title={reach.title} tone="road">
      {reach.heading && <h3>{reach.heading}</h3>}
      {reach.catchUp
        ? <ReportCatchUpRoad road={reach.catchUp} reach={reach} />
        : <>
          {reach.steps.length > 0 && <ReportRoad reach={reach} goal={placement.goal} />}
          {reach.start && <p className="report-v2-start">{reach.start}</p>}
        </>}
      {reach.below && <p>{reach.below}</p>}
      {reach.topicGroups.length > 0 && <details className="report-v2-screen-topics" data-report-open="every-topic">
        <summary>{reach.seeEvery}</summary>
        {reach.catchUp
          ? <div className="report-v2-catch-up-topics"><ReportRoadTopics reach={reach} /></div>
          : <ReportRoadTopics reach={reach} />}
        {!reach.catchUp && roadLink}
      </details>}
      {reach.topicGroups.length === 0 && roadLink}
    </ReportCardSection>}
    {afterRoad}
    <ReportCardSection id="report-v2-full" name="full" title={full.title} tone="quiet">
      <details className="report-v2-full" data-report-open="full-results" data-report-print-expand>
        <summary>
          <span>{full.lead}</span>
          <span className="report-v2-full-trigger"><span>{full.open}</span><span>{full.hide}</span></span>
        </summary>
        <p className="report-v2-full-note">{full.adapts}</p>
        {full.groups.map(({ id, title, rows }) => <div key={id} className="report-v2-result-group">
          <h3>{title}</h3>
          <ResultRows rows={rows} copy={full} />
        </div>)}
        {full.laterGroups.map(({ id, title, rows }) => <div key={id} className="report-v2-result-group">
          <h3>{title}</h3>
          <p className="report-v2-full-note">{full.laterNote}</p>
          <ResultRows rows={rows} copy={full} />
        </div>)}
      </details>
    </ReportCardSection>
    {headerActions && <div className="report-v2-mobile-print">{headerActions}</div>}
    <footer className="report-v2-footer">{view.footer}</footer>
    {children}
  </article>;
}

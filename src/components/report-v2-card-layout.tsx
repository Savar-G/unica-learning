import type { CSSProperties, ReactNode } from "react";
import { arithmeticPrompt } from "@/lib/assessment-v2-attempt/test-screen";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import type { Finding, ReportQuestion } from "@/lib/assessment-v2-report/findings";
import { keepLevelNumber } from "@/lib/assessment-v2-report/headline";
import { strengthRows } from "@/lib/assessment-v2-report/strength-rows";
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
  const lines = [found.cause, found.alsoPractise].filter((line) => line !== null);
  if (lines.length === 0) return null;
  return <p className="report-v2-cause" data-evidence={found.causeHasGap}>
    {lines.map((line) => {
      const split = found.causeHasGap ? line.indexOf(":") + 1 : 0;
      return <span key={line}>{split > 0 && <strong>{line.slice(0, split)}</strong>}{line.slice(split)}</span>;
    })}
  </p>;
}

function reportPrompt(text: string) {
  const math = arithmeticPrompt(text, "number") ?? arithmeticPrompt(text, "quotient_remainder");
  if (math) return "divisor" in math ? `${math.dividend} ÷ ${math.divisor}` : `${math.top} × ${math.bottom}`;
  return text.replace(/\s*[=:]\s*[□☐▢](?:\s*[R/⁄]\s*[□☐▢])?\s*$/, "").trimEnd();
}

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

const BIG_PROMPT = 10;
const PANEL_PROMPT = 40;
const PANEL_ANSWER = 24;

function missSize({ prompt, wrote, answer }: ReportQuestion) {
  const text = reportPrompt(prompt);
  if (graphPrompt(prompt) || text.length > PANEL_PROMPT || Math.max(wrote.length, answer.length) > PANEL_ANSWER) return "wide";
  return text.length > BIG_PROMPT || text.includes("\n") ? "medium" : "big";
}

function Miss({ question, copy, note }: { question: ReportQuestion; copy: ReportCardView["question"]; note: boolean }) {
  return <div className="report-v2-miss" data-size={missSize(question)}>
    <p className="report-v2-miss-prompt"><QuestionPrompt text={question.prompt} /></p>
    <p className="report-v2-miss-wrote">{copy.wrote} <b><PlacementMath text={question.wrote || "—"} /></b></p>
    <p className="report-v2-miss-answer">{copy.answer} <b><PlacementMath text={question.answer} /></b></p>
    {note && question.note && <p className="report-v2-miss-note"><PlacementMath text={question.note} /></p>}
  </div>;
}

function FindingRow({ row, copy, strong }: { row: Finding; copy: ReportCardView["question"]; strong?: boolean }) {
  const multiplication = row.levelId === null && row.id === "multiplication";
  const missed = strong ? [] : row.questions.filter((question) => !question.right);
  const examples = multiplication ? row.questions : missed.length > 1 ? missed.slice(0, 3) : [];
  const like = strong && row.levelId === null ? row.questions.find((question) => question.right) : undefined;
  return <li>
    {strong && <svg className="report-v2-check" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10" /><path d="m5.5 10.5 3 3 6-7" /></svg>}
    <div className="report-v2-finding-description">
      <h4>{row.title}</h4>
      <p>
        {like && <>{copy.like} <PlacementMath text={like.prompt} />, </>}
        {row.grade && <><span className="report-v2-finding-grade">{row.grade}</span>, </>}
        <span className="report-v2-score">{row.caption}</span>{row.note && <>. {row.note}</>}
      </p>
    </div>
    {missed[0] && <Miss question={missed[0]} copy={copy} note={examples.length === 0} />}
    {examples.length > 0 && <details className={multiplication ? "report-v2-fact-examples" : undefined} data-report-open="question" data-report-print-expand={!multiplication || undefined}>
      <summary>{multiplication ? copy.seeMultiplication : copy.seeMany}</summary>
      <Questions questions={examples} copy={copy} missed={!multiplication} />
    </details>}
  </li>;
}

const SQUARES_PER_ROW = 16;

function ResultSquares({ full }: { full: ReportCardView["full"] }) {
  const later = full.laterGroups.flatMap(({ rows }) => rows);
  const groups = [...full.groups, ...(later.length ? [{ id: "later", title: full.laterTopics, rows: later }] : [])];
  return <div className="report-v2-squares">{groups.map(({ id, title, rows }) => {
    const asked = rows.reduce((sum, row) => sum + row.asked, 0);
    const right = rows.reduce((sum, row) => sum + row.right, 0);
    return <div key={id}>
      <h3>{title}</h3>
      <p>{fillWording("found.right", { r: right, a: asked })}</p>
      <span aria-hidden="true" style={{ "--squares": Math.min(SQUARES_PER_ROW, Math.ceil(asked / 2)) } as CSSProperties}>
        {Array.from({ length: asked }, (_, index) => <i key={index} data-right={index < right} />)}
      </span>
    </div>;
  })}</div>;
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

function Marked({ text, mark, goal }: { text: string; mark: string | null; goal?: boolean }) {
  const line = keepLevelNumber(text);
  const word = mark ? keepLevelNumber(mark) : "";
  const at = word ? line.lastIndexOf(word) : -1;
  if (at < 0) return line;
  return <>{line.slice(0, at)}<b className={goal ? "report-v2-goal" : undefined}>{word}</b>{line.slice(at + word.length)}</>;
}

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
      <p className="report-v2-place">
        {placement.headline && <Marked text={placement.headline} mark={placement.level} />}
        {placement.goalLine && <> <Marked text={placement.goalLine} mark={placement.goal} goal /></>}
      </p>
      <p className="report-v2-place-note">{[placement.levelLine, placement.clearLine, placement.goalTiming].filter(Boolean).join(" ")}</p>
    </section>
    <ReportCardSection id="report-v2-found" name="found" title={found.title} tone="findings">
      {found.strong.length > 0 && <div className="report-v2-strong">
        <h3>{found.strongTitle}</h3>
        <ul className="report-v2-findings">{strengthRows(found.strong).map((row) => <FindingRow key={row.id} row={row} copy={question} strong />)}</ul>
      </div>}
      <div className="report-v2-work">
        <h3>{found.workTitle}</h3>
        {found.work.length > 0
          ? <ul className="report-v2-findings">{found.work.map((row) => <FindingRow key={row.id} row={row} copy={question} />)}</ul>
          : <p>{found.emptyWork}</p>}
        <Cause found={found} />
      </div>
    </ReportCardSection>
    {reach && <ReportCardSection id="report-v2-reach" name="reach" title={reach.title} tone="road">
      {reach.heading && <h3>{reach.heading}</h3>}
      {reach.catchUp
        ? <ReportCatchUpRoad road={reach.catchUp} reach={reach} />
        : <>
          {reach.steps.length > 0 && <ReportRoad reach={reach} />}
          {reach.start && <p className="report-v2-start">{reach.start}</p>}
        </>}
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
      <ResultSquares full={full} />
      <details className="report-v2-full" data-report-open="full-results" data-report-print-expand>
        <summary>
          <span>{full.squares}{full.laterShort && <> {full.laterShort}</>}</span>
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

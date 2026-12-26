import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ReportBookOne, ReportContext, ReportHelp, ReportProgress, ReportWork } from "@/components/report";
import { ReportFirstPages, type FirstPagesView } from "@/components/report-first-pages";
import { ParentIcon } from "@/components/parent-icons";
import { ParentCard, ParentPage, StatusTag, type StatusTone } from "@/components/parent-ui";
import { TeacherSummary } from "@/components/teacher-summary";
import type { StrandStatus } from "@/lib/assessment";
import type { ProgressPreview } from "@/lib/progress-preview";
import {
  AREA_NOTE,
  NEXT_STEP_ANCHOR,
  STATUS_LABEL,
  bookOneView,
  certaintyText,
  factsView,
  gapsView,
  leftOutLine,
  legacyVerdict,
  levelName,
  levelNotes,
  levelSentence,
  nextView,
  questionsAndMinutes,
  reportDate,
  reportPath,
  sharePercent,
  strengthsView,
  summaryText,
  thresholdsLine,
  workingLevelNote,
  type ReportView,
  type StruggleView,
  type TopicResult,
} from "@/lib/report-view";
import { FactLine } from "@/components/fact-line";
import "./assessment-full-report.css";

const FIRST = 3;
const TONE: Record<StrandStatus, StatusTone> = { secure: "good", developing: "learning", "needs-attention": "attention" };

const count = (n: number) => `${n} skill${n === 1 ? "" : "s"}`;
const topicMeta = (t: TopicResult) => [t.grade, t.count, t.certainty === "clear" ? null : "early sign"].filter(Boolean).join(", ");

function Card({ id, title, aside, children }: { id: string; title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="pd-box paf-card" aria-labelledby={id}>
      <header className="pd-box-head"><h2 id={id}>{title}</h2>{aside && <span className="paf-aside">{aside}</span>}</header>
      <div className="pd-box-body">{children}</div>
    </section>
  );
}

function Rows<T extends TopicResult>({ items, render }: { items: readonly T[]; render: (item: T) => ReactNode }) {
  const list = (part: readonly T[]) => <ul className="paf-rows">{part.map((item) => <li key={item.code}>{render(item)}</li>)}</ul>;
  return (
    <>
      {list(items.slice(0, FIRST))}
      {items.length > FIRST && <details className="paf-all"><summary><span>Show all {items.length}</span><span>Show fewer</span></summary>{list(items.slice(FIRST))}</details>}
    </>
  );
}

function RowText({ topic }: { topic: TopicResult }) {
  return <span className="pd-row-text"><span className="pd-row-title">{topic.title}</span><span className="pd-row-meta">{topicMeta(topic)}</span></span>;
}

function AnswerRow({ topic, name, lead }: { topic: StruggleView; name: string; lead: "dot-attention" | "dot-learning" }) {
  return (
    <details className="paf-answer">
      <summary className="pd-row" data-lead={lead}><span className="pd-row-lead" aria-hidden="true" /><RowText topic={topic} /><ParentIcon name="chevron" size={16} className="pd-row-chev" /></summary>
      <dl>
        <div><dt>Question</dt><dd>{topic.question}</dd></div>
        <div><dt>{name}&apos;s answer</dt><dd>{topic.answer}</dd></div>
        <div><dt>Right answer</dt><dd>{topic.rightAnswer}</dd></div>
        {topic.cause && <div><dt>Likely cause</dt><dd>{topic.cause}</dd></div>}
        {topic.cover && <div><dt>Practice</dt><dd>{topic.cover}</dd></div>}
        {topic.bc !== topic.title && <div><dt>BC curriculum</dt><dd>{topic.bc}</dd></div>}
      </dl>
    </details>
  );
}

function Areas({ view }: { view: ReportView }) {
  const facts = factsView(view);
  const measures = [facts?.accuracy, facts?.speed].filter((m) => m != null);
  return (
    <Card id="paf-areas" title="By area">
      <ul className="paf-areas">
        {view.model.strands.map((s) => (
          <li key={s.strand}>
            <span className="paf-area-name">{s.name}{certaintyText(view, s.certainty) === "Early sign" && <small>Early sign</small>}</span>
            <span className="paf-bar" data-tone={TONE[s.status]} aria-hidden="true"><i style={{ "--at": `${sharePercent(s)}%` } as CSSProperties} /></span>
            <span className="paf-area-count">{s.correct} of {s.total}<span className="pd-vh"> right</span></span>
            <StatusTag tone={TONE[s.status]}>{STATUS_LABEL[s.status]}</StatusTag>
          </li>
        ))}
      </ul>
      {facts && (
        <div className="paf-facts">
          <p className="paf-area-name">Number facts<small>{facts.round}</small></p>
          {measures.map((m) => <p key={m.value}>{m.value} <StatusTag tone={m.label === "Needs practice" ? "learning" : "good"}>{m.label}</StatusTag></p>)}
          {facts.note && <p>{facts.note}</p>}
        </div>
      )}
      <details className="paf-all">
        <summary><span>How we measure</span><span>Hide how we measure</span></summary>
        <div className="paf-how">
          <p>{thresholdsLine(view)}</p>
          {leftOutLine(view) && <p>{leftOutLine(view)}</p>}
          {view.model.strands.map((s) => <p key={s.strand}><b>{s.name}.</b> {AREA_NOTE[s.strand]}</p>)}
          {facts && <p><b>Number facts.</b> {facts.scope} {facts.thresholds}</p>}
        </div>
      </details>
    </Card>
  );
}

export function AssessmentFullReport({ view, notice, firstPages = null, progress = null, startLabel, hidden }: {
  view: ReportView;
  notice: ReactNode;
  firstPages?: FirstPagesView | null;
  progress?: ProgressPreview | null;
  startLabel: string | null;
  hidden?: ReactNode;
}) {
  const name = view.childName;
  const { grade, certainty } = view.model.level;
  const back = reportPath(view.id);
  const [gaps, strengths, next] = [gapsView(view), strengthsView(view), nextView(view)];
  const early = [...gaps ?? [], ...strengths ?? [], ...next ?? []].some((t) => t.certainty !== "clear");
  const sure = !view.model.reliability && certaintyText(view, certainty);
  const summary = summaryText(view);
  const start = startLabel && <Link className="btn sm" href={`${back}#${NEXT_STEP_ANCHOR}`}>{startLabel} <span className="arr" aria-hidden="true">→</span></Link>;
  return (
    <ParentPage title="Full report" parent={{ label: "Assessment", href: back }} className="paf" actions={<><TeacherSummary view={view} button="btn ghost sm" />{start}</>}>
      {hidden}
      <div className="paf-col">
        {notice}
        <header className="paf-head">
          <p className="paf-title">{levelSentence(view)}</p>
          {legacyVerdict(view) && <p className="paf-verdict">{legacyVerdict(view)}</p>}
          <p className="paf-sub"><FactLine items={[`School grade: ${levelName(grade)}`, reportDate(view), questionsAndMinutes(view), sure && <>How sure: {sure}</>]} /></p>
          <details className="paf-all">
            <summary><span>What working level means</span><span>Hide what working level means</span></summary>
            <div className="paf-how">
              <p>{workingLevelNote(view)}</p>
              {levelNotes(view).map((note) => <p key={note}>{note}</p>)}
            </div>
          </details>
        </header>
        {summary && <ParentCard title="In short" labelledBy="paf-short"><p className="paf-text">{summary}</p></ParentCard>}
        {gaps && <Card id="paf-gaps" title="Gaps to fix" aside={count(gaps.length)}><Rows items={gaps} render={(t) => <AnswerRow topic={t} name={name} lead="dot-attention" />} /></Card>}
        {strengths && <Card id="paf-well" title="Going well" aside={count(strengths.length)}>
          <Rows items={strengths} render={(t) => <div className="pd-row" data-lead="done"><span className="pd-row-lead" aria-hidden="true"><ParentIcon name="check" size={14} /></span><RowText topic={t} /></div>} />
        </Card>}
        {next && <Card id="paf-next" title="Next to learn" aside={count(next.length)}><Rows items={next} render={(t) => <AnswerRow topic={t} name={name} lead="dot-learning" />} /></Card>}
        {early && <p className="paf-early">Early sign: one more answer could change this result.{view.model.callToAction === "card" && " Workbook 1 checks these skills."}</p>}
        <Areas view={view} />
        <div className="pd-legacy support-page prp-report">
          <article className="rpt" aria-label={`More from ${name}'s report`}>
            <ReportContext view={view} newTest={null} warned />
            {bookOneView(view) ? <ReportBookOne view={view} /> : <ReportHelp view={view} />}
            {firstPages && <ReportFirstPages name={name} view={firstPages} offer={false} planOffer={view.planOffer} />}
            <ReportProgress preview={progress} />
            <ReportWork view={view} />
          </article>
        </div>
        <div className="paf-foot">{startLabel && <Link className="btn" href={`${back}#${NEXT_STEP_ANCHOR}`}>{startLabel} <span className="arr" aria-hidden="true">→</span></Link>}<span className="paf-print"><TeacherSummary view={view} button="btn ghost" /></span></div>
      </div>
    </ParentPage>
  );
}

import type { CSSProperties, ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import "./report-v2-road.css";

function RoadFlag({ end, label }: { end: "start" | "goal"; label: ReactNode }) {
  return <span className="report-v2-road-flag" data-end={end}>
    {end === "start"
      ? <svg viewBox="0 0 20 34" aria-hidden="true">
        <path fill="var(--report-ink)" d="M1 1h2v33H1zM3 2h14l-3.5 5L17 12H3z" />
      </svg>
      : <svg viewBox="0 0 22 34" aria-hidden="true">
        <path fill="var(--report-ink)" d="M19 1h2v33h-2z" />
        <path fill="white" stroke="var(--report-ink)" d="M3 2h16v11H3z" />
        <path fill="currentColor" d="M3 2h4v3.7H3zM11 2h4v3.7h-4zM7 5.7h4v3.6H7zM15 5.7h4v3.6h-4zM3 9.3h4V13H3zM11 9.3h4V13h-4z" />
      </svg>}
    {label}
  </span>;
}

/** Every level has 20 topics. With no later grade to draw, this much width stays empty so the road keeps its scale. */
const GRADE_TOPICS = 20;

export function ReportRoad({ reach, goal }: { reach: NonNullable<ReportCardView["reach"]>; goal: string | null }) {
  const { steps, continuation, schoolGrade } = reach;
  const grades = steps.reduce<{ grade: string | null; span: number }[]>((bands, { grade }) => {
    const last = bands.at(-1);
    if (last?.grade === grade) last.span += 1;
    else bands.push({ grade, span: 1 });
    return bands;
  }, []);
  // Desktop draws one topic at the same length everywhere. A grade never gets narrower than its label.
  const labelWidth = (grade: string | null) => grade === schoolGrade.grade ? 6 : 4.5;
  const toGoal = steps.reduce((sum, { size }) => sum + size, 0);
  const later = continuation.length > 0 ? continuation.map(({ size }) => size) : [GRADE_TOPICS];
  const total = later.reduce((sum, size) => sum + size, toGoal);
  const style = {
    "--road-columns": [
      `minmax(${grades.reduce((sum, { grade }) => sum + labelWidth(grade), 0)}rem, ${toGoal}fr)`,
      ...later.map((size) => `minmax(6rem, ${size}fr)`),
    ].join(" "),
    "--road-widths": grades.flatMap(({ grade, span }, index) => {
      const first = grades.slice(0, index).reduce((sum, band) => sum + band.span, 0);
      return steps.slice(first, first + span).map(({ size }) => `minmax(${labelWidth(grade) / span}rem, ${size}fr)`);
    }).join(" "),
    "--road-heights": steps.map(({ size }) => `minmax(${20 * size}px,${size}fr)`).join(" "),
  } as CSSProperties;
  const goalLabel = goal ? `${reach.goalMarker}: ${goal}` : reach.goalMarker;
  return <div className="report-v2-road" data-scaled
    data-short={toGoal / total < 0.3 || undefined} style={style}>
    <div className="report-v2-road-grades">
      {grades.map(({ grade, span }, index) => <p key={index} className="report-v2-road-grade" style={{ gridColumn: `span ${span}` }}>
        {grade && <strong>{grade}</strong>}
        {grade === schoolGrade.grade && <span>{schoolGrade.label}</span>}
      </p>)}
    </div>
    <div className="report-v2-road-course">
      <RoadFlag end="start" label={reach.startMarker} />
      <div className="report-v2-road-rail" aria-hidden="true">
        {steps.map((_, index) => <span key={index}><span className="report-v2-road-point">{index + 1}</span></span>)}
      </div>
      <ol className="report-v2-track" role="list">
        {steps.map(({ name, label, grade, topicCount }, index) => <li key={index}>
          <span className="report-v2-road-point" aria-hidden="true">{index + 1}</span>
          <div className="report-v2-road-step">
            <span className="report-v2-road-step-number" aria-hidden="true">{index + 1}</span>
            {index > 0 && grade && grade !== steps[index - 1].grade && <p className="report-v2-road-grade report-v2-road-new-grade">
              <strong>{grade}</strong>
              {grade === schoolGrade.grade && <span>{schoolGrade.label}</span>}
            </p>}
            <strong>{name}</strong>
            <span className="report-v2-road-step-meta">{label}</span>
            <span className="report-v2-road-step-count">{topicCount}</span>
          </div>
        </li>)}
      </ol>
      <RoadFlag end="goal" label={goalLabel} />
    </div>
    {continuation.map(({ grade, levelName, relation, annotation, fromTest }, index) => <div key={grade}
      className="report-v2-road-continuation" data-relation={relation} data-level={levelName} data-from-test={fromTest || undefined} style={{ gridColumn: index + 2 }}>
      <p className="report-v2-road-grade"><strong>{grade}</strong>{annotation && <span>{annotation}</span>}</p>
      <div className="report-v2-road-dashes" aria-hidden="true" />
    </div>)}
    {continuation.length > 0 && <p className="report-v2-road-after" data-from-test={continuation.every(({ fromTest }) => fromTest) || undefined}>{reach.afterGoal}</p>}
  </div>;
}

type Reach = NonNullable<ReportCardView["reach"]>;

export function ReportCatchUpRoad({ road, reach }: { road: NonNullable<Reach["catchUp"]>; reach: Reach }) {
  const gradeCount = road.grades.length;
  const minWidth = `min(7rem, calc((100% - ${6 * (gradeCount - 1)}px) / ${gradeCount}))`;
  const widths = road.grades.map(({ topics }) => `minmax(${minWidth}, ${topics.length}fr)`).join(" ");
  const { workbook } = road;
  return <div className="report-v2-catch-up">
    <div className="report-v2-road report-v2-catch-up-road">
      <div className="report-v2-catch-up-course">
        <RoadFlag end="start" label={reach.startMarker} />
        <ol className="report-v2-catch-up-track" role="list" style={{ gridTemplateColumns: widths }}>
          {road.grades.map(({ levelName, label, firstTopic, totalTopics, topics, summary, firstBook, lastBook }, index) => <li
            key={levelName} style={{ "--catch-up-height": `${Math.max(120, topics.length * 9)}px` } as CSSProperties}>
            <div className="report-v2-catch-up-rail" aria-hidden="true"><span className="report-v2-road-point">{index + 1}</span></div>
            <div className="report-v2-catch-up-text">
              <p className="report-v2-road-grade">
                <strong>{label}</strong>
                {firstTopic > 1 && <span>from topic {firstTopic} of {totalTopics}</span>}
              </p>
              <p>{summary}</p>
              <p className="report-v2-catch-up-count">
                {topics.length} {topics.length === 1 ? "topic" : "topics"} · {firstBook === lastBook
                  ? `Workbook ${firstBook}` : `Workbooks ${firstBook} to ${lastBook}`}
              </p>
            </div>
          </li>)}
        </ol>
        <RoadFlag end="goal" label={<span>{reach.goalMarker}: {road.goal}<small>{reach.schoolGrade.label}</small></span>} />
      </div>
      <div className="report-v2-catch-up-continuation">
        <div className="report-v2-road-dashes" aria-hidden="true" />
        <p className="report-v2-road-grade"><strong>{road.goal}</strong><span>and up</span></p>
      </div>
    </div>
    <p className="report-v2-catch-up-after">{reach.afterGoal}</p>
    {reach.start && <p className="report-v2-catch-up-start">{reach.start}</p>}
    <p className="report-v2-catch-up-estimate">{road.estimate}</p>
    <details className="report-v2-catch-up-book" data-report-print-expand open>
      <summary>What Workbook 1 covers</summary>
      <p>Two weeks, Monday to Friday: {workbook.pagesPerDay} pages a day, about {workbook.minutesPerDay} minutes.</p>
      <ol>{workbook.topics.map(({ code, title, begins }) => <li key={code}>
        {title}{begins && <> <span>(begins)</span></>}
      </li>)}</ol>
      <p className="report-v2-catch-up-book-note">Each workbook after that is made from how {reach.child} did in the last one.</p>
    </details>
  </div>;
}

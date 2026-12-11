import type { CSSProperties } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import "./report-v2-road.css";

function RoadFlag({ end, label }: { end: "start" | "goal"; label: string | null }) {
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

export function ReportRoad({ reach, goal }: { reach: NonNullable<ReportCardView["reach"]>; goal: string | null }) {
  const { steps, continuation, schoolGrade } = reach;
  const grades = steps.reduce<{ grade: string | null; size: number }[]>((bands, { grade, size }) => {
    const last = bands.at(-1);
    if (last?.grade === grade) last.size += size;
    else bands.push({ grade, size });
    return bands;
  }, []);
  const widths = (bands: readonly { size: number }[]) => bands.map(({ size }) => `minmax(0,${size}fr)`).join(" ");
  const style = {
    "--road-widths": widths(steps),
    "--road-heights": steps.map(({ size }) => `minmax(${20 * size}px,${size}fr)`).join(" "),
    "--road-grades": widths(grades),
  } as CSSProperties;
  const goalLabel = goal ? `${reach.goalMarker}: ${goal}` : reach.goalMarker;
  return <div className="report-v2-road" data-continuations={continuation.length} style={style}>
    <div className="report-v2-road-grades">
      {grades.map(({ grade }, index) => <p key={index} className="report-v2-road-grade">
        {grade && <strong>{grade}</strong>}
        {grade === schoolGrade.grade && <span>{schoolGrade.label}</span>}
      </p>)}
    </div>
    <div className="report-v2-road-course">
      <RoadFlag end="start" label={reach.startMarker} />
      <ol className="report-v2-track" role="list">
        {steps.map(({ name, label, grade, topicCount }, index) => <li key={index}>
          <span className="report-v2-road-point" aria-hidden="true">{index + 1}</span>
          <div className="report-v2-road-step">
            <span className="report-v2-road-step-number" aria-hidden="true">{index + 1}</span>
            {index > 0 && grade && grade !== steps[index - 1].grade && <strong className="report-v2-road-new-grade">
              {grade} {grade === schoolGrade.grade && <span>{schoolGrade.label}</span>}
            </strong>}
            <strong>{name}</strong>
            <span className="report-v2-road-step-meta">{label}</span>
            <span className="report-v2-road-step-count">{topicCount}</span>
          </div>
        </li>)}
      </ol>
      <RoadFlag end="goal" label={goalLabel} />
    </div>
    {continuation.map(({ grade, relation, annotation }, index) => <div key={grade}
      className="report-v2-road-continuation" data-relation={relation} style={{ gridColumn: index + 2 }}>
      <p className="report-v2-road-grade"><strong>{grade}</strong>{annotation && <span>{annotation}</span>}</p>
      <div className="report-v2-road-dashes" aria-hidden="true" />
    </div>)}
    {continuation.length > 0 && <p className="report-v2-road-after">{reach.afterGoal}</p>}
  </div>;
}

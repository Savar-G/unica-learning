import Link from "next/link";
import type { ReactNode } from "react";
import { ParentCard, ParentPage, QuietPanel } from "@/components/parent-ui";
import { ParentIcon } from "@/components/parent-icons";
import type { AssessmentSummary, SummaryGroup, SummaryScale } from "@/lib/assessment-summary";
import "./assessment-summary.css";

function Scale({ scale }: { scale: SummaryScale }) {
  const first = scale.levels[0].label === "K" ? "kindergarten" : scale.levels[0].label;
  return (
    <div className="pas-scale">
      <ol role="img" aria-label={`Scale from ${first} to ${scale.levels[scale.levels.length - 1].label}. ${scale.workingText}. ${scale.schoolText}.`}>
        {scale.levels.map(({ value, label }) => (
          <li key={value} className={value === scale.working ? "is-working" : value === scale.school ? "is-school" : undefined}>{label}</li>
        ))}
      </ol>
      <p className="pas-key"><span className="is-working">{scale.workingText}</span><span className="is-school">{scale.schoolText}</span></p>
    </div>
  );
}

function Skills({ group, tone }: { group: SummaryGroup; tone: "well" | "gaps" }) {
  const id = `pas-${tone}-h`;
  return (
    <section className="pd-box pas-skills" aria-labelledby={id}>
      <header className="pd-box-head"><h2 id={id}>{group.title}</h2>{group.count && <span className="pas-count">{group.count}</span>}</header>
      <ul className="pd-box-body">
        {group.rows.map((row) => (
          <li key={row.id} className="pd-row" data-lead={tone === "well" ? "done" : "dot-attention"}>
            <span className="pd-row-lead" aria-hidden="true">{tone === "well" && <ParentIcon name="check" size={14} />}</span>
            <span className="pd-row-text"><span className="pas-row-title">{row.title}</span>{row.meta && <span className="pd-row-meta">{row.meta}</span>}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AssessmentSummaryPage({ summary, fullHref, notice, start, extra, hidden }: {
  summary: AssessmentSummary;
  fullHref: string;
  notice?: ReactNode;
  start: ReactNode;
  extra?: ReactNode;
  hidden?: ReactNode;
}) {
  const { well, gaps } = summary;
  return (
    <ParentPage title="Assessment" className="pas">
      {hidden}
      {notice}
      <ParentCard title={`${summary.childName}'s result`} labelledBy="pas-result-h" className="pas-result">
        <p className="pas-headline">{summary.headline}</p>
        {summary.comparison && <p className="pas-comparison">{summary.comparison}</p>}
        {summary.scale && <Scale scale={summary.scale} />}
        {summary.sure && <p className="pas-sure">{summary.sure}</p>}
        {summary.notes.map((note) => <p key={note} className="pas-sure">{note}</p>)}
      </ParentCard>
      {start}
      {(well || gaps) && <div className="pas-pair">{well && <Skills group={well} tone="well" />}{gaps && <Skills group={gaps} tone="gaps" />}</div>}
      <div className="pas-foot">
        <p>{summary.done}</p>
        <Link className="btn ghost sm" href={fullHref}>See the full report <span className="arr" aria-hidden="true">→</span></Link>
      </div>
      {extra && <QuietPanel className="prp-more">{extra}</QuietPanel>}
    </ParentPage>
  );
}

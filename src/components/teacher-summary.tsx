import { gradeLabel } from "@/lib/assessment/grades";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import { gapsView, reportDate, strengthsView, type ReportView, type TopicResult } from "@/lib/report-view";
import { BRAND } from "@/lib/site";
import { MeetingPrint } from "./meeting-print";
import "./teacher-summary.css";

const topicLine = (topic: TopicResult) =>
  [topic.title, topic.count, topic.certainty === "clear" ? null : "early sign"].filter(Boolean).join(" · ");

export function TeacherSummary({ view, sample = false, rushed = false }: {
  view: ReportView | V2ReportView;
  sample?: boolean;
  rushed?: boolean;
}) {
  const legacy = "model" in view;
  if (legacy && view.model.level.working === null) return null;
  const grade = legacy ? view.model.level.grade : view.grade;
  const date = legacy ? reportDate(view) : view.dateLabel;
  const strengths = legacy ? (strengthsView(view) ?? []).slice(0, 2).map(topicLine)
    : view.levelFacts.filter(f => f.state === "mastered" || f.state === "checked").slice(-2)
      .map(f => [f.label, f.text, f.bar?.caption].filter(Boolean).join(" · "));
  const example = legacy ? gapsView(view)?.[0] : undefined;
  const focus = legacy ? example?.title : view.startTopicLabel ?? view.gaps[0]?.title;
  const check = legacy ? null : view.levelFacts.find(f => f.state === "not-passed" && f.bar);
  const caution = rushed || (legacy && view.model.reliability)
    ? "Some answers came very quickly. Check these results against classwork before choosing practice."
    : !legacy && view.status === "early-sign" ? "The assessment stopped before all topics were checked. Treat this as an early sign." : null;

  return (
    <MeetingPrint>
      <section className="meeting-sheet" aria-label="Math teacher meeting">
        <p className="meeting-brand">{BRAND} · {sample ? "Fictional sample" : "Math assessment"}</p>
        <h2>Teacher meeting notes</h2>
        <p>{view.childName && <>{view.childName} · </>}{gradeLabel(grade)} · {date}</p>
        {caution && <p className="meeting-caution">{caution}</p>}
        <h3>What went well</h3>
        {strengths.length ? strengths.map((text, i) => <p key={i}>{text}</p>)
          : <p>Ask which skills the student uses independently in class. This report lists no separate strengths.</p>}
        <h3>What to review</h3>
        {example ? <>
          <p>{topicLine(example)}</p>
          {example.question.length + example.answer.length + example.rightAnswer.length <= 240 &&
            <p>“{example.question}” The student answered {example.answer}. The correct answer is {example.rightAnswer}.</p>}
        </> : <>
          {focus && <p>{focus}</p>}
          {check && <p>{check.label} · {check.bar?.caption}</p>}
          {!focus && !check && <p>Compare a recent class problem with the skills checked. No specific practice topic is listed here.</p>}
        </>}
        <h3>Practice to try</h3>
        <p>{focus ? "Try a fresh problem on this topic together. Have the student explain the first step, then change the numbers and try again independently."
          : "Choose a recent class problem together and ask the student to explain each step without hints."}</p>
        <h3>Questions for the teacher</h3>
        <p>Where do you see the same pattern in class? Which problem should we try at home this week? How will we know when to move on?</p>
        <h3>Teacher observations and next steps</h3>
        <div className="meeting-lines" aria-hidden="true"><div /><div /><div /></div>
      </section>
    </MeetingPrint>
  );
}

import type { ReactNode } from "react";
import type { ReportCardView } from "@/lib/assessment-v2-report/card-view";
import "./report-v2-road.css";

type Reach = NonNullable<ReportCardView["reach"]>;

const CARDS_IN_A_ROW = 4;

function cardsPerRow(count: number) {
  if (count <= CARDS_IN_A_ROW) return count;
  return count % CARDS_IN_A_ROW === 0 || count % CARDS_IN_A_ROW === CARDS_IN_A_ROW - 1 ? CARDS_IN_A_ROW : CARDS_IN_A_ROW - 1;
}

function RoadCards({ cards, goal }: { cards: ReactNode[]; goal: Reach["goalCard"] }) {
  const perRow = cardsPerRow(cards.length + (goal ? 1 : 0));
  return <ol className="report-v2-road" data-per-row={perRow} role="list">
    {cards.map((card, index) => <li key={index} className="report-v2-road-step" data-row-start={index % perRow === 0}>{card}</li>)}
    {goal && <li className="report-v2-road-goal" data-row-start={cards.length % perRow === 0}>
      <h4>{goal.grade}</h4>
      <ul>{goal.lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </li>}
  </ol>;
}

export function ReportRoad({ reach }: { reach: Reach }) {
  return <>
    <RoadCards goal={reach.goalCard} cards={reach.steps.map(({ heading, label, shown, more }) => <>
      <h4>{heading}</h4>
      {label && <p>{label}</p>}
      <ul>{shown.map(({ code, title }) => <li key={code}>{title}</li>)}{more && <li className="report-v2-road-more">{more}</li>}</ul>
    </>)} />
    {!reach.goalCard && <p className="report-v2-start">{reach.afterGoal}</p>}
  </>;
}

export function ReportCatchUpRoad({ road, reach }: { road: NonNullable<Reach["catchUp"]>; reach: Reach }) {
  const { workbook } = road;
  return <div className="report-v2-catch-up">
    <RoadCards goal={reach.goalCard} cards={road.grades.map(({ label, firstTopic, totalTopics, topics, summary, firstBook, lastBook }) => <>
      <h4>{label}</h4>
      {firstTopic > 1 && <p>from topic {firstTopic} of {totalTopics}</p>}
      <ul>
        <li>{summary}</li>
        <li>{topics.length} {topics.length === 1 ? "topic" : "topics"}, {firstBook === lastBook
          ? `Workbook ${firstBook}` : `Workbooks ${firstBook} to ${lastBook}`}</li>
      </ul>
    </>)} />
    {reach.start && <p className="report-v2-start">{reach.start}</p>}
    <p className="report-v2-start">{road.estimate}</p>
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

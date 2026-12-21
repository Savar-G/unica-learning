"use client";

import { useState, type ReactNode } from "react";
import { ListRow, ListRows, ParentCard, ParentPage, StatTile, StatTiles, StatusTag, type StatTileProps } from "@/components/parent-ui";
import type { ProgressNumbers, SkillItemView } from "@/lib/parent-view";
import type { ChartPoint, Period } from "@/lib/progress-series";
import type { TopicBarView, TopicWord } from "@/lib/skill-map-view";

const PERIODS: { key: Period; label: string }[] = [{ key: "week", label: "Week" }, { key: "month", label: "Month" }, { key: "all", label: "All time" }];
const SHOWN_MASTERED = 3;

function Chart({ points, width, height, className }: { points: ChartPoint[]; width: number; height: number; className: string }) {
  const L = 28, R = 24, T = 22, B = 30;
  const max = Math.max(4, ...points.map((p) => p.value));
  const x = (i: number) => L + (i * (width - L - R)) / Math.max(1, points.length - 1);
  const y = (v: number) => T + (height - T - B) * (1 - v / max);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join("");
  const last = points.length - 1;
  const step = Math.ceil(points.length / (width > 500 ? 12 : 6));
  const labelled = (i: number) => i === last || (i % step === 0 && last - i >= step / 2) || i === 0;
  return (
    <svg className={className} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {[0, max].map((t) => (
        <g key={t}>
          <line x1={L} x2={width - R} y1={y(t)} y2={y(t)} stroke="var(--line-soft)" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end">{t}</text>
        </g>
      ))}
      {points.length > 1 && <path d={`${path}L${x(last)},${y(0)}L${x(0)},${y(0)}Z`} fill="var(--leaf-soft)" />}
      <path d={path} fill="none" stroke="var(--leaf)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r={i === last ? 4 : 3} fill={i === last ? "var(--leaf)" : "#fff"} stroke="var(--leaf)" strokeWidth="1.5" />)}
      {last >= 0 && <text className="pp-chart-n" x={x(last)} y={y(points[last].value) - 10} textAnchor="middle">{points[last].value}</text>}
      {points.map((p, i) => labelled(i) && <text key={`l${i}`} x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}>{p.label}</text>)}
    </svg>
  );
}

const WORD_TONE: Record<TopicWord, "strong" | "getting" | "help"> = { Strong: "strong", "Getting there": "getting", "Needs help": "help" };

function Topic({ topic }: { topic: TopicBarView }) {
  return (
    <li className="pp-topic" data-tone={WORD_TONE[topic.word]}>
      <span className="pp-topic-name">{topic.name}</span>
      <span className="pp-topic-word">{topic.word}</span>
      <span className="pp-track" aria-hidden="true"><i style={{ width: `${Math.max(8, Math.round(topic.share * 100))}%` }} /></span>
    </li>
  );
}

function Segment({ period, setPeriod, className }: { period: Period; setPeriod: (p: Period) => void; className: string }) {
  return (
    <div className={`pp-seg ${className}`} role="group" aria-label="Time period">
      {PERIODS.map(({ key, label }) => <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}>{label}</button>)}
    </div>
  );
}

const skills = (n: number) => (n === 1 ? "skill" : "skills");
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function SkillsCard({ name, skills: list }: { name: string; skills: ProgressNumbers["skills"] }) {
  const mastered = list.mastered.filter((s) => s.masteredOn).slice(0, SHOWN_MASTERED);
  const rest = list.mastered.filter((s) => !mastered.includes(s));
  if (!list.needsHelp.length && !list.learning.length && !list.mastered.length) return null;
  const row = (item: SkillItemView, lead: "dot-attention" | "dot-learning" | "done", tag: ReactNode) =>
    <ListRow key={`${lead}-${item.code}`} lead={lead} leadLabel={lead === "done" ? "Mastered" : undefined} title={item.name} meta={item.sentence} status={tag} />;
  const masteredRow = (s: SkillItemView) => row(s, "done", <StatusTag tone="good">Mastered</StatusTag>);
  const top = list.needsHelp.length + list.learning.length + mastered.length > 0;
  return (
    <ParentCard title={`Skills ${name} is working on`} labelledBy="pp-skills-h">
      {top && (
        <ListRows>
          {list.needsHelp.map((s) => row(s, "dot-attention", <StatusTag tone="attention">Needs help</StatusTag>))}
          {list.learning.map((s) => row(s, "dot-learning", <StatusTag tone="learning">Learning</StatusTag>))}
          {mastered.map(masteredRow)}
        </ListRows>
      )}
      {rest.length > 0 && (
        <details className="pp-more">
          <summary><span>Show all {list.mastered.length} mastered {skills(list.mastered.length)}</span><span className="pp-more-chev" aria-hidden="true">›</span></summary>
          <ListRows>{rest.map(masteredRow)}</ListRows>
        </details>
      )}
    </ParentCard>
  );
}

export function ProgressPanels({ name, progress }: { name: string; progress: ProgressNumbers }) {
  const [period, setPeriod] = useState<Period>("week");
  const { summary, weekDaysDone, bookDaysDone, workbookNumber, startedOn, topics } = progress;
  const p = summary[period];
  const span = period === "week" ? "this week" : period === "month" ? "this month" : `since ${startedOn ?? `${name} started`}`;
  const tiles: (StatTileProps & { key: string })[] = [
    { key: "mastered", label: "Skills mastered", value: String(summary.mastered), unit: skills(summary.mastered), note: p.gain > 0 ? `+${p.gain} ${span}` : `None new ${span}`, tone: p.gain > 0 ? "good" : "plain" },
    { key: "up", label: "Moved up", value: String(p.movedUp), unit: skills(p.movedUp), note: "Went up a level", tone: p.movedUp > 0 ? "learning" : "plain" },
    { key: "help", label: "Needs help", value: String(summary.needsHelp), unit: skills(summary.needsHelp), note: "To work on", tone: summary.needsHelp > 0 ? "attention" : "plain" },
    period === "week"
      ? { key: "days", label: "Days done", value: String(weekDaysDone ?? 0), unit: "of 5", note: "This week" }
      : { key: "days", label: "Days done", value: String(bookDaysDone ?? 0), note: workbookNumber === null ? "In the workbook" : `In Workbook ${workbookNumber}` },
  ];
  const unit = period === "week" ? "per week" : "per month";
  const alt = `Skills mastered over time, ${unit}: ${p.points.map((pt) => `${pt.label} ${pt.value}`).join(", ")}`;
  return (
    <ParentPage title="Progress" className="pp" actions={<Segment period={period} setPeriod={setPeriod} className="pp-seg-top" />}>
      <Segment period={period} setPeriod={setPeriod} className="pp-seg-phone" />
      <StatTiles>{tiles.map(({ key, ...t }) => <StatTile key={key} {...t} />)}</StatTiles>
      <div className={topics.length > 0 ? "pp-grid" : "pp-grid pp-grid-one"}>
        <ParentCard className="pp-chart-card">
          <div className="pp-card-head"><h2>Skills mastered over time</h2><span>{upper(unit)}</span></div>
          <div className="pp-chart" role="img" aria-label={alt}>
            <Chart points={p.points} width={320} height={160} className="pp-chart-s" />
            <Chart points={p.points} width={640} height={200} className="pp-chart-w" />
          </div>
        </ParentCard>
        {topics.length > 0 && (
          <ParentCard title="Math topics" labelledBy="pp-topics-h">
            <ul className="pp-topics" aria-label={`${name}'s level in each`}>{topics.map((t) => <Topic key={t.name} topic={t} />)}</ul>
          </ParentCard>
        )}
      </div>
      <SkillsCard name={name} skills={progress.skills} />
    </ParentPage>
  );
}

"use client";
// One topic on the Curriculum page (UNI-284): its card, and the detail that opens under it: how we teach it (the method
// record's sentences, math in code and page tokens marked), the 20-side ladder, and closed sections for the missing
// worked methods and the shapes that do not print yet.
import { useState } from "react";
import {
  CURRICULUM_FOUNDERS, sentenceParts, type CurriculumAction, type CurriculumFounder, type LadderKind, type LadderRole, type MethodSentence, type TopicView,
} from "@/lib/admin-curriculum";
import { FounderMark, SheetToggle } from "@/components/admin-curriculum-controls";

type Save = (key: string, body: CurriculumAction) => void;

export interface TopicControls {
  level: string;
  you: CurriculumFounder | null;
  waiting: boolean;
  save: Save;
}

const pages = (t: TopicView) => `Pages ${t.unicaPages[0]} to ${t.unicaPages[1]}`;

/** The card's chip: a missing opener first, then the gaps. */
export function topicChip(t: TopicView): { tone: "bad" | "warn" | "ok"; text: string } {
  if (t.opener?.status === "needed") return { tone: "bad", text: `Needs ${t.opener.sheet}` };
  return t.gaps ? { tone: "warn", text: t.gapText } : { tone: "ok", text: t.gapText };
}

function Marks({ topic, c }: { topic: TopicView; c: TopicControls }) {
  return <div className="adm-cu-marks">
    {CURRICULUM_FOUNDERS.map((f) => <FounderMark key={f} founder={f} you={c.you} signed={topic.signed[f]} what={`topic ${topic.code}`} disabled={c.waiting}
      onToggle={(approved) => c.save(`topic:${topic.number}`, { action: "toggle-topic", level: c.level, topic: topic.number, approved, founder: f, expectedUpdatedAt: topic.stamps[f] })} />)}
  </div>;
}

export function TopicCard({ topic, open, onInspect, c }: { topic: TopicView; open: boolean; onInspect: () => void; c: TopicControls }) {
  const chip = topicChip(topic);
  return <article className={`adm-cu-topic${topic.opener?.status === "needed" ? " is-you" : ""}${open ? " is-open" : ""}`} aria-label={`Topic ${topic.code}: ${topic.title}`}>
    <div className="adm-cu-topic-top">
      <div>
        <span className="adm-cu-meta">{topic.code} · {pages(topic)}</span>
        <b>{topic.title}</b>
      </div>
      <span className={`adm-chip is-${chip.tone}`}>{chip.text}</span>
    </div>
    <div className="adm-cu-foot">
      <Marks topic={topic} c={c} />
      <button type="button" className="btn ghost adm-btn" aria-expanded={open} aria-controls={`cu-topic-${topic.number}`} onClick={onInspect}>{open ? "Close" : "Inspect"}</button>
    </div>
  </article>;
}

function Sentence({ s }: { s: MethodSentence }) {
  return <li>
    <div className="adm-cu-sentence-top">
      <span className="adm-cu-chips">
        <span className={`adm-chip ${s.kind === "procedure" ? "is-info" : "is-muted"}`}>{s.kind}</span>
        {s.guess && <span className="adm-chip is-warn" title="Not checked against a photographed page">Unverified guess · needs photo</span>}
      </span>
      <span className="adm-cu-meta">{s.cites.length ? `${s.cites.length === 1 ? "Page" : "Pages"} ${s.cites.join(", ")}` : "No page cited"}</span>
    </div>
    <p>{sentenceParts(s.text).map((p, i) => p.kind === "math" ? <code key={i} className="adm-cu-math">{p.text}</code>
      : p.kind === "page" ? <span key={i} className="adm-cu-page">{p.text}</span> : p.text)}</p>
  </li>;
}

const ROLE_TONE: Record<LadderRole, string> = { example: "is-info", word: "is-warn", practice: "is-muted" };
const BASIS: Record<LadderKind, string> = { observed: "From a photo", interpolated: "Between photos", own: "Unica's own" };
/** Sides shown before "Show all 20 sides". */
export const LADDER_FIRST = 8;

function Ladder({ topic }: { topic: TopicView }) {
  const [all, setAll] = useState(false);
  const rows = all ? topic.ladder : topic.ladder.slice(0, LADDER_FIRST);
  const id = `cu-ladder-${topic.number}`;
  return <section aria-labelledby={`${id}-h`}>
    <h4 id={`${id}-h`}>Sheet-by-sheet ladder ({topic.ladder.length} sides · 1a to 10b)</h4>
    <div className="adm-scroll">
      <table className="adm-table" id={id}>
        <thead><tr><th>Page</th><th>Side</th><th>Role</th><th>What this side teaches</th><th>Basis</th></tr></thead>
        <tbody>{rows.map((l) => <tr key={`${l.sheet}${l.side}`}>
          <td className="adm-mono adm-num">{l.unicaPage}</td>
          <td className="adm-mono">{l.sheet}{l.side}</td>
          <td><span className={`adm-chip ${ROLE_TONE[l.role] ?? "is-muted"}`}>{l.role}</span></td>
          <td className="adm-wide">{l.step}</td>
          <td className="adm-nowrap adm-cu-basis">{BASIS[l.kind] ?? l.kind}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {topic.ladder.length > LADDER_FIRST && <button type="button" className="btn ghost adm-btn adm-cu-more" aria-expanded={all} aria-controls={id} onClick={() => setAll((a) => !a)}>
      {all ? `Show the first ${LADDER_FIRST} sides` : `Show all ${topic.ladder.length} sides`}
    </button>}
  </section>;
}

export function TopicDetail({ topic, c }: { topic: TopicView; c: TopicControls }) {
  const open = topic.steps.filter((s) => !s.skipped);
  const skipped = topic.steps.length - open.length;
  const opener = topic.opener;
  return <section className="adm-cu-detail" id={`cu-topic-${topic.number}`} aria-label={`Topic ${topic.code} in detail`}>
    <div className="adm-cu-detail-top">
      <div>
        <span className="adm-cu-meta">Topic {topic.code} · {pages(topic)}</span>
        <h3>{topic.title}</h3>
      </div>
      <Marks topic={topic} c={c} />
    </div>
    {opener?.status === "needed" && <div className="adm-cu-alert">
      <span><b>Opening sheet {opener.sheet} is missing.</b> Photograph its front and back from the binder so we can check the opening example.</span>
      <SheetToggle sheet={opener.sheet} code={topic.code} sent={false} label="Mark sent" disabled={c.waiting}
        onToggle={(sent) => c.save(`sheet:${opener.sheet}`, { action: "toggle-missing-sheet", level: c.level, sheetCode: opener.sheet, sent })} />
    </div>}
    <section aria-labelledby={`cu-method-${topic.number}`}>
      <h4 id={`cu-method-${topic.number}`}>How we teach this topic{topic.method.status === "approved" ? "" : topic.method.status === "drafted" ? " (draft)" : ""}</h4>
      {topic.method.sentences.length
        ? <ul className="adm-cu-sentences">{topic.method.sentences.map((s, i) => <Sentence key={i} s={s} />)}</ul>
        : <p className="adm-empty">{topic.method.status === "missing" ? "No method record is stored for this topic yet." : "The method record has no sentences yet."}</p>}
    </section>
    <Ladder topic={topic} />
    {topic.steps.length > 0 && <details className="adm-tech">
      <summary>Missing worked methods ({open.length}{skipped ? `, ${skipped} skipped as prior-level review` : ""})</summary>
      <ul className="adm-cu-list">{topic.steps.map((s, i) => <li key={i} className={s.skipped ? "is-skipped" : undefined}>
        {s.words} <span className="adm-mono">({s.pages.join(", ")})</span>{s.skipped && <span className="adm-chip is-muted">Skipped</span>}
        {!s.skipped && <span className="adm-sub">{s.neededToFill}</span>}
      </li>)}</ul>
    </details>}
    {topic.shapeGaps.length > 0 && <details className="adm-tech">
      <summary>Build-track shape gaps ({topic.shapeGaps.length})</summary>
      <ul className="adm-cu-list">{topic.shapeGaps.map((g, i) => <li key={i}>
        <span className="adm-mono">{g.label}</span>{g.items !== null && ` · ${g.items} ${g.items === 1 ? "item" : "items"}`} <span className="adm-mono">({g.pages.join(", ")})</span>
        <span className="adm-sub">{g.reason}</span>
      </li>)}</ul>
    </details>}
  </section>;
}

"use client";
// One topic on the Curriculum page (UNI-284): its card, and the small client parts of its detail (the founders' marks,
// the opening sheet's toggle, the ladder's "Show all"). Each saves through the page's one save controller. The detail
// itself renders on the server (admin-curriculum-detail.tsx), only for the topic in ?topic=.
import Link from "next/link";
import { useState } from "react";
import {
  CURRICULUM_FOUNDERS, curriculumHref, topicChip, topicPages, type CurriculumFounder, type CurriculumStage,
  type LadderKind, type LadderRole, type LadderSide, type TopicSummary,
} from "@/lib/admin-curriculum";
import type { curriculumTopicNav } from "@/lib/admin-curriculum-navigation";
import { FounderMark, SheetToggle, useCurriculumSave } from "@/components/admin-curriculum-controls";

type TopicMarksProps = { topic: Pick<TopicSummary, "number" | "code" | "signed" | "stamps">; level: string; you: CurriculumFounder | null };

function topicApproval(topic: TopicMarksProps["topic"], level: string, founder: CurriculumFounder, approved: boolean) {
  return { action: "toggle-topic" as const, level, topic: topic.number, approved, founder, expectedUpdatedAt: topic.stamps[founder] };
}

/** Both founders' marks on a topic: the signed-in founder's is a button. */
export function TopicMarks({ topic, level, you }: TopicMarksProps) {
  const { save, waiting } = useCurriculumSave();
  return <div className="adm-cu-marks">
    {CURRICULUM_FOUNDERS.map((f) => <FounderMark key={f} founder={f} you={you} signed={topic.signed[f]} what={`topic ${topic.code}`} disabled={waiting}
      onToggle={(approved) => save(`topic:${topic.number}`, topicApproval(topic, level, f, approved))} />)}
  </div>;
}

export function TopicReviewNav({ topic, level, you, navigation }: TopicMarksProps & { navigation: ReturnType<typeof curriculumTopicNav> }) {
  const { save, busy, waiting, error, errorKey } = useCurriculumSave();
  const key = `advance:${topic.number}`;
  const destination = navigation.unapproved ?? `${curriculumHref({})}#cu-signoff`;
  return <div className="adm-cu-row">
    {error && errorKey === key && <p className="adm-cu-error" role="alert">{error}</p>}
    <nav className="adm-cu-foot" aria-label={`Review topics near ${topic.code}`}>
      <div className="adm-cu-marks">
        {navigation.previous && <Link className="btn ghost adm-btn" href={navigation.previous} prefetch={false}>Previous topic</Link>}
        {navigation.next && <Link className="btn ghost adm-btn" href={navigation.next} prefetch={false}>Next topic</Link>}
        {navigation.unapproved && <Link className="btn ghost adm-btn" href={navigation.unapproved} prefetch={false}>Next unapproved topic</Link>}
      </div>
      {you && !topic.signed[you] && <button type="button" className="btn adm-btn" disabled={waiting}
        onClick={() => save(key, topicApproval(topic, level, you, true), destination)}>
        {busy === key ? "Saving…" : navigation.unapproved ? "Approve & next" : "Approve & go to sign-off"}
      </button>}
    </nav>
  </div>;
}

/** A missing opening sheet's "Mark sent", in a topic's detail. Any admin. */
export function OpenerSent({ sheet, code, level }: { sheet: string; code: string; level: string }) {
  const { save, waiting } = useCurriculumSave();
  return <SheetToggle sheet={sheet} code={code} sent={false} label="Mark sent" disabled={waiting}
    onToggle={(sent) => save(`sheet:${sheet}`, { action: "toggle-missing-sheet", level, sheetCode: sheet, sent })} />;
}

/** "Inspect" opens the topic in the address (?topic=), keeping the stage; "Close" takes it out. */
export function TopicCard({ topic, open, stage, level, you }: { topic: TopicSummary; open: boolean; stage: CurriculumStage; level: string; you: CurriculumFounder | null }) {
  const chip = topicChip(topic);
  return <article className={`adm-cu-topic${topic.opener?.status === "needed" ? " is-you" : ""}${open ? " is-open" : ""}`} aria-label={`Topic ${topic.code}: ${topic.title}`}>
    <div className="adm-cu-topic-top">
      <div>
        <span className="adm-cu-meta">{topic.code} · {topicPages(topic)}</span>
        <b>{topic.title}</b>
      </div>
      <span className={`adm-chip is-${chip.tone}`}>{chip.text}</span>
    </div>
    <div className="adm-cu-foot">
      <TopicMarks topic={topic} level={level} you={you} />
      <Link className="btn ghost adm-btn" href={curriculumHref({ stage, topic: open ? null : topic.number })} scroll={false} prefetch={false}
        aria-expanded={open} aria-controls={open ? `cu-topic-${topic.number}` : undefined}>{open ? "Close" : "Inspect"}</Link>
    </div>
  </article>;
}

const ROLE_TONE: Record<LadderRole, string> = { example: "is-info", word: "is-warn", practice: "is-muted" };
const BASIS: Record<LadderKind, string> = { observed: "From a photo", interpolated: "Between photos", own: "Unica's own" };
/** Sides shown before "Show all 20 sides". */
export const LADDER_FIRST = 8;

/** The open topic's 20-side ladder, the first sides until "Show all". */
export function Ladder({ topic, ladder }: { topic: number; ladder: readonly LadderSide[] }) {
  const [all, setAll] = useState(false);
  const rows = all ? ladder : ladder.slice(0, LADDER_FIRST);
  const id = `cu-ladder-${topic}`;
  return <section aria-labelledby={`${id}-h`}>
    <h4 id={`${id}-h`}>Sheet-by-sheet ladder ({ladder.length} sides · 1a to 10b)</h4>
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
    {ladder.length > LADDER_FIRST && <button type="button" className="btn ghost adm-btn adm-cu-more" aria-expanded={all} aria-controls={id} onClick={() => setAll((a) => !a)}>
      {all ? `Show the first ${LADDER_FIRST} sides` : `Show all ${ladder.length} sides`}
    </button>}
  </section>;
}

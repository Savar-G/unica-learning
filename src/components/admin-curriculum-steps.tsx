"use client";

import { FounderMark, useCurriculumSave } from "@/components/admin-curriculum-controls";
import { CURRICULUM_FOUNDERS, FOUNDER_NAME, type CurriculumBoardView, type CurriculumFounder } from "@/lib/admin-curriculum";

type ReviewProps = { view: CurriculumBoardView; you: CurriculumFounder | null };

export function ReviewSteps({ view, you }: ReviewProps) {
  const photos = view.counts.openers;
  const skipDone = !view.priorReview || (you ? view.priorSkip[you] !== null : view.priorSkipped);
  const approved = you ? view.counts[you] : view.counts.ready;
  const signed = you ? view.levelSignoff[you] !== null : CURRICULUM_FOUNDERS.every((founder) => view.levelSignoff[founder]);
  const steps = [
    {
      id: "cu-photos",
      label: view.priorReview ? "Opening photos and earlier practice" : "Opening photos",
      done: photos === 0 && skipDone,
      status: photos ? `${photos} ${photos === 1 ? "sheet needs" : "sheets need"} photos` : "Review earlier practice",
    },
    {
      id: "cu-topics",
      label: "Review and approve topics",
      done: approved === view.counts.topics,
      status: `${approved} of ${view.counts.topics} approved ${you ? "by you" : "by both founders"}`,
    },
    { id: "cu-signoff", label: `Sign off Level ${view.level}`, done: signed, status: "Sign-off due" },
  ];
  return <nav className="adm-cu-review" aria-label="Curriculum review steps">
    <ol>{steps.map((step, index) => <li key={step.id}>
      <a href={`#${step.id}`}>
        <span className={`adm-cu-review-number${step.done ? " is-done" : ""}`} aria-hidden="true">{step.done ? "✓" : index + 1}</span>
        <span><b>Step {index + 1}. {step.label}</b><span>{index !== 1 && step.done ? "Complete" : step.status}</span></span>
      </a>
    </li>)}</ol>
  </nav>;
}

export function PriorPracticeCard({ view, you }: ReviewProps) {
  const { save, waiting } = useCurriculumSave();
  const prior = view.priorReview;
  if (!prior) return null;

  const kinds = [...new Set(prior.items.map(({ words }) =>
    words.match(/^(addition|subtraction|multiplication|division)\b/i)?.[1] ??
    (words.startsWith("a number chain") ? "skip counting" : "other practice")
  ))];
  const summary = kinds.some((kind) => kind !== "other practice")
    ? ` The list includes ${new Intl.ListFormat("en-CA").format(kinds)}.`
    : "";

  return <article className="adm-cu-card" aria-labelledby="cu-prior">
    <h3 id="cu-prior">Photo requests for earlier practice</h3>
    <p className="adm-sub">Topics {prior.topics} include practice from earlier levels.{summary} {prior.photosMissing
      ? "Some of these topics still need opening-sheet photos."
      : "We have the opening-sheet photos for these topics."}</p>
    <p className="adm-sub">When both founders confirm, we can close the photo requests for the items below. The workbook keeps its examples.</p>
    <details className="adm-tech">
      <summary>See all {prior.items.length} {prior.items.length === 1 ? "item" : "items"}</summary>
      <ul className="adm-cu-list">{prior.items.map((item, index) => <li key={index}>
        <b>{view.level}-{item.topic}</b>{" "}
        {item.words.startsWith("questions whose step code cannot tell") ? "Question type unknown" : item.words}
        {" "}<span className="adm-cu-meta">({item.pages.join(", ")})</span>
      </li>)}</ul>
    </details>
    {view.priorSkipped && <p className="adm-sub">Both founders confirmed. These photo requests are closed.</p>}
    <div className="adm-cu-marks">{CURRICULUM_FOUNDERS.map((founder) => <FounderMark
      key={founder} founder={founder} you={you} signed={view.priorSkip[founder]} what="closing the listed photo requests"
      label={`Confirm as ${FOUNDER_NAME[founder]}`} disabled={waiting}
      onToggle={(approved) => save(`toggle-prior-skip:${founder}`, { action: "toggle-prior-skip", level: view.level, founder, approved, expectedUpdatedAt: view.priorStamps[founder] })}
    />)}</div>
  </article>;
}

export function LevelSignoff({ view, you }: ReviewProps) {
  const { save, waiting } = useCurriculumSave();
  const done = CURRICULUM_FOUNDERS.every((founder) => view.levelSignoff[founder]);
  return <section className="adm-cu-card adm-cu-anchor" id="cu-signoff" aria-labelledby="cu-signoff-title">
    <div className="adm-cu-card-top">
      <h3 id="cu-signoff-title">Step 3. Level {view.level} sign-off</h3>
      <span className={`adm-chip ${done ? "is-ok" : "is-warn"}`}>{done ? "Signed off" : "Both founders sign"}</span>
    </div>
    <p className="adm-sub">Sign off after you review all topics and agree with the teaching methods and page order.
      Engineering can draft the Level {view.level} question bank after both founders sign off.</p>
    <div className="adm-cu-marks">{CURRICULUM_FOUNDERS.map((founder) => <FounderMark
      key={founder} founder={founder} you={you} signed={view.levelSignoff[founder]} what={`Level ${view.level}`}
      label={`Sign off as ${FOUNDER_NAME[founder]}`} disabled={waiting}
      onToggle={(approved) => save(`toggle-level:${founder}`, { action: "toggle-level", level: view.level, founder, approved, expectedUpdatedAt: view.levelStamps[founder] })}
    />)}</div>
  </section>;
}

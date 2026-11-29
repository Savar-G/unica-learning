"use client";
// Workbooks > Curriculum (UNI-284), after the picked prototype (Variant A, stage track and action cards): the stage
// tracker, which filters the topics; "Needs you" (the missing opening sheets, and the founders' skip of prior-level review
// and sign-off of the level); then the topic cards, each with an inline detail. The rules are in src/lib/admin-curriculum.ts.
import { Fragment, useState } from "react";
import {
  CURRICULUM_FOUNDERS, FOUNDER_NAME, STAGE_LABEL, filterTopics, photoList, topicRuns,
  type CurriculumFounder, type CurriculumStage, type CurriculumView,
} from "@/lib/admin-curriculum";
import { FounderMark, SheetToggle, useCurriculumSave } from "@/components/admin-curriculum-controls";
import { TopicCard, TopicDetail, type TopicControls } from "@/components/admin-curriculum-topic";
import "./admin-curriculum.css";

/** Topic cards shown before "Show all". */
export const COMPACT_TOPICS = 6;

const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface StageItem { stage: Exclude<CurriculumStage, "all">; count: number; tone: "hot" | "ok" | ""; sub: string }

function Tracker({ view, stage, onStage }: { view: CurriculumView; stage: CurriculumStage; onStage: (s: CurriculumStage) => void }) {
  const c = view.counts;
  const items: StageItem[] = [
    { stage: "openers", count: c.openers, tone: c.openers ? "hot" : "", sub: c.openers ? "Needs you" : "All sent" },
    { stage: "methods", count: c.methods, tone: c.methods ? "hot" : "", sub: c.methods ? "Needs you" : "All filled" },
    { stage: "savar", count: c.savar, tone: "", sub: `of ${c.topics}` },
    { stage: "cedric", count: c.cedric, tone: "", sub: `of ${c.topics}` },
    { stage: "ready", count: c.ready, tone: c.ready ? "ok" : "", sub: `of ${c.topics}` },
  ];
  return <section className="adm-cu-lead" aria-labelledby="cu-stages">
    <div className="adm-cu-lead-head">
      <h2 className="eyebrow" id="cu-stages">Level {view.level} by stage</h2>
      <span className="adm-cu-hint">Pick a stage to show only its topics.</span>
      {stage !== "all" && <button type="button" className="adm-cu-clear" onClick={() => onStage("all")}>Show all</button>}
    </div>
    <ol className="adm-cu-stages">
      {items.map((s) => {
        const on = stage === s.stage;
        const unit = s.stage === "methods" ? pl(s.count, "step", "steps") : s.stage === "openers" ? pl(s.count, "sheet", "sheets") : pl(s.count, "topic", "topics");
        return <li key={s.stage} className={`adm-cu-stage${s.tone ? ` is-${s.tone}` : ""}${s.count ? "" : " is-zero"}${on ? " is-on" : ""}`}>
          <button type="button" aria-pressed={on} onClick={() => onStage(on ? "all" : s.stage)}
            aria-label={`${STAGE_LABEL[s.stage]}: ${unit}. ${on ? "Show all topics." : "Show only these topics."}`}>
            <span className="adm-cu-node">{s.count}</span>
            <span className="adm-cu-stage-text"><b>{STAGE_LABEL[s.stage]}</b><span className={s.tone === "hot" ? "adm-cu-you" : "adm-cu-of"}>{s.sub}</span></span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
}

function OpenersCard({ view, c }: { view: CurriculumView; c: TopicControls }) {
  const [copied, setCopied] = useState<{ ok: boolean; text: string } | null>(null);
  const needed = view.openers.filter((o) => o.status === "needed");
  const copy = () => {
    const list = photoList(view.openers);
    const done = (ok: boolean) => {
      setCopied({ ok, text: list });
      setTimeout(() => setCopied(null), ok ? 3000 : 15000);
    };
    if (!navigator.clipboard?.writeText) return done(false);
    navigator.clipboard.writeText(list).then(() => done(true), () => done(false));
  };
  return <article className={`adm-cu-card${needed.length ? " is-you" : ""}`} aria-labelledby="cu-openers">
    <div className="adm-cu-card-top">
      <div>
        <h3 id="cu-openers">{needed.length ? `${pl(needed.length, "opening sheet", "opening sheets")} missing` : "Every opening sheet is sent"}</h3>
        <span className="adm-sub">Topics {topicRuns(view.level, view.openers.map((o) => o.topic))}</span>
      </div>
      <span className={`adm-chip ${needed.length ? "is-bad" : "is-ok"}`}>{needed.length ? "Needs photo" : "Done"}</span>
    </div>
    <div className="adm-cu-sheets">
      {view.openers.map((o) => <SheetToggle key={o.sheet} sheet={o.sheet} code={o.code} sent={o.status === "sent"} disabled={c.waiting}
        onToggle={(sent) => c.save(`sheet:${o.sheet}`, { action: "toggle-missing-sheet", level: c.level, sheetCode: o.sheet, sent })} />)}
    </div>
    <div className="adm-cu-foot">
      <span className="adm-cu-meta">Mark a sheet once its photo is sent</span>
      <button type="button" className="btn adm-btn" onClick={copy} disabled={!needed.length}>Copy photo list</button>
    </div>
    {copied && (copied.ok
      ? <p className="adm-cu-ok" role="status">Copied {pl(needed.length, "sheet", "sheets")} to the clipboard.</p>
      : <div role="status"><p className="adm-cu-meta">Could not copy. Select the list:</p><pre className="adm-cu-pre">{copied.text}</pre></div>)}
  </article>;
}

function FoundersCard({ view, c }: { view: CurriculumView; c: TopicControls }) {
  const prior = view.priorReview;
  const mark = (f: CurriculumFounder, kind: "toggle-prior-skip" | "toggle-level", label: string, what: string) =>
    <FounderMark key={`${kind}-${f}`} founder={f} you={c.you} label={label} what={what} disabled={c.waiting}
      signed={kind === "toggle-level" ? view.levelSignoff[f] : view.priorSkip[f]}
      onToggle={(approved) => c.save(`${kind}:${f}`, { action: kind, level: c.level, approved, founder: f, expectedUpdatedAt: (kind === "toggle-level" ? view.levelStamps : view.priorStamps)[f] })} />;
  const levelDone = CURRICULUM_FOUNDERS.every((f) => view.levelSignoff[f]);
  return <article className={`adm-cu-card${levelDone ? "" : " is-you"}`} aria-labelledby="cu-founders">
    <div className="adm-cu-card-top">
      <div>
        <h3 id="cu-founders">Level {view.level} sign-off{prior ? " and review skip" : ""}</h3>
        <span className="adm-sub">Both founders confirm each one</span>
      </div>
      <span className={`adm-chip ${levelDone ? "is-ok" : "is-warn"}`}>{levelDone ? "Signed off" : "Founders"}</span>
    </div>
    {prior && <div className="adm-cu-row">
      <p className="adm-sub">
        Topics {prior.first} to {prior.last} review earlier levels ({pl(prior.steps, "step", "steps")} with no worked method).{" "}
        {view.priorSkipped ? "Both founders confirmed: these steps are skipped." : "When both founders confirm, these steps are skipped."}
      </p>
      <div className="adm-cu-marks">{CURRICULUM_FOUNDERS.map((f) => mark(f, "toggle-prior-skip", `${FOUNDER_NAME[f]} skips ${prior.first} to ${prior.last}`, `skipping prior-level review in topics ${prior.first} to ${prior.last}`))}</div>
    </div>}
    <div className="adm-cu-row">
      <p className="adm-sub">Level {view.level} overall: the founders agree the level is ready for the bank.</p>
      <div className="adm-cu-marks">{CURRICULUM_FOUNDERS.map((f) => mark(f, "toggle-level", `${FOUNDER_NAME[f]} signs off`, `Level ${view.level}`))}</div>
    </div>
  </article>;
}

export function CurriculumBoard({ view, you }: { view: CurriculumView; you: CurriculumFounder | null }) {
  const [stage, setStage] = useState<CurriculumStage>("all");
  const [showAll, setShowAll] = useState(false);
  const [openTopic, setOpenTopic] = useState<number | null>(null);
  const { save, waiting, error } = useCurriculumSave();
  const c: TopicControls = { level: view.level, you, waiting, save };
  const matching = filterTopics(view.topics, stage);
  const compact = stage === "all" && !showAll;
  const shown = compact ? matching.slice(0, COMPACT_TOPICS) : matching;
  return <div className="adm-cu">
    {error && <p className="adm-cu-error" role="alert">{error}</p>}
    <Tracker view={view} stage={stage} onStage={(s) => { setStage(s); setOpenTopic(null); }} />
    <section aria-labelledby="cu-needs">
      <div className="adm-cu-group-head">
        <h2 id="cu-needs">Needs you</h2>
        <p>Send the missing binder pages, or confirm the founders&rsquo; sign-off.</p>
      </div>
      <div className="adm-cu-needs">
        <OpenersCard view={view} c={c} />
        <FoundersCard view={view} c={c} />
      </div>
    </section>
    <section aria-labelledby="cu-topics">
      <div className="adm-cu-group-head">
        <h2 id="cu-topics">Topics in Level {view.level}</h2>
        <span className="adm-cu-count">{stage === "all" ? "" : `${STAGE_LABEL[stage]} · `}Showing {shown.length} of {matching.length}</span>
        <p>Inspect a topic for how we teach it and its 20-side ladder.</p>
      </div>
      {shown.length
        ? <div className="adm-cu-topics">{shown.map((t) => <Fragment key={t.number}>
          <TopicCard topic={t} open={openTopic === t.number} c={c} onInspect={() => setOpenTopic(openTopic === t.number ? null : t.number)} />
          {openTopic === t.number && <TopicDetail key={`detail-${t.number}`} topic={t} c={c} />}
        </Fragment>)}</div>
        : <p className="adm-cu-empty">No topics at this stage right now. <button type="button" className="adm-cu-link" onClick={() => setStage("all")}>Show all</button></p>}
      {stage === "all" && matching.length > COMPACT_TOPICS && <p className="adm-cu-more-row">
        <button type="button" className="btn ghost adm-btn" onClick={() => { setShowAll(!showAll); if (showAll) setOpenTopic(null); }}>
          {showAll ? "Show fewer" : `Show all ${matching.length} topics`}
        </button>
      </p>}
    </section>
  </div>;
}

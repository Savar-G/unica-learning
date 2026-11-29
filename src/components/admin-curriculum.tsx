"use client";
// Workbooks > Curriculum (UNI-284), after the picked prototype (Variant A, stage track and action cards): the stage
// tracker, which filters the topics; "Needs you" (the missing opening sheets, and the founders' skip of prior-level review
// and sign-off of the level); then the topic cards. The stage (?stage=) and the open topic (?topic=) are in the address,
// so a topic can be shared; the browser gets only the cards, and the page renders the open topic's detail on the server
// and passes it in (`detail`). The rules are in src/lib/admin-curriculum.ts.
import Link from "next/link";
import { Fragment, useCallback, useState, type ReactNode } from "react";
import {
  CURRICULUM_FOUNDERS, FOUNDER_NAME, STAGE_LABEL, curriculumHref, filterTopics, photoList, replacingTimer, topicRuns,
  type CurriculumBoardView, type CurriculumFounder, type CurriculumStage,
} from "@/lib/admin-curriculum";
import { FounderMark, SheetToggle, useCurriculumSave } from "@/components/admin-curriculum-controls";
import { TopicCard } from "@/components/admin-curriculum-topic";
import "./admin-curriculum.css";

/** Topic cards shown before "Show all". */
export const COMPACT_TOPICS = 6;
/** How long "Copied" shows; the list to select by hand when copying failed shows longer. */
export const COPIED_MS = 3000;
export const COPY_FAILED_MS = 15000;

const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

interface StageItem { stage: Exclude<CurriculumStage, "all">; count: number; tone: "hot" | "ok" | ""; sub: string }

/** The stage tracker. Its links keep the open topic (?topic=), so a shared topic stays open while the filter changes. */
function Tracker({ view, stage, openTopic }: { view: CurriculumBoardView; stage: CurriculumStage; openTopic: number | null }) {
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
      {stage !== "all" && <Link className="adm-cu-clear" href={curriculumHref({ topic: openTopic })} scroll={false} prefetch={false}>Show all</Link>}
    </div>
    <ol className="adm-cu-stages">
      {items.map((s) => {
        const on = stage === s.stage;
        const unit = s.stage === "methods" ? pl(s.count, "step", "steps") : s.stage === "openers" ? pl(s.count, "sheet", "sheets") : pl(s.count, "topic", "topics");
        return <li key={s.stage} className={`adm-cu-stage${s.tone ? ` is-${s.tone}` : ""}${s.count ? "" : " is-zero"}${on ? " is-on" : ""}`}>
          <Link href={curriculumHref({ stage: on ? "all" : s.stage, topic: openTopic })} scroll={false} prefetch={false} aria-current={on ? "true" : undefined}
            aria-label={`${STAGE_LABEL[s.stage]}: ${unit}. ${on ? "Show all topics." : "Show only these topics."}`}>
            <span className="adm-cu-node">{s.count}</span>
            <span className="adm-cu-stage-text"><b>{STAGE_LABEL[s.stage]}</b><span className={s.tone === "hot" ? "adm-cu-you" : "adm-cu-of"}>{s.sub}</span></span>
          </Link>
        </li>;
      })}
    </ol>
  </section>;
}

function OpenersCard({ view }: { view: CurriculumBoardView }) {
  const { save, waiting } = useCurriculumSave();
  const [copied, setCopied] = useState<{ ok: boolean; text: string } | null>(null);
  // One timer for the message: a new copy cancels the earlier timer, and leaving the page cancels it (the card's ref
  // cleanup, stable so it runs only on unmount).
  const [timer] = useState(() => replacingTimer());
  const cardRef = useCallback(() => () => timer.cancel(), [timer]);
  const needed = view.openers.filter((o) => o.status === "needed");
  const copy = () => {
    const list = photoList(view.openers);
    const done = (ok: boolean) => {
      setCopied({ ok, text: list });
      timer.schedule(() => setCopied(null), ok ? COPIED_MS : COPY_FAILED_MS);
    };
    if (!navigator.clipboard?.writeText) return done(false);
    navigator.clipboard.writeText(list).then(() => done(true), () => done(false));
  };
  return <article ref={cardRef} className={`adm-cu-card${needed.length ? " is-you" : ""}`} aria-labelledby="cu-openers">
    <div className="adm-cu-card-top">
      <div>
        <h3 id="cu-openers">{needed.length ? `${pl(needed.length, "opening sheet", "opening sheets")} missing` : "Every opening sheet is sent"}</h3>
        <span className="adm-sub">Topics {topicRuns(view.level, view.openers.map((o) => o.topic))}</span>
      </div>
      <span className={`adm-chip ${needed.length ? "is-bad" : "is-ok"}`}>{needed.length ? "Needs photo" : "Done"}</span>
    </div>
    <div className="adm-cu-sheets">
      {view.openers.map((o) => <SheetToggle key={o.sheet} sheet={o.sheet} code={o.code} sent={o.status === "sent"} disabled={waiting}
        onToggle={(sent) => save(`sheet:${o.sheet}`, { action: "toggle-missing-sheet", level: view.level, sheetCode: o.sheet, sent })} />)}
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

function FoundersCard({ view, you }: { view: CurriculumBoardView; you: CurriculumFounder | null }) {
  const { save, waiting } = useCurriculumSave();
  const prior = view.priorReview;
  const mark = (f: CurriculumFounder, kind: "toggle-prior-skip" | "toggle-level", label: string, what: string) =>
    <FounderMark key={`${kind}-${f}`} founder={f} you={you} label={label} what={what} disabled={waiting}
      signed={kind === "toggle-level" ? view.levelSignoff[f] : view.priorSkip[f]}
      onToggle={(approved) => save(`${kind}:${f}`, { action: kind, level: view.level, approved, founder: f, expectedUpdatedAt: (kind === "toggle-level" ? view.levelStamps : view.priorStamps)[f] })} />;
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

/**
 * The board. `stage` and `openTopic`: the page's ?stage= and ?topic=. `detail`: the open topic's detail, rendered on
 * the server; it shows under the open card (or after the cards when the stage hides that card).
 */
export function CurriculumBoard({ view, you, stage = "all", openTopic = null, detail = null }: {
  view: CurriculumBoardView; you: CurriculumFounder | null; stage?: CurriculumStage; openTopic?: number | null; detail?: ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);
  const { error } = useCurriculumSave();
  const matching = filterTopics(view.topics, stage);
  // An open topic past the first cards shows every card, so its detail sits under it.
  const openAt = matching.findIndex((t) => t.number === openTopic);
  const compact = stage === "all" && !showAll && openAt < COMPACT_TOPICS;
  const shown = compact ? matching.slice(0, COMPACT_TOPICS) : matching;
  const detailShown = openAt >= 0 && openAt < shown.length;
  return <div className="adm-cu">
    {error && <p className="adm-cu-error" role="alert">{error}</p>}
    <Tracker view={view} stage={stage} openTopic={openTopic} />
    <section aria-labelledby="cu-needs">
      <div className="adm-cu-group-head">
        <h2 id="cu-needs">Needs you</h2>
        <p>Send the missing binder pages, or confirm the founders&rsquo; sign-off.</p>
      </div>
      <div className="adm-cu-needs">
        <OpenersCard view={view} />
        <FoundersCard view={view} you={you} />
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
          <TopicCard topic={t} open={openTopic === t.number} stage={stage} level={view.level} you={you} />
          {openTopic === t.number && detail}
        </Fragment>)}</div>
        : <p className="adm-cu-empty">No topics at this stage right now. <Link className="adm-cu-link" href={curriculumHref({ topic: openTopic })} scroll={false} prefetch={false}>Show all</Link></p>}
      {openTopic !== null && !detailShown && detail && <div className="adm-cu-topics">{detail}</div>}
      {stage === "all" && matching.length > COMPACT_TOPICS && openAt < COMPACT_TOPICS && <p className="adm-cu-more-row">
        <button type="button" className="btn ghost adm-btn" onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${matching.length} topics`}
        </button>
      </p>}
    </section>
  </div>;
}

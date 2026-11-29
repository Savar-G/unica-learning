// The open topic's detail on the Curriculum page (UNI-284), rendered on the server for the topic in ?topic= only, so the
// browser never gets the other topics' ladders, steps and sentences: how we teach it (the method record's sentences,
// math in code, page tokens and guesses marked), the 20-side ladder, and closed sections for the missing worked methods
// and the shapes that do not print yet. The marks, the opener toggle and the ladder's "Show all" are client parts.
import { sentenceParts, topicPages, type CurriculumFounder, type MethodSentence, type TopicView } from "@/lib/admin-curriculum";
// Only components come from the client module: a server component cannot call a client module's plain functions.
import { Ladder, OpenerSent, TopicMarks } from "@/components/admin-curriculum-topic";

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

export function TopicDetail({ topic, level, you }: { topic: TopicView; level: string; you: CurriculumFounder | null }) {
  const open = topic.steps.filter((s) => !s.skipped);
  const skipped = topic.steps.length - open.length;
  const opener = topic.opener;
  return <section className="adm-cu-detail" id={`cu-topic-${topic.number}`} aria-label={`Topic ${topic.code} in detail`}>
    <div className="adm-cu-detail-top">
      <div>
        <span className="adm-cu-meta">Topic {topic.code} · {topicPages(topic)}</span>
        <h3>{topic.title}</h3>
      </div>
      {/* Only the marks' own fields cross to the browser. */}
      <TopicMarks topic={{ number: topic.number, code: topic.code, signed: topic.signed, stamps: topic.stamps }} level={level} you={you} />
    </div>
    {opener?.status === "needed" && <div className="adm-cu-alert">
      <span><b>Opening sheet {opener.sheet} is missing.</b> Photograph its front and back from the binder so we can check the opening example.</span>
      <OpenerSent sheet={opener.sheet} code={topic.code} level={level} />
    </div>}
    <section aria-labelledby={`cu-method-${topic.number}`}>
      <h4 id={`cu-method-${topic.number}`}>How we teach this topic{topic.method.status === "approved" ? "" : topic.method.status === "drafted" ? " (draft)" : ""}</h4>
      {topic.method.sentences.length
        ? <ul className="adm-cu-sentences">{topic.method.sentences.map((s, i) => <Sentence key={i} s={s} />)}</ul>
        : <p className="adm-empty">{topic.method.status === "missing" ? "No method record is stored for this topic yet." : "The method record has no sentences yet."}</p>}
    </section>
    <Ladder topic={topic.number} ladder={topic.ladder} />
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

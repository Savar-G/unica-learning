// The open topic's detail on the Curriculum page (UNI-284), rendered on the server for the topic in ?topic= only, so the
// browser never gets the other topics' ladders, steps and sentences: how we teach it (the method record's sentences,
// math in code, page tokens and guesses marked), the 20-side ladder, and closed sections for the missing worked methods
// and the shapes that do not print yet. The marks, the opener toggle and the ladder's "Show all" are client parts.
import { sentenceParts, topicPages, type CurriculumFounder, type MethodSentence, type TopicView } from "@/lib/admin-curriculum";
import type { curriculumTopicNav } from "@/lib/admin-curriculum-navigation";
// Only components come from the client module: a server component cannot call a client module's plain functions.
import { Ladder, OpenerSent, TopicMarks, TopicReviewNav } from "@/components/admin-curriculum-topic";

function Sentence({ s }: { s: MethodSentence }) {
  return <li>
    <div className="adm-cu-sentence-top">
      <span className="adm-cu-chips">
        <span className={`adm-chip ${s.kind === "procedure" ? "is-info" : "is-muted"}`}>{s.kind}</span>
        {s.guess && <span className="adm-chip is-warn">Unverified guess</span>}
      </span>
      <span className="adm-cu-meta">{s.cites.length ? `${s.cites.length === 1 ? "Page" : "Pages"} ${s.cites.join(", ")}` : "No page cited"}</span>
    </div>
    <p>{sentenceParts(s.text).map((p, i) => p.kind === "math" ? <code key={i} className="adm-cu-math">{p.text}</code>
      : p.kind === "page" ? <span key={i} className="adm-cu-page">{p.text}</span> : p.text)}</p>
    {s.guess && <p className="adm-sub">Check this detail against the binder photo before you approve it.</p>}
  </li>;
}

export function TopicDetail({ topic, level, you, navigation }: {
  topic: TopicView; level: string; you: CurriculumFounder | null; navigation: ReturnType<typeof curriculumTopicNav>;
}) {
  const open = topic.steps.filter((s) => !s.skipped);
  const skipped = topic.steps.length - open.length;
  const opener = topic.opener;
  return <section className="adm-cu-detail adm-cu-anchor" id={`cu-topic-${topic.number}`} aria-label={`Topic ${topic.code} in detail`}>
    <div className="adm-cu-detail-top">
      <div>
        <span className="adm-cu-meta">Topic {topic.code} · {topicPages(topic)}</span>
        <h3>{topic.title}</h3>
      </div>
      <div className="adm-cu-approval">
        <p className="adm-sub">Approve if you agree with the teaching method and the order of the pages.
          If something looks wrong, leave the topic unchecked and share this page link.</p>
        <TopicMarks topic={{ number: topic.number, code: topic.code, signed: topic.signed, stamps: topic.stamps }} level={level} you={you} />
      </div>
    </div>
    {opener?.status === "needed" && <div className="adm-cu-alert">
      <span><b>Opening sheet {opener.sheet} is missing.</b> Send photos of the front and back so we can check the opening example. Then mark the sheet as sent.</span>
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
      <summary>{open.length ? `Worked examples that need binder photos (${open.length})` : "Worked example photo requests closed"}{skipped ? ` · ${skipped} skipped by Cedric` : ""}</summary>
      {open.length > 0 && <p className="adm-sub">Use the notes below to find the pages that show each teaching method.</p>}
      <ul className="adm-cu-list">{topic.steps.map((s, i) => <li key={i} className={s.skipped ? "is-skipped" : undefined}>
        {s.words} <span className="adm-mono">({s.pages.join(", ")})</span>{s.skipped && <span className="adm-chip is-muted">Skipped by Cedric</span>}
        {!s.skipped && <span className="adm-sub">{s.neededToFill}</span>}
      </li>)}</ul>
    </details>}
    {topic.shapeGaps.length > 0 && <details className="adm-tech">
      <summary>Print-layout gaps for engineering ({topic.shapeGaps.length})</summary>
      <p className="adm-sub">Engineering uses this list to update the printed pages. Continue with your topic review.</p>
      <ul className="adm-cu-list">{topic.shapeGaps.map((g, i) => <li key={i}>
        <span className="adm-mono">{g.label}</span>{g.items !== null && ` · ${g.items} ${g.items === 1 ? "item" : "items"}`} <span className="adm-mono">({g.pages.join(", ")})</span>
        <span className="adm-sub">{g.reason}</span>
      </li>)}</ul>
    </details>}
    <TopicReviewNav topic={{ number: topic.number, code: topic.code, signed: topic.signed, stamps: topic.stamps }} level={level} you={you} navigation={navigation} />
  </section>;
}

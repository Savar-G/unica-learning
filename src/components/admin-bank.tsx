import Image from "next/image";
import Link from "next/link";
import { bankLevelPath, bankTopicPath, type BucketCounts, type SideView, type TopicPageView, type TopicSheetView, type TopicSignoff } from "@/lib/admin-bank";
import { when } from "@/lib/admin-view";
import { sheetReviewPath } from "@/lib/workbook-v2-review/view";
import { Chip, type Tone } from "@/components/admin";
import { SectionHead } from "@/components/admin-family-page";
import { StateChip } from "@/components/admin-sheet-review";

const SIGNOFF: Record<TopicSignoff["status"], { tone: Tone; text: string }> = {
  signed: { tone: "ok", text: "Ladder approved" },
  "needs-look": { tone: "warn", text: "Approved, sheets differ" },
  partial: { tone: "warn", text: "One approval" },
  none: { tone: "muted", text: "Not approved" },
  unmatched: { tone: "warn", text: "No Curriculum topic" },
};
export const SignoffChip = ({ signoff }: { signoff: TopicSignoff }) => <Chip tone={SIGNOFF[signoff.status].tone}>{SIGNOFF[signoff.status].text}</Chip>;

export const countsText = (c: BucketCounts): string => `${c.drafted} drafted · ${c.inReview} in review · ${c.approved} approved`;

export function SignoffPanel({ signoff, approveHref }: { signoff: TopicSignoff; approveHref: string | null }) {
  return <div className="ab-signoff">
    <ul className="ab-founders">
      {signoff.founders.map((f) => <li key={f.founder}>
        {f.approved ? <Chip tone="ok">Approved</Chip> : <Chip tone="muted">Not approved</Chip>} <strong>{f.name}</strong>
        {f.at && <span className="ab-meta"> {f.approved ? "approved" : "changed"} {when(f.at)} (Pacific)</span>}
      </li>)}
    </ul>
    {signoff.status === "unmatched" && <p className="ab-warn">This topic&apos;s code names no topic of the prepared ladder, so no approval from the Curriculum page is shown for it.</p>}
    {signoff.differences.length > 0 && <>
      <p className="ab-warn">{signoff.status === "signed" || signoff.status === "needs-look"
        ? "These sides no longer follow the ladder that was approved. Look at them again on the Curriculum page:"
        : "These sides differ from the prepared ladder:"}</p>
      <ul className="ab-list">{signoff.differences.map((d) => <li key={d}>{d}</li>)}</ul>
    </>}
    {!signoff.compared && signoff.status !== "unmatched" && <p className="ab-meta">This level has no prepared ladder in the repository, so the sheets are not compared with an approved ladder.</p>}
    {approveHref && <p><Link className="btn ghost adm-btn" href={approveHref} prefetch={false}>Approve the ladder on the Curriculum page</Link></p>}
  </div>;
}

function Side({ side }: { side: SideView }) {
  return <div className="ab-side">
    <p className="ab-side-head">
      <span className="adm-mono">Page {side.page}</span> <span className="adm-mono">{side.ref ?? "no ladder line"}</span>
      {side.kind && <Chip tone={side.kind === "own" ? "info" : "muted"}>{side.kind}</Chip>}
      {side.role && <span className="ab-meta">{side.role}</span>}
      {!side.checked ? <Chip tone="muted">Not checked</Chip> : side.drops.length > 0 ? <Chip tone="bad">Goes down</Chip> : null}
    </p>
    {side.step ? <p className="ab-step">{side.step}</p> : <p className="ab-meta">No step in the basis.</p>}
    <p className="ab-meta">Cites: {side.cites.length > 0 ? side.cites.join(", ") : "none"}</p>
    {side.plan && <p className="ab-plan"><span className="ab-meta">Plan:</span> {side.plan}</p>}
    {side.deviation && <p className="ab-plan"><span className="ab-meta">Differs from the ladder line:</span> {side.deviation}</p>}
    {side.drops.length > 0 && <p className="ab-warn">{side.drops.map((r) => `Row "${r}"`).join(", ")} {side.drops.length === 1 ? "is" : "are"} easier than the row above.</p>}
  </div>;
}

function SheetCard({ sheet, thumbnail }: { sheet: TopicSheetView; thumbnail: string | null }) {
  const href = sheetReviewPath(sheet.sheetId);
  return <li className="ab-sheet">
    <Link className="ab-thumb" href={href} prefetch={false} aria-label={`Open sheet ${sheet.number} for review`}>
      {thumbnail
        ? <Image unoptimized src={thumbnail} alt={`Front of sheet ${sheet.number}, seed 1`} width={1275} height={1650} />
        : <span className="ab-thumb-empty">Not drawn yet. Open the sheet to draw it.</span>}
    </Link>
    <div className="ab-sheet-body">
      <p className="ab-sheet-head">
        <Link href={href} prefetch={false}><strong>Sheet {sheet.number}</strong></Link>
        <span className="ab-meta">pages {sheet.firstPage} and {sheet.firstPage + 1} · {sheet.kind} · revision {sheet.revision}</span>
        <StateChip state={sheet.state} />
      </p>
      <div className="ab-sides">{sheet.sides.map((s) => <Side key={s.side} side={s} />)}</div>
    </div>
  </li>;
}

function Climb({ view }: { view: TopicPageView }) {
  const marks = view.sheets.flatMap((sheet) => sheet.sides.map((side) => ({ key: `${sheet.sheetId}-${side.side}`, label: `${sheet.number}${side.side === "front" ? "a" : "b"}`, down: side.drops.length > 0, checked: side.checked })));
  if (view.climb.checked === 0 && view.climb.sides > 0) return <p className="ab-warn">Not checked: the check stopped before it read this topic&apos;s rows. {view.climb.other.slice(0, 3).join(" ")} <Link href={`/admin/bank-check?level=${encodeURIComponent(view.level.id)}`} prefetch={false}>Run the bank check</Link></p>;
  return <>
    <ol className="ab-climb" aria-label="Sides in order">
      {marks.map((m) => <li key={m.key} className={!m.checked ? "is-unchecked" : m.down ? "is-down" : undefined} title={!m.checked ? "Not checked: the check did not read every row of this side" : m.down ? "A row is easier than the row above it" : "Climbs"}>
        <span className="adm-mono">{m.label}</span><span className="ab-climb-mark" aria-hidden="true">{!m.checked ? "?" : m.down ? "↓" : "↑"}</span><span className="sr">{!m.checked ? "not checked" : m.down ? "goes down" : "climbs"}</span>
      </li>)}
    </ol>
    {view.climb.other.length > 0 && <p className="ab-meta">
      The check found {view.climb.other.length} other {view.climb.other.length === 1 ? "problem" : "problems"} in this topic, which can hide a row from this line. <Link href={`/admin/bank-check?level=${encodeURIComponent(view.level.id)}`} prefetch={false}>Run the bank check</Link>
    </p>}
  </>;
}

export function TopicPage({ view, thumbnails }: { view: TopicPageView; thumbnails: Record<string, string | null> }) {
  return <div className="ab-topic">
    <nav className="ab-nav" aria-label="Topics">
      <Link href={bankLevelPath(view.level.id)} prefetch={false}>All topics of {view.level.name}</Link>
      {view.previous && <Link href={bankTopicPath(view.level.id, view.previous.id)} prefetch={false}>Previous: {view.previous.code}</Link>}
      {view.next && <Link href={bankTopicPath(view.level.id, view.next.id)} prefetch={false}>Next: {view.next.code}</Link>}
    </nav>
    <section className="rec-sec" aria-labelledby="ab-tags">
      <SectionHead id="ab-tags" title="Standards tags" count={view.topic.standardsTags.length} hint={view.topic.childTitle ? `Child-facing title: ${view.topic.childTitle}` : undefined} />
      {view.topic.standardsTags.length > 0
        ? <ul className="ab-tags">{view.topic.standardsTags.map((t) => <li key={t}><Chip tone="muted">{t}</Chip></li>)}</ul>
        : <p className="adm-empty">This topic has no standards tags yet.</p>}
    </section>
    <section className="rec-sec" aria-labelledby="ab-ladder">
      <SectionHead id="ab-ladder" title="Ladder approval" hint="The founders approve each topic's ladder on the Curriculum page. It is shown here as stored there."><SignoffChip signoff={view.signoff} /></SectionHead>
      <SignoffPanel signoff={view.signoff} approveHref={view.approveHref} />
    </section>
    <section className="rec-sec" aria-labelledby="ab-climb">
      <SectionHead id="ab-climb" title="Climb" hint={view.climb.checked === 0 && view.climb.sides > 0 ? "Not checked." : `${view.climb.climbing} of ${view.climb.sides} sides climb: no row is easier than the row of the same shape above it.${view.climb.checked < view.climb.sides ? ` ${view.climb.sides - view.climb.checked} not checked.` : ""}`} />
      <Climb view={view} />
    </section>
    <section className="rec-sec" aria-labelledby="ab-sheets">
      <SectionHead id="ab-sheets" title="Sheets" count={view.sheets.length} hint={countsText(view.counts)} />
      {view.sheets.length > 0
        ? <ol className="ab-sheets">{view.sheets.map((s) => <SheetCard key={s.sheetId} sheet={s} thumbnail={thumbnails[s.sheetId] ?? null} />)}</ol>
        : <p className="adm-empty">This topic has no sheets yet.</p>}
    </section>
  </div>;
}

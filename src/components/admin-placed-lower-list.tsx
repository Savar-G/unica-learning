import Link from "next/link";
import { isFollowedUp, type PlacedLowerLoad, type PlacedLowerRow } from "@/lib/admin-placed-lower";
import { adminParentPath, when } from "@/lib/admin-view";
import { addDays } from "@/lib/family-time";
import { Chip, TestTag } from "@/components/admin";
import { PlacedLowerFollowUp } from "@/components/admin-placed-lower-follow-up";
import { childPath } from "@/components/admin-records";

const by = (name: string | null) => (name ? ` by ${name}` : "");

function contactHistoryPath(parentId: string, at: string): string {
  const from = new Date(at).toISOString().slice(0, 10);
  return `/admin/customer-activity?family=${parentId}&type=note&from=${from}&to=${addDays(from, 1)}`;
}

function Row({ row, isTest }: { row: PlacedLowerRow; isTest: boolean }) {
  const done = isFollowedUp(row), { parent, placed, followUp, reopened, otherContact, waitlist } = row;
  return <article className={`adm-pl-card${done ? "" : " is-you"}${isTest ? " is-test" : ""}`} aria-label={`${row.child}: ${done ? "followed up" : "not followed up"}`}>
    <div className="adm-pl-top">
      <span className="adm-pl-who">
        <b><Link href={childPath(row.childId)} prefetch={false}>{row.child}</Link><TestTag test={isTest} /></b>
        <span><Link href={adminParentPath(row.parentId)} prefetch={false}>{parent?.name ?? "Family"}</Link></span>
      </span>
      <Chip tone={done ? "ok" : "warn"}>{done ? "Followed up" : "Not followed up"}</Chip>
    </div>
    <ul className="adm-pl-lines">
      <li>{placed ? <>{placed.level} result, starts at {placed.topic}</> : "The newest result could not be read"}: {when(row.completedAt)} (Pacific)</li>
      <li>Has: {row.has.join(", ")}</li>
      <li>{waitlist.kind === "joined" ? <>Joined the waitlist: {when(waitlist.at)} (Pacific)</>
        : waitlist.kind === "not-joined" ? "Waitlist: Not joined" : "The waitlist status could not be checked."}</li>
      {parent
        ? <li>Contact: <a href={`mailto:${parent.email}`}>{parent.email}</a>{parent.phone && <>, <a href={`tel:${parent.phone}`}>{parent.phone}</a></>}</li>
        : <li>Contact details could not be found. Open the family.</li>}
    </ul>
    {followUp === "unread" && <p role="status" className="adm-pl-text">The contact notes could not be read. Reload before you contact this family.</p>}
    {followUp !== null && followUp !== "unread" && <p className="adm-pl-text">Followed up {when(followUp.at)} (Pacific){by(followUp.by)}: {followUp.text}</p>}
    {reopened && <p className="adm-pl-text">Reopened {when(reopened.at)} (Pacific){by(reopened.by)}: {reopened.text}</p>}
    {otherContact && <p className="adm-pl-text">This family has another contact note from {when(otherContact.at)} (Pacific){by(otherContact.by)}. <Link href={contactHistoryPath(row.parentId, otherContact.at)} prefetch={false}>Read the notes</Link></p>}
    {followUp && followUp !== "unread" && <details className="adm-pl-emails adm-pl-fold"><summary>Saved by mistake?</summary>
      <div className="adm-pl-act"><PlacedLowerFollowUp key={followUp.id} parentId={row.parentId} childId={row.childId} child={row.child} resultId={row.resultId} reopenId={followUp.id} /></div></details>}
    {followUp === null && <div className="adm-pl-act"><PlacedLowerFollowUp parentId={row.parentId} childId={row.childId} child={row.child} resultId={row.resultId} /></div>}
  </article>;
}

/** Nothing shows when no family is in this position. A failed read says so, never "nobody". */
export function PlacedLowerList({ load, isTest }: { load: PlacedLowerLoad; isTest: (parentId: string) => boolean }) {
  if (load.unavailable) return <p role="status" className="adm-pl-empty">The families placed below Level 3 could not be read. Reload to try again.</p>;
  if (!load.rows.length) return null;
  const open = load.rows.filter((row) => !isFollowedUp(row)), done = load.rows.filter(isFollowedUp);
  const cards = (rows: PlacedLowerRow[]) => <div className="adm-pl-cards">{rows.map((row) => <Row key={row.resultId} row={row} isTest={isTest(row.parentId)} />)}</div>;
  return <section className="adm-pl-need" aria-labelledby="pl-lower">
    <div className="adm-pl-need-head"><h3 id="pl-lower">Placed below Level 3</h3>
      <span className="adm-pl-count">{open.filter((row) => !isTest(row.parentId)).length}</span>
      <p>These children have a plan, a saved card, a book or a draft, but their newest test is below Level 3 and those workbooks aren&apos;t ready. Contact each family, then save what you told them. Check the waitlist status when you follow up.</p>
    </div>
    {open.length > 0 ? cards(open) : <p className="adm-pl-empty">Every family here has been followed up.</p>}
    {done.length > 0 && <details className="adm-pl-emails adm-pl-fold"><summary>Followed up ({done.filter((row) => !isTest(row.parentId)).length})</summary>{cards(done)}</details>}
  </section>;
}

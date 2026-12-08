import Link from "next/link";
import type { ReactNode } from "react";
import { SectionHead } from "@/components/admin-family-page";
import { AdminFrame } from "@/components/admin-frame";
import { AdminBankCheck } from "@/components/admin-bank-check";
import { AdminBankFreeze } from "@/components/admin-bank-freeze";
import { AdminBankSnapshots } from "@/components/admin-bank-snapshots";
import { loadBankCheckView } from "@/lib/admin-bank-check-server";
import { requireAdmin } from "@/lib/admin-store";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata({ path: "/admin/bank-check", title: "Admin: bank check", description: "Admin area.", index: false });

/** The most approval problems listed; the count says how many more there are. */
const MOST_LISTED = 20;

// Workbooks > Bank check (UNI-270): one level of the v2 bank's working copy. The check runs the freeze's checks on the
// whole level, a topic or a sheet and lists each problem in plain words with the capacity of each sheet; the freeze
// button shows only when every item is approved; and two frozen versions are compared, so a reviewer reads only the items
// that changed. The bank tables are service-role only, so they are read with the secret key after the admin check.
// Each form is keyed by the level, so a move to another level (the sidebar link, say) starts every form fresh, while a
// refresh of the same level keeps what the founder picked.
export default async function BankCheckPage({ searchParams }: PageProps<"/admin/bank-check">) {
  const admin = await requireAdmin();
  const view = await loadBankCheckView(await searchParams);
  const frame = (body: ReactNode) => <AdminFrame email={admin.email} title="Bank check"
    lead="Check a level of the question bank before it freezes, freeze it, and compare two frozen versions.">{body}</AdminFrame>;
  if (view === "unavailable") return frame(<p className="adm-empty" role="status">The bank could not be loaded right now. Reload the page in a minute.</p>);
  if (view === "empty") return frame(<p className="adm-empty">The bank has no level yet.</p>);
  if (view === "unknown-level") return frame(<p className="adm-empty" role="alert">The address names a level that is not in the bank. <Link href="/admin/bank-check">Open the first level</Link>.</p>);
  const { level, levels, ready, topics, choices, snapshots, compare, picked, nextVersion, copyVersion } = view;
  return frame(<>
    <form key={level.id} className="adm-filters" method="get" aria-label="Pick a level">
      <label>Level<select name="level" defaultValue={level.id}>{levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <button type="submit" className="btn ghost adm-btn">Open</button>
    </form>
    <section className="rec-sec" aria-labelledby="bc-freeze">
      <SectionHead id="bc-freeze" title="Approval and freeze" hint={`${ready.approved} of ${ready.items} items approved at their current revision.`} />
      {ready.ready && copyVersion !== null ? <AdminBankFreeze key={level.id} levelId={level.id} levelName={level.levelName} nextVersion={nextVersion} copyVersion={copyVersion} /> : <>
        <p>The freeze button shows when every sheet, question, scenario and region pack is approved.</p>
        {ready.problems.length > 0 && <ul>{ready.problems.slice(0, MOST_LISTED).map((p) => <li key={p}>{p}</li>)}</ul>}
        {ready.problems.length > MOST_LISTED && <p className="rec-quiet">And {ready.problems.length - MOST_LISTED} more.</p>}
      </>}
    </section>
    <section className="rec-sec" aria-labelledby="bc-check">
      <SectionHead id="bc-check" title="Check" hint={`${topics} topics, ${choices.filter((c) => c.value.startsWith("sheet:")).length} sheets. The whole level runs one step for the level, then one for each topic.`} />
      {choices.length > 0 && copyVersion !== null ? <AdminBankCheck key={level.id} levelId={level.id} copyVersion={copyVersion} choices={choices} /> : <p className="adm-empty">This level has nothing to check.</p>}
    </section>
    <section className="rec-sec" aria-labelledby="bc-versions">
      <SectionHead id="bc-versions" title="Frozen versions" count={snapshots.length} />
      <AdminBankSnapshots levelId={level.id} snapshots={snapshots} compare={compare} picked={picked} />
    </section>
  </>);
}

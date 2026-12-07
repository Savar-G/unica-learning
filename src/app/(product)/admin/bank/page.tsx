import Link from "next/link";
import { bankLevelPath, bankTopicPath } from "@/lib/admin-bank";
import { bankLevelsView, type BankLevelsView } from "@/lib/admin-bank-load";
import { adminBankDeps } from "@/lib/admin-bank-server";
import { requireAdmin } from "@/lib/admin-store";
import { pageMetadata } from "@/lib/metadata";
import { sheetListPath } from "@/lib/workbook-v2-review/view";
import { Table } from "@/components/admin";
import { SignoffChip } from "@/components/admin-bank";
import { SectionHead } from "@/components/admin-family-page";
import { AdminFrame } from "@/components/admin-frame";
import "@/components/admin-bank.css";

export const metadata = pageMetadata({ path: "/admin/bank", title: "Admin: bank", description: "Admin area.", index: false });

// Workbooks > Bank (UNI-267, PS 12.2): the levels of the v2 bank's working copy with their sheets drafted, in review and
// approved and their latest frozen version, then the topics of one level (?level=, the first that is not retired by
// default) with each topic's ladder sign-off. A topic opens its page. The bank tables and the sign-offs are service-role
// only, so they are read with the secret key after the admin check.
export default async function BankPage({ searchParams }: PageProps<"/admin/bank">) {
  const admin = await requireAdmin();
  const level = (await searchParams).level;
  const asked = typeof level === "string" ? level : undefined;
  const deps = adminBankDeps();
  let view: BankLevelsView | "unknown-level" | null = null;
  if (deps) {
    try {
      view = await bankLevelsView(deps, asked);
    } catch (e) {
      console.error("[admin bank] levels failed", e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <AdminFrame email={admin.email} title="Bank" lead={<>The levels of the question bank, how many sheets are drafted, in review and approved, and each topic&apos;s ladder. <Link href="/admin/bank-check" prefetch={false}>Freeze a level on Bank check</Link> when all its sheets are approved.</>}>
      {view === null ? <p className="adm-empty" role="status">The bank could not be loaded right now. Reload the page in a minute.</p>
        : view === "unknown-level" ? <p className="adm-empty" role="alert">The address names a level that is not in the bank. <Link href="/admin/bank">Open the first level</Link>.</p>
          : <>
            <section className="rec-sec" aria-labelledby="ab-levels">
              <SectionHead id="ab-levels" title="Levels" count={view.levels.length} />
              <Table label="Levels" head={["Level", "Status", "Frozen version", "Topics", "Drafted", "In review", "Approved", "Sheets"]} empty="The bank has no level yet.">
                {view.levels.map((l) => (
                  <tr key={l.id} aria-current={l.id === view.picked?.id ? "true" : undefined}>
                    <td><Link href={bankLevelPath(l.id)} prefetch={false}>{l.name}</Link></td>
                    <td>{l.status}</td>
                    <td className="adm-num">{l.version === null ? "Not frozen" : `Version ${l.version}`}</td>
                    <td className="adm-num">{l.topics}</td>
                    <td className="adm-num">{l.sheets.drafted}</td>
                    <td className="adm-num">{l.sheets.inReview}</td>
                    <td className="adm-num">{l.sheets.approved}</td>
                    <td className="adm-num">{l.sheets.total}</td>
                  </tr>
                ))}
              </Table>
            </section>
            {view.picked && <section className="rec-sec" aria-labelledby="ab-topics">
              <SectionHead id="ab-topics" title={`Topics of ${view.picked.name}`} count={view.topics.length}>
                <Link href={sheetListPath(view.picked.id)} prefetch={false}>All sheets of {view.picked.name}</Link>
              </SectionHead>
              <Table label={`Topics of ${view.picked.name}`} head={["Topic", "Ladder", "Drafted", "In review", "Approved", "Sheets", "Standards tags"]} empty="This level has no topics yet.">
                {view.topics.map((t) => (
                  <tr key={t.id}>
                    <td><Link href={bankTopicPath(view.picked!.id, t.id)} prefetch={false}><span className="adm-mono">{t.code}</span> {t.title}</Link></td>
                    <td><SignoffChip signoff={t.signoff} /></td>
                    <td className="adm-num">{t.sheets.drafted}</td>
                    <td className="adm-num">{t.sheets.inReview}</td>
                    <td className="adm-num">{t.sheets.approved}</td>
                    <td className="adm-num">{t.sheets.total}</td>
                    <td className="adm-num">{t.standardsTags.length}</td>
                  </tr>
                ))}
              </Table>
            </section>}
          </>}
    </AdminFrame>
  );
}

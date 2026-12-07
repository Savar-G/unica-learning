import { notFound } from "next/navigation";
import { bankTopicLoad, type BankTopicLoad } from "@/lib/admin-bank-load";
import { adminBankDeps } from "@/lib/admin-bank-server";
import { requireAdmin } from "@/lib/admin-store";
import { pageMetadata } from "@/lib/metadata";
import { SignoffChip, TopicPage, countsText } from "@/components/admin-bank";
import { AdminFrame } from "@/components/admin-frame";
import "@/components/admin-bank.css";

export const metadata = pageMetadata({ path: "/admin/bank", title: "Admin: bank topic", description: "Admin area.", index: false });

// Workbooks > Bank > a topic (UNI-267, PS 12.2): its sheets in order with each side's basis (the line of the approved
// ladder it names: step, kind, cited sheets), where a side goes down (the bank check's own rule), the standards tags, and
// the founders' ladder approval from the Curriculum page. Nothing is drawn here: a thumbnail is the sheet review's cached
// front page. The bank tables and the sign-offs are service-role only, so they are read with the secret key after the
// admin check.
export default async function BankTopicPage({ params }: PageProps<"/admin/bank/levels/[levelId]/topics/[topicId]">) {
  const admin = await requireAdmin();
  const { levelId, topicId } = await params;
  const deps = adminBankDeps();
  let loaded: BankTopicLoad | "not-found" | null = null;
  if (deps) {
    try {
      loaded = await bankTopicLoad(deps, levelId, topicId);
    } catch (e) {
      console.error("[admin bank] topic failed", e instanceof Error ? e.message : String(e));
    }
  }
  if (loaded === "not-found") notFound();
  const view = loaded?.view;
  return (
    <AdminFrame email={admin.email} wide title={view ? `${view.level.name}, topic ${view.topic.code}: ${view.topic.title}` : "Bank topic"}
      lead={view ? `${countsText(view.counts)}.` : undefined}
      actions={view ? <SignoffChip signoff={view.signoff} /> : undefined}>
      {loaded ? <TopicPage view={loaded.view} thumbnails={loaded.thumbnails} />
        : <p className="adm-empty" role="status">The bank could not be loaded right now. Reload the page in a minute.</p>}
    </AdminFrame>
  );
}

import { AssessmentAcquisition } from "@/components/admin-assessment-acquisition";
import { AdminFrame } from "@/components/admin-frame";
import { requireAdmin } from "@/lib/admin-store";
import { ADMIN_PATH } from "@/lib/admin-view";
import { pageMetadata } from "@/lib/metadata";
import { adminClient } from "@/lib/supabase-admin";

export const metadata = pageMetadata({ path: `${ADMIN_PATH}/acquisition`, title: "Admin: acquisition", description: "Admin area.", index: false });

async function assessmentCounts(demo: boolean) {
  if (demo) return [
    { channel: "chatgpt", evidence: "tag", landing: "assessment", claim_method: "report", market: "CA", attempts: 1, completions: 1, saves: 1, opens: 1, offers: 1, joins: 0, subscriptions: 0 },
    { channel: "perplexity", evidence: "referrer", landing: "sample", claim_method: "link", market: "US", attempts: 1, completions: 1, saves: 1, opens: 1, offers: 0, joins: 1, subscriptions: 0 },
    { channel: "unknown", evidence: "none", landing: "start", claim_method: "unsaved", market: "unknown", attempts: 1, completions: 0, saves: 0, opens: 0, offers: 0, joins: 0, subscriptions: 0 },
  ];
  const db = adminClient();
  if (!db) return null;
  try {
    const { data, error } = await db.rpc("assessment_acquisition_summary");
    return error ? null : data;
  } catch { return null; }
}

export default async function AdminAcquisition({ searchParams }: PageProps<"/admin/acquisition">) {
  const demo = (await searchParams).demo === "1" && process.env.NODE_ENV === "development";
  const email = demo ? "demo data" : (await requireAdmin()).email;
  const rows = await assessmentCounts(demo);
  return (
    <AdminFrame email={email} title="Acquisition" lead="See where families come from and how far they get from assessment to subscription.">
      <AssessmentAcquisition rows={rows} demo={demo} />
    </AdminFrame>
  );
}

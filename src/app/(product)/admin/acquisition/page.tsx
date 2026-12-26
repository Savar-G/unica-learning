import { AssessmentAcquisition } from "@/components/admin-assessment-acquisition";
import { AdminFrame } from "@/components/admin-frame";
import { requireAdmin } from "@/lib/admin-store";
import { ADMIN_PATH } from "@/lib/admin-view";
import { pageMetadata } from "@/lib/metadata";
import { adminClient } from "@/lib/supabase-admin";

export const metadata = pageMetadata({ path: `${ADMIN_PATH}/acquisition`, title: "Admin: acquisition", description: "Admin area.", index: false });

async function assessmentCounts(demo: boolean) {
  if (demo) return [
    { channel: "chatgpt", evidence: "tag", landing: "/math-assessment/us", claim_method: "link", market: "US", attempts: 1, completions: 1, saves: 1, opens: 1, offers: 0, joins: 1, subscriptions: 0 },
    { channel: "chatgpt", evidence: "tag", landing: "/resources/math-workbook-placement", claim_method: "report", market: "CA", attempts: 1, completions: 1, saves: 1, opens: 1, offers: 1, joins: 0, subscriptions: 1 },
    { channel: "chatgpt", evidence: "tag", landing: "/resources/kumon-alternatives", claim_method: "report", market: "CA", attempts: 16, completions: 13, saves: 11, opens: 10, offers: 8, joins: 1, subscriptions: 5 },
    { channel: "google", evidence: "referrer", landing: "/resources/kumon-cost-bc", claim_method: "existing", market: "CA", attempts: 9, completions: 7, saves: 6, opens: 6, offers: 5, joins: 0, subscriptions: 3 },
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

async function revenueCounts(demo: boolean, lastMonth: boolean) {
  if (demo) return [
    { channel: "chatgpt", evidence: "tag", landing: "/resources/math-workbook-placement", paying_families: 1, first_payments: 1, net_cents: lastMonth ? 7999 : 9999 },
    { channel: "chatgpt", evidence: "tag", landing: "/resources/kumon-alternatives", paying_families: lastMonth ? 2 : 3, first_payments: lastMonth ? 1 : 2, net_cents: lastMonth ? 15998 : 29996 },
    { channel: "google", evidence: "referrer", landing: "/resources/kumon-cost-bc", paying_families: 1, first_payments: 1, net_cents: 7999 },
  ];
  const db = adminClient();
  if (!db) return null;
  try {
    const { data, error } = await db.rpc("assessment_revenue_summary", { p_last_month: lastMonth });
    return error ? null : data;
  } catch { return null; }
}

export default async function AdminAcquisition({ searchParams }: PageProps<"/admin/acquisition">) {
  const query = await searchParams;
  const lastMonth = query.period === "last-month";
  const demo = query.demo === "1" && process.env.NODE_ENV === "development";
  const email = demo ? "demo data" : (await requireAdmin()).email;
  const [rows, revenue] = await Promise.all([assessmentCounts(demo), revenueCounts(demo, lastMonth)]);
  return (
    <AdminFrame email={email} title="Acquisition" lead="See which pages bring families to the free assessment and which lead to payments.">
      <AssessmentAcquisition rows={rows} demo={demo} revenue={revenue} lastMonth={lastMonth} aiOnly={query.source === "ai"} />
    </AdminFrame>
  );
}

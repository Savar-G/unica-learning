import Link from "next/link";
import { AdminFrame } from "@/components/admin-frame";
import { ReportProblem } from "@/components/admin-problem-report";
import { AdminProblems } from "@/components/admin-problems";
import { waitingItems } from "@/lib/admin-health";
import { loadHealth } from "@/lib/admin-health-server";
import { requireAdmin, type AdminSession } from "@/lib/admin-store";
import { showTestFamilies } from "@/lib/admin-test-families-server";
import { DEMO_NOTE, demoRequested } from "@/lib/admin-demo-mode";
import { pageMetadata } from "@/lib/metadata";
import { openLine } from "@/lib/problems";
import { DEMO_WAITING, demoProblems } from "@/lib/problems-demo";
import { loadProblems } from "@/lib/problems-server";

export const metadata = pageMetadata({ path: "/admin/health", title: "Admin: what to fix", description: "Admin area.", index: false });

const readHealth = async (admin: AdminSession) => {
  try { return await loadHealth(admin, await showTestFamilies()); }
  catch (e) { console.error(e instanceof Error ? e.message : e); return null; }
};

export default async function HealthPage({ searchParams }: PageProps<"/admin/health">) {
  const demo = demoRequested(await searchParams);
  const admin = demo ? null : await requireAdmin();
  const now = new Date();
  const [problems, health] = admin ? await Promise.all([loadProblems(admin), readHealth(admin)]) : [demoProblems(now), DEMO_WAITING];
  const waiting = waitingItems(health ?? []);
  return (
    <AdminFrame email={admin?.email ?? "demo data"} title="What to fix" lead={openLine(problems)} actions={<ReportProblem />} testNote={demo && DEMO_NOTE}>
      <AdminProblems problems={problems} now={now.toISOString()} />
      {health === null ? <p className="fx-waiting">What is waiting on us did not load. Refresh this page.</p>
        : waiting.length > 0 && <p className="fx-waiting">Also waiting: {waiting.map((w) => <Link key={w.key} href={w.href} prefetch={false}>{w.text}</Link>)}</p>}
    </AdminFrame>
  );
}

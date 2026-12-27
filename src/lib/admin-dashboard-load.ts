import "server-only";
import { connection } from "next/server";
import { buildDashboard, pickRange, progressTestIds, type Dashboard } from "@/lib/admin-dashboard";
import { demoProgress, demoRows } from "@/lib/admin-demo";
import { progressSnapshot, type ProgressSnapshot } from "@/lib/admin-progress";
import { PROGRESS_MAX, dashboardRows, familyDashboardRows, progressRows, requireAdmin, type AdminSession } from "@/lib/admin-store";
import { showTestFamilies } from "@/lib/admin-test-families-server";

export interface DashboardLoad {
  who: string;
  d: Dashboard;
  progress: ProgressSnapshot;
  query: Record<string, string>;
  demo: boolean;
}

type Query = Record<string, string | string[] | undefined>;
interface DashboardOptions {
  withTests?: boolean;
  families?: (admin: AdminSession, query: Record<string, string>) => Promise<string[]>;
  sendIds?: string[];
  progress?: boolean;
}

export async function loadDashboard(raw: Query, options: DashboardOptions = {}): Promise<DashboardLoad> {
  const { loadProgress, ...dashboard } = await loadDashboardData(raw, options);
  return { ...dashboard, progress: await loadProgress() };
}

export async function loadDashboardData(raw: Query, { withTests, families, sendIds, progress: wantsProgress }: DashboardOptions = {}) {
  await connection();
  const query = Object.fromEntries(Object.entries(raw).flatMap(([k, v]) => (typeof v === "string" && v ? [[k, v]] : []))) as Record<string, string>;
  const demo = query.demo === "1" && process.env.NODE_ENV === "development";
  const now = new Date();
  const options = { withTests: withTests ?? (await showTestFamilies()) };
  if (demo) {
    const rows = demoRows(now);
    return { who: "demo data", d: buildDashboard(rows, pickRange(query.range), now, options), loadProgress: async () => demoProgress(rows, now), query, demo };
  }
  const admin = await requireAdmin();
  const rows = families ? await familyDashboardRows(admin, await families(admin, query), { sendIds }) : await dashboardRows(admin);
  const d = buildDashboard(rows, pickRange(query.range), now, options);
  const loadProgress = async (visibleTests: ReadonlySet<string> = new Set()) => {
    const all = wantsProgress || !!query.family;
    const recent = all || visibleTests.size ? progressTestIds(d.families, PROGRESS_MAX) : [];
    const wanted = all ? recent : recent.filter((id) => visibleTests.has(id));
    return progressSnapshot(wanted.length ? await progressRows(admin, wanted) : new Map(), now);
  };
  return { who: admin.email, d, loadProgress, query, demo };
}

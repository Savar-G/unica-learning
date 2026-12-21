import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { ParentShell } from "@/components/parent-shell";
import { FAMILY_DELETED_PATH } from "@/lib/family-delete";
import { parentDashboard } from "@/lib/parent-dashboard-server";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const dashboard = await parentDashboard();
  if (!dashboard) return children;
  if (dashboard.deletionRequested) redirect(FAMILY_DELETED_PATH);
  return <ParentShell kids={dashboard.children} remembered={dashboard.remembered} pinSet={dashboard.pinSet} timeZoneSaved={dashboard.timeZoneSaved} parent={dashboard.parent}>{children}</ParentShell>;
}

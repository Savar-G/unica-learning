import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { prefetchV2ChildAttempts } from "@/lib/assessment-v2-attempt/account-state-server";
import { parentDashboardAccess } from "@/lib/parent-dashboard-access";
import { LAST_CHILD_COOKIE, pickChild } from "@/lib/parent-shell";
import { pinIsSet } from "@/lib/parent-pin-server";
import { listChildren, readOverview, type ChildView, type OverviewView } from "@/lib/parent-view";
import { parentViewReader } from "@/lib/parent-view-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

export interface ParentDashboard {
  children: ChildView[];
  remembered: string | null;
  pinSet: boolean | null;
  timeZoneSaved: boolean;
  deletionRequested?: boolean;
  parent?: { name: string; email: string };
}

async function deletionRequested(parent: string): Promise<boolean> {
  const { data, error } = await adminClient()?.from("family_deletions").select("reason").eq("parent_id", parent).eq("reason", "request").maybeSingle() ?? { data: null, error: null };
  if (error) console.error("[parent-dashboard] deletion read failed", error.code);
  return !!data;
}

export const parentDashboard = cache(async (): Promise<ParentDashboard | null> => {
  const session = await sessionClient();
  const parent = await parentId(session);
  if (!parent || !(await parentDashboardAccess(parent))) return null;
  try {
    const [children, attempts, pinSet, family, jar] = await Promise.all([
      listChildren(parentViewReader(session, parent, adminClient()), Date.now()),
      prefetchV2ChildAttempts(parent),
      pinIsSet(parent),
      session.from("parents").select("name, email, time_zone, deletion_requested_at").maybeSingle(),
      cookies(),
    ]);
    if (family.error) throw new Error(`parents read: ${family.error.message}`);
    return {
      children: attempts ? children.map((c) => ({ ...c, attemptIds: attempts.filter((a) => a.childId === c.id).map((a) => a.id) })) : children,
      remembered: jar.get(LAST_CHILD_COOKIE)?.value ?? null, pinSet, timeZoneSaved: !!family.data?.time_zone,
      ...(typeof family.data?.name === "string" && typeof family.data.email === "string" ? { parent: { name: family.data.name, email: family.data.email } } : {}),
      deletionRequested: !!family.data?.deletion_requested_at && await deletionRequested(parent),
    };
  } catch (error) {
    console.error("[parent-dashboard] load failed", error instanceof Error ? error.message : "failed");
    return null;
  }
});

export async function dashboardOverview(dashboard: ParentDashboard, addressChild: string | null): Promise<OverviewView | null> {
  const child = pickChild(dashboard.children, addressChild, dashboard.remembered);
  if (!child?.tabs.includes("overview")) return null;
  try {
    const session = await sessionClient();
    const parent = await parentId(session);
    return parent ? await readOverview(parentViewReader(session, parent, adminClient()), child.id, Date.now()) : null;
  } catch (error) {
    console.error("[parent-dashboard] overview load failed", error instanceof Error ? error.message : "failed");
    return null;
  }
}

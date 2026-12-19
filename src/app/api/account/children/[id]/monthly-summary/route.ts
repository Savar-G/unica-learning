import { cookies } from "next/headers";
import { DESK_COOKIE, deskAccess } from "@/lib/desk";
import { renderSlots } from "@/lib/monthly-summary";
import { monthlySummaryResponse } from "@/lib/monthly-summary-server";
import { summaryQuota } from "@/lib/monthly-summary-store";
import { parentDashboardAccess } from "@/lib/parent-dashboard-access";
import { parentViewReader } from "@/lib/parent-view-server";
import { chromiumPrintEngine } from "@/lib/print-engine-chromium";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";
import { fixedTemplateFonts } from "@/lib/workbook-template-fonts";

export const maxDuration = 60;

const slots = renderSlots();

export async function GET(request: Request, ctx: RouteContext<"/api/account/children/[id]/monthly-summary">) {
  const session = await sessionClient();
  const parent = await parentId(session);
  const url = new URL(request.url);
  const deskOpen = deskAccess((await cookies()).get(DESK_COOKIE)?.value, parent).state === "open";
  return monthlySummaryResponse({
    deskOpen,
    parent,
    childId: (await ctx.params).id,
    month: url.searchParams.get("month"),
    now: Date.now(),
    access: (p) => parentDashboardAccess(p),
    reader: (p) => parentViewReader(session, p, adminClient()),
    engine: chromiumPrintEngine,
    fonts: fixedTemplateFonts,
    slots,
    quota: summaryQuota(adminClient()),
    signInUrl: new URL("/sign-in", request.url).toString(),
  });
}

import { isUuid } from "@/lib/assessment-store";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { isReportPrefetch } from "@/lib/report-events";
import { recordReportEvent } from "@/lib/report-events-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

export async function GET(request: Request): Promise<Response> {
  const booking = safeBookingUrl(BOOKING_URL);
  if (!booking) return new Response(null, { status: 404 });

  const key = new URL(request.url).searchParams.get("key");
  if (request.method === "GET" && process.env.REPORT_V2_ENABLED === "on"
    && !isReportPrefetch(request.headers) && isUuid(key)) {
    try {
      const admin = adminClient();
      const parent = admin ? await parentId(await sessionClient()) : null;
      if (admin && parent) await recordReportEvent(admin, parent, key, "report_call_clicked");
    } catch {
      console.error("[report events] call attribution unavailable");
    }
  }

  return new Response(null, {
    status: 303,
    headers: { Location: booking, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

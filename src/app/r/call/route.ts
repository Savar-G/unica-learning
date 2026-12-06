import { isUuid } from "@/lib/assessment-store";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { isReportPrefetch } from "@/lib/report-events";
import { recordReportEvent } from "@/lib/report-events-server";
import { adminClient, parentId, sessionClient } from "@/lib/supabase-auth";

export async function GET(request: Request): Promise<Response> {
  const cleanBooking = safeBookingUrl(BOOKING_URL);
  if (!cleanBooking) return new Response(null, { status: 404 });
  const booking = new URL(cleanBooking);

  const key = new URL(request.url).searchParams.get("key");
  if (request.method === "GET" && process.env.REPORT_V2_ENABLED === "on"
    && !isReportPrefetch(request.headers) && isUuid(key)) {
    try {
      const admin = adminClient();
      const parent = admin ? await parentId(await sessionClient()) : null;
      if (admin && parent && await recordReportEvent(admin, parent, key, "report_call_clicked")
        && booking.hostname === "cal.com" && process.env.CAL_WEBHOOK_SECRET) {
        booking.searchParams.set("metadata[report_key]", key);
      }
    } catch {
      console.error("[report events] call attribution unavailable");
    }
  }

  return new Response(null, {
    status: 303,
    headers: { Location: booking.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

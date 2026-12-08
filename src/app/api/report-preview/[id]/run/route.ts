import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { isUuid } from "@/lib/assessment-store";
import { runWorkbookPreview } from "@/lib/assessment-v2-report/preview-server";

export const maxDuration = 300;

export async function POST(request: Request, { params }: RouteContext<"/api/report-preview/[id]/run">) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response(null, { status: 401 });
  const { id } = await params;
  if (!isUuid(id) || process.env.REPORT_V2_ENABLED !== "on") return new Response(null, { status: 404 });
  after(() => runWorkbookPreview(id));
  return new Response(null, { status: 202 });
}

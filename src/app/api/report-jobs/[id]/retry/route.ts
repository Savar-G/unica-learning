import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { linkOrigin } from "@/lib/account-server";
import { isUuid } from "@/lib/assessment-store";
import { runReportJob } from "@/lib/report-job";
import { reportEmailAllowed } from "@/lib/report-retry-server";

export const maxDuration = 300;

function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function POST(request: Request, ctx: RouteContext<"/api/report-jobs/[id]/retry">) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("Not configured", { status: 503 });
  if (!authorized(request.headers.get("authorization"), secret)) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  let email = false;
  try {
    email = ((await request.json()) as { email?: unknown } | null)?.email === true;
  } catch {
  }
  const origin = linkOrigin(request);
  const assessmentId = id.toLowerCase();
  after(() => runReportJob(assessmentId, origin, { email, failureAlert: false, mayEmail: () => reportEmailAllowed(assessmentId) }));
  return new Response(null, { status: 202 });
}

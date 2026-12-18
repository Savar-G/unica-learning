import { createSentryTunnelRoute } from "@sentry/nextjs/tunnel";
import { sentryDsn } from "@/lib/sentry-options";
import { bareRequest } from "@/lib/sentry-tunnel";

// External (@sentry/core / Vercel Fluid Compute): @sentry/core aborts tunnel requests after 30 s, so cap maxDuration below Fluid Compute's 300 s default.
export const maxDuration = 60;

const tunnel = createSentryTunnelRoute({ allowedDsns: [sentryDsn(process.env)].filter(Boolean) });

export async function POST(request: Request): Promise<Response> {
  const bare = await bareRequest(request).catch(() => null);
  if (!bare) return new Response("Invalid envelope", { status: 400 });
  return tunnel.POST(bare);
}

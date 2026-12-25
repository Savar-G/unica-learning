import { receiveProviderUsage } from "@/lib/openrouter-usage-webhook";
import { insertProviderReceipts } from "@/lib/openrouter-provider-receipts-store";
import { UNICA_WORKSPACE_ID } from "@/lib/openrouter-workspace";

export const runtime = "nodejs";
export const maxDuration = 10;

export async function POST(request: Request): Promise<Response> {
  return receiveProviderUsage(request, {
    secret: process.env.OPENROUTER_USAGE_WEBHOOK_SECRET,
    workspaceId: process.env.OPENROUTER_USAGE_WORKSPACE_ID === UNICA_WORKSPACE_ID ? UNICA_WORKSPACE_ID : undefined,
    write: insertProviderReceipts,
  });
}

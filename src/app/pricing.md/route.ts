import { pricingMarkdown } from "@/lib/ai-summary";

export const dynamic = "force-static";

export function GET() {
  return new Response(pricingMarkdown(), { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
}

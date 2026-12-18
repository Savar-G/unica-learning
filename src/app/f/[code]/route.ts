import { after, NextResponse } from "next/server";
import { flyerDestination, isFlyerCode, isLikelyBot } from "@/lib/flyers";
import { adminClient } from "@/lib/supabase-auth";

export async function GET(request: Request, ctx: RouteContext<"/f/[code]">) {
  const { code: raw } = await ctx.params;
  const code = raw.toLowerCase();
  const to = new URL(isFlyerCode(code) ? flyerDestination(code) : "/", request.url);
  if (isFlyerCode(code) && !isLikelyBot(request.headers.get("user-agent"))) {
    after(async () => {
      const db = adminClient();
      if (!db) return console.error("[flyer] scan not counted: no service client");
      const { error } = await db.from("flyer_scans").insert({ code });
      if (error) console.error("[flyer] scan not counted", code, error.message);
    });
  }
  const res = NextResponse.redirect(to, 302);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

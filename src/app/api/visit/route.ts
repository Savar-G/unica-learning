import { after } from "next/server";
import { adVisitRow, RATE_MAX } from "@/lib/ad-visits";
import { isLikelyBot } from "@/lib/flyers";
import { adminClient } from "@/lib/supabase-auth";

const BODY_MAX = 2048;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const done = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (isLikelyBot(request.headers.get("user-agent")) || request.headers.get("sec-fetch-site") !== "same-origin") return done();
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > BODY_MAX) return done();
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > BODY_MAX) return done();
    body = JSON.parse(text);
  } catch {
    return done();
  }
  const row = adVisitRow(body);
  if (!row) return done();
  after(async () => {
    const db = adminClient();
    if (!db) return console.error("[visit] not counted: no service client");
    try {
      const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
      const recent = await db.from("ad_visits").select("id", { count: "exact", head: true }).gte("visited_at", since);
      if (recent.error) return console.error("[visit] not counted", recent.error.code ?? "", recent.error.message);
      if ((recent.count ?? 0) >= RATE_MAX) return console.error("[visit] not counted: more than", RATE_MAX, "visits in 10 minutes");
      const { error } = await db.from("ad_visits").insert(row);
      if (error && error.code !== "23505") console.error("[visit] not counted", error.code ?? "", error.message);
    } catch (e) {
      console.error("[visit] not counted", e instanceof Error ? e.message : "unknown error");
    }
  });
  return done();
}

import { after } from "next/server";
import { adStepRow, STEP_RATE_MAX } from "@/lib/ad-visit-steps";
import { isLikelyBot } from "@/lib/flyers";
import { adminClient } from "@/lib/supabase-auth";

const BODY_MAX = 1024;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RETRY_MS = 2000;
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
  const row = adStepRow(body);
  if (!row) return done();
  after(async () => {
    const db = adminClient();
    if (!db) return console.error("[visit-step] not counted: no service client");
    try {
      const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
      const recent = await db.from("ad_visit_steps").select("visit_id", { count: "exact", head: true }).gte("stepped_at", since);
      if (recent.error) return console.error("[visit-step] not counted", recent.error.code ?? "", recent.error.message);
      if ((recent.count ?? 0) >= STEP_RATE_MAX) return console.error("[visit-step] not counted: more than", STEP_RATE_MAX, "steps in 10 minutes");
      let { error } = await db.from("ad_visit_steps").insert(row);
      if (error?.code === "23503") {
        await new Promise((r) => setTimeout(r, RETRY_MS));
        ({ error } = await db.from("ad_visit_steps").insert(row));
      }
      if (error && error.code !== "23505") console.error("[visit-step] not counted", error.code ?? "", error.message);
    } catch (e) {
      console.error("[visit-step] not counted", e instanceof Error ? e.message : "unknown error");
    }
  });
  return done();
}

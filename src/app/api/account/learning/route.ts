import { after } from "next/server";
import { isUuid } from "@/lib/assessment-store";
import { rebuildChildProfileNow } from "@/lib/child-profile-server";
import { rebuildLatestProfile } from "@/lib/learner-profile";
import { parseLearning, toRow, type LearningError, type LearningResult } from "@/lib/learning-style";
import { parentId, sessionClient } from "@/lib/supabase-auth";

const fail = (error: LearningError, status: number) => Response.json({ ok: false, error } satisfies LearningResult, { status });

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("bad_json", 415);
  const db = await sessionClient();
  if (!(await parentId(db))) return fail("signed_out", 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("bad_json", 400);
  }
  const child = (body as { child?: unknown } | null)?.child;
  const answers = parseLearning(body);
  if (typeof child !== "string" || !isUuid(child) || !answers) return fail("invalid", 400);

  const updates = toRow(answers);
  const preserve = (body as { preserveInterests?: unknown }).preserveInterests === true;
  const { interests, ...others } = updates;
  const { data, error } = await db.from("children")
    .update({ ...others, ...(preserve ? {} : { interests }), learning_updated_at: new Date().toISOString() })
    .eq("id", child).select("id");
  if (error) return fail("store_failed", 500);
  if (!data?.length) return fail("not_found", 404);
  after(async () => {
    await rebuildLatestProfile(child);
    await rebuildChildProfileNow(child);
  });
  return Response.json({ ok: true } satisfies LearningResult);
}

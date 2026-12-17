import { cookies } from "next/headers";
import { after } from "next/server";
import { codeProof } from "@/lib/family-delete-code";
import { FAMILY_DELETED_PATH, PLANS_STOPPED_COOKIE, requestFamilyDelete } from "@/lib/family-delete";
import { familyDeleteAlert, finishFamilyDelete, stripeFamilyPlans, supabaseDeleteCodes, supabaseDeleteStore } from "@/lib/family-delete-server";
import { familyRetryTime } from "@/lib/family-time-server";
import { planManagementAccess } from "@/lib/parent-dashboard-access";
import { LAST_CHILD_COOKIE } from "@/lib/parent-shell";
import { stripe } from "@/lib/stripe";
import { adminClient, sessionClient } from "@/lib/supabase-auth";

export const maxDuration = 120;

const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const STATUS = { invalid: 400, wrong_code: 403, code_ended: 403, protected: 403, not_found: 404, busy: 409, plan_start: 409, locked: 429, not_finished: 502, unavailable: 503 } as const;

async function endEverySession(db: Awaited<ReturnType<typeof sessionClient>>): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await db.auth.signOut({ scope: "global" });
      if (!error) return true;
      console.error("[family-delete] sign-out failed", error.code ?? error.status ?? "failed");
    } catch (e) {
      console.error("[family-delete] sign-out failed", e instanceof Error ? e.message : "failed");
    }
  }
  return false;
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403, { ok: false, error: "forbidden" });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { ok: false, error: "bad_json" });
  const db = await sessionClient();
  const { data } = await db.auth.getUser();
  const user = data.user;
  if (!user?.email) return reply(401, { ok: false, error: "signed_out" });
  if (!(await planManagementAccess(user.id))) return reply(404, { ok: false, error: "not_found" });
  let body: unknown;
  try { body = await request.json(); } catch { return reply(400, { ok: false, error: "invalid" }); }
  const service = adminClient();
  const s = stripe();
  if (!service || !s) return reply(503, { ok: false, error: "unavailable" });

  const parent = user.id.toLowerCase();
  let result;
  try {
    result = await requestFamilyDelete(parent, body, codeProof(supabaseDeleteCodes(service), parent, user.email), { store: supabaseDeleteStore(service), plans: stripeFamilyPlans(service, s) });
  } catch (e) {
    console.error("[family-delete] request failed", e instanceof Error ? e.message : "failed");
    return reply(503, { ok: false, error: "unavailable" });
  }
  if (!result.ok) {
    if (result.error === "locked") return reply(429, { ...result, ...await familyRetryTime(db, result.retryAt) });
    if (result.error === "not_finished" && result.plansStopped > 0) {
      const plansStopped = result.plansStopped;
      after(() => familyDeleteAlert(parent, { plansStopped, state: "not_queued" }));
    }
    if (result.error === "plan_start") {
      const plansStopped = result.plansStopped;
      after(() => familyDeleteAlert(parent, { plansStopped, state: "plan_start" }));
    }
    return reply(STATUS[result.error], result);
  }

  await endEverySession(db);
  const jar = await cookies();
  for (const { name } of jar.getAll()) if (/^sb-.+-auth-token/.test(name)) jar.delete(name);
  jar.set({ name: LAST_CHILD_COOKIE, value: "", path: "/account", maxAge: 0 });
  jar.set({ name: PLANS_STOPPED_COOKIE, value: "1", path: FAMILY_DELETED_PATH, maxAge: 24 * 3600, httpOnly: true, secure: true, sameSite: "lax" });
  const plansStopped = result.plansStopped;
  after(() => finishFamilyDelete(parent, plansStopped));
  return reply(200, { ok: true });
}

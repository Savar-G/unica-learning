import { assessmentV2Access } from "@/lib/assessment-v2-attempt/access-server";
import { readJsonBody, v2Closed, v2Json } from "@/lib/assessment-v2-attempt/http";
import { gradeIsLive, placementLiveGrades } from "@/lib/assessment-v2-attempt/live-levels";
import { isV2Grade } from "@/lib/assessment-v2-attempt/service";
import { findUnknownKeysDeep, isValidEmail } from "@/lib/input-validation";
import { activeSignupPromoCode, promoCodeProblem } from "@/lib/signup-promo";
import { signupPauseCutoff, signupPauseState } from "@/lib/signup-pause-server";
import { adminClient } from "@/lib/supabase-auth";

const failed = (status: number) => v2Json({ ok: false }, status);

export async function POST(request: Request) {
  const access = await assessmentV2Access();
  if (!access.open) return v2Closed();
  const cutoff = signupPauseCutoff();
  if (cutoff !== null && await signupPauseState(access.parentId, { db: adminClient(), cutoff }) !== "open") return v2Closed();
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return failed(415);
  const body = await readJsonBody(request);
  if (!body.ok) return failed(body.status);
  const { email, grade, promoCode } = body.value;
  if (!isV2Grade(grade) || typeof email !== "string" || !isValidEmail(email)
    || (promoCode !== undefined && typeof promoCode !== "string")
    || findUnknownKeysDeep(body.value, { email: "primitive", grade: "primitive", promoCode: "primitive" }).length) return failed(400);

  const grades = placementLiveGrades();
  if (!grades) return failed(503);
  if (gradeIsLive(grade, grades)) return failed(409);

  const at = Date.now();
  const promoProblem = promoCodeProblem(promoCode ?? "", at);
  if (promoProblem) return v2Json({ ok: false, promoProblem }, 422);
  const code = activeSignupPromoCode(promoCode, at);

  const db = adminClient();
  if (!db) return failed(503);
  const { data, error } = await db.rpc("join_assessment_waitlist", {
    p_email: email.trim().toLowerCase(), p_grade: grade, ...(code && { p_promo_code: code }),
  });
  if (error || data === null) return failed(503);
  return data ? v2Json({ ok: true }) : failed(429);
}

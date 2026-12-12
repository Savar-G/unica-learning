import { readJsonBody, v2Error, v2Json } from "@/lib/assessment-v2-attempt/http";
import { claimV2Session } from "@/lib/assessment-v2-attempt/server";
import { sameOrigin } from "@/lib/desk-server";
import { findUnknownKeysDeep } from "@/lib/input-validation";
import { storeParentMobile } from "@/lib/parent-mobile-server";
import { normalizePhone } from "@/lib/phone-number";
import { adminClient } from "@/lib/supabase-auth";

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return v2Json({ error: "forbidden" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return v2Json({ error: "bad_json" }, 415);
  const body = await readJsonBody(request);
  if (!body.ok) return v2Error(body);
  const { mobile, onlyIfMissing } = body.value;
  const normalized = normalizePhone(mobile);
  if (!normalized || typeof onlyIfMissing !== "boolean" || findUnknownKeysDeep(body.value, { mobile: "primitive", onlyIfMissing: "primitive" }).length) {
    return v2Json({ error: "invalid_mobile" }, 400);
  }
  const admin = adminClient();
  if (!admin) return v2Json({ error: "store_failed" }, 503);
  const who = await claimV2Session();
  if (!who.parentId) return v2Json({ error: "signed_out" }, 401);
  if (!who.emailVerified || who.restricted) return v2Json({ error: "forbidden" }, 403);
  const saved = await storeParentMobile(admin, who.parentId, normalized, onlyIfMissing);
  return saved ? v2Json({ mobile: saved }) : v2Json({ error: "store_failed" }, 503);
}

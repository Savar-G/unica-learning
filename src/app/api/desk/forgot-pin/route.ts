import { familyRetryTime } from "@/lib/family-time-server";
import type { RetryTime } from "@/lib/family-time";
import { NextResponse } from "next/server";
import { closeDesk, passwordProver } from "@/lib/desk-server";
import { resetForgottenPin, serverPins, type ForgotPinResult } from "@/lib/parent-pin-server";
import { sessionClient } from "@/lib/supabase-auth";

export async function POST(request: Request) {
  const reply = (status: number, body: ForgotPinResult & RetryTime) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415, { ok: false, error: "bad_json" });
  const db = await sessionClient();
  const { data } = await db.auth.getUser();
  const user = data.user;
  if (!user?.email) return reply(401, { ok: false, error: "signed_out" });
  const body = await request.json().catch(() => null);
  const { status, result } = await resetForgottenPin(user.id, body, passwordProver(user.id, user.email), serverPins());
  const response = reply(status, { ...result, ...(!result.ok && result.error === "locked" ? await familyRetryTime(db, result.retryAt) : {}) });
  if (result.ok) closeDesk(response);
  return response;
}

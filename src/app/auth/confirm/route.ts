import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/sign-in-link";
import { sessionClient } from "@/lib/supabase-auth";

// External (Supabase Auth): unlike PKCE codes bound to the requesting browser's verifier cookie, token_hash works cross-device.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const { error } = tokenHash && params.get("type") === "recovery"
    ? await (await sessionClient()).auth.verifyOtp({ type: "recovery", token_hash: tokenHash })
    : { error: new Error("bad link") };
  if (error) return NextResponse.redirect(new URL("/sign-in/reset?expired=1", request.url), 303);
  return NextResponse.redirect(new URL(safeNext(params.get("next")), request.url), 303);
}

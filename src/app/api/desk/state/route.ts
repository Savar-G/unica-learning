import { cookies } from "next/headers";
import { DESK_COOKIE, DESK_GATE, deskAccess } from "@/lib/desk";
import { sessionClient } from "@/lib/supabase-auth";

export async function GET() {
  const { data, error } = await (await sessionClient()).auth.getClaims();
  const known = !error || error.name === "AuthSessionMissingError";
  const open = DESK_GATE[deskAccess((await cookies()).get(DESK_COOKIE)?.value, data?.claims.sub ?? null, known).state].page !== "pass";
  return Response.json({ open }, { headers: { "Cache-Control": "no-store" } });
}

import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import type { Database } from "@/lib/database";
import { DESK_COOKIE, lockCookie } from "@/lib/desk";
import type { ProvePassword } from "@/lib/parent-pin";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/supabase-public";

export function openDesk(response: NextResponse, parentId: string, childId: string) {
  response.cookies.set(DESK_COOKIE, lockCookie(parentId, childId), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 30 * 24 * 60 * 60,
  });
}

export function closeDesk(response: NextResponse) {
  response.cookies.delete({ name: DESK_COOKIE, path: "/" });
}

export const sameOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(request.url).origin;
};

export function passwordProver(parentId: string, email: string): ProvePassword {
  return async (password) => {
    const auth = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }).auth;
    const { data, error } = await auth.signInWithPassword({ email, password }).catch((e: unknown) => ({ data: null, error: e as { code?: string; status?: number } }));
    if (error) {
      if (error.code === "invalid_credentials") return "wrong";
      console.error("[desk] password check failed", error.status, error.code);
      return "unavailable";
    }
    await auth.signOut({ scope: "local" }).catch(() => {});
    return data?.user?.id === parentId ? "ok" : "wrong";
  };
}

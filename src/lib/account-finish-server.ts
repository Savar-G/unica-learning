import "server-only";
import { randomBytes } from "node:crypto";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import type { sessionClient } from "@/lib/supabase-auth";

type Session = Awaited<ReturnType<typeof sessionClient>>;

// The access token has already been checked by getUser. These methods prove control of the email.
const PROVED = new Set(["otp", "magiclink", "recovery", "email/signup", "invite", "oauth"]);

export function hasFamilyFinishProof(jwt: string): boolean {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));
    return Array.isArray(claims?.amr) && claims.amr.some((entry: { method?: unknown } | null) =>
      typeof entry?.method === "string" && PROVED.has(entry.method));
  } catch {
    return false;
  }
}

/** Replace a password that may predate verification. Auth keeps this session and revokes the others. */
export function clearUnprovedPassword(session: Session) {
  return session.auth.updateUser({ password: `${randomBytes(32).toString("base64url")}aA1!` });
}

/** An overlapping Auth password change can end the session before the family write. */
export async function checkFamilyFinishSession(session: Session, userId: string) {
  const { data: { user }, error } = await session.auth.getUser();
  if (error && !isAuthSessionMissingError(error)) {
    console.error("[account] session check failed", error.code, error.message);
    return "store_failed";
  }
  return user?.id === userId ? "verified" : "signed_out";
}

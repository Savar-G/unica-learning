import "server-only";
import { signupPauseAt, signupPauseCutoff } from "@/lib/signup-pause-server";
import { userAgent } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type { ChildInput } from "@/lib/account";
import { SITE_URL } from "@/lib/metadata";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { emailConfigProblem, sendEmail } from "@/lib/email-delivery";
import { LINK_TTL_MS, MAX_LINKS_PER_HOUR, linkEmail, newToken, startPath } from "@/lib/sign-in-link";
import { phoneWelcomeEmail, welcomeEmail } from "@/lib/founder-emails";

export type Admission = { status: "created"; child: string; createdAt: string | null } | { status: "exists" | "busy" | "unavailable" | "failed" };

export async function createFamily(
  admin: SupabaseClient<Database>,
  id: string,
  parent: { name: string; email: string; phone: string; source: Record<string, string> },
  child: ChildInput,
): Promise<Admission> {
  const { data, error } = await admin.rpc("create_family", {
    ...(child.interests?.length && { p_interests: child.interests }),
    p_parent: id, p_name: parent.name, p_email: parent.email, p_postal: null, p_source: parent.source,
    p_child_name: child.firstName, p_child_grade: child.grade, p_child_province: child.province, p_phone: parent.phone,
  });
  if (error) {
    console.error("[account] create_family failed", error.code);
    return { status: "failed" };
  }
  const result = (data ?? {}) as { status?: unknown; child?: unknown; created_at?: unknown };
  if (result.status === "created" && typeof result.child === "string") {
    return { status: "created", child: result.child, createdAt: typeof result.created_at === "string" ? result.created_at : null };
  }
  if (result.status === "exists" || result.status === "busy" || result.status === "unavailable") {
    if (result.status === "busy") console.error("[account] family cap reached");
    return { status: result.status };
  }
  console.error("[account] create_family answered", JSON.stringify(result).slice(0, 200));
  return { status: "failed" };
}

export type FinishClaim = "claimed" | "exists" | "busy" | "failed";

export const FINISH_WAIT = { tries: 20, stepMs: 300 } as const;

export async function claimFamilyFinish(admin: SupabaseClient<Database>, user: string, claim: string, wait: { tries: number; stepMs: number } = FINISH_WAIT): Promise<FinishClaim> {
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await admin.rpc("claim_family_finish", { p_user: user, p_claim: claim });
    if (error) {
      console.error("[account] claim_family_finish failed", error.code, error.message);
      return "failed";
    }
    if (data === "claimed" || data === "exists") return data;
    if (data !== "busy") {
      console.error("[account] claim_family_finish answered", JSON.stringify(data).slice(0, 200));
      return "failed";
    }
    if (attempt >= wait.tries) return "busy";
    await new Promise((r) => setTimeout(r, wait.stepMs));
  }
}

export async function releaseFamilyFinish(admin: SupabaseClient<Database>, user: string, claim: string): Promise<void> {
  try {
    const { error } = await admin.rpc("release_family_finish", { p_user: user, p_claim: claim });
    if (error) console.error("[account] release_family_finish failed", error.code, error.message);
  } catch (e) {
    console.error("[account] release_family_finish failed", e instanceof Error ? e.message : e);
  }
}

export const isPhone = (headers: Headers) => userAgent({ headers }).device.type === "mobile";

export async function sendWelcome(p: { name: string; email: string; childName: string; childId: string; origin: string; parentId?: string }): Promise<void> {
  const email = welcomeEmail({ parentName: p.name, childName: p.childName, url: `${p.origin}${startPath(p.childId)}` });
  const outcome = await sendEmail({ sender: { to: "parent", from: "results-founders" }, to: p.email, replyTo: SUPPORT_EMAIL, ...email, log: { kind: "signup_welcome", parentId: p.parentId ?? null, childId: p.childId } });
  if (outcome.status !== "sent") console.error("[account] welcome email failed", outcome.status, outcome.error);
}

export function linkOrigin(request: Request): string {
  return process.env.VERCEL_ENV === "production" ? SITE_URL : new URL(request.url).origin;
}

export type SendLinkResult = "sent" | "not_found" | "too_many" | "failed";

export async function sendSignInLink(admin: SupabaseClient<Database>, parentId: string, childId: string, origin: string, { welcome = false }: { welcome?: boolean } = {}): Promise<SendLinkResult> {
  const cutoff = signupPauseCutoff();
  if (cutoff !== null && !Number.isFinite(cutoff)) return "failed";
  const [{ data: parent, error: parentError }, { data: child, error: childError }] = await Promise.all([
    admin.from("parents").select("name, email, created_at").eq("id", parentId).maybeSingle(),
    admin.from("children").select("first_name").eq("id", childId).eq("parent_id", parentId).maybeSingle(),
  ]);
  if (parentError || childError) return "failed";
  if (!parent || !child) return "not_found";
  const pause = signupPauseAt(cutoff, parent.created_at);
  if (pause === "unavailable") return "failed";
  if (pause === "paused") return "not_found";
  if (emailConfigProblem()) {
    console.error("[account] RESEND_API_KEY or EMAIL_FROM is not set");
    return "failed";
  }

  const { token, hash } = newToken();
  const { data: issued, error } = await admin.rpc("issue_sign_in_link", {
    p_parent: parentId, p_child: childId, p_token_hash: hash, p_max: MAX_LINKS_PER_HOUR, p_ttl_seconds: LINK_TTL_MS / 1000,
  });
  if (error) {
    console.error("[account] link issue failed", error.code, error.message);
    return "failed";
  }
  if (issued === "not_found") return "not_found";
  if (issued === "too_many") return "too_many";
  if (issued !== "created") {
    console.error("[account] issue_sign_in_link answered", JSON.stringify(issued).slice(0, 200));
    return "failed";
  }

  const url = `${origin}/sign-in/link?t=${token}`;
  const link = { parentName: parent.name, childName: child.first_name, url };
  const email = welcome ? phoneWelcomeEmail(link) : linkEmail(link);
  const outcome = await sendEmail({ sender: { to: "parent", from: "results-founders" }, to: parent.email, replyTo: SUPPORT_EMAIL, ...email, log: { kind: welcome ? "phone_welcome" : "sign_in_link", parentId } });
  if (outcome.status !== "sent") {
    console.error("[account] link email failed", outcome.status, outcome.error);
    return "failed";
  }
  return "sent";
}

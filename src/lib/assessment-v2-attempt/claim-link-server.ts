// The Supabase side of the save link (claim-link.ts): the Auth calls and the deps, with the secret key. The session start
// spends an admin-made recovery token at once (as /auth/confirm does for the reset email; Supabase sends no email for
// it). A recovery token is only used to start the session, after the database has resolved the user and saved the report.
// Logs hold only error codes, never the address or a token.
import "server-only";
import { claimFamilyFinish, releaseFamilyFinish } from "@/lib/account-server";
import { adminClient, sessionClient } from "@/lib/supabase-auth";
import type { ClaimLinkDeps, LinkAuth, LinkAuthUser } from "./claim-link";
import { supabaseClaimV2Store } from "./claim-store";
import { supabaseReportClaimStore } from "./report-claim-store";
import { supabaseAssessmentV2Store } from "./supabase-store";

const userOf = (user: { id: string; email?: string | null } | null | undefined): LinkAuthUser | null =>
  user?.email ? { id: user.id.toLowerCase(), email: user.email } : null;

/** The Auth seam with the secret key and this request's session cookies. */
export function supabaseLinkAuth(admin: NonNullable<ReturnType<typeof adminClient>>): LinkAuth {
  return {
    async signedIn() {
      const { data: { user } } = await (await sessionClient()).auth.getUser();
      return userOf(user);
    },
    async createConfirmedUser(email, linkTokenHash) {
      const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, app_metadata: { assessment_v2_report_claim: linkTokenHash } });
      if (error) {
        if (error.code === "email_exists" || error.code === "user_already_exists") return "exists";
        throw new Error(`assessment v2 link: create user failed (${error.code ?? error.status})`);
      }
      return userOf(data.user);
    },
    takeFinish: (id, claim) => claimFamilyFinish(admin, id, claim),
    releaseFinish: (id, claim) => releaseFamilyFinish(admin, id, claim),
    async signOutHere() {
      await (await sessionClient()).auth.signOut({ scope: "local" });
    },
    async sessionLinkFor(email) {
      const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
      const tokenHash = data.properties?.hashed_token;
      if (error || !tokenHash || !data.user) {
        if (error) console.error("[assessment-v2] link sign-in token failed", error.code ?? error.status);
        return null;
      }
      return { userId: data.user.id.toLowerCase(), tokenHash };
    },
    async verifySessionLink(tokenHash) {
      const { data, error } = await (await sessionClient()).auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
      if (error) console.error("[assessment-v2] link sign-in failed", error.code ?? error.status);
      return error ? null : data.user?.id.toLowerCase() ?? null;
    },
  };
}

/** The save link's deps, or null when the secret key is not set. */
export function claimLinkServerDeps(): ClaimLinkDeps | null {
  const admin = adminClient();
  if (!admin) return null;
  return {
    store: supabaseReportClaimStore(admin),
    claimStore: supabaseClaimV2Store(admin, supabaseAssessmentV2Store(admin)),
    auth: supabaseLinkAuth(admin),
    now: Date.now,
  };
}

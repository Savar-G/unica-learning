// The Supabase side of the save link (claim-link.ts): the Auth calls and the deps, with the secret key. The session start
// spends an admin-made recovery token at once (as /auth/confirm does for the reset email; Supabase sends no email for
// it). A recovery token, unlike a magic link, is never made for an address with no user, so neither the user lookup nor
// the session step can create an Auth user. Logs hold only error codes, never the address or a token.
import "server-only";
import { randomBytes } from "node:crypto";
import { claimFamilyFinish, releaseFamilyFinish } from "@/lib/account-server";
import { adminClient, sessionClient } from "@/lib/supabase-auth";
import type { ClaimLinkDeps, LinkAuth, LinkAuthUser } from "./claim-link";
import { supabaseClaimV2Store } from "./claim-store";
import { supabaseReportClaimStore } from "./report-claim-store";
import { supabaseAssessmentV2Store } from "./supabase-store";

/** A password that nobody knows, as /api/account/finish makes it. */
const unknownPassword = () => `${randomBytes(32).toString("base64url")}aA1!`;

const userOf = (user: { id: string; email?: string | null } | null | undefined): LinkAuthUser | null =>
  user?.email ? { id: user.id.toLowerCase(), email: user.email } : null;

/** The Auth seam with the secret key and this request's session cookies. */
export function supabaseLinkAuth(admin: NonNullable<ReturnType<typeof adminClient>>): LinkAuth {
  return {
    async signedIn() {
      const { data: { user } } = await (await sessionClient()).auth.getUser();
      return userOf(user);
    },
    async createConfirmedUser(email) {
      const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
      if (error) {
        if (error.code === "email_exists" || error.status === 422) return "exists";
        throw new Error(`assessment v2 link: create user failed (${error.code ?? error.status})`);
      }
      return userOf(data.user);
    },
    async findUser(email) {
      // generateLink answers with the user of the address. Type "recovery" refuses an address with no user (a magic link
      // would make one), so a user that moved away since createUser said "exists" is not replaced by a new one.
      const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
      if (error) {
        if (error.code === "user_not_found" || error.status === 404) return null;
        throw new Error(`assessment v2 link: find user failed (${error.code ?? error.status})`);
      }
      return userOf(data.user);
    },
    async userById(id) {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error) throw new Error(`assessment v2 link: read user failed (${error.code ?? error.status})`);
      return userOf(data.user);
    },
    async lockHalfSignup(id) {
      // An admin password change ends every session of the user, so no earlier session reaches the new family.
      const { error } = await admin.auth.admin.updateUserById(id, { password: unknownPassword(), email_confirm: true });
      if (error) console.error("[assessment-v2] link half signup lock failed", error.code ?? error.status);
      return !error;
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

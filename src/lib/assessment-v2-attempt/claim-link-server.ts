// The Supabase side of the save link (claim-link.ts): the Auth calls and the deps, with the secret key. The session start
// is the one of /api/account/sign-in-link/use (a magic link made and verified at once; Supabase sends no email for it).
// Logs hold only error codes, never the address or a token.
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
      // generateLink answers with the user of the address; it is called only after createUser said the user exists.
      const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
      if (error) throw new Error(`assessment v2 link: find user failed (${error.code ?? error.status})`);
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
    async startSession(email, signOutFirst) {
      const session = await sessionClient();
      if (signOutFirst) await session.auth.signOut({ scope: "local" });
      const generated = await admin.auth.admin.generateLink({ type: "magiclink", email });
      const tokenHash = generated.data.properties?.hashed_token;
      const { error } = tokenHash ? await session.auth.verifyOtp({ type: "email", token_hash: tokenHash }) : { error: generated.error ?? new Error("no link") };
      if (error) console.error("[assessment-v2] link sign-in failed", "code" in error ? error.code : "no_link");
      return !error;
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

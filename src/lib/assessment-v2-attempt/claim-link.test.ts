import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CHILDREN } from "@/lib/account";
import { referrerPolicyFor } from "@/lib/referrer-policy";
import { claimLinkPage, claimLinkReadRoute, claimLinkUseRoute, redeemClaimLink, type ClaimLinkDeps, type FinishHold, type LinkAuth, type LinkAuthUser } from "./claim-link";
import { BC, DAY, GOALS, LINK_SECRET, reportClaimEnv } from "./report-claim.fixtures";
import { supabaseReportClaimStore } from "./report-claim-store";
import { reportClaimLinkToken } from "./report-email";
import { sendAttemptReport } from "./report-send";
import { codePointLength, linkPageCopy, parentNameOf, saveLinkTokenOf, PARENT_NAME_MAX, PARENT_NAME_MIN, type ClaimLinkPage, type LinkPageError } from "./save-page";
import type { AssessmentV2Db } from "./supabase-store";

const ORIGIN = "https://unicalearning.com";
const EMAIL = "priya@family.ca";

/**
 * Supabase Auth in memory: users by email, this device's session, the finish claims, and every call that changes state.
 * Like Supabase, a sign-in token is made for whichever user has the address now, and no call here ever makes a user
 * except createConfirmedUser.
 */
function fakeAuth(reports: ReturnType<typeof reportClaimEnv>["reports"]) {
  const users = new Map<string, LinkAuthUser & { confirmed: boolean }>();
  const state = { session: null as LinkAuthUser | null, finishBusy: false, sessionFails: false, verifyAs: null as string | null };
  const held = new Set<string>();
  const log: string[] = [];
  const add = (email: string, confirmed = true) => {
    const user = { id: randomUUID(), email, confirmed };
    users.set(email, user);
    reports.authEmails.set(user.id, email);
    if (!confirmed) reports.unconfirmed.add(user.id);
    return user;
  };
  const byId = (id: string) => [...users.values()].find((u) => u.id === id && reports.authEmails.has(id)) ?? null;
  const auth: LinkAuth = {
    signedIn: async () => state.session && byId(state.session.id) ? state.session : null,
    async createConfirmedUser(email) {
      const previous = users.get(email);
      if (previous && reports.authEmails.has(previous.id)) return "exists";
      log.push("create");
      const user = add(email);
      return { id: user.id, email };
    },
    async takeFinish(id): Promise<FinishHold> {
      if (state.finishBusy) return "busy";
      if (reports.parents.has(id)) return "exists";
      if (held.has(id)) return "busy";
      held.add(id);
      return "claimed";
    },
    releaseFinish: async (id) => void held.delete(id),
    async signOutHere() {
      log.push("signout");
      state.session = null;
    },
    async sessionLinkFor(email) {
      const user = users.get(email);
      if (state.sessionFails || !user) return null;
      return { userId: user.id, tokenHash: `token-of-${user.id}` };
    },
    async verifySessionLink(tokenHash) {
      const user = byId(state.verifyAs ?? tokenHash.replace("token-of-", ""));
      if (!user) return null;
      log.push(`session ${user.email}`);
      state.session = { id: user.id, email: user.email };
      return user.id;
    },
  };
  return { auth, users, state, held, log, add };
}

let env: ReturnType<typeof reportClaimEnv>;
let fake: ReturnType<typeof fakeAuth>;
let deps: ClaimLinkDeps;

/** A finished test whose report went to `email` with a save link; the link's token. */
async function emailed(email = EMAIL, firstName = "Asha") {
  const attempt = env.seed();
  const { token } = reportClaimLinkToken(LINK_SECRET, attempt.id, email.toLowerCase());
  const done = await sendAttemptReport({
    attemptId: attempt.id, token: attempt.token, session: { parentId: null, emailVerified: false, email: null },
    body: { email, firstName, region: BC, goals: GOALS }, origin: ORIGIN,
    claimStore: env.reports.claimStore, reportStore: env.reports, tokenView: async () => null, accountView: async () => null, now: () => env.clock.now,
    linkSecret: LINK_SECRET, afterResponse: () => {},
    send: async () => ({ status: "sent", emailId: "e" }),
  });
  expect(done).toMatchObject({ ok: true, path: "link" });
  return { attempt, token };
}

/** Everything a click could change. */
const snapshot = () => JSON.stringify({
  pending: [...env.reports.pending.entries()], parents: [...env.reports.parents.entries()], children: [...env.claims.children.entries()],
  attempts: [...env.attempts.attempts.entries()], users: [...fake.users.entries()], session: fake.state.session, log: fake.log,
});

/** A known family: the Auth user, its parent row and its children by first name. */
function family(email: string, children: readonly string[] = []) {
  const user = fake.add(email);
  env.reports.parents.set(user.id, { id: user.id, name: "Priya", email, createdAt: new Date(env.clock.now - DAY).toISOString() });
  return { user, kids: children.map((n) => env.addChild(user.id, n)) };
}

function reset() {
  env = reportClaimEnv();
  fake = fakeAuth(env.reports);
  deps = { store: env.reports, claimStore: env.reports.claimStore, auth: fake.auth, now: () => env.clock.now };
}
beforeEach(reset);

describe("the save page", () => {
  it("RC-17: opening the page changes nothing, in every state", async () => {
    const { token } = await emailed();
    const used = await emailed("other@family.ca");
    fake.add("other@family.ca");
    await redeemClaimLink({ token: used.token, name: "Ravi" }, deps);
    fake.state.session = null;
    for (const t of [token, used.token, "x".repeat(43), "not a token", undefined]) {
      const before = snapshot();
      await claimLinkPage(t, deps);
      expect(snapshot()).toBe(before);
    }
  });

  it("asks the parent's name only when no account has the email, and warns when another account is signed in here", async () => {
    const { token } = await emailed();
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "open", firstName: "Asha", needsName: true, otherSignedIn: false });
    const { user } = family(EMAIL);
    fake.state.session = fake.add("someone@else.ca");
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "open", firstName: "Asha", needsName: false, otherSignedIn: true });
    fake.state.session = { ...user, email: "Priya@Family.ca" };
    expect(await claimLinkPage(token, deps)).toMatchObject({ otherSignedIn: false });
  });

  it("says a link expired after its time, and does not know a malformed or replaced link", async () => {
    const { token, attempt } = await emailed();
    expect(await claimLinkPage("short", deps)).toEqual({ kind: "unknown" });
    env.clock.now += 7 * DAY;
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "link_expired" });
    env.clock.now -= 7 * DAY;
    await sendAttemptReport({
      attemptId: attempt.id, token: attempt.token, session: { parentId: null, emailVerified: false, email: null }, body: { email: "fixed@family.ca", firstName: "Asha", region: BC, goals: GOALS },
      origin: ORIGIN, claimStore: env.reports.claimStore, reportStore: env.reports, tokenView: async () => null, accountView: async () => null, now: () => env.clock.now,
      linkSecret: LINK_SECRET, afterResponse: () => {},
      send: async () => ({ status: "sent", emailId: "e" }),
    });
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "unknown" });
  });

  it("reads the token from the fragment only", () => {
    expect(saveLinkTokenOf("#t=abc_-1")).toBe("abc_-1");
    expect(saveLinkTokenOf("t=abc")).toBe("abc");
    expect(saveLinkTokenOf("")).toBeNull();
    expect(saveLinkTokenOf("#x=abc")).toBeNull();
    expect(saveLinkTokenOf("#t=")).toBeNull();
  });
});

// Review finding 9 (class: a page state whose next step leads nowhere). Every state the page can show, with each refusal
// a press can bring, offers one step that works: the form, the report, sign-in with no other account signed in, a new
// test, or us. "Sign in" is never offered while another account is signed in (it would open that account, where the
// report is not, and answer 404).
describe("the save page's next step", () => {
  const ATTEMPT = randomUUID();
  const PAGES: ClaimLinkPage[] = [
    { kind: "open", firstName: "Asha", needsName: true, otherSignedIn: false },
    { kind: "open", firstName: "Asha", needsName: false, otherSignedIn: true },
    { kind: "used", attemptId: ATTEMPT, signedIn: "owner" },
    { kind: "used", attemptId: ATTEMPT, signedIn: "other" },
    { kind: "used", attemptId: ATTEMPT, signedIn: "none" },
    { kind: "link_expired" },
    { kind: "unknown" },
  ];
  const ERRORS: (LinkPageError | null)[] = [null, "unknown", "used", "link_expired", "name_required", "busy", "unavailable", "too_many_children", "email_mismatch", "failed", "signin_failed"];
  const WORKING = [/^\/start\/test$/, new RegExp(`^/account/report/${ATTEMPT}$`), new RegExp(`^/sign-in\\?next=${encodeURIComponent(`/account/report/${ATTEMPT}`)}$`), /^mailto:/];

  it.each(PAGES.flatMap((page) => ERRORS.map((error) => [page, error] as const)))("%j after %s leads somewhere that works", (page, error) => {
    const copy = linkPageCopy(page, error);
    expect(copy.form || copy.action !== null).toBe(true);
    if (copy.action?.kind === "link") {
      const href = copy.action.href;
      expect(WORKING.some((re) => re.test(href))).toBe(true);
    }
    if (page.kind === "used" && page.signedIn === "other") {
      expect(copy.action).toEqual({ kind: "sign_out", then: `/sign-in?next=${encodeURIComponent(`/account/report/${ATTEMPT}`)}`, label: "Sign out and sign in" });
    }
    if (page.kind === "used" && page.signedIn === "none") expect(copy.action).toMatchObject({ kind: "link", label: "Sign in" });
    if (page.kind === "open" && error === "unavailable") {
      expect(copy).toMatchObject({ form: false, action: { kind: "link", label: "Write to us" } });
      expect(copy.alert).toContain("This account is being deleted");
    }
    if (page.kind === "open" && error !== "unavailable") expect(copy.form).toBe(true);
  });

  it("maps the family write fence (55000) of a family being deleted to unavailable, not to a retry", async () => {
    const db = { rpc: async () => ({ data: null, error: { code: "55000", message: "family_unavailable" } }) } as unknown as AssessmentV2Db;
    const store = supabaseReportClaimStore(db);
    expect(await store.claimByLink({ linkTokenHash: "a".repeat(64), userId: randomUUID(), userEmail: EMAIL, now: new Date().toISOString(), maxChildren: 5, parentName: null, familyCap: 20 }))
      .toEqual({ status: "unavailable" });
  });

  it("answers unavailable for a known family being deleted, with nothing written and the link open", async () => {
    const { user } = family(EMAIL, ["Kai"]);
    // The link went out before the deletion request (a send after it is refused, finding 6).
    const { token, attempt } = await emailed();
    env.reports.deletions.add(user.id);
    const before = snapshot();
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "refused", error: "unavailable" });
    expect(snapshot()).toBe(before);
    expect((await env.reports.openClaim(attempt.id))?.email).toBe(EMAIL);
  });
});

describe("the save button", () => {
  it("RC-9, RC-13: a new email makes a confirmed account, the parent and the child from the screens, signs in and opens the report", async () => {
    const { token, attempt } = await emailed();
    expect(await redeemClaimLink({ token, name: "  Priya " }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    const user = fake.users.get(EMAIL)!;
    expect(user.confirmed).toBe(true);
    expect(env.reports.parents.get(user.id)).toMatchObject({ name: "Priya", email: EMAIL });
    const kids = [...env.claims.children.values()];
    expect(kids).toEqual([expect.objectContaining({ parent_id: user.id, first_name: "Asha", province: "BC", country: "CA", subdivision: "BC", learning_goal: "catch_up" })]);
    expect(env.attempts.attempts.get(attempt.id)).toMatchObject({ parentId: user.id, childId: kids[0].id });
    expect(env.reports.pending.get(attempt.id)).toMatchObject({ profile: null });
    expect(env.reports.pending.get(attempt.id)!.closedAt).not.toBeNull();
    expect(fake.log).toEqual(["create", `session ${EMAIL}`]);
    expect(fake.held.size).toBe(0);
  });

  // Review finding 7 (class: a choice made from a read taken before the lock that the write needs). The child is chosen
  // inside the claim, under the parent's lock, so a child added or renamed between the page read and the claim counts.
  it.each([
    { children: [" asha "], typed: "Asha", reuse: 0, note: "one match, trimmed and in any case" },
    { children: ["Kai"], typed: "Asha", reuse: null, note: "no match" },
    { children: ["Asha", "ASHA"], typed: "Asha", reuse: null, note: "two matches" },
    { children: ["Kai", "asha"], typed: " ASHA ", reuse: 1, note: "one match among others" },
    { children: [], typed: "Asha", reuse: null, note: "no children" },
    { children: ["Kai"], typed: "Asha", reuse: "added", note: "an Asha added after the page read" },
    { children: ["Asha"], typed: "Asha", reuse: null, note: "a second Asha added after the page read", addSecond: true },
  ] as const)("decision 3: $note → reuse $reuse", async ({ children, typed, reuse, ...rest }) => {
    const { user, kids } = family(EMAIL, children);
    const { token, attempt } = await emailed(EMAIL, typed);
    let added: string | null = null;
    const read = env.reports.parentExists;
    env.reports.parentExists = async (id) => {
      const found = await read(id);
      if (reuse === "added") added = env.addChild(user.id, "Asha");
      if ("addSecond" in rest) env.addChild(user.id, "asha");
      return found;
    };
    const before = env.claims.children.size + (reuse === "added" || "addSecond" in rest ? 1 : 0);
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    const childId = env.attempts.attempts.get(attempt.id)!.childId!;
    const expected = reuse === null ? null : reuse === "added" ? added : kids[reuse];
    if (expected) expect(childId).toBe(expected);
    else expect([...kids, ...(added ? [added] : [])]).not.toContain(childId);
    expect(env.claims.children.size).toBe(before + (expected ? 0 : 1));
    expect(env.claims.children.get(childId)).toMatchObject({ subdivision: "BC", learning_goal: "catch_up" });
    expect(fake.log).not.toContain("create");
  });

  it("RC-10: a new email without a name answers name_required and makes no Auth user, no parent and no child", async () => {
    const { token } = await emailed();
    for (const name of [undefined, "", " P ", "x".repeat(121), "\u{1D49C}", ` ${"\u{1D49C}"} `]) {
      const before = snapshot();
      expect(await redeemClaimLink({ token, name }, deps)).toEqual({ kind: "refused", error: "name_required" });
      expect(snapshot()).toBe(before);
    }
    expect(parentNameOf(" Priya ")).toBe("Priya");
    expect(parentNameOf("P\0a")).toBeNull();
  });

  // Review finding 10 (class: a length counted in UTF-16 units in one layer and in characters in another). The name rule
  // counts what Postgres's char_length counts (code points), so every name it accepts passes parents.name's check
  // (char_length(btrim(name)) between 2 and 120) and every name it refuses would fail it.
  it("RC-10: the name rule counts characters as Postgres does, for any Unicode name", () => {
    const pgChars = (s: string) => Array.from(s).length;
    fc.assert(fc.property(fc.oneof(fc.string({ unit: "binary", maxLength: 130 }), fc.string({ unit: "grapheme", maxLength: 70 }), fc.constantFrom("\u{1D49C}", "\u{1D49C}\u{1D49C}", "\u{1F600}".repeat(120), "\u{1F600}".repeat(121), "é".repeat(120))), (raw) => {
      const name = parentNameOf(raw);
      const trimmed = raw.trim();
      const fits = pgChars(trimmed) >= PARENT_NAME_MIN && pgChars(trimmed) <= PARENT_NAME_MAX && !trimmed.includes("\0");
      expect(name !== null).toBe(fits);
      if (name !== null) {
        expect(name).toBe(trimmed);
        expect(codePointLength(name)).toBe(pgChars(name.replace(/^ +| +$/g, "")));
      }
    }), { numRuns: 500 });
    expect(parentNameOf("\u{1D49C}")).toBeNull();
    expect(parentNameOf("\u{1D49C}\u{1D49C}")).toBe("\u{1D49C}\u{1D49C}");
    expect(parentNameOf("\u{1F600}".repeat(120))).not.toBeNull();
  });

  it("RC-8: claims to the account of the link's email, never the signed-in account, which it signs out", async () => {
    const { token, attempt } = await emailed();
    const other = fake.add("someone@else.ca");
    fake.state.session = other;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    const owner = fake.users.get(EMAIL)!;
    expect(env.attempts.attempts.get(attempt.id)!.parentId).toBe(owner.id);
    expect(fake.log).toEqual(["create", "signout", `session ${EMAIL}`]);
    expect(fake.state.session).toEqual({ id: owner.id, email: EMAIL });
  });

  it("keeps the session when the link's own account is already signed in here", async () => {
    const { user } = family(EMAIL);
    fake.state.session = { id: user.id, email: EMAIL };
    const { token, attempt } = await emailed();
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(fake.log).toEqual([]);
  });

  // Review finding 4 (class: a second lookup by a mutable address drops the verified user id). The session starts only
  // as the user id the claim used; an address that moved to another user since signs no one in and makes no user.
  describe("the session after the claim", () => {
    it("signs no one in when the address moved to another Auth user after the claim", async () => {
      const { token, attempt } = await emailed();
      const claimed = deps.store.claimByLink;
      deps.store = { ...env.reports, claimByLink: async (request) => {
        const result = await claimed(request);
        // Between the claim and the session: the claimed user's address goes to someone else.
        const owner = fake.users.get(EMAIL)!;
        fake.users.delete(EMAIL);
        fake.users.set(`old.${EMAIL}`, { ...owner, email: `old.${EMAIL}` });
        fake.add(EMAIL);
        return result;
      } };
      expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "signin_failed" });
      expect(fake.state.session).toBeNull();
      expect(fake.log.filter((l) => l.startsWith("session"))).toEqual([]);
      expect(fake.users.size).toBe(2);
      expect(env.attempts.attempts.get(attempt.id)!.parentId).toBe(fake.users.get(`old.${EMAIL}`)!.id);
    });

    it("signs out again and refuses when the token started a session for another user", async () => {
      const { token } = await emailed();
      const stranger = fake.add("stranger@else.ca");
      fake.state.verifyAs = stranger.id;
      expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "signin_failed" });
      expect(fake.state.session).toBeNull();
      expect(fake.log.at(-1)).toBe("signout");
    });

    it("signs no one in when no Auth user has the address any more, and makes none", async () => {
      const { token } = await emailed();
      const claimed = deps.store.claimByLink;
      deps.store = { ...env.reports, claimByLink: async (request) => { const result = await claimed(request); fake.users.delete(EMAIL); return result; } };
      expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "signin_failed" });
      expect(fake.users.size).toBe(0);
      expect(fake.state.session).toBeNull();
    });
  });

  it("finding 7: a family found only by its Auth address (its parent row holds an older one) keeps its password and gets its child matched", async () => {
    const user = fake.add(EMAIL);
    env.reports.parents.set(user.id, { id: user.id, name: "Priya", email: "old@family.ca", createdAt: new Date(env.clock.now - DAY).toISOString() });
    const asha = env.addChild(user.id, "Asha");
    const { token, attempt } = await emailed();
    expect(await claimLinkPage(token, deps)).toMatchObject({ kind: "open", needsName: false });
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(fake.log).not.toContain("lock");
    expect(env.attempts.attempts.get(attempt.id)).toMatchObject({ parentId: user.id, childId: asha });
    expect(env.claims.children.size).toBe(1);
  });

  it("does not use a parent row that is the only match for the address", async () => {
    const { user } = family("new@family.ca", ["Asha"]);
    env.reports.parents.set(user.id, { ...env.reports.parents.get(user.id)!, email: EMAIL });
    const { token } = await emailed();
    expect(await claimLinkPage(token, deps)).toMatchObject({ kind: "open", needsName: true });
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "refused", error: "name_required" });
  });

  it.each([true, false])("refuses a stale Auth email at the write (existing parent: %s)", async (existing) => {
    const user = existing ? family(EMAIL).user : fake.add(EMAIL);
    const { token, attempt } = await emailed();
    const claim = deps.store.claimByLink;
    const nowEmail = `moved.${EMAIL}`;
    deps.store = { ...env.reports, claimByLink: async (request) => {
      fake.users.delete(EMAIL);
      fake.users.set(nowEmail, { ...user, email: nowEmail });
      env.reports.authEmails.set(user.id, nowEmail);
      return claim(request);
    } };
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "email_mismatch" });
    expect(env.reports.parents.size).toBe(existing ? 1 : 0);
    expect(env.claims.children.size).toBe(0);
    expect(env.attempts.attempts.get(attempt.id)?.parentId).toBeNull();
    expect(await env.reports.openClaim(attempt.id)).toMatchObject({ email: EMAIL });
  });

  it("RC-14: a used link signs no one in and changes nothing; the page knows who is signed in here", async () => {
    const { token, attempt } = await emailed();
    await redeemClaimLink({ token, name: "Priya" }, deps);
    const owner = fake.state.session!;
    const before = snapshot();
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "used" });
    expect(snapshot()).toBe(before);
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, signedIn: "owner" });
    fake.state.session = null;
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, signedIn: "none" });
    const other = fake.add("someone@else.ca");
    fake.state.session = { id: other.id, email: other.email };
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, signedIn: "other" });
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "used" });
    expect(fake.state.session).toEqual({ id: expect.any(String), email: "someone@else.ca" });
    expect(owner.email).toBe(EMAIL);
  });

  it("refuses an unknown, replaced or expired link before any Auth user is made", async () => {
    const { token } = await emailed();
    for (const [t, error] of [["x".repeat(43), "unknown"], ["bad", "unknown"]] as const) {
      expect(await redeemClaimLink({ token: t, name: "Priya" }, deps)).toEqual({ kind: "refused", error });
    }
    env.clock.now += 7 * DAY;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "link_expired" });
    expect(fake.users.size).toBe(0);
    expect(env.reports.parents.size).toBe(0);
  });

  it("RC-12: a refusal after the account step leaves no parent row, no child and the link open", async () => {
    // The family cap: 20 new families in 10 minutes.
    for (let i = 0; i < 20; i++) env.reports.parents.set(`p${i}`, { id: `p${i}`, name: "P", email: `p${i}@x.ca`, createdAt: new Date(env.clock.now).toISOString() });
    const { token, attempt } = await emailed();
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "busy" });
    expect(env.reports.parents.size).toBe(20);
    expect(env.claims.children.size).toBe(0);
    expect(env.attempts.attempts.get(attempt.id)!.parentId).toBeNull();
    expect((await env.reports.openClaim(attempt.id))?.email).toBe(EMAIL);
    // Left behind, as a signup refused by create_family's cap leaves it: a confirmed Auth user with no password and no family.
    expect(fake.users.get(EMAIL)).toMatchObject({ confirmed: true });
    expect(fake.state.session).toBeNull();
    // A later click reuses that confirmed Auth user and saves the report.
    env.clock.now += 11 * 60_000;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(fake.log).toEqual(["create", `session ${EMAIL}`]);
  });

  it("RC-12: a family at the child limit is refused with nothing written", async () => {
    family(EMAIL, Array.from({ length: MAX_CHILDREN }, (_, i) => `Kid${i}`));
    const { token } = await emailed();
    const before = snapshot();
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "refused", error: "too_many_children" });
    expect(snapshot()).toBe(before);
  });

  it("RC-12: a family being deleted is refused for a new parent row", async () => {
    const half = fake.add(EMAIL, false);
    const { token, attempt } = await emailed();
    env.reports.deletions.add(half.id);
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "unavailable" });
    expect(env.reports.parents.size).toBe(0);
    expect((await env.reports.openClaim(attempt.id))?.email).toBe(EMAIL);
  });

  it("RC-23: retires the unconfirmed Auth id before creating a family; a busy finish changes nothing", async () => {
    const half = fake.add(EMAIL, false);
    const earlierSession = { id: half.id, email: half.email };
    fake.state.session = earlierSession;
    const { token, attempt } = await emailed();
    fake.state.finishBusy = true;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "busy" });
    expect(env.reports.parents.size).toBe(0);
    fake.state.finishBusy = false;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    const owner = fake.users.get(EMAIL);
    expect(owner).toMatchObject({ confirmed: true });
    expect(owner?.id).not.toBe(half.id);
    expect(env.reports.authEmails.has(half.id)).toBe(false);
    expect(env.reports.parents.has(half.id)).toBe(false);
    expect(env.attempts.attempts.get(attempt.id)?.parentId).toBe(owner?.id);
    expect(fake.state.session?.id).toBe(owner?.id);
    fake.state.session = earlierSession;
    expect(await fake.auth.signedIn()).toBeNull();
    expect(fake.held.size).toBe(0);
  });

  it("keeps the Auth id for a confirmed half signup", async () => {
    const half = fake.add(EMAIL);
    const { token, attempt } = await emailed();
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(fake.users.get(EMAIL)?.id).toBe(half.id);
    expect(env.attempts.attempts.get(attempt.id)?.parentId).toBe(half.id);
    expect(fake.state.session?.id).toBe(half.id);
  });

  it("answers signin_failed when the claim saved the report but the session did not start", async () => {
    const { token, attempt } = await emailed();
    fake.state.sessionFails = true;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "signin_failed" });
    expect(env.attempts.attempts.get(attempt.id)!.parentId).not.toBeNull();
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, signedIn: "none" });
  });

  it("a second click of the same link at once claims once", async () => {
    const { token, attempt } = await emailed();
    const [a, b] = await Promise.all([redeemClaimLink({ token, name: "Priya" }, deps), redeemClaimLink({ token, name: "Priya" }, deps)]);
    expect([a, b]).toContainEqual({ kind: "opened", attemptId: attempt.id });
    expect(env.claims.children.size).toBe(1);
    expect(env.reports.parents.size).toBe(1);
  });
});

/**
 * The `Origin` a browser puts on a POST from a page served with `policy` (Fetch, "serialize a request origin"): a
 * same-origin fetch or form post is not CORS-tainted, so the referrer policy decides. no-referrer always sends "null";
 * same-origin sends "null" to another site; the strict policies send "null" from https to http.
 */
function browserOrigin(policy: string | null, page: string, target: string): string {
  const from = new URL(page);
  const to = new URL(target);
  if (policy === "no-referrer") return "null";
  if (policy === "same-origin" && from.origin !== to.origin) return "null";
  if ((policy === null || policy.startsWith("strict-origin") || policy === "no-referrer-when-downgrade") && from.protocol === "https:" && to.protocol !== "https:") return "null";
  return from.origin;
}

describe("the page's posts", () => {
  const open = async () => ({ open: true });
  const PAGE = `${ORIGIN}/start/save`;
  /** A post as the browser sends it from /start/save, under the policy that page is served with. */
  const browserPost = (route: "read" | "use", body: unknown, page = PAGE, policy = referrerPolicyFor("/start/save")) => {
    const url = `${ORIGIN}/api/assessment-v2/claim-link/${route}`;
    return new Request(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: browserOrigin(policy, page, url) } });
  };

  // Review finding 1 (class: a page whose Referrer-Policy makes the browser send `Origin: null` posts to a route that
  // checks Origin). /start/* sends no referrer; /start/save is the one page there that posts to an Origin-checked route.
  it("finding 1: /start/save keeps its Origin on its own posts, which the routes accept; under no-referrer they would be refused", async () => {
    expect(referrerPolicyFor("/start/save")).toBe("same-origin");
    expect(referrerPolicyFor("/start/test")).toBe("no-referrer");
    const { token, attempt } = await emailed();
    expect((await claimLinkReadRoute(browserPost("read", { t: token }), open, () => deps)).status).toBe(200);
    expect((await claimLinkReadRoute(browserPost("read", { t: token }, PAGE, "no-referrer"), open, () => deps)).status).toBe(403);
    expect((await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }, PAGE, "no-referrer"), open, () => deps)).status).toBe(403);
    const used = await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }), open, () => deps);
    expect(await used.json()).toEqual({ status: "opened", path: `/account/report/${attempt.id}?ready=1` });
  });

  it("RC-17: refuses a post from another site, with no Origin or Origin null, and a closed switch, with nothing changed", async () => {
    const { token } = await emailed();
    const before = snapshot();
    const url = `${ORIGIN}/api/assessment-v2/claim-link/use`;
    for (const headers of [{ origin: "https://evil.example" }, {}, { origin: "null" }] as Record<string, string>[]) {
      const req = new Request(url, { method: "POST", body: JSON.stringify({ t: token, name: "Priya" }), headers });
      expect((await claimLinkUseRoute(req, open, () => deps)).status).toBe(403);
    }
    expect((await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }, "https://evil.example/x"), open, () => deps)).status).toBe(403);
    expect((await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }), async () => ({ open: false }), () => deps)).status).toBe(404);
    expect(snapshot()).toBe(before);
  });

  // Review finding 2 (class: a credential in a request URL, which request logs keep). The token is in the email's
  // fragment, in the posts' bodies, and in no address, redirect or answer.
  it("finding 2: no request address, redirect or answer holds the token", async () => {
    const { token } = await emailed();
    const answers: Response[] = [
      await claimLinkReadRoute(browserPost("read", { t: token }), open, () => deps),
      await claimLinkUseRoute(browserPost("use", { t: token }), open, () => deps),
      await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }), open, () => deps),
      await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }), open, () => deps),
    ];
    const bodies = await Promise.all(answers.map((r) => r.clone().text()));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(answers.every((r) => r.headers.get("location") === null)).toBe(true);
    expect(bodies.join("\n")).not.toContain(token);
    expect(bodies.map((b) => JSON.parse(b))).toEqual([
      { page: { kind: "open", firstName: "Asha", needsName: true, otherSignedIn: false } },
      { status: "refused", error: "name_required" },
      { status: "opened", path: expect.stringMatching(/^\/account\/report\/[0-9a-f-]+\?ready=1$/) },
      { status: "refused", error: "used" },
    ]);
  });

  it("goes back with failed, logging no address or token, when a step throws", async () => {
    const { token } = await emailed();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.auth.createConfirmedUser = async () => { throw new Error("assessment v2 link: create user failed (500)"); };
    const res = await claimLinkUseRoute(browserPost("use", { t: token, name: "Priya" }), open, () => deps);
    expect(await res.json()).toEqual({ status: "refused", error: "failed" });
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(new RegExp(`${token}|priya@`));
    errors.mockRestore();
  });

  it("answers unknown for a body that is not JSON, and failed without the secret key", async () => {
    const url = `${ORIGIN}/api/assessment-v2/claim-link/use`;
    const req = new Request(url, { method: "POST", body: "t=abc", headers: { origin: ORIGIN } });
    expect(await (await claimLinkUseRoute(req, open, () => deps)).json()).toEqual({ status: "refused", error: "unknown" });
    expect(await (await claimLinkUseRoute(browserPost("use", { t: "x" }), open, () => null)).json()).toEqual({ status: "refused", error: "failed" });
    expect(await (await claimLinkReadRoute(browserPost("read", { t: "x" }), open, () => null)).json()).toEqual({ page: { kind: "unknown" } });
  });
});

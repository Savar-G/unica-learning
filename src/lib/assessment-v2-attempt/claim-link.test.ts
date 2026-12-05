import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CHILDREN } from "@/lib/account";
import { claimLinkPage, claimLinkUseRoute, matchingChild, parentNameOf, redeemClaimLink, type ClaimLinkDeps, type FinishHold, type LinkAuth, type LinkAuthUser } from "./claim-link";
import { BC, DAY, GOALS, reportClaimEnv } from "./report-claim.fixtures";
import { newClaimLinkToken } from "./report-email";
import { sendAttemptReport } from "./report-send";

const ORIGIN = "https://unicalearning.com";
const EMAIL = "priya@family.ca";

/** Supabase Auth in memory: users by email, this device's session, the finish claims, and every call that changes state. */
function fakeAuth() {
  const users = new Map<string, LinkAuthUser & { confirmed: boolean; locked: boolean }>();
  const state = { session: null as LinkAuthUser | null, finishBusy: false, sessionFails: false };
  const held = new Set<string>();
  const log: string[] = [];
  const add = (email: string, confirmed = true) => {
    const user = { id: randomUUID(), email, confirmed, locked: false };
    users.set(email, user);
    return user;
  };
  const auth: LinkAuth = {
    signedIn: async () => state.session,
    async createConfirmedUser(email) {
      if (users.has(email)) return "exists";
      log.push("create");
      const user = add(email);
      return { id: user.id, email };
    },
    findUser: async (email) => users.get(email) ?? null,
    userById: async (id) => [...users.values()].find((u) => u.id === id) ?? null,
    async lockHalfSignup(id) {
      const user = [...users.values()].find((u) => u.id === id)!;
      expect(held.has(id)).toBe(true);
      log.push("lock");
      user.locked = true;
      user.confirmed = true;
      return true;
    },
    async takeFinish(id): Promise<FinishHold> {
      if (state.finishBusy) return "busy";
      held.add(id);
      return "claimed";
    },
    releaseFinish: async (id) => void held.delete(id),
    async startSession(email, signOutFirst) {
      if (signOutFirst) log.push("signout");
      if (state.sessionFails) return false;
      log.push(`session ${email}`);
      const user = users.get(email)!;
      state.session = { id: user.id, email };
      return true;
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
  let token = "";
  const done = await sendAttemptReport({
    attemptId: attempt.id, token: attempt.token, session: { parentId: null, emailVerified: false, email: null },
    body: { email, firstName, region: BC, goals: GOALS }, origin: ORIGIN,
    claimStore: env.reports.claimStore, reportStore: env.reports, tokenView: async () => null, accountView: async () => null, now: () => env.clock.now,
    newLinkToken: () => { const link = newClaimLinkToken(); token = link.token; return link; },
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

beforeEach(() => {
  env = reportClaimEnv();
  fake = fakeAuth();
  deps = { store: env.reports, claimStore: env.reports.claimStore, auth: fake.auth, now: () => env.clock.now };
});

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
    env.addParent(EMAIL);
    fake.state.session = { id: randomUUID(), email: "someone@else.ca" };
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "open", firstName: "Asha", needsName: false, otherSignedIn: true });
    fake.state.session = { id: randomUUID(), email: "Priya@Family.ca" };
    expect(await claimLinkPage(token, deps)).toMatchObject({ otherSignedIn: false });
  });

  it("says a link expired after its time, and does not know a malformed or replaced link", async () => {
    const { token, attempt } = await emailed();
    expect(await claimLinkPage("short", deps)).toEqual({ kind: "unknown" });
    env.clock.now += 7 * DAY;
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "link_expired" });
    env.clock.now -= 7 * DAY;
    await sendAttemptReport({
      attemptId: attempt.id, token: attempt.token, session: { parentId: null, emailVerified: false, email: null }, body: { email: EMAIL, firstName: "Asha", region: BC, goals: GOALS },
      origin: ORIGIN, claimStore: env.reports.claimStore, reportStore: env.reports, tokenView: async () => null, accountView: async () => null, now: () => env.clock.now,
      send: async () => ({ status: "sent", emailId: "e" }),
    });
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "unknown" });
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

  it("decision 3: a known account reuses its one child of the same first name, and adds a child for none or two", async () => {
    for (const [names, reuse] of [[[" asha "], true], [["Kai"], false], [["Asha", "ASHA"], false]] as const) {
      env = reportClaimEnv();
      fake = fakeAuth();
      deps = { store: env.reports, claimStore: env.reports.claimStore, auth: fake.auth, now: () => env.clock.now };
      const user = fake.add(EMAIL);
      env.reports.parents.set(user.id, { id: user.id, name: "Priya", email: EMAIL, createdAt: new Date(env.clock.now - DAY).toISOString() });
      const ids = names.map((n) => env.addChild(user.id, n));
      const { token, attempt } = await emailed();
      expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
      const childId = env.attempts.attempts.get(attempt.id)!.childId!;
      expect((ids as string[]).includes(childId)).toBe(reuse);
      expect(env.claims.children.size).toBe(names.length + (reuse ? 0 : 1));
      expect(env.claims.children.get(childId)).toMatchObject({ subdivision: "BC", learning_goal: "catch_up" });
      expect(fake.log).not.toContain("create");
    }
  });

  it("matches exactly one child by first name, trimmed and in any case", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom("Asha", "asha", " ASHA ", "Kai", "Mia"), { maxLength: 5 }), fc.constantFrom("Asha", " asha", "Kai", "Zoe"), (names, typed) => {
      const children = names.map((firstName, i) => ({ id: `c${i}`, firstName }));
      const same = children.filter((c) => c.firstName.trim().toLowerCase() === typed.trim().toLowerCase());
      expect(matchingChild(children, typed)).toBe(same.length === 1 ? same[0].id : null);
    }));
  });

  it("RC-10: a new email without a name answers name_required and makes no Auth user, no parent and no child", async () => {
    const { token } = await emailed();
    for (const name of [undefined, "", " P ", "x".repeat(121)]) {
      const before = snapshot();
      expect(await redeemClaimLink({ token, name }, deps)).toEqual({ kind: "refused", error: "name_required" });
      expect(snapshot()).toBe(before);
    }
    expect(parentNameOf(" Priya ")).toBe("Priya");
    expect(parentNameOf("P\0a")).toBeNull();
  });

  it("RC-8: claims to the account of the link's email, never the signed-in account, which it signs out", async () => {
    const { token, attempt } = await emailed();
    const other = { id: randomUUID(), email: "someone@else.ca" };
    fake.state.session = other;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    const owner = fake.users.get(EMAIL)!;
    expect(env.attempts.attempts.get(attempt.id)!.parentId).toBe(owner.id);
    expect(fake.log).toEqual(["create", "signout", `session ${EMAIL}`]);
    expect(fake.state.session).toEqual({ id: owner.id, email: EMAIL });
  });

  it("keeps the session when the link's own account is already signed in here", async () => {
    const user = fake.add(EMAIL);
    env.reports.parents.set(user.id, { id: user.id, name: "Priya", email: EMAIL, createdAt: new Date(env.clock.now - DAY).toISOString() });
    fake.state.session = { id: user.id, email: EMAIL };
    const { token, attempt } = await emailed();
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(fake.log).toEqual([]);
  });

  it("RC-14: a used link signs no one in and changes nothing; the page offers the report to its owner here, else sign-in", async () => {
    const { token, attempt } = await emailed();
    await redeemClaimLink({ token, name: "Priya" }, deps);
    const owner = fake.state.session!;
    const before = snapshot();
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "used" });
    expect(snapshot()).toBe(before);
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, ownerHere: true });
    fake.state.session = null;
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, ownerHere: false });
    fake.state.session = { id: randomUUID(), email: "someone@else.ca" };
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
    expect(fake.users.get(EMAIL)).toMatchObject({ confirmed: true, locked: false });
    expect(fake.state.session).toBeNull();
    // A later click reuses that Auth user (a half signup), locks it under the finish claim, and saves the report.
    env.clock.now += 11 * 60_000;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(fake.log).toEqual(["create", "lock", `session ${EMAIL}`]);
  });

  it("RC-12: a family at the child limit is refused with nothing written", async () => {
    const user = fake.add(EMAIL);
    env.reports.parents.set(user.id, { id: user.id, name: "Priya", email: EMAIL, createdAt: new Date(env.clock.now - DAY).toISOString() });
    for (let i = 0; i < MAX_CHILDREN; i++) env.addChild(user.id, `Kid${i}`);
    const { token } = await emailed();
    const before = snapshot();
    expect(await redeemClaimLink({ token, name: undefined }, deps)).toEqual({ kind: "refused", error: "too_many_children" });
    expect(snapshot()).toBe(before);
  });

  it("RC-12: a family being deleted is refused for a new parent row", async () => {
    const half = fake.add(EMAIL, false);
    env.reports.deletions.add(half.id);
    const { token, attempt } = await emailed();
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "unavailable" });
    expect(env.reports.parents.size).toBe(0);
    expect((await env.reports.openClaim(attempt.id))?.email).toBe(EMAIL);
  });

  it("RC-23: a half signup gets a password nobody knows under the finish claim before the family is made; a busy finish changes nothing", async () => {
    const half = fake.add(EMAIL, false);
    const { token, attempt } = await emailed();
    fake.state.finishBusy = true;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "busy" });
    expect(half.locked).toBe(false);
    expect(env.reports.parents.size).toBe(0);
    fake.state.finishBusy = false;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "opened", attemptId: attempt.id });
    expect(half).toMatchObject({ locked: true, confirmed: true });
    expect(fake.log).toEqual(["lock", `session ${EMAIL}`]);
    expect(fake.held.size).toBe(0);
  });

  it("answers signin_failed when the claim saved the report but the session did not start", async () => {
    const { token, attempt } = await emailed();
    fake.state.sessionFails = true;
    expect(await redeemClaimLink({ token, name: "Priya" }, deps)).toEqual({ kind: "refused", error: "signin_failed" });
    expect(env.attempts.attempts.get(attempt.id)!.parentId).not.toBeNull();
    expect(await claimLinkPage(token, deps)).toEqual({ kind: "used", attemptId: attempt.id, ownerHere: false });
  });

  it("a second click of the same link at once claims once", async () => {
    const { token, attempt } = await emailed();
    const [a, b] = await Promise.all([redeemClaimLink({ token, name: "Priya" }, deps), redeemClaimLink({ token, name: "Priya" }, deps)]);
    expect([a, b]).toContainEqual({ kind: "opened", attemptId: attempt.id });
    expect(env.claims.children.size).toBe(1);
    expect(env.reports.parents.size).toBe(1);
  });
});

describe("the button's route", () => {
  const open = async () => ({ open: true });
  const form = (fields: Record<string, string>, headers: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    return new Request(`${ORIGIN}/api/assessment-v2/claim-link/use`, { method: "POST", body, headers });
  };

  it("RC-17: refuses a cross-origin post and a closed switch, with nothing changed", async () => {
    const { token } = await emailed();
    const before = snapshot();
    expect((await claimLinkUseRoute(form({ t: token, name: "Priya" }, { origin: "https://evil.example" }), open, () => deps)).status).toBe(403);
    expect((await claimLinkUseRoute(form({ t: token, name: "Priya" }), async () => ({ open: false }), () => deps)).status).toBe(404);
    expect(snapshot()).toBe(before);
  });

  it("opens the report under the banner after a claim, and goes back to the page with the reason after a refusal", async () => {
    const { token, attempt } = await emailed();
    const refused = await claimLinkUseRoute(form({ t: token }, { origin: ORIGIN }), open, () => deps);
    expect(refused.status).toBe(303);
    expect(refused.headers.get("location")).toBe(`${ORIGIN}/start/save?t=${encodeURIComponent(token)}&error=name_required`);
    const opened = await claimLinkUseRoute(form({ t: token, name: "Priya" }, { origin: ORIGIN }), open, () => deps);
    expect(opened.headers.get("location")).toBe(`${ORIGIN}/account/report/${attempt.id}?ready=1`);
    const again = await claimLinkUseRoute(form({ t: token, name: "Priya" }), open, () => deps);
    expect(again.headers.get("location")).toContain("&error=used");
  });

  it("goes back with failed, logging no address or token, when a step throws", async () => {
    const { token } = await emailed();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.auth.createConfirmedUser = async () => { throw new Error("assessment v2 link: create user failed (500)"); };
    const res = await claimLinkUseRoute(form({ t: token, name: "Priya" }), open, () => deps);
    expect(res.headers.get("location")).toContain("&error=failed");
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(new RegExp(`${token}|priya@`));
    errors.mockRestore();
  });
});

// "Send the report" after the v2 test (UNI-345, docs/assessment-v2-claim.md). Two paths, chosen by the session, never by
// the body; the body only names the destination the card showed, and a send whose live session no longer matches it is
// refused (session_changed), so a parent who signed in or out in another tab never saves or mails to another account:
//   * a signed-in parent with a confirmed email: the UNI-318 claim saves the test at once, then one report email goes to
//     the account's live email with a plain link. A failed delivery can be retried without claiming again;
//   * anyone else: the pending claim is recorded first (assessment_v2_record_report_claim, with its limits), and only
//     after `recorded` the report email goes to the typed address with a one-time save link keyed to the destination. The email and the
//     report this answer carries are built from the values this request recorded, never from a reread of the pending row
//     (an overlapping send may have replaced it). The report shows on the screen whatever happened to the email.
// The attempt token authorizes both. Logs hold only the outcome, never the address, the link or a token.
import { SUPPORT_EMAIL } from "@/lib/contact";
import type { EmailMessage, SendResult } from "@/lib/email-delivery";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import { FAMILY_ACCOUNT_ONLY } from "./claim-copy";
import type { DeliveryOutcome, ReportDeliveryStore } from "./report-delivery-store";
import { claimAttemptV2, parseClaimBody, type ClaimV2ErrorCode } from "./claim";
import type { ClaimV2Store } from "./claim-store";
import { hasNul, isAttemptId } from "./http";
import { legacyProvinceForRegion } from "./regions";
import type { PendingProfile, ReportClaimStore } from "./report-claim-store";
import type { ReportEmailResult } from "./test-client";
import {
  V2_GLOBAL_REPORT_EMAIL_MAX, V2_GLOBAL_REPORT_WINDOW_MINUTES, V2_MAX_REPORT_EMAILS, accountReportUrl, reportClaimLinkToken, reportEmail,
  reportLinkExpiresAt, saveLinkPath,
} from "./report-email";
import { emailAddress } from "./test-screen";
import { verifyAttemptToken } from "./token";

export type ReportSendErrorCode = ClaimV2ErrorCode | "rate_limited" | "session_changed";
export interface ReportSendError { ok: false; code: ReportSendErrorCode; status: number; message: string }

const EMAIL_RESPONSE_MS = 750;
export type ReportSent = ReportEmailResult & (
  | { ok: true; path: "account"; attemptId: string; reportPath: string }
  | { ok: true; path: "link"; attemptId: string; view: V2ReportView | null }
);

/** The signed-in parent (null when signed out or without a parent row), whether the email is confirmed, and the address. */
export interface ReportSession { parentId: string | null; emailVerified: boolean; email: string | null; restricted?: boolean }

/** The child's facts the report shows, as this request gave them (the token view reads the same from the pending row). */
export type ReportChildFacts = Pick<PendingProfile, "firstName" | "province" | "country" | "subdivision">;

export interface ReportSendDeps {
  claimStore: ClaimV2Store;
  reportStore: ReportClaimStore;
  deliveryStore: ReportDeliveryStore;
  liveAccountEmail(parentId: string): Promise<string | null>;
  /** The report of an unsaved test for the token holder, with this request's child facts; null when it cannot be read. */
  tokenView(attemptId: string, token: string, child: ReportChildFacts): Promise<V2ReportView | null>;
  accountView(parentId: string, attemptId: string): Promise<V2ReportView | null>;
  now: () => number;
  linkSecret: string;
  /** Keeps an unfinished transport alive after the route sends its response. */
  afterResponse: (work: () => Promise<void>) => void;
  send: (message: EmailMessage) => Promise<SendResult>;
}

export interface ReportSendInput extends ReportSendDeps {
  attemptId: string;
  token: string | null;
  session: ReportSession;
  body: Record<string, unknown>;
  origin: string;
}

const STATUS: Record<ReportSendErrorCode, number> = {
  bad_request: 400, family_only: 403, signed_out: 401, unconfirmed: 403, not_found: 404, child_not_found: 404,
  not_completed: 409, already_claimed: 409, too_many_children: 409, expired: 410, rate_limited: 429, session_changed: 409,
};
const refuse = (code: ReportSendErrorCode, message: string): ReportSendError => ({ ok: false, code, status: STATUS[code], message });
const NOT_FOUND = () => refuse("not_found", "No test was found.");
export const SESSION_CHANGED_MESSAGE = "You signed in or out in another tab, so we did not send the report. Reload this page to see where it goes.";
const SESSION_CHANGED = () => refuse("session_changed", SESSION_CHANGED_MESSAGE);

const BODY_KEYS = new Set(["email", "account", "firstName", "region", "goals"]);
/** The column's own rule (assessment_v2_pending_claims.email): at most 200 characters, one @ and a dot after it. */
const STORED_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The typed address as the pending row keeps it (trimmed, lower case), or null when it cannot be kept. */
export function pendingEmailOf(value: unknown): string | null {
  const email = emailAddress(value)?.toLowerCase() ?? null;
  return email && email.length <= 200 && !hasNul(email) && STORED_EMAIL.test(email) ? email : null;
}

/** The destination the card showed: the signed-in account (its id and address), or a typed address. Null: malformed. */
type Shown = { kind: "account"; parentId: string; email: string } | { kind: "typed" };
function shownDestination(body: Record<string, unknown>): Shown | null {
  if (!("account" in body)) return { kind: "typed" };
  const account = body.account;
  if ("email" in body || typeof account !== "object" || account === null) return null;
  const { parentId, email } = account as Record<string, unknown>;
  return typeof parentId === "string" && typeof email === "string" ? { kind: "account", parentId: parentId.toLowerCase(), email: email.trim().toLowerCase() } : null;
}

async function sendOne(input: ReportSendInput, attemptId: string, message: EmailMessage, parentId: string | null): Promise<ReportEmailResult> {
  const { send, afterResponse, deliveryStore, liveAccountEmail } = input;
  const entry = await deliveryStore.start(attemptId, parentId);
  if (entry.status === "unavailable") return { email: "refused" };
  if (entry.status === "sent") return { email: "none" };
  if (entry.status === "sending") return { email: "sending", deliveryId: entry.id };
  const delivery = (async (): Promise<DeliveryOutcome> => {
    try {
      // Recheck after the report and the delivery receipt are ready, immediately before sending.
      if (parentId && (await liveAccountEmail(parentId))?.trim().toLowerCase() !== message.to.trim().toLowerCase()) return "failed";
      const result = await send(message);
      if (result.status === "sent") return "sent";
      // Only the outcome: transport errors can echo the address or token.
      console.error("[assessment-v2] report email failed:", result.status);
    } catch {
      console.error("[assessment-v2] report email transport failed");
    }
    return "failed";
  })();
  const settle = async (state: DeliveryOutcome) => {
    try {
      await deliveryStore.finish(entry.id, state);
    } catch {
      console.error("[assessment-v2] report email outcome could not be recorded");
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<"sending">((resolve) => {
    timer = setTimeout(() => resolve("sending"), EMAIL_RESPONSE_MS);
  });
  const state = await Promise.race([delivery, wait]);
  clearTimeout(timer);
  if (state === "sending") {
    afterResponse(async () => { await settle(await delivery); });
    return { email: state, deliveryId: entry.id };
  }
  await settle(state);
  return { email: state };
}

export async function sendAttemptReport(input: ReportSendInput): Promise<ReportSent | ReportSendError> {
  const { session, body } = input;
  if (session.restricted) return refuse("family_only", FAMILY_ACCOUNT_ONLY);
  const extra = Object.keys(body).filter((key) => !BODY_KEYS.has(key));
  if (extra.length > 0) return refuse("bad_request", `Unknown field: ${extra.join(", ")}.`);
  const shown = shownDestination(body);
  if (!shown) return refuse("bad_request", "Send either the account or an email address.");
  const fields = { firstName: body.firstName, region: body.region, goals: body.goals };
  const account = session.parentId && session.emailVerified && session.email ? { parentId: session.parentId, email: session.email } : null;
  if (account) {
    // The card showed this account's address: the write and the email go only to that same account.
    if (shown.kind !== "account" || shown.parentId !== account.parentId.toLowerCase() || shown.email !== account.email.trim().toLowerCase()) return SESSION_CHANGED();
    return accountPath(input, account.parentId, account.email, fields);
  }
  if (shown.kind === "account") return SESSION_CHANGED();
  return linkPath(input, fields);
}

/** The signed-in path: the claim, then one email to the account's address after a successful claim or a failed delivery. */
async function accountPath(input: ReportSendInput, parentId: string, email: string, fields: Record<string, unknown>): Promise<ReportSent | ReportSendError> {
  const claimed = await claimAttemptV2({ attemptId: input.attemptId, token: input.token, parentId, emailVerified: true, body: fields, store: input.claimStore, now: input.now });
  if (!claimed.ok) return claimed;
  const base = { ok: true as const, path: "account" as const, attemptId: claimed.attemptId, reportPath: claimed.reportPath };
  const view = await input.accountView(parentId, claimed.attemptId);
  const message = reportEmail({ view, childName: null, url: accountReportUrl(input.origin, claimed.attemptId), kind: "account" });
  const delivery = await sendOne(input, claimed.attemptId, { sender: { to: "parent" }, to: email, replyTo: SUPPORT_EMAIL, ...message, log: { kind: "assessment_v2_report", parentId, childId: claimed.childId } }, parentId);
  return { ...base, ...delivery };
}

/** The signed-out (or unconfirmed) path: record the pending claim, then the email with a new save link after `recorded`. */
async function linkPath(input: ReportSendInput, fields: Record<string, unknown>): Promise<ReportSent | ReportSendError> {
  const { attemptId, token, reportStore, claimStore } = input;
  const email = pendingEmailOf(input.body.email);
  if (!email) return refuse("bad_request", "Enter an email address.");
  let attempt = isAttemptId(attemptId) && token ? await claimStore.readAttempt(attemptId) : null;
  if (!attempt || !token || !verifyAttemptToken(token, attempt.accessTokenHash)) return NOT_FOUND();
  const nowMs = input.now();
  const now = new Date(nowMs).toISOString();
  if (attempt.status === "in_progress" && nowMs > Date.parse(attempt.resumeUntil)) {
    if (await claimStore.expireAttempt(attempt.id, now)) return refuse("expired", "This test has expired. Start a new one.");
    attempt = await claimStore.readAttempt(attempt.id);
    if (!attempt) return NOT_FOUND();
  }
  if (attempt.status === "expired") return refuse("expired", "This test has expired. Start a new one.");
  if (attempt.status !== "completed") return refuse("not_completed", "Finish the test before you send the report.");
  if (attempt.parentId !== null) return refuse("already_claimed", "This report is saved to an account. Sign in to see it.");
  const parsed = parseClaimBody(fields);
  if ("ok" in parsed) return parsed;
  if (!("firstName" in parsed.child)) return refuse("bad_request", "Give your child's first name.");

  // Exactly what this request records, and nothing read back after: the email and the screen use these values.
  const child: ReportChildFacts = {
    firstName: parsed.child.firstName, province: legacyProvinceForRegion(parsed.region), country: parsed.region.country, subdivision: parsed.region.subdivision,
  };
  const profile = { email, ...child, goals: parsed.goals };
  const link = reportClaimLinkToken(input.linkSecret, attempt.id, profile);
  const recorded = await reportStore.record({
    attemptId: attempt.id, now, linkTokenHash: link.hash, linkExpiresAt: reportLinkExpiresAt(nowMs, attempt.startedAt),
    limits: { maxSends: V2_MAX_REPORT_EMAILS, globalMax: V2_GLOBAL_REPORT_EMAIL_MAX, windowMinutes: V2_GLOBAL_REPORT_WINDOW_MINUTES },
    ...profile,
  });
  if (recorded === "claimed") return refuse("already_claimed", "This report is saved to an account. Sign in to see it.");
  if (recorded === "expired") return refuse("expired", "This test has expired. Start a new one.");
  if (recorded === "not_completed") return refuse("not_completed", "Finish the test before you send the report.");
  if (recorded === "not_found") return NOT_FOUND();

  // The report never waits on the email: a send held back by the limits or refused still shows it.
  const view = await input.tokenView(attempt.id, token, child);
  const shown = { ok: true as const, path: "link" as const, attemptId: attempt.id, view };
  if (recorded === "rate_limited" || recorded === "send_limit") return { ...shown, email: recorded };
  if (recorded === "unavailable") return { ...shown, email: "refused" };
  const message = reportEmail({ view, childName: child.firstName, url: `${input.origin}${saveLinkPath(link.token)}`, kind: "link" });
  const delivery = await sendOne(input, attempt.id, { sender: { to: "parent" }, to: email, replyTo: SUPPORT_EMAIL, ...message, log: { kind: "assessment_v2_report", parentId: null, childId: null } }, null);
  return { ...shown, ...delivery };
}

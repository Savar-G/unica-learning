// "Send the report" after the v2 test (UNI-345, docs/assessment-v2-claim.md). Two paths, chosen by the session, never by
// the body:
//   * a signed-in parent with a confirmed email: the UNI-318 claim saves the test at once, then one report email goes to
//     the account's email with a plain link, only after a `claimed` answer (a retried claim sends nothing);
//   * anyone else: the pending claim is recorded first (assessment_v2_record_report_claim, with its limits), and only
//     after `recorded` the report email goes to the typed address with a new one-time save link.
// The attempt token authorizes both. Logs hold only the outcome, never the address, the link or a token.
import { SUPPORT_EMAIL } from "@/lib/contact";
import type { EmailMessage, SendResult } from "@/lib/email-delivery";
import type { V2ReportView } from "@/lib/assessment-v2-report/view";
import { claimAttemptV2, parseClaimBody, type ClaimV2ErrorCode } from "./claim";
import type { ClaimV2Store } from "./claim-store";
import { hasNul, isAttemptId } from "./http";
import { legacyProvinceForRegion } from "./regions";
import type { ReportClaimStore } from "./report-claim-store";
import {
  V2_GLOBAL_REPORT_EMAIL_MAX, V2_GLOBAL_REPORT_WINDOW_MINUTES, V2_MAX_REPORT_EMAILS, accountReportUrl, newClaimLinkToken, reportEmail,
  reportLinkExpiresAt, saveLinkPath,
} from "./report-email";
import { emailAddress } from "./test-screen";
import { verifyAttemptToken } from "./token";

export type ReportSendErrorCode = ClaimV2ErrorCode | "rate_limited";
export interface ReportSendError { ok: false; code: ReportSendErrorCode; status: number; message: string }

/** What the banner says about the email: sent, could not go, held back by the limits, or none (a retried claim). */
export type ReportEmailState = "sent" | "failed" | "rate_limited" | "none";
export type ReportSent =
  | { ok: true; path: "account"; attemptId: string; reportPath: string; email: ReportEmailState }
  | { ok: true; path: "link"; attemptId: string; email: ReportEmailState };

/** The signed-in parent (null when signed out or without a parent row), whether the email is confirmed, and the address. */
export interface ReportSession { parentId: string | null; emailVerified: boolean; email: string | null }

export interface ReportSendDeps {
  claimStore: ClaimV2Store;
  reportStore: ReportClaimStore;
  /** The report for the email: the token view (link path) or the parent's own (account path); null when it cannot be read. */
  tokenView(attemptId: string, token: string): Promise<V2ReportView | null>;
  accountView(parentId: string, attemptId: string): Promise<V2ReportView | null>;
  now: () => number;
  newLinkToken?: () => { token: string; hash: string };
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
  bad_request: 400, signed_out: 401, unconfirmed: 403, not_found: 404, child_not_found: 404,
  not_completed: 409, already_claimed: 409, too_many_children: 409, expired: 410, rate_limited: 429,
};
const refuse = (code: ReportSendErrorCode, message: string): ReportSendError => ({ ok: false, code, status: STATUS[code], message });
const NOT_FOUND = () => refuse("not_found", "No test was found.");

const BODY_KEYS = new Set(["email", "firstName", "region", "goals"]);
/** The column's own rule (assessment_v2_pending_claims.email): at most 200 characters, one @ and a dot after it. */
const STORED_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The typed address as the pending row keeps it (trimmed, lower case), or null when it cannot be kept. */
export function pendingEmailOf(value: unknown): string | null {
  const email = emailAddress(value)?.toLowerCase() ?? null;
  return email && email.length <= 200 && !hasNul(email) && STORED_EMAIL.test(email) ? email : null;
}

async function sendOne(send: ReportSendDeps["send"], message: EmailMessage): Promise<ReportEmailState> {
  const result = await send(message);
  if (result.status === "sent") return "sent";
  // Only the outcome: the transport's error text can echo the address or the link with its token.
  console.error("[assessment-v2] report email failed:", result.status);
  return "failed";
}

export async function sendAttemptReport(input: ReportSendInput): Promise<ReportSent | ReportSendError> {
  const { session, body } = input;
  const extra = Object.keys(body).filter((key) => !BODY_KEYS.has(key));
  if (extra.length > 0) return refuse("bad_request", `Unknown field: ${extra.join(", ")}.`);
  const fields = { firstName: body.firstName, region: body.region, goals: body.goals };
  if (session.parentId && session.emailVerified && session.email) return accountPath(input, session.parentId, session.email, fields);
  return linkPath(input, fields);
}

/** The signed-in path: the claim, then one email to the account's address after `claimed` only. A typed email is not used. */
async function accountPath(input: ReportSendInput, parentId: string, email: string, fields: Record<string, unknown>): Promise<ReportSent | ReportSendError> {
  const claimed = await claimAttemptV2({ attemptId: input.attemptId, token: input.token, parentId, emailVerified: true, body: fields, store: input.claimStore, now: input.now });
  if (!claimed.ok) return claimed;
  const base = { ok: true as const, path: "account" as const, attemptId: claimed.attemptId, reportPath: claimed.reportPath };
  if (claimed.alreadyClaimed) return { ...base, email: "none" };
  const view = await input.accountView(parentId, claimed.attemptId);
  const message = reportEmail({ view, childName: null, url: accountReportUrl(input.origin, claimed.attemptId), kind: "account" });
  const state = await sendOne(input.send, { sender: { to: "parent" }, to: email, replyTo: SUPPORT_EMAIL, ...message, log: { kind: "assessment_v2_report", parentId, childId: claimed.childId } });
  return { ...base, email: state };
}

/** The signed-out (or unconfirmed) path: record the pending claim, then the email with a new save link after `recorded`. */
async function linkPath(input: ReportSendInput, fields: Record<string, unknown>): Promise<ReportSent | ReportSendError> {
  const { attemptId, token, reportStore, claimStore } = input;
  const email = pendingEmailOf(input.body.email);
  if (!email) return refuse("bad_request", "Enter an email address.");
  let attempt = isAttemptId(attemptId) && token ? await claimStore.readAttempt(attemptId) : null;
  if (!attempt || !verifyAttemptToken(token ?? "", attempt.accessTokenHash)) return NOT_FOUND();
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

  const link = (input.newLinkToken ?? newClaimLinkToken)();
  const recorded = await reportStore.record({
    attemptId: attempt.id, now, linkTokenHash: link.hash, linkExpiresAt: reportLinkExpiresAt(nowMs, attempt.startedAt),
    limits: { maxSends: V2_MAX_REPORT_EMAILS, globalMax: V2_GLOBAL_REPORT_EMAIL_MAX, windowMinutes: V2_GLOBAL_REPORT_WINDOW_MINUTES },
    email, firstName: parsed.child.firstName, province: legacyProvinceForRegion(parsed.region), country: parsed.region.country,
    subdivision: parsed.region.subdivision, goals: parsed.goals,
  });
  if (recorded === "rate_limited") {
    // An earlier send left an open row: the report still shows, and its emailed link still works. With none, nothing shows.
    if (await reportStore.openClaim(attempt.id)) return { ok: true, path: "link", attemptId: attempt.id, email: "rate_limited" };
    return refuse("rate_limited", "We cannot send the report right now. Try again in a few minutes.");
  }
  if (recorded === "claimed") return refuse("already_claimed", "This report is saved to an account. Sign in to see it.");
  if (recorded === "expired") return refuse("expired", "This test has expired. Start a new one.");
  if (recorded === "not_completed") return refuse("not_completed", "Finish the test before you send the report.");
  if (recorded === "not_found") return NOT_FOUND();

  const view = await input.tokenView(attempt.id, token ?? "");
  const message = reportEmail({ view, childName: parsed.child.firstName, url: `${input.origin}${saveLinkPath(link.token)}`, kind: "link" });
  const state = await sendOne(input.send, { sender: { to: "parent" }, to: email, replyTo: SUPPORT_EMAIL, ...message, log: { kind: "assessment_v2_report", parentId: null, childId: null } });
  return { ok: true, path: "link", attemptId: attempt.id, email: state };
}

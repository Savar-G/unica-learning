// "Email me a link to finish later" (UNI-317). The visitor gives an email address; the server sends the resume link once
// and never stores the address (D-348): not on the attempt, not on an answer, and not in the send log, whose rows of
// this kind keep only the kind, the time, the outcome and Resend's id (SECRET_SEND_KINDS).
import { SUPPORT_EMAIL } from "@/lib/contact";
import { emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { sendEmail, type EmailMessage, type SendResult } from "@/lib/email-delivery";
import { EMAIL } from "@/lib/signup";
import { hasNul } from "./http";
import { authorized, current, isError, refuse } from "./service";
import { V2_GLOBAL_RESUME_EMAIL_MAX, V2_GLOBAL_RESUME_WINDOW_MINUTES, V2_MAX_RESUME_EMAILS, V2_RESUME_HOURS, type AssessmentV2Store, type AttemptV2Error, type AttemptV2Outcome, type ResumeEmailClaim, type ResumeEmailLimits } from "./types";

/** The longest address an email column holds anywhere on the site. */
const EMAIL_MAX = 320;

/** The page that opens an unfinished test from the link. */
export const resumeLinkUrl = (origin: string, attemptId: string, token: string): string =>
  `${origin}/start/resume?attempt=${encodeURIComponent(attemptId)}&token=${encodeURIComponent(token)}`;

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

/** The email: the link, how long it works, and why a new device asks for the first name again. */
export function resumeLinkEmail(url: string): { subject: string; text: string; html: string } {
  const subject = "Finish the math test later";
  const footer = { why: "You get this email because you asked for a link to finish the math test later. We did not save your email address." };
  const lasts = `The link works for ${V2_RESUME_HOURS} hours after the last answer. After that, your child can start a new test.`;
  const device = "If you open it on another device, we will ask for your child's first name again. We do not save it until you make an account.";
  const ignore = "If you did not ask for this email, you can ignore it.";
  const lines = ["Hi,", "Your child's math test is saved. Open this link to pick up at the next question:", url, lasts, device, ignore, emailSignatureText(), emailFooterText(footer)];
  const html = emailDocument({ title: subject, preview: "Pick up the math test at the next question.", footer, body: `<tr><td style="padding:0 24px">
<p style="margin:0 0 20px">Hi,</p>
<p>Your child's math test is saved. Open this link to pick up at the next question.</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#2b2622;color:#ffffff;text-decoration:none;padding:14px 22px;border-radius:6px;font-weight:600">Finish the test</a></p>
<p style="font-size:14px;color:#555">${esc(lasts)}<br>${esc(device)}<br>${esc(ignore)}</p>
</td></tr>` });
  return { subject, text: lines.join("\n\n"), html };
}

/** The address, trimmed, or null when it cannot be an email address. */
export function resumeEmailAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim();
  return email.length <= EMAIL_MAX && !hasNul(email) && EMAIL.test(email) ? email : null;
}

const DEFAULT_LIMITS: ResumeEmailLimits = { maxSends: V2_MAX_RESUME_EMAILS, globalMax: V2_GLOBAL_RESUME_EMAIL_MAX, windowMinutes: V2_GLOBAL_RESUME_WINDOW_MINUTES };

/** The answer to each refusal of the atomic send claim. */
const CLAIM_REFUSED: Record<Exclude<ResumeEmailClaim, "allowed">, () => AttemptV2Error> = {
  rate_limited: () => refuse("rate_limited", "We cannot send another link right now. Use a link we already sent, or try again in a few minutes."),
  expired: () => refuse("expired", "This test has expired. Start a new one."),
  closed: () => refuse("not_in_progress", "This test is finished."),
  not_found: () => refuse("not_found", "No test was found."),
};

export interface ResumeLinkInput {
  attemptId: string;
  /** The attempt token: it goes into the link, so only the token authorizes (not a signed-in owner). */
  token: string | null | undefined;
  email: unknown;
  origin: string;
  store: AssessmentV2Store;
  now: () => number;
  /** The send limits; V2_MAX_RESUME_EMAILS an attempt and V2_GLOBAL_RESUME_EMAIL_MAX across attempts by default. */
  limits?: ResumeEmailLimits;
  /** The delivery seam; the Resend delivery module by default. */
  send?: (message: EmailMessage) => Promise<SendResult>;
}

/**
 * Sends the resume link of an open attempt once, at most V2_MAX_RESUME_EMAILS times an attempt and
 * V2_GLOBAL_RESUME_EMAIL_MAX times across all attempts in V2_GLOBAL_RESUME_WINDOW_MINUTES (so new attempts cannot be
 * used to send more): each send is counted by one atomic claim before it goes, so requests at once cannot pass either
 * limit. Never stores the address.
 */
export async function sendResumeLinkEmail(input: ResumeLinkInput): Promise<AttemptV2Outcome<{ resumeUntil: string }>> {
  const email = resumeEmailAddress(input.email);
  if (!email) return refuse("bad_request", "Enter an email address.");
  if (!input.token) return refuse("not_found", "No test was found.");
  const found = await authorized(input.store, { attemptId: input.attemptId, token: input.token });
  if (isError(found)) return found;
  const stored = await current(input.store, found, input.now());
  if (!stored) return refuse("not_found", "No test was found.");
  const { attempt } = stored;
  if (attempt.status === "expired") return refuse("expired", "This test has expired. Start a new one.");
  if (attempt.status !== "in_progress") return refuse("not_in_progress", "This test is finished.");
  const claim = await input.store.claimResumeEmail(attempt.id, new Date(input.now()).toISOString(), input.limits ?? DEFAULT_LIMITS);
  if (claim !== "allowed") return CLAIM_REFUSED[claim]();
  const send = input.send ?? ((message: EmailMessage) => sendEmail(message));
  const result = await send({
    sender: { to: "parent" }, to: email, replyTo: SUPPORT_EMAIL, ...resumeLinkEmail(resumeLinkUrl(input.origin, attempt.id, input.token)),
    log: { kind: "assessment_v2_resume_link", parentId: attempt.parentId ?? null, childId: attempt.childId ?? null },
  });
  if (result.status !== "sent") {
    // Only the outcome: the transport's error text can echo the address or the link with its token.
    console.error("[assessment-v2] resume link email failed:", result.status);
    return refuse("email_failed", "The email could not be sent. Try again in a minute.");
  }
  return { ok: true, resumeUntil: attempt.resumeUntil };
}

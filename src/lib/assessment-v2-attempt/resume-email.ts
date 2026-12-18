import { SUPPORT_EMAIL } from "@/lib/contact";
import { founderEmail } from "@/lib/email-brand";
import { sendEmail, type EmailMessage, type SendResult } from "@/lib/email-delivery";
import { EMAIL } from "@/lib/signup";
import { hasNul } from "./http";
import { authorized, current, isError, refuse } from "./service";
import { resumeLinkPath } from "./test-client";
import { V2_GLOBAL_RESUME_EMAIL_MAX, V2_GLOBAL_RESUME_WINDOW_MINUTES, V2_MAX_RESUME_EMAILS, V2_RESUME_HOURS, type AssessmentV2Store, type AttemptV2Error, type AttemptV2Outcome, type ResumeEmailClaim, type ResumeEmailLimits } from "./types";

const EMAIL_MAX = 320;

export const resumeLinkUrl = (origin: string, attemptId: string, token: string): string => `${origin}${resumeLinkPath({ attemptId, token })}`;

export function resumeLinkEmail(url: string) {
  return founderEmail({
    subject: "Finish your child's math test",
    preview: "Pick up the math test at the next question.",
    paragraphs: [
      `Your child's math test is saved. The button opens it at the next question. It works for ${V2_RESUME_HOURS} hours after the last answer, and after that your child can start a new test.`,
      "On another device, we'll ask for your child's first name again, because we don't save it until you make an account. If you didn't ask for this email, you can ignore it.",
    ],
    action: { label: "Finish the test", url },
    why: "You get this email because you asked for a link to finish the math test later. We did not save your email address.",
  });
}

export function resumeEmailAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim();
  return email.length <= EMAIL_MAX && !hasNul(email) && EMAIL.test(email) ? email : null;
}

const DEFAULT_LIMITS: ResumeEmailLimits = { maxSends: V2_MAX_RESUME_EMAILS, globalMax: V2_GLOBAL_RESUME_EMAIL_MAX, windowMinutes: V2_GLOBAL_RESUME_WINDOW_MINUTES };

const CLAIM_REFUSED: Record<Exclude<ResumeEmailClaim, "allowed">, () => AttemptV2Error> = {
  rate_limited: () => refuse("rate_limited", "We cannot send another link right now. Use a link we already sent, or try again in a few minutes."),
  expired: () => refuse("expired", "This test has expired. Start a new one."),
  closed: () => refuse("not_in_progress", "This test is finished."),
  not_found: () => refuse("not_found", "No test was found."),
};

export interface ResumeLinkInput {
  attemptId: string;
  token: string | null | undefined;
  email: unknown;
  origin: string;
  store: AssessmentV2Store;
  now: () => number;
  limits?: ResumeEmailLimits;
  send?: (message: EmailMessage) => Promise<SendResult>;
}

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
    sender: { to: "parent", from: "results-founders" }, to: email, replyTo: SUPPORT_EMAIL, ...resumeLinkEmail(resumeLinkUrl(input.origin, attempt.id, input.token)),
    log: { kind: "assessment_v2_resume_link", parentId: attempt.parentId ?? null, childId: attempt.childId ?? null },
  });
  if (result.status !== "sent") {
    console.error("[assessment-v2] resume link email failed:", result.status);
    return refuse("email_failed", "The email could not be sent. Try again in a minute.");
  }
  return { ok: true, resumeUntil: attempt.resumeUntil };
}

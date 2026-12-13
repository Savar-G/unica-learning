// These emails go once when a family is created or a child joins the waitlist.
import { SUPPORT_HREF } from "@/lib/contact";
import { founderEmail } from "@/lib/email-brand";

const SIGNUP_REASON = "You get this email because you made an account for the free math assessment.";

/** Right after signup on a laptop or tablet. A phone signup gets the sign-in link email instead. */
export function welcomeEmail({ parentName, childName, url }: { parentName: string; childName: string; url: string }) {
  return founderEmail({
    subject: "Welcome to Unica Learning",
    preview: `${childName}'s free math test takes about 20 minutes.`,
    parentName,
    paragraphs: [
      `Thanks for signing up. ${childName} can take the free math test on a laptop or tablet, alone and in one sitting.`,
      `It takes about 20 minutes. You'll get ${childName}'s report by email within minutes of finishing.`,
    ],
    action: { label: `Start ${childName}'s test`, url },
    why: SIGNUP_REASON,
  });
}

/** Phone signup gets one email with the welcome and the sign-in link. */
export function phoneWelcomeEmail({ parentName, childName, url }: { parentName: string; childName: string; url: string }) {
  return founderEmail({
    subject: "Welcome to Unica Learning: open this on a laptop or tablet",
    preview: `${childName}'s free math test starts on the laptop or tablet ${childName} will use.`,
    parentName,
    paragraphs: [
      `Thanks for signing up. Open this email on the laptop or tablet ${childName} will use. The button signs you in and opens ${childName}'s free math test.`,
      "The link works once, for 24 hours. If it doesn't work, the page lets you send a new one.",
    ],
    action: { label: "Sign in and start", url },
    why: SIGNUP_REASON,
  });
}

/** A result or waitlist email has one action and the short founders' sign-off. */
export function parentReportEmail({ subject, preview, parentName, message, label, reportUrl, why }: {
  subject: string; preview: string; parentName: string | null; message: string; label: string; reportUrl: string; why: string;
}) {
  return founderEmail({
    subject, preview, parentName, paragraphs: [message], action: { label, url: reportUrl }, why,
  });
}

export function waitlistEmail({ parentName, childName, curriculum, reportUrl }: {
  parentName: string | null; childName: string; curriculum: string | null; reportUrl: string;
}) {
  const child = childName.replace(/\s+/g, " ").trim() || "your child";
  const bc = curriculum === "BC";
  const where = curriculum ? `the ${curriculum} curriculum` : `${child}'s curriculum`;
  const outsideBcFollowUp = `We'll email you if we add workbooks for ${where}.`;
  const ready = bc
    ? `We're building workbooks for the BC curriculum, and we'll email you when ${child}'s are ready to order.`
    : `Our workbooks follow the BC curriculum for now. ${outsideBcFollowUp}`;
  return parentReportEmail({
    subject: `You're on the waitlist for ${child}'s workbooks`,
    preview: `${bc ? "We'll email you when they're ready." : outsideBcFollowUp} You won't pay anything until then.`,
    parentName,
    message: `Thanks for joining the waitlist. ${ready} You won't pay anything until then.`,
    label: `See ${child}'s report`, reportUrl,
    why: `You get this email because you joined the workbook waitlist from ${child}'s report.`,
  });
}

export const ASSESSMENT_WAITLIST_UNSUBSCRIBE_URL = `${SUPPORT_HREF}?subject=Unsubscribe%20from%20the%20assessment%20waitlist`;

export function testOpenEmail({ grade, parentName, url, unsubscribeUrl }: {
  grade: 7 | 8; parentName: string | null; url: string; unsubscribeUrl: string;
}) {
  if (grade !== 7 && grade !== 8) throw new Error("The assessment opening email is for Grade 7 or 8.");
  return founderEmail({
    subject: `Grade ${grade} is now open in the Unica test`,
    preview: "Your child can take it at home now.",
    parentName,
    inlineGreeting: true,
    paragraphs: [
      `you asked us to let you know when our test opened for Grade ${grade}. It's open now. Your child can take it at home, and you'll get their report when they finish.`,
    ],
    action: { label: "Start the test", url, outlookWidth: 150 },
    why: "You get this email because you joined the assessment waitlist.",
    unsubscribe: { url: unsubscribeUrl, label: "Unsubscribe" },
  });
}

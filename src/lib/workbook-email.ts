import { familyPlanWords as w } from "@/lib/family-plan-words";
import { BOOKING_URL, safeBookingUrl, SUPPORT_EMAIL } from "@/lib/contact";
import { emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { PLAN_REMINDER_PARENT } from "@/lib/plan-reminder";
import { cad } from "@/lib/site";
import { GETTING_STARTED_HABITS, NEXT_WORKBOOK } from "@/lib/getting-started";
import { GETTING_STARTED_VIDEO_LABEL, GETTING_STARTED_VIDEO_URL } from "@/lib/getting-started-video";
import { parentNoticeEmail, type ParentNoticeEmail } from "@/lib/parent-notice-email";

/** The emails an admin previews and sends from the card's panel. */
export type WorkbookNoticeKind = "welcome" | "ready" | "dispatch";
/** Every kind in the send ledger: plan_start goes out when the free month starts, not from the panel. */
export type WorkbookEmailKind = WorkbookNoticeKind | "plan_start";
export type WorkbookEmailStatus = "pending" | "sending" | "sent" | "failed" | "unknown" | "skipped";
export type WorkbookDelivery = { method: "hand" } | { method: "mail"; carrier: string; trackingNumber: string; trackingUrl: string };

export interface WorkbookEmailRecord {
  id: string;
  kind: WorkbookEmailKind;
  workbook_number: number;
  status: WorkbookEmailStatus;
  claimed_at: string | null;
  sent_at: string | null;
  delivery: WorkbookDelivery | Record<string, never>;
  subject: string | null;
  text_body: string | null;
}

const clean = (v: unknown, max: number) => typeof v === "string" && v.trim().length <= max && !/[\x00-\x1f\x7f]/.test(v) ? v.trim() : null;

/** A mail dispatch needs tracking. Hand delivery never carries stale mail details. */
export function workbookDelivery(value: unknown): WorkbookDelivery | null {
  if (!value || typeof value !== "object") return null;
  const d = value as Record<string, unknown>;
  if (d.method === "hand") return { method: "hand" };
  if (d.method !== "mail") return null;
  const carrier = clean(d.carrier, 80), trackingNumber = clean(d.trackingNumber, 100);
  const trackingUrl = clean(d.trackingUrl ?? "", 500);
  if (!carrier || !trackingNumber || trackingUrl === null) return null;
  if (trackingUrl) {
    try {
      const url = new URL(trackingUrl);
      if (url.protocol !== "https:" || url.username || url.password) return null;
    } catch { return null; }
  }
  return { method: "mail", carrier, trackingNumber, trackingUrl };
}

/** An abandoned send can have reached the provider. It never becomes retryable. */
export function shownWorkbookEmailStatus(r: Pick<WorkbookEmailRecord, "status" | "claimed_at">, now: number): WorkbookEmailStatus {
  return r.status === "sending" && r.claimed_at && now - Date.parse(r.claimed_at) >= 10 * 60_000 ? "unknown" : r.status;
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
/** Only code-owned account routes become links. Visible approved words remain unchanged. */
const paragraphHtml = (s: string) => esc(s).replace(/https:\/\/unicalearning\.com\/account(?:\/(?:schedule|scan|feedback|plan))?(?=[.,\s]|$)/g,
  (url) => `<a href="${url}" style="color:#0c0c0e">${url}</a>`).replaceAll("\n", "<br>");

function onboardingParagraph(s: string, video: string, booking = ""): string {
  if (s === `${GETTING_STARTED_VIDEO_LABEL}: ${GETTING_STARTED_VIDEO_URL}`) {
    return `<a href="${GETTING_STARTED_VIDEO_URL}" style="display:inline-block;padding:14px 20px;border-radius:6px;background:#0c0c0e;color:#ffffff;font-weight:600;text-decoration:none">${GETTING_STARTED_VIDEO_LABEL}</a>`;
  }
  if (video && s === `Watch the 3-minute walkthrough: ${video}`) {
    return `<a href="${esc(video)}" style="color:#0c0c0e">Watch the 3-minute walkthrough</a>`;
  }
  if (booking && s.startsWith("Reply to this email") && s.endsWith(booking)) {
    return `${paragraphHtml(s.slice(0, -booking.length))}<a href="${esc(booking)}" style="color:#0c0c0e">${esc(booking)}</a>`;
  }
  return paragraphHtml(s);
}

/**
 * The billing terms the welcome states (F6, 2026-12-11). `free_month`: a card saved under the old free-month offer, which
 * those families keep (2026-12-08). `paid`: the approved January card-saved wording, amounts in cents of `currency`;
 * `stMatthews` adds the verified 50% first-month discount sentence.
 */
export type WelcomeTerms =
  | { kind: "free_month" }
  | { kind: "paid"; currency: "CAD" | "USD"; firstCents: number; monthlyCents: number; stMatthews?: boolean };

/**
 * Every card saved so far went through the first-month-free checkout (priceWithOffer, src/lib/site.ts), so the welcome
 * keeps that promise unless a caller gives the January paid terms. The January paid checkout passes its stored terms.
 */
export const OLD_OFFER_TERMS: WelcomeTerms = { kind: "free_month" };

const ACCOUNT_URL = "https://unicalearning.com/account";
const money = (cents: number, currency: string) => `${currency} ${cad(cents / 100)}`;
const validCents = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000;

function welcomeBilling(terms: WelcomeTerms): string {
  if (terms.kind === "free_month") return `Nothing was charged when you added your card. ${w.freeMonth}`;
  if (!validCents(terms.firstCents) || !validCents(terms.monthlyCents) || (terms.currency !== "CAD" && terms.currency !== "USD")) throw Error("Invalid welcome terms");
  return `Your card is saved. You weren't charged when you added it. Your first payment is ${money(terms.firstCents, terms.currency)}, charged when we confirm your first workbook has arrived. After that, it's ${money(terms.monthlyCents, terms.currency)} a month.${terms.stMatthews ? " Your first payment includes your 50% St. Matthew's discount." : ""}`;
}

/**
 * The welcome after a saved card (E16), the ready notice (E17) and the dispatch notice (E18), in the approved one-button
 * format (2026-12-11). The founders send all three. A mail dispatch with a tracking link has "Track the workbook"; a hand
 * delivery, or mail without a tracking link, has "Open Scan pages" and keeps the carrier and tracking number as text.
 */
export function workbookEmail(p: { parentName: string | null; childName: string; kind: WorkbookNoticeKind; workbookNumber: number; delivery: WorkbookDelivery | null; terms?: WelcomeTerms }): ParentNoticeEmail {
  const ready = p.kind === "ready";
  const delivery = workbookDelivery(p.delivery);
  const child = p.childName;
  const why = "You received this email about your Unica Learning program.";
  if (p.kind === "welcome") {
    return parentNoticeEmail({
      subject: "Your first workbook with Unica Learning",
      preview: `We'll email you when ${child}'s workbook is on its way.`,
      parentName: p.parentName,
      paragraphs: [
        `Thank you for choosing Unica Learning for ${child}. We're preparing ${child}'s first workbook, and we'll email you again when it's on its way.`,
        welcomeBilling(p.terms ?? OLD_OFFER_TERMS),
      ],
      action: { label: "See your plan", url: `${ACCOUNT_URL}/plan` },
      why,
    });
  }
  if (!Number.isInteger(p.workbookNumber) || p.workbookNumber < 1 || p.workbookNumber > 10000 || (!ready && !delivery)) throw Error("Invalid workbook notice");
  if (ready) {
    return parentNoticeEmail({
      subject: `${child}'s workbook is ready`,
      preview: "We'll email you when it's on its way.",
      parentName: p.parentName,
      paragraphs: [`${child}'s workbook is ready and will ship soon. We'll email you again when it's on its way.`],
      action: { label: "Open your account", url: ACCOUNT_URL },
      why,
    });
  }
  const mail = delivery?.method === "mail" ? delivery : null;
  return parentNoticeEmail({
    subject: `${child}'s workbook is on its way`,
    preview: "Your workbook delivery details.",
    parentName: p.parentName,
    paragraphs: [
      mail
        ? `${child}'s Workbook ${p.workbookNumber} is on its way by ${mail.carrier}. Your tracking number is ${mail.trackingNumber}.`
        : `${child}'s Workbook ${p.workbookNumber} is on its way by hand delivery.`,
      `When it arrives, follow the schedule on page 2. Scan ${child}'s finished pages in your account after each day, and we'll use them to plan the next workbook.`,
    ],
    action: mail?.trackingUrl ? { label: "Track the workbook", url: mail.trackingUrl } : { label: "Open Scan pages", url: `${ACCOUNT_URL}/scan` },
    why,
  });
}

/**
 * The confirmation when a family's free month starts (card network rules: price, billing terms and how to cancel, sent
 * at enrolment). `firstCharge` is already formatted in the family's time zone. `marking`: automatic marking is open for this
 * child when the email is made (src/lib/scan-marking-access.ts). Without it, step 3 promises no marks and no "Explain this
 * problem", and says the marks come later, as the scan page does. `explain`: "Explain this problem" can give an explanation
 * (explanationAvailable); without it, step 3 keeps the marks and drops its Explain sentence.
 */
export function planStartEmail(p: { parentName: string; childName: string; grade: number; price: number; firstCharge: string; marking: boolean; explain: boolean; sharedWindow?: boolean; free?: boolean; reminder?: boolean }) {
  const video = GETTING_STARTED_VIDEO_URL;
  const booking = safeBookingUrl(BOOKING_URL);
  const subject = p.sharedWindow ? w.emailSubject(p.childName) : `Welcome to Unica Learning: how ${p.childName}'s free month works`;
  const steps = [
    `1. Follow the schedule, 5 days a week. The workbook has 10 days, so it takes 2 weeks. Do one day on 5 days of each week, for example Monday to Friday with the weekend off. You can choose any 5 days, but do the days in order, Day 1 to Day 10. See which pages ${p.childName} does each day: https://unicalearning.com/account/schedule. The same schedule is on page 2 of the workbook.`,
    `2. Scan the finished pages. After ${p.childName} finishes the pages, scan them: https://unicalearning.com/account/scan. Each page has its own QR code.`,
    p.marking === true
      ? `3. Read the marks. You will see which questions are right and wrong.${p.explain === true ? ` On a wrong answer, press "Explain this problem" for a simple explanation that you can use with ${p.childName}.` : ""}`
      : `3. Marks come later. Scan the pages now. Later, we will use the photos to mark ${p.childName}'s work.`,
    ...(Number.isInteger(p.grade) && p.grade >= 3 && p.grade <= 9 ? [
      `4. Set up Maya. If ${p.childName} gets stuck, ${p.childName} can chat with Maya, our AI Teaching Assistant. Sign in at https://unicalearning.com/account, set a PIN, agree to the Maya notice, then open ${p.childName}'s desk.`,
    ] : []),
  ];
  const paragraphs = [
    `Hi ${p.parentName},`,
    ...(p.sharedWindow ? [`Thanks for joining Unica Learning. ${w.planStarted(p.childName)}`, ...(p.free ? ["Nothing has been charged."] : [])] : [`Thanks for joining Unica Learning. ${p.childName}'s first workbook has arrived, so your free first month has started. Nothing has been charged.`]),
    `${GETTING_STARTED_VIDEO_LABEL}: ${video}`,
    "As a parent, here are your responsibilities:",
    steps.join("\n"),
    `What happens next: ${NEXT_WORKBOOK}`,
    `Good habits:\n${GETTING_STARTED_HABITS.map((habit) => `• ${habit}`).join("\n")}`,
    `Reply to this email${booking ? `, or book a free 15-minute call if you would like help getting started: ${booking}` : " if you would like help getting started."}`,
    `Why 5 days? Two days off each week give ${p.childName} time to rest, or to look back at the week's pages, and come back ready to learn. A steady 5 days builds a habit. Working every day can wear kids out and make math feel like a chore, for ${p.childName} and for you.`,
    `If anything is broken, if anything does not work, or if you have feedback, email ${SUPPORT_EMAIL} or use https://unicalearning.com/account/feedback.`,
    `Your plan: On ${p.firstCharge}, we charge up to CAD ${cad(p.price)} to your saved card. Your regular price is CAD ${cad(p.price)} a month until you cancel. An eligible referral benefit gives 50% off one paid month. Delivery is included.${p.reminder !== false ? ` ${PLAN_REMINDER_PARENT}` : ""}`,
    `To cancel, sign in and open https://unicalearning.com/account/plan, then press "Cancel plan".${p.free !== false ? ` If you cancel before ${p.firstCharge}, you pay nothing.` : ""}`,
  ];
  const footer = { why: "You received this email about your Unica Learning program." };
  const text = [...paragraphs, emailSignatureText(), emailFooterText(footer)].join("\n\n");
  const body = `<tr><td style="padding:0 24px">${paragraphs.map((s) => `<p style="margin:0 0 16px">${onboardingParagraph(s, video, booking)}</p>`).join("")}</td></tr>`;
  return { subject, text, html: emailDocument({ title: subject, preview: p.free === false ? w.emailPreview : `Your first charge is on ${p.firstCharge}. Cancel before then and you pay nothing.`, body, footer }) };
}

import { cancelWords, familyPlanWords as w, paymentWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { BOOKING_URL, safeBookingUrl, SUPPORT_EMAIL } from "@/lib/contact";
import { emailButtonLinkHtml, emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { PLAN_REMINDER_PARENT } from "@/lib/plan-reminder";
import { cad } from "@/lib/site";
import { GETTING_STARTED_HABITS, NEXT_WORKBOOK } from "@/lib/getting-started";
import { GETTING_STARTED_VIDEO_LABEL, GETTING_STARTED_VIDEO_URL } from "@/lib/getting-started-video";
import { parentNoticeEmail, type ParentNoticeEmail } from "@/lib/parent-notice-email";

export type WorkbookNoticeKind = "welcome" | "ready" | "dispatch";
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

export function shownWorkbookEmailStatus(r: Pick<WorkbookEmailRecord, "status" | "claimed_at">, now: number): WorkbookEmailStatus {
  return r.status === "sending" && r.claimed_at && now - Date.parse(r.claimed_at) >= 10 * 60_000 ? "unknown" : r.status;
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const paragraphHtml = (s: string) => esc(s).replace(/https:\/\/unicalearning\.com\/account(?:\/(?:schedule|scan|feedback|plan))?(?=[.,\s]|$)/g,
  (url) => `<a href="${url}" style="color:#0c0c0e">${url}</a>`).replaceAll("\n", "<br>");

function onboardingParagraph(s: string, video: string, booking = ""): string {
  if (s === `${GETTING_STARTED_VIDEO_LABEL}: ${GETTING_STARTED_VIDEO_URL}`) {
    return emailButtonLinkHtml(GETTING_STARTED_VIDEO_LABEL, GETTING_STARTED_VIDEO_URL);
  }
  if (video && s === `Watch the 3-minute walkthrough: ${video}`) {
    return `<a href="${esc(video)}" style="color:#0c0c0e">Watch the 3-minute walkthrough</a>`;
  }
  if (booking && s.startsWith("Reply to this email") && s.endsWith(booking)) {
    return `${paragraphHtml(s.slice(0, -booking.length))}<a href="${esc(booking)}" style="color:#0c0c0e">${esc(booking)}</a>`;
  }
  return paragraphHtml(s);
}

export type WelcomeTerms =
  | { kind: "card_saved"; offer?: FamilyPlanOffer | null }
  | { kind: "paid"; currency: "CAD" | "USD"; firstCents: number; monthlyCents: number; stMatthews?: boolean };

const CARD_SAVED_TERMS: WelcomeTerms = { kind: "card_saved" };

const ACCOUNT_URL = "https://unicalearning.com/account";
const money = (cents: number, currency: string) => `${currency} ${cad(cents / 100)}`;
const validCents = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000;

function welcomeBilling(terms: WelcomeTerms): string {
  if (terms.kind === "card_saved") {
    const offer = terms.offer ?? null;
    return `Nothing was charged when you added your card. ${paymentWords(offer)}${offer ? ` ${cancelWords(offer)}` : ""}`;
  }
  if (!validCents(terms.firstCents) || !validCents(terms.monthlyCents) || (terms.currency !== "CAD" && terms.currency !== "USD")) throw Error("Invalid welcome terms");
  return `Your card is saved. You weren't charged when you added it. Your first payment is ${money(terms.firstCents, terms.currency)}, charged when we confirm your first workbook has arrived. After that, it's ${money(terms.monthlyCents, terms.currency)} a month.${terms.stMatthews ? " Your first payment includes your 50% St. Matthew's discount." : ""}`;
}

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
        welcomeBilling(p.terms ?? CARD_SAVED_TERMS),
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

// External (Card network rules): free-trial enrollment requires disclosing recurring price, billing terms, and cancellation steps.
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
    p.free === false
      ? `Your plan: On ${p.firstCharge}, we charged your saved card for your first payment, up to CAD ${cad(p.price)}. Your regular price is CAD ${cad(p.price)} a month until you cancel. ${w.referral} Delivery is included.`
      : `Your plan: On ${p.firstCharge}, we charge up to CAD ${cad(p.price)} to your saved card. Your regular price is CAD ${cad(p.price)} a month until you cancel. ${w.referral} Delivery is included.${p.reminder !== false ? ` ${PLAN_REMINDER_PARENT}` : ""}`,
    `To cancel, sign in and open https://unicalearning.com/account/plan, then press "Cancel plan".${p.free !== false ? ` If you cancel before ${p.firstCharge}, you pay nothing.` : ""}`,
  ];
  const footer = { why: "You received this email about your Unica Learning program." };
  const text = [...paragraphs, emailSignatureText(), emailFooterText(footer)].join("\n\n");
  const body = `<tr><td style="padding:0 24px">${paragraphs.map((s) => `<p style="margin:0 0 16px">${onboardingParagraph(s, video, booking)}</p>`).join("")}</td></tr>`;
  return { subject, text, html: emailDocument({ title: subject, preview: p.free === false ? w.emailPreview : `Your first charge is on ${p.firstCharge}. Cancel before then and you pay nothing.`, body, footer }) };
}

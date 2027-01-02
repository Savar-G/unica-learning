import { cancelWords, familyPlanWords as w, NOT_CHARGED_ADDING, paymentWords, type FamilyPlanOffer } from "@/lib/family-plan-words";
import { BOOKING_URL, safeBookingUrl } from "@/lib/contact";
import { EMAIL_FONT, emailButtonHtml, emailDocument, emailFooterText, emailSignatureText, type EmailFooter } from "@/lib/email-brand";
import { PLAN_REMINDER_PARENT } from "@/lib/plan-reminder";
import { planMoney, type PlanCurrency } from "@/lib/site";
import { GETTING_STARTED_VIDEO_LABEL, GETTING_STARTED_VIDEO_URL } from "@/lib/getting-started-video";
import { parentGreeting, parentNoticeEmail, type ParentNoticeEmail } from "@/lib/parent-notice-email";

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

export type WelcomeTerms =
  | { kind: "card_saved"; offer?: FamilyPlanOffer | null }
  | { kind: "paid"; currency: PlanCurrency; firstCents: number; monthlyCents: number; stMatthews?: boolean };

const CARD_SAVED_TERMS: WelcomeTerms = { kind: "card_saved" };

const ACCOUNT_URL = "https://unicalearning.com/account";
const money = (cents: number, currency: PlanCurrency) => planMoney(cents / 100, currency);
const validCents = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000;

function welcomeBilling(terms: WelcomeTerms): string {
  if (terms.kind === "card_saved") {
    const offer = terms.offer ?? null;
    return `${NOT_CHARGED_ADDING} ${paymentWords(offer)}${offer ? ` ${cancelWords(offer)}` : ""}`;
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
export function planStartEmail(p: { parentName: string; childName: string; grade: number; price: number; currency?: PlanCurrency; firstCharge: string; marking: boolean; sharedWindow?: boolean; free?: boolean; reminder?: boolean }) {
  const child = p.childName.trim().split(/\s+/)[0];
  const free = p.free !== false;
  const maya = Number.isInteger(p.grade) && p.grade >= 3 && p.grade <= 9;
  const booking = safeBookingUrl(BOOKING_URL);
  const subject = p.sharedWindow ? w.emailSubject(child) : `Welcome to Unica Learning: how ${child}'s free month works`;
  const monthly = `${planMoney(p.price, p.currency)} a month, delivery included, until you cancel.`;
  const words = (name: string, link: (label: string, url: string) => string) => {
    const plan = link("your plan", `${ACCOUNT_URL}/plan`);
    return {
      intro: `${w.planStarted(name)} Your part is ${maya ? "three" : "two"} things:`,
      steps: [
        { title: "Do one day at a time", detail: `5 days a week, in order. ${link("See the schedule", `${ACCOUNT_URL}/schedule`)}` },
        { title: "Scan the finished pages", detail: `Once a day, when ${name} is done.${p.marking ? " Then see the marks in your account." : ""} ${link("Scan pages", `${ACCOUNT_URL}/scan`)}` },
        ...(maya ? [{ title: "Set up Maya", detail: `Our AI Teaching Assistant, for when ${name} is stuck. ${link("Set up Maya", ACCOUNT_URL)}` }] : []),
      ],
      plan: free
        ? `is free until ${p.firstCharge}. Then we charge your card ${monthly}${p.reminder !== false ? ` ${PLAN_REMINDER_PARENT}` : ""} To pay nothing, open ${plan} before ${p.firstCharge.replace(/, \d{4}$/, "")} and press "Cancel plan".`
        : `is ${monthly} Your first payment was due on ${p.firstCharge}. To cancel, open ${plan} and press "Cancel plan".`,
      help: `Questions? Reply to this email${booking ? ` or ${link("book a free call", booking)}` : ""}.`,
    };
  };
  const greeting = parentGreeting(p.parentName);
  const footer: EmailFooter = { why: "You received this email about your Unica Learning program.", signer: "results-founders", support: "none" };
  const plain = words(child, (label, url) => `${label} (${url})`);
  const text = [
    greeting,
    plain.intro,
    plain.steps.map((s, i) => `${i + 1}. ${s.title}. ${s.detail}`).join("\n"),
    `${GETTING_STARTED_VIDEO_LABEL}: ${GETTING_STARTED_VIDEO_URL}`,
    `Your plan ${plain.plan}`,
    plain.help,
    emailSignatureText(footer.support, footer.signer),
    emailFooterText(footer),
  ].join("\n\n");
  const rich = words(esc(child), (label, url) => `<a href="${esc(url)}" style="color:#0c0c0e">${label}</a>`);
  const paragraph = (s: string) => `<p style="margin:0 0 16px">${s}</p>`;
  const bold = (s: string) => `<strong style="font-weight:600">${s}</strong>`;
  const steps = rich.steps.map((s, i) => `<tr><td valign="top" style="width:14px;padding:0 12px 14px 0;font-weight:600">${i + 1}</td><td style="padding:0 0 14px">${bold(s.title)}<br>${s.detail}</td></tr>`).join("");
  const body = `<tr><td style="padding:0 24px">
${paragraph(esc(greeting))}
${paragraph(rich.intro)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-family:${EMAIL_FONT};font-size:16px;line-height:1.5;color:#0c0c0e">${steps}</table>
${emailButtonHtml(GETTING_STARTED_VIDEO_LABEL, GETTING_STARTED_VIDEO_URL)}
${paragraph(`${bold("Your plan")} ${rich.plan}`)}
${paragraph(rich.help)}
</td></tr>`;
  return { subject, text, html: emailDocument({ title: subject, preview: free ? `Your first charge is on ${p.firstCharge}. Cancel before then and you pay nothing.` : w.emailPreview, body, footer }) };
}

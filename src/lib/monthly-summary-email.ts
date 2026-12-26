import { SUPPORT_EMAIL } from "@/lib/contact";
import { emailButtonLinkHtml, emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { sendEmailOnceInTime, type EmailMessage, type MailTransport, type ReleasableLedger } from "@/lib/email-delivery";
import { TIME_LIMIT_MS as SEND_LIMIT_MS } from "@/lib/email-resend";
import { addDays, addMonths, familyZone, formatCalendarDate, localDateTime, localMonth, oldestChildRegion, type FamilyZone } from "@/lib/family-time";
import { firstDeliveryMonth, offeredSummaryMonth } from "@/lib/monthly-summary-offer";
import type { DeliveryCorrectionRecord, DeliveryRecord } from "@/lib/parent-view";
import { canGetEmail } from "@/lib/reminder-schedule";
import { MAX_SEND_ATTEMPTS, type LogStatus } from "@/lib/reminders";

export const SEND_HOUR = 7;
export const LATE_DAYS = 7;
export const RUN_LIMIT = 20;
export const CLAIM_LIMIT_MS = 5_000;
export const AFTER_CLAIM_MS = 1_000 + SEND_LIMIT_MS + 3_000;
export const ONE_SEND_MS = CLAIM_LIMIT_MS + AFTER_CLAIM_MS;

export interface MonthlyParent {
  id: string;
  name: string;
  email: string;
  timeZone?: string | null;
  postal: string | null;
  dashboardOpen: boolean;
}

export interface MonthlyChild {
  id: string;
  parentId: string;
  firstName: string;
  province?: string | null;
  country?: string | null;
  subdivision?: string | null;
  created_at?: string;
}

export interface MonthlyLogEntry {
  id: string;
  kind: "monthly_summary" | "monthly_summary_unsubscribe";
  parentId: string;
  month: string | null;
  status: LogStatus | null;
  attempts: number;
}

export interface MonthlyState {
  parents: readonly MonthlyParent[];
  children: readonly MonthlyChild[];
  deliveries: readonly DeliveryRecord[];
  corrections: readonly DeliveryCorrectionRecord[];
  log: readonly MonthlyLogEntry[];
}

export interface DueMonthly {
  parentId: string;
  month: string;
  childIds: string[];
  retry: { logId: string; attempts: number } | null;
}

const oldestFirst = (a: MonthlyChild, b: MonthlyChild) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id);

export function dueMonthlyEmails(state: MonthlyState, now: number): DueMonthly[] {
  const off = new Set(state.log.filter((e) => e.kind === "monthly_summary_unsubscribe").map((e) => e.parentId));
  const parents = state.parents.filter((p) => p.dashboardOpen && !off.has(p.id) && canGetEmail(p.email));
  if (parents.length === 0) return [];
  const logsByParent = Map.groupBy(state.log.filter((e) => e.kind === "monthly_summary"), (e) => e.parentId);
  const childrenByParent = Map.groupBy(state.children, (c) => c.parentId);
  const deliveriesByChild = Map.groupBy(state.deliveries, (d) => d.childId);
  const correctionsByWorkbook = Map.groupBy(state.corrections, (c) => c.workbookId);
  const firstMonth = (childId: string, zone: FamilyZone) => {
    const deliveries = deliveriesByChild.get(childId) ?? [];
    const books = new Set(deliveries.map((d) => d.workbookId));
    const corrections = [...books].flatMap((id) => correctionsByWorkbook.get(id) ?? []);
    return firstDeliveryMonth(deliveries, corrections, childId, zone);
  };
  const families = parents.map((parent, index) => {
    const kids = (childrenByParent.get(parent.id) ?? []).sort(oldestFirst);
    const zone = familyZone({ timeZone: parent.timeZone, postal: parent.postal, ...oldestChildRegion(kids) });
    return { parentId: parent.id, kids, zone, index };
  });
  const due: (DueMonthly | null)[] = families.map(() => null);
  for (const [zone, group] of Map.groupBy(families, (f) => f.zone)) {
    const thisMonth = localMonth(now, zone);
    const first = `${thisMonth}-01`;
    if (now < localDateTime(first, zone, SEND_HOUR) || now >= localDateTime(addDays(first, LATE_DAYS), zone)) continue;
    const month = addMonths(thisMonth, -1);
    for (const { parentId, kids, index } of group) {
      const logged = logsByParent.get(parentId)?.find((e) => e.month === month);
      if (logged && (logged.status !== "failed" || logged.attempts >= MAX_SEND_ATTEMPTS)) continue;
      const childIds = kids.filter((c) => offeredSummaryMonth(firstMonth(c.id, zone), now, zone) === month).map((c) => c.id);
      if (childIds.length === 0) continue;
      due[index] = { parentId, month, childIds, retry: logged ? { logId: logged.id, attempts: logged.attempts } : null };
    }
  }
  return due.filter((d) => d !== null).sort((a, b) => a.month.localeCompare(b.month) || a.parentId.localeCompare(b.parentId));
}

export interface MonthlyEmailInput {
  parentName: string;
  month: string;
  children: { name: string; url: string }[];
  unsubscribeUrl: string;
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const INK_2 = "#44444c";

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
const joinNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function monthlyEmail(e: MonthlyEmailInput): { subject: string; text: string; html: string } {
  const names = e.children.map((c) => c.name);
  const monthName = formatCalendarDate(`${e.month}-01`, { month: "long" });
  const monthYear = formatCalendarDate(`${e.month}-01`, { month: "long", year: "numeric" });
  const several = e.children.length > 1;
  const subject = `${monthName} summary: ${joinNames(names)}`;
  const ready = several ? `The summaries for ${monthYear} are ready for ${joinNames(names)}.` : `${names[0]}'s summary for ${monthYear} is ready.`;
  const what = several
    ? "Each one is a single page on the child's month: the level, the workbooks and what comes next. You can print it or take it to a teacher meeting."
    : "It is a single page on the month: the level, the workbooks and what comes next. You can print it or take it to a teacher meeting.";
  const where = several ? "You can find each summary on the child's Overview page." : `You can find it on ${names[0]}'s Overview page.`;
  const paragraphs = [ready, what, where];
  const signIn = "If you are signed out, sign in first and the page opens.";
  const greeting = firstName(e.parentName) ? `Hi ${firstName(e.parentName)},` : "Hi there,";
  const button = (name: string) => `Open ${name}'s Overview`;
  const footer = {
    why: "You get this email once a month, when a summary is ready for your family.",
    unsubscribe: { url: e.unsubscribeUrl, label: "Turn off monthly summary emails" },
  };

  const text = [
    greeting,
    ...paragraphs,
    `${e.children.map((c) => `${button(c.name)}: ${c.url}`).join("\n")}\n${signIn}`,
    emailSignatureText(),
    emailFooterText(footer),
  ].join("\n\n");

  const p = (body: string, style = "") => `<p style="margin:0 0 14px;${style}">${body}</p>`;
  const html = emailDocument({ title: subject, preview: ready, footer, body: `
<tr><td style="padding:0 24px 4px">
${p(esc(greeting))}
${paragraphs.map((x) => p(esc(x))).join("\n")}
</td></tr>
${e.children.map((c) => `<tr><td style="padding:6px 24px 8px">
${emailButtonLinkHtml(button(c.name), c.url)}
</td></tr>`).join("\n")}
<tr><td style="padding:0 24px 4px">${p(esc(signIn), `margin:8px 0 0;font-size:14px;color:${INK_2}`)}</td></tr>
` });
  return { subject, text, html };
}

export const overviewUrl = (origin: string, childId: string) => `${origin}/account?child=${encodeURIComponent(childId)}`;

export const monthlyLinks = (origin: string, token: string) => ({
  unsubscribeUrl: `${origin}/unsubscribe?t=${token}`,
  oneClickUrl: `${origin}/api/unsubscribe?t=${token}`,
});

export function monthlyMessage(due: DueMonthly, token: string, state: MonthlyState, origin: string): EmailMessage | null {
  const parent = state.parents.find((p) => p.id === due.parentId);
  if (!parent) return null;
  const children: MonthlyEmailInput["children"] = [];
  for (const id of due.childIds) {
    const child = state.children.find((c) => c.id === id && c.parentId === parent.id);
    if (!child) return null;
    children.push({ name: child.firstName.trim() || "Your child", url: overviewUrl(origin, child.id) });
  }
  const links = monthlyLinks(origin, token);
  const email = monthlyEmail({ parentName: parent.name, month: due.month, children, unsubscribeUrl: links.unsubscribeUrl });
  return {
    sender: { to: "parent" },
    to: parent.email,
    replyTo: SUPPORT_EMAIL,
    subject: email.subject,
    text: email.text,
    html: email.html,
    headers: { "List-Unsubscribe": `<${links.oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

export interface MonthlyStore {
  load(now: number, signal?: AbortSignal): Promise<MonthlyState>;
  ledger: ReleasableLedger<DueMonthly, string>;
}

export interface MonthlyTime {
  now(): number;
  endAt: number;
}

export interface MonthlyRunResult {
  due: number;
  sent: number;
  failed: number;
  busy: number;
  unknown: number;
  released: number;
  stuck: number;
  outOfTime: boolean;
}

async function loadInTime(store: MonthlyStore, now: number, time: MonthlyTime | undefined): Promise<MonthlyState | null> {
  if (!time) return store.load(now);
  const room = time.endAt - ONE_SEND_MS - time.now();
  if (room <= 0) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // External (@supabase/supabase-js): may not abort immediately and retries GET errors whose name is not AbortError, so call controller.abort() with no custom reason and race against a timeout.
  const stopped = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, room);
  });
  try {
    return await Promise.race([store.load(now, controller.signal), stopped]);
  } catch (e) {
    if (controller.signal.aborted) return null;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function runMonthlyEmails(
  store: MonthlyStore,
  now: number,
  deps: { origin: string; newToken(): { token: string; hash: string }; transport?: MailTransport; limit?: number; time?: MonthlyTime },
): Promise<MonthlyRunResult> {
  const { time } = deps;
  const left = () => (time ? time.endAt - time.now() : Infinity);
  const result: MonthlyRunResult = { due: 0, sent: 0, failed: 0, busy: 0, unknown: 0, released: 0, stuck: 0, outOfTime: false };
  const state = await loadInTime(store, now, time);
  if (!state) return { ...result, outOfTime: true };
  const due = dueMonthlyEmails(state, now);
  result.due = due.length;
  for (const d of due.slice(0, deps.limit ?? RUN_LIMIT)) {
    if (left() < ONE_SEND_MS) {
      result.outOfTime = true;
      break;
    }
    const { token, hash } = deps.newToken();
    const message = monthlyMessage(d, token, state, deps.origin);
    if (!message) {
      console.error("[monthly summary] email not built: parent or child not loaded", d.month);
      result.failed++;
      continue;
    }
    try {
      const outcome = await sendEmailOnceInTime(store.ledger, d, message, { transport: deps.transport, claimFields: { unsubscribe_hash: hash }, inTime: () => left() >= AFTER_CLAIM_MS });
      if (outcome.status === "sent") result.sent++;
      else if (outcome.status === "refused") result.failed++;
      else if (outcome.status === "busy") result.busy++;
      else if (outcome.status === "not_sent") {
        result.outOfTime = true;
        if (outcome.released) result.released++;
        else {
          console.error("[monthly summary] the claim could not go back; nothing went and the row stays claimed", d.month);
          result.stuck++;
        }
      } else {
        console.error("[monthly summary] delivery unknown; the row stays claimed", d.month, outcome.error);
        result.unknown++;
      }
    } catch (e) {
      console.error("[monthly summary] claim failed", d.month, e instanceof Error ? e.message : e);
      result.failed++;
    }
  }
  return result;
}

import { SUPPORT_EMAIL } from "@/lib/contact";
import { emailDocument, emailFooterText, emailSignatureText } from "@/lib/email-brand";
import { sendEmailOnce, type EmailMessage, type MailTransport, type SendLedger } from "@/lib/email-delivery";
import { NOTE_CALL_KINDS, noteSentences, noteTranscriptLines, type CallNote } from "@/lib/maya-call-note";
import { addDays, familyTime, familyZone, oldestChildRegion, formatCalendarDate, localDateTime, localDay, weekStartFor, type FamilyZone } from "@/lib/family-time";
export { localDay, weekStartFor } from "@/lib/family-time";
import { canGetEmail } from "@/lib/reminder-schedule";
import { MAX_SEND_ATTEMPTS, type LogStatus } from "@/lib/reminders";

export const SEND_HOUR = 7;
export const LATE_DAYS = 7;
export const LOOKBACK_DAYS = 7 + LATE_DAYS;
export const MAX_EMAIL_CALLS = 10;
export const RUN_LIMIT = 20;

export interface WeeklyParent {
  id: string;
  name: string;
  email: string;
  timeZone?: string | null;
  postal: string | null;
  test?: boolean;
}

export interface WeeklyChild {
  id: string;
  parentId: string;
  firstName: string;
  province?: string | null;
  country?: string | null;
  subdivision?: string | null;
  created_at?: string;
}

export interface WeeklyCall {
  callId: string;
  parentId: string;
  childId: string;
  endedAt: string;
  notePending: boolean;
  kind: string;
  noTalk?: boolean;
}

export interface WeeklyLogEntry {
  id: string;
  kind: "maya_weekly" | "maya_unsubscribe";
  parentId: string;
  weekStart: string | null;
  status: LogStatus | null;
  attempts: number;
  callIds?: string[];
}

export interface WeeklyState {
  parents: readonly WeeklyParent[];
  children: readonly WeeklyChild[];
  calls: readonly WeeklyCall[];
  notes: readonly CallNote[];
  log: readonly WeeklyLogEntry[];
}

export interface DueWeekly {
  parentId: string;
  weekStart: string;
  zone: FamilyZone;
  callIds: string[];
  retry: { logId: string; attempts: number } | null;
}

function weeklyWindow(now: number, zone: FamilyZone) {
  const today = localDay(now, zone);
  const monday = weekStartFor(today);
  return {
    weekStart: addDays(monday, -7),
    callsBefore: localDateTime(monday, zone),
    release: localDateTime(monday, zone, SEND_HOUR),
    expires: localDateTime(addDays(monday, LATE_DAYS), zone),
    waitForNotes: today < addDays(monday, LATE_DAYS - 1),
  };
}

export function dueWeeklyEmails(state: WeeklyState, now: number): DueWeekly[] {
  const off = new Set(state.log.filter((e) => e.kind === "maya_unsubscribe").map((e) => e.parentId));
  const logsByParent = Map.groupBy(state.log.filter((e) => e.kind === "maya_weekly"), (e) => e.parentId);
  const childrenByParent = Map.groupBy(state.children, (c) => c.parentId);
  const callsByParent = Map.groupBy(state.calls, (c) => c.parentId);
  const notesByCall = Map.groupBy(state.notes, (n) => n.callId);
  const hasNote = (call: WeeklyCall) => notesByCall.get(call.callId)?.some((n) => n.parentId === call.parentId && n.childId === call.childId);
  const windows = new Map<FamilyZone, ReturnType<typeof weeklyWindow>>();
  const lookback = now - LOOKBACK_DAYS * 86_400_000;
  const noteKinds: readonly string[] = NOTE_CALL_KINDS;
  const due: DueWeekly[] = [];
  for (const parent of state.parents) {
    if (parent.test || off.has(parent.id) || !canGetEmail(parent.email)) continue;
    const zone = familyZone({ ...parent, ...oldestChildRegion(childrenByParent.get(parent.id) ?? []) });
    let window = windows.get(zone);
    if (!window) {
      window = weeklyWindow(now, zone);
      windows.set(zone, window);
    }
    if (now < window.release || now >= window.expires) continue;
    const { weekStart } = window;
    const logs = logsByParent.get(parent.id) ?? [];
    const logged = logs.find((e) => e.weekStart === weekStart);
    if (logged && (logged.status !== "failed" || logged.attempts >= MAX_SEND_ATTEMPTS)) continue;
    const covered = new Set(logs.filter((e) => e.status === "sent" || e.status === "claimed").flatMap((e) => e.callIds ?? []));
    const eligible = new Map<string, { call: WeeklyCall; endedAt: number }>();
    for (const call of callsByParent.get(parent.id) ?? []) {
      if (!noteKinds.includes(call.kind) || call.noTalk || covered.has(call.callId)) continue;
      const endedAt = Date.parse(call.endedAt);
      if (endedAt >= lookback && endedAt < window.callsBefore) eligible.set(call.callId, { call, endedAt });
    }
    if (!eligible.size) continue;
    const calls = [...eligible.values()];
    if (window.waitForNotes && calls.some(({ call }) => call.notePending || !hasNote(call))) continue;
    const callIds = calls
      .sort((a, b) => b.endedAt - a.endedAt || a.call.callId.localeCompare(b.call.callId))
      .map(({ call }) => call.callId);
    due.push({ parentId: parent.id, weekStart, zone, callIds, retry: logged ? { logId: logged.id, attempts: logged.attempts } : null });
  }
  return due.sort((a, b) => a.weekStart.localeCompare(b.weekStart) || a.parentId.localeCompare(b.parentId));
}

const byEnd = (a: CallNote, b: CallNote) => Date.parse(b.callEndedAt) - Date.parse(a.callEndedAt) || a.callId.localeCompare(b.callId);

export interface WeeklyEmailCall {
  endedAt: string;
  minutes: number;
  sentences: string[];
  transcript: { speaker: string; text: string; note: boolean }[];
}

export interface WeeklyEmailInput {
  parentName: string;
  weekStart: string;
  coveredWeeks?: string[];
  zone: FamilyZone;
  children: { name: string; calls: WeeklyEmailCall[] }[];
  unsubscribeUrl: string;
  omittedCalls: number;
  missingNotes: number;
  childNames?: string[];
}

const ENTITY: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);
const INK_2 = "#44444c";
const RULE = "#e4e4e7";

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const joinNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const dayLabel = (day: string) => formatCalendarDate(day, { weekday: "long", month: "long", day: "numeric" });
const clock = (iso: string, zone: FamilyZone) => familyTime(Date.parse(iso), zone);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function weeklyEmail(e: WeeklyEmailInput): { subject: string; text: string; html: string } {
  const names = e.childNames ?? e.children.map((c) => c.name);
  const calls = e.children.reduce((n, c) => n + c.calls.length, 0);
  const subject = `Maya this week: ${joinNames(names)}`;
  const weeks = e.coveredWeeks?.length ? [...e.coveredWeeks].sort() : [e.weekStart];
  const period = `${dayLabel(weeks[0])} to ${dayLabel(addDays(weeks.at(-1)!, 6))}`;
  const noteIntro = !calls && !e.omittedCalls ? "No call notes are available yet." : e.missingNotes ? "Here are the available call notes and what was said." : "Here is a short note about each call, and what was said.";
  const intro = `${joinNames(names)} had ${plural(calls + e.omittedCalls + e.missingNotes, "call")} with Maya, our AI teaching assistant, from ${period}. ${noteIntro}`;
  const more = e.omittedCalls ? `There ${e.omittedCalls === 1 ? "was" : "were"} ${plural(e.omittedCalls, "more call")} this week. This email shows the newest ${MAX_EMAIL_CALLS}.` : "";
  const missing = e.missingNotes ? `${plural(e.missingNotes, "call")} this week ${e.missingNotes === 1 ? "has" : "have"} no note yet.` : "";
  const preview = `${joinNames(names)} had ${plural(calls + e.omittedCalls + e.missingNotes, "call")} with Maya this week.`;
  const why = "You get one Maya email each week when your family has calls with Maya. We send none for weeks without calls.";
  const footer = { why, unsubscribe: { url: e.unsubscribeUrl, label: "Turn off these Maya emails" } };
  const several = e.children.length > 1;
  const callLabel = (c: WeeklyEmailCall) => `${dayLabel(localDay(Date.parse(c.endedAt), e.zone))} · ${clock(c.endedAt, e.zone)} · ${plural(c.minutes, "minute")}`;

  const weekHeading = (calls: WeeklyEmailCall[], index: number) => {
    const week = (c: WeeklyEmailCall) => weekStartFor(localDay(c.endedAt, e.zone));
    return weeks.length > 1 && (index === 0 || week(calls[index]) !== week(calls[index - 1])) ? `Week of ${dayLabel(week(calls[index]))}` : "";
  };
  const textCalls = e.children.flatMap((child) => [
    ...(several ? [child.name.toUpperCase()] : []),
    ...child.calls.map((c, i) => [
      ...(weekHeading(child.calls, i) ? [weekHeading(child.calls, i)] : []),
      callLabel(c),
      c.sentences.join(" "),
      "What was said:",
      ...c.transcript.map((l) => (l.note ? `(${l.text})` : `${l.speaker}: ${l.text}`)),
    ].join("\n")),
  ]);
  const text = [`Hi ${firstName(e.parentName)},`, intro, ...(more ? [more] : []), ...(missing ? [missing] : []), ...textCalls, emailSignatureText(), emailFooterText(footer)].join("\n\n");

  const p = (body: string, style = "") => `<p style="margin:0 0 14px;${style}">${body}</p>`;
  const line = (l: WeeklyEmailCall["transcript"][number]) => l.note
    ? `<p style="margin:0 0 6px;font-size:14px;color:${INK_2};font-style:italic">${esc(l.text)}</p>`
    : `<p style="margin:0 0 6px;font-size:14px"><strong style="font-weight:600">${esc(l.speaker)}:</strong> ${esc(l.text)}</p>`;
  const htmlCalls = e.children.map((child) => `
${several ? `<tr><td style="padding:18px 24px 0"><h2 style="margin:0;font-size:18px;line-height:1.3;font-weight:600">${esc(child.name)}</h2></td></tr>` : ""}
${child.calls.map((c, i) => `<tr><td style="padding:14px 24px 0">
${weekHeading(child.calls, i) ? `<h3 style="font-size:16px">${esc(weekHeading(child.calls, i))}</h3>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid ${RULE};padding:16px 0 0">
${p(esc(callLabel(c)), `margin:0 0 8px;font-size:14px;color:${INK_2}`)}
${p(esc(c.sentences.join(" ")))}
${c.transcript.length ? `${p("What was said", `margin:0 0 8px;font-size:14px;font-weight:600;color:${INK_2}`)}
<div style="border-left:3px solid ${RULE};padding:2px 0 2px 12px">${c.transcript.map(line).join("\n")}</div>` : ""}
</td></tr></table>
</td></tr>`).join("\n")}`).join("\n");
  const html = emailDocument({ title: subject, preview, footer, body: `
<tr><td style="padding:0 24px 4px">
${p(`Hi ${esc(firstName(e.parentName))},`)}
${p(esc(intro))}
${more ? p(esc(more)) : ""}
${missing ? p(esc(missing)) : ""}
</td></tr>
${htmlCalls}
` });
  return { subject, text, html };
}

export const weeklyLinks = (origin: string, token: string) => ({
  unsubscribeUrl: `${origin}/unsubscribe?t=${token}`,
  oneClickUrl: `${origin}/api/unsubscribe?t=${token}`,
});

export function weeklyMessage(due: DueWeekly, token: string, state: WeeklyState, origin: string): EmailMessage | null {
  const parent = state.parents.find((p) => p.id === due.parentId);
  const calls = due.callIds.map((id) => state.calls.find((c) => c.callId === id && c.parentId === due.parentId));
  if (!parent || calls.some((c) => !c)) return null;
  const completed = calls as WeeklyCall[];
  const notes = completed.flatMap((c) => state.notes.filter((n) => n.callId === c.callId && n.parentId === c.parentId && n.childId === c.childId));
  const children: (WeeklyEmailInput["children"][number] & { id: string })[] = [];
  const shown = [...notes].sort(byEnd).slice(0, MAX_EMAIL_CALLS);
  for (const note of shown) {
    const child = state.children.find((c) => c.id === note.childId && c.parentId === parent.id);
    if (!child) return null;
    const name = child.firstName.trim() || "Your child";
    let group = children.find((g) => g.id === child.id);
    if (!group) children.push((group = { id: child.id, name, calls: [] }));
    group.calls.push({
      endedAt: note.callEndedAt,
      minutes: note.facts.minutes,
      sentences: noteSentences(note, name),
      transcript: noteTranscriptLines(note, name).map((l) => ({ speaker: l.speaker === "maya" ? "Maya" : name, text: l.text, note: l.speaker === "note" })),
    });
  }
  const childNames: string[] = [];
  const childIds = new Set<string>();
  for (const call of completed) {
    const child = state.children.find((c) => c.id === call.childId && c.parentId === parent.id);
    if (!child) return null;
    if (!childIds.has(child.id)) childNames.push(child.firstName.trim() || "Your child");
    childIds.add(child.id);
  }
  const links = weeklyLinks(origin, token);
  const email = weeklyEmail({ parentName: parent.name, weekStart: due.weekStart, coveredWeeks: [...new Set(completed.map((c) => weekStartFor(localDay(c.endedAt, due.zone))))], zone: due.zone, children, childNames, omittedCalls: notes.length - shown.length, missingNotes: completed.length - notes.length, unsubscribeUrl: links.unsubscribeUrl });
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

export interface WeeklyStore {
  load(now: number): Promise<WeeklyState>;
  ledger: SendLedger<DueWeekly, string>;
}

export interface WeeklyRunResult {
  due: number;
  sent: number;
  failed: number;
  busy: number;
  unknown: number;
}

export async function runWeeklyEmails(
  store: WeeklyStore,
  now: number,
  deps: { origin: string; newToken(): { token: string; hash: string }; transport?: MailTransport; limit?: number },
): Promise<WeeklyRunResult> {
  const state = await store.load(now);
  const due = dueWeeklyEmails(state, now);
  const result: WeeklyRunResult = { due: due.length, sent: 0, failed: 0, busy: 0, unknown: 0 };
  for (const d of due.slice(0, deps.limit ?? RUN_LIMIT)) {
    const { token, hash } = deps.newToken();
    const message = weeklyMessage(d, token, state, deps.origin);
    if (!message) {
      console.error("[maya weekly] email not built: parent, child or note not loaded", d.weekStart);
      result.failed++;
      continue;
    }
    const outcome = await sendEmailOnce(store.ledger, d, message, { transport: deps.transport, claimFields: { unsubscribe_hash: hash } });
    if (outcome.status === "sent") result.sent++;
    else if (outcome.status === "refused") result.failed++;
    else if (outcome.status === "busy") result.busy++;
    else {
      console.error("[maya weekly] delivery unknown; the row stays claimed", d.weekStart, outcome.error);
      result.unknown++;
    }
  }
  return result;
}

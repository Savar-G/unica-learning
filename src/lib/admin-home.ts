import { dayKey, shiftDay, type Activity, type Dashboard, type Family, type FunnelStage, type RangeKey } from "@/lib/admin-dashboard";
import { groupBooks, makingView, type Book, type Stage as BookStage } from "@/lib/admin-production";
import { formatInZone, partsInZone, PACIFIC_ZONE } from "@/lib/family-time";
import { READING_ISSUES, readingIssueText, type ReadingIssue } from "@/lib/scan-observation";

const DAY_MS = 86_400_000;
export const STRIP_DAYS = 14;
export const DOT_CAP = 4;
export const NEWEST_MAX = 3;
export const TIMELINE_MAX = 7;

const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function lastDays(now: string | Date, n = STRIP_DAYS): string[] {
  const today = dayKey(now);
  return Array.from({ length: n }, (_, i) => shiftDay(today, i - n + 1));
}

export function thisWeekDays(today: string): number {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function perDay(days: readonly string[], times: readonly (string | null | undefined)[], now: string): number[] {
  const end = Date.parse(now);
  const index = new Map(days.map((d, i) => [d, i]));
  const out = days.map(() => 0);
  for (const t of times) {
    if (!t || Date.parse(t) > end) continue;
    const i = index.get(dayKey(t));
    if (i !== undefined) out[i]++;
  }
  return out;
}

export interface DayColumn {
  day: string;
  n: number;
  thisWeek: boolean;
}
export interface DotColumn extends DayColumn { dots: number; more: number }
export interface BarColumn extends DayColumn { height: number }

const band = (days: readonly string[]) => thisWeekDays(days[days.length - 1] ?? "1970-01-05");

export function dotColumns(days: readonly string[], counts: readonly number[], cap = DOT_CAP): DotColumn[] {
  const week = band(days);
  return days.map((day, i) => ({ day, n: counts[i] ?? 0, dots: Math.min(counts[i] ?? 0, cap), more: Math.max(0, (counts[i] ?? 0) - cap), thisWeek: i >= days.length - week }));
}

export function barColumns(days: readonly string[], counts: readonly number[]): BarColumn[] {
  const week = band(days);
  const top = Math.max(1, ...counts);
  return days.map((day, i) => ({ day, n: counts[i] ?? 0, height: Math.round(((counts[i] ?? 0) / top) * 100), thisWeek: i >= days.length - week }));
}

export const PERIOD: Record<RangeKey, { now: string; before: string | null }> = {
  today: { now: "today", before: "yesterday" },
  "7d": { now: "in the last 7 days", before: "the 7 days before" },
  "30d": { now: "in the last 30 days", before: "the 30 days before" },
  all: { now: "all time", before: null },
};

export function spanOf(d: Pick<Dashboard, "days" | "now" | "range">): { inCur: (iso: string | null | undefined) => boolean; inPrev: ((iso: string | null | undefined) => boolean) | null } {
  const now = Date.parse(d.now);
  const n = d.days.length;
  const cur = new Set(d.days);
  const prev = new Set(d.days.map((day) => shiftDay(day, -n)));
  const prevEnd = now - n * DAY_MS;
  const all = d.range === "all";
  return {
    inCur: (iso) => !!iso && Date.parse(iso) <= now && (all || cur.has(dayKey(iso))),
    inPrev: all ? null : (iso) => !!iso && prev.has(dayKey(iso)) && Date.parse(iso) <= prevEnd,
  };
}

export function changeText(value: number, prev: number | null, range: RangeKey): { text: string; tone: "up" | "down" | "same" } | null {
  const before = PERIOD[range].before;
  if (prev === null || !before) return null;
  const d = value - prev;
  if (d > 0) return { text: `Up ${d} on ${before}`, tone: "up" };
  if (d < 0) return { text: `Down ${-d} on ${before}`, tone: "down" };
  return { text: `Same as ${before}`, tone: "same" };
}

export function homeDate(now: string | Date): string {
  const p = partsInZone(now, PACIFIC_ZONE, { weekday: "long", day: "numeric", month: "long" });
  return `${p.weekday} ${p.day} ${p.month}`;
}

export function whenShort(iso: string | null | undefined, now: string): string {
  if (!iso) return "";
  const day = dayKey(iso), today = dayKey(now);
  const time = formatInZone(iso, PACIFIC_ZONE, { hour: "numeric", minute: "2-digit" }).replace(/\s?a\.m\./i, " am").replace(/\s?p\.m\./i, " pm");
  if (day === today) return time;
  if (day === shiftDay(today, -1)) return `Yesterday, ${time}`;
  return `${formatInZone(iso, PACIFIC_ZONE, { month: "short", day: "numeric" })}, ${time}`;
}

export const CUSTOMER_STAGES: readonly Family["stage"][] = ["card_saved", "trial", "paying"];
export const PAYMENT_FAILING = "Payment failing";

export interface CustomersPanel {
  count: number;
  prev: number | null;
  active: number;
  days: DotColumn[];
  cards14: number;
  newest: Family[];
  failing: Family[];
}

export function customersPanel(d: Dashboard, max = NEWEST_MAX): CustomersPanel {
  const real = d.families.filter((f) => !f.test);
  const span = spanOf(d);
  const firstSave = (f: Family) => f.reached.card_saved;
  const days = lastDays(d.now);
  const counts = perDay(days, real.flatMap((f) => f.cards.map((c) => c.savedAt)), d.now);
  return {
    count: real.filter((f) => span.inCur(firstSave(f))).length,
    prev: span.inPrev ? real.filter((f) => span.inPrev!(firstSave(f))).length : null,
    active: real.filter((f) => f.stage === "trial" || f.stage === "paying").length,
    days: dotColumns(days, counts),
    cards14: counts.reduce((n, c) => n + c, 0),
    newest: d.families.filter((f) => CUSTOMER_STAGES.includes(f.stage) && firstSave(f))
      .sort((a, b) => firstSave(b)!.localeCompare(firstSave(a)!)).slice(0, max),
    failing: d.needs.find((n) => n.title === PAYMENT_FAILING)?.families ?? [],
  };
}

const BOOK_ORDER: readonly BookStage[] = ["none", "review", "making", "approved", "printed", "shipped", "delivered"];

export function customerLine(f: Family, books: readonly Book[] | null): string {
  if (f.stage === "trial") {
    const end = f.subscriptions.find((s) => s.status === "trialing")?.trialEnd;
    return end ? `Free month. First charge ${formatInZone(end, PACIFIC_ZONE, { month: "short", day: "numeric" })}.` : "In the free month.";
  }
  if (f.stage === "paying") return f.subscription ? `Paying CAD ${f.subscription.monthly.toFixed(2)} a month.` : "Paying.";
  const mine = (books ?? []).filter((b) => b.parentId === f.id);
  if (!books || mine.length === 0) return "Card saved. No plan started yet.";
  const first = [...mine].sort((a, b) => BOOK_ORDER.indexOf(a.stage) - BOOK_ORDER.indexOf(b.stage))[0];
  const none = mine.filter((b) => b.stage === "none").length;
  const words: Record<BookStage, string> = {
    none: none > 1 ? `${none} children have no workbook yet.` : "No workbook yet.",
    review: "A draft is ready to review.",
    making: "A workbook is being made.",
    approved: "Workbook approved, ready to print.",
    printed: "Workbook printed, ready to ship.",
    shipped: "Workbook shipped, delivery not confirmed yet.",
    delivered: "Workbook delivered.",
  };
  return `Card saved. ${words[first.stage]}`;
}

export const CHECK_PLAN = "Check the plan on Plans and delivery.";

export type CustomerAction = { kind: "prepare"; book: Book } | { kind: "prepare-many"; count: number } | { kind: "check-plan" } | null;

const waitsForPlan = (b: Book) => b.stage === "delivered" && b.number === 1 && !!b.cardSavedAt && !b.planStarted;

export function planCandidates(books: readonly Book[]): { childId: string; parentId: string }[] {
  return books.filter(waitsForPlan).map((b) => ({ childId: b.childId, parentId: b.parentId }));
}

export interface PlanEvidence {
  cards: { id: string; childId: string; parentId: string }[];
  starts: { cardSetupId: string; state: string }[];
  sentEmails: string[];
  states: { childId: string; parentId: string; kind: string }[];
}

const STARTED_KINDS: readonly string[] = ["free_month", "paying", "payment_failed", "paused", "ending", "ended"];

export function neverStartedChildren(candidates: readonly { childId: string; parentId: string }[], ev: PlanEvidence): Set<string> {
  const out = new Set<string>();
  for (const c of candidates) {
    const cards = new Set(ev.cards.filter((x) => x.childId === c.childId && x.parentId === c.parentId).map((x) => x.id));
    const rows = ev.states.filter((x) => x.childId === c.childId);
    const mine = rows.find((x) => x.parentId === c.parentId);
    const started = ev.starts.some((s) => cards.has(s.cardSetupId) && (s.state === "started" || s.state === "other"))
      || ev.sentEmails.includes(c.childId) || rows.some((x) => STARTED_KINDS.includes(x.kind));
    if (!started && (rows.length === 0 || mine?.kind === "not_started")) out.add(c.childId);
  }
  return out;
}

export function customerAction(f: Family, books: readonly Book[] | null, o: { incomplete?: boolean; neverStarted?: ReadonlySet<string> | null } = {}): CustomerAction {
  if (!books) return null;
  const mine = books.filter((b) => b.parentId === f.id);
  const none = mine.filter((b) => b.stage === "none");
  if (!o.incomplete && none.length === 1) return { kind: "prepare", book: none[0] };
  if (!o.incomplete && none.length > 1) return { kind: "prepare-many", count: none.length };
  const never = o.neverStarted;
  if (never && mine.some((b) => waitsForPlan(b) && never.has(b.childId))) return { kind: "check-plan" };
  return null;
}

const FUNNEL_STEPS: readonly { stage: FunnelStage; label: string }[] = [
  { stage: "account", label: "Signed up" },
  { stage: "started", label: "Started the test" },
  { stage: "finished", label: "Finished the test" },
  { stage: "card_saved", label: "Card saved" },
];
export const NUDGES: readonly { title: string; words: string }[] = [
  { title: "Stuck in the test", words: "stuck in the test" },
  { title: "Left the payment page", words: "left the payment page" },
];

export interface SignupsPanel {
  count: number;
  prev: number | null;
  days: BarColumn[];
  total14: number;
  funnel: { stage: FunnelStage; label: string; n: number; pct: number }[];
  nudges: { words: string; families: Family[] }[];
}

export function signupsPanel(d: Dashboard): SignupsPanel {
  const accounts = d.kpis.find((k) => k.key === "accounts");
  const days = lastDays(d.now);
  const counts = perDay(days, d.families.filter((f) => !f.test).map((f) => f.createdAt), d.now);
  const at = (s: FunnelStage) => d.funnel.find((x) => x.stage === s)?.inRange ?? 0;
  const first = at("account");
  return {
    count: accounts?.value ?? 0,
    prev: accounts?.prev ?? null,
    days: barColumns(days, counts),
    total14: counts.reduce((n, c) => n + c, 0),
    funnel: FUNNEL_STEPS.map((s) => ({ ...s, n: at(s.stage), pct: first ? Math.round((at(s.stage) / first) * 100) : 0 })),
    nudges: NUDGES.flatMap((n) => {
      const families = d.needs.find((x) => x.title === n.title)?.families ?? [];
      return families.length ? [{ words: n.words, families }] : [];
    }),
  };
}

export interface ProductionPanel {
  needYou: number;
  review: number;
  none: number;
  total: number;
  line: { bold: string; rest: string };
  running: Book | null;
  otherRunning: number;
  next: Book | null;
  offerPrepare: boolean;
  note: string | null;
}

export const incompleteNote = (shown: number) => `Some books could not be loaded. Showing the first ${shown}.`;

export function productionPanel(books: readonly Book[], now: Date, o: { incomplete?: boolean } = {}): ProductionPanel {
  const real = books.filter((b) => !b.test);
  const review = real.filter((b) => b.stage === "review").length;
  const none = real.filter((b) => b.stage === "none").length;
  const needYou = review + none;
  const hint = review && none ? "Review a draft or start a first workbook."
    : review ? (review === 1 ? "Review the draft." : "Review the drafts.")
      : none ? (none === 1 ? "Start a first workbook." : "Start the first workbooks.") : "";
  const line = needYou > 0 ? { bold: `${pl(needYou, "book needs", "books need")} you.`, rest: hint }
    : real.length === 0 ? { bold: "No workbooks yet.", rest: "A child joins here when their family saves a card." }
      : { bold: "Nothing needs you right now.", rest: "Every book is moving." };
  const making = books.filter((b) => b.stage === "making")
    .sort((a, b) => Number(a.test) - Number(b.test) || (b.at ?? "").localeCompare(a.at ?? ""));
  const running = making[0] ?? null;
  const realMaking = making.filter((b) => !b.test).length;
  const next = groupBooks(books, now).find((g) => g.key === "you")?.books[0] ?? null;
  return {
    needYou, review, none, total: real.length, line, running, otherRunning: Math.max(0, realMaking - (running && !running.test ? 1 : 0)), next,
    offerPrepare: !o.incomplete, note: o.incomplete ? incompleteNote(real.length) : null,
  };
}

export function runningView(book: Book, now: Date): ReturnType<typeof makingView> | null {
  return book.run ? makingView(book.run.run, book.run.activity, now) : null;
}

export interface WaitingAnswer { parent: string; child: string; childName: string; book: number; issue: string | null; since: string; testFamily: boolean }

export const waitReason = (issue: string | null) =>
  issue && (READING_ISSUES as readonly string[]).includes(issue) ? readingIssueText(issue as ReadingIssue) : "Waiting for a person to mark it.";

export interface MarkingPanel {
  count: number;
  sample: number | null;
  oldest: string | null;
  reasons: { text: string; n: number }[];
  books: { childId: string; label: string; n: number }[];
}

export function markingPanel(items: readonly WaitingAnswer[], realTotal: number, isTest: (parentId: string) => boolean): MarkingPanel {
  const real = items.filter((i) => !i.testFamily && !isTest(i.parent));
  const tally = <K extends string>(keys: K[]) => {
    const m = new Map<K, number>();
    for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const names = new Map(real.map((i) => [`${i.child}:${i.book}`, { childId: i.child, label: `${i.childName || "A child"} · Book ${i.book}` }]));
  const count = Math.max(realTotal, real.length);
  return {
    count,
    sample: count > real.length ? real.length : null,
    oldest: real.map((i) => i.since).sort()[0] ?? null,
    reasons: tally(real.map((i) => waitReason(i.issue))).map(([text, n]) => ({ text, n })),
    books: tally(real.map((i) => `${i.child}:${i.book}`)).slice(0, 3).map(([k, n]) => ({ ...names.get(k)!, n })),
  };
}

export function sinceYesterday(d: Pick<Dashboard, "activity" | "now">, max = TIMELINE_MAX): Activity[] {
  const from = shiftDay(dayKey(d.now), -1);
  const now = Date.parse(d.now);
  const limit = Math.trunc(max);
  if (!limit) return [];
  const events: Activity[] = [];
  for (const a of d.activity) {
    if (a && a.kind !== "email" && dayKey(a.at) >= from && Date.parse(a.at) <= now) events.push(a);
    if (events.length === limit) break;
  }
  if (limit < 0) events.length = Math.max(0, events.length + limit);
  return events.reverse();
}

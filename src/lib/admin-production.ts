import type { StartCheck } from "@/lib/admin-start-check";
import type { DraftCounts } from "@/lib/admin-store";
import type { OpenWorkbookStatus, WorkbookSummary } from "@/lib/workbook-content";
import { STALE_SECONDS, type WorkbookRun } from "@/lib/workbook-run-record";
import { plainRunError, runProgress, type RunActivity } from "@/lib/workbook-run-progress";

export const STAGES = ["none", "making", "review", "approved", "printed", "shipped", "delivered"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_TEXT: Record<Stage, string> = {
  none: "No workbook yet", making: "Being made", review: "Ready to review", approved: "Approved", printed: "Printed", shipped: "Shipped", delivered: "Delivered",
};

export const NEEDS_YOU: readonly Stage[] = ["none", "review"];

export const isStage = (s: unknown): s is Stage => typeof s === "string" && (STAGES as readonly string[]).includes(s);

export const STARTED_PLAN_KINDS = ["free_month", "paying", "payment_failed", "paused", "ending"] as const;

export interface ProductionRun {
  run: WorkbookRun;
  counts?: DraftCounts | null;
  notRendered?: number | null;
  oldFormat?: boolean;
  activity?: RunActivity;
}

export interface ProductionInput {
  runs: readonly ProductionRun[];
  workbooks: readonly WorkbookSummary[];
  deliveries: readonly { workbookId: string; deliveredAt: string }[];
  cards: readonly { childId: string; parentId: string; savedAt: string }[];
  plans: readonly { childId: string; parentId: string; kind: string; updatedAt?: string | null }[];
  children?: readonly { id: string; parentId: string; firstName: string }[];
  parents?: readonly { id: string; name: string }[];
  tests: { show: boolean; isTest: (parentId: string) => boolean };
}

export interface EarlierTry {
  runId: string;
  number: number;
  at: string;
  text: string;
}

export interface Book {
  childId: string;
  parentId: string;
  child: string;
  family: string | null;
  test: boolean;
  number: number;
  stage: Stage;
  at: string | null;
  run?: ProductionRun;
  workbook?: WorkbookSummary;
  draftRunId?: string | null;
  deliveredAt?: string | null;
  cardSavedAt?: string | null;
  planStarted?: boolean;
  startCheck?: StartCheck;
  tries: EarlierTry[];
}

const active = (r: WorkbookRun) => r.status === "queued" || r.status === "running";
const newest = <T,>(xs: T[], at: (x: T) => string) => [...xs].sort((a, b) => at(b).localeCompare(at(a)))[0];
const earliest = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;

export function plainTryReason(error: string | null | undefined): string {
  const text = (error ?? "").trim();
  if (!text) return "It stopped before it finished.";
  const changed = /changed since it started/i.test(text) ? /cannot go on: (.+?) changed since it started/i.exec(text)?.[1] ?? "" : null;
  if (changed !== null) {
    const what = /planned book/i.test(changed) ? "The book plan" : /curriculum/i.test(changed) ? "The curriculum" : /site'?s code/i.test(changed) ? "The site"
      : /solve check/i.test(changed) ? "The checking model" : /AI model/i.test(changed) ? "The AI model" : "Something the run was made from";
    return `${what} changed after this run started. Start a new run.`;
  }
  const rules: [RegExp, string][] = [
    [/^Stopped by hand/i, firstLine(text)],
    [/no stored plan/i, "This run has no saved plan, so it cannot go on. Start a new run."],
    [/stored plan is of another shape|call event policy/i, "The workbook rules changed after this run started. Start a new run."],
    [/no workbook curriculum/i, "There is no workbook curriculum for this child yet."],
    [/profile from the assessment/i, "The child's profile could not be built from the test."],
    [/plan could not be made/i, "The two-week plan could not be made."],
    [/AI is off|solve check is off/i, "The AI was not available."],
    [/child is not known/i, "The child was not found."],
    [/statement timeout|canceling statement/i, "The database took too long to save the draft."],
    [/draft was not stored/i, "The draft could not be saved."],
  ];
  const hit = rules.find(([rule]) => rule.test(text));
  return sentence(scrub(hit ? hit[1] : plainRunError(text)));
}

const firstLine = (s: string) => s.split("\n")[0].trim();
const scrub = (s: string) => s.replace(/\s*\([^)]*\b[0-9a-f]{8,}\b[^)]*\)/gi, "").replace(/\b[0-9a-f]{12,}\b/gi, "").replace(/\s{2,}/g, " ").trim();
const sentence = (s: string) => {
  const t = s.replace(/[.:\s]+$/, "");
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}.` : "It stopped before it finished.";
};

function tryText(r: ProductionRun, stored: Set<string>, voided: (run: WorkbookRun) => boolean, now: Date): string {
  const run = r.run;
  if (run.status === "done" && voided(run)) return "This draft was voided.";
  if (run.status === "done") return run.draftId && stored.has(run.draftId) ? "This draft was stored." : "An earlier draft. A newer draft replaced it.";
  if (run.stoppedBy) return `Stopped by ${run.stoppedBy}.`;
  if (run.status === "stale" || (active(run) && now.getTime() - Date.parse(run.heartbeatAt ?? run.createdAt) > STALE_SECONDS * 1000)) {
    return run.error ? plainTryReason(run.error) : `It stopped: no signal from the job for ${STALE_SECONDS / 60} minutes.`;
  }
  return plainTryReason(run.error);
}

const BEHIND: Record<OpenWorkbookStatus, number> = { draft: 0, approved: 1, printed: 2, shipped: 3 };

const open = (w: WorkbookSummary): w is WorkbookSummary & { status: OpenWorkbookStatus } => w.status !== "voided";

export function buildBooks(input: ProductionInput, now: Date): Book[] {
  const keep = (parentId: string) => input.tests.show || !input.tests.isTest(parentId);
  const runs = input.runs.filter((r) => keep(r.run.parentId));
  const books = input.workbooks.filter(open).filter((w) => keep(w.parentId));
  const cards = input.cards.filter((c) => keep(c.parentId));
  const plans = input.plans.filter((p) => keep(p.parentId) && (STARTED_PLAN_KINDS as readonly string[]).includes(p.kind));
  const stored = new Set(books.map((w) => w.id));
  const voidedBooks = input.workbooks.filter((w) => !open(w));
  const voided = new Set(voidedBooks.map((w) => w.id));
  const voidedByChild = Map.groupBy(voidedBooks, (w) => w.childId);
  const voidedOver = (r: WorkbookRun) => voidedByChild.get(r.childId)?.some((w) =>
    w.number >= r.number && (!w.voidedAt || Date.parse(r.createdAt) < Date.parse(w.voidedAt))) ?? false;
  const delivered = new Map(input.deliveries.map((d) => [d.workbookId, d.deliveredAt]));
  const childName = new Map((input.children ?? []).map((c) => [c.id, c]));
  const parentName = new Map((input.parents ?? []).map((p) => [p.id, p.name]));

  const parentOf = new Map<string, string>();
  for (const r of runs) parentOf.set(r.run.childId, r.run.parentId);
  for (const w of books) parentOf.set(w.childId, w.parentId);
  for (const c of cards) if (!parentOf.has(c.childId)) parentOf.set(c.childId, c.parentId);
  for (const p of plans) if (!parentOf.has(p.childId)) parentOf.set(p.childId, p.parentId);

  const runsByChild = Map.groupBy(runs, (r) => r.run.childId);
  const booksByChild = Map.groupBy(books, (w) => w.childId);
  const cardsByChild = Map.groupBy(cards, (c) => c.childId);
  const startedPlanChildren = new Set(plans.map((p) => p.childId));
  const out: Book[] = [];
  for (const [childId, parentId] of parentOf) {
    const mine = runsByChild.get(childId) ?? [];
    const myBooks = booksByChild.get(childId) ?? [];
    const highest = [...myBooks].sort((a, b) => b.number - a.number || b.createdAt.localeCompare(a.createdAt))[0];
    const topNumber = highest?.number ?? 0;
    const top = myBooks.filter((w) => w === highest || (w.generator === "v2" && w.status !== "shipped"))
      .sort((a, b) => BEHIND[a.status] - BEHIND[b.status] || a.number - b.number || b.createdAt.localeCompare(a.createdAt))[0];
    const card = earliest(cardsByChild.get(childId)?.map((c) => c.savedAt) ?? []);
    const planStarted = startedPlanChildren.has(childId);
    const base = {
      childId, parentId, child: childName.get(childId)?.firstName ?? "Unknown child", family: parentName.get(parentId) ?? null,
      test: input.tests.isTest(parentId), cardSavedAt: card, planStarted,
    };

    let book: Omit<Book, "tries">;
    const making = newest(mine.filter((r) => active(r.run)), (r) => r.run.createdAt);
    const waiting = mine.filter((r) => r.run.status === "done" && r.run.number > topNumber && !(r.run.draftId && (stored.has(r.run.draftId) || voided.has(r.run.draftId))) && !voidedOver(r.run));
    const draft = [...waiting].sort((a, b) => b.run.number - a.run.number || b.run.createdAt.localeCompare(a.run.createdAt))[0];
    if (making) book = { ...base, number: making.run.number, stage: "making", at: making.run.startedAt ?? making.run.createdAt, run: making };
    else if (draft) book = { ...base, number: draft.run.number, stage: "review", at: draft.run.finishedAt ?? draft.run.createdAt, run: draft };
    else if (top) {
      const at = delivered.get(top.id) ?? null;
      const stage: Stage = top.status === "draft" ? "review" : top.status === "shipped" && at ? "delivered" : top.status;
      const time = { review: top.createdAt, approved: top.approvedAt, printed: top.printedAt, shipped: top.shippedAt, delivered: at } as Record<Stage, string | null>;
      book = {
        ...base, number: top.number, stage, at: time[stage] ?? top.createdAt, workbook: top, deliveredAt: at,
        draftRunId: stage === "review" ? newest(mine.filter((r) => r.run.draftId === top.id), (r) => r.run.createdAt)?.run.id ?? null : undefined,
      };
    } else {
      const last = newest(mine, (r) => r.run.createdAt);
      book = { ...base, number: 1, stage: "none", at: card ?? last?.run.createdAt ?? null };
    }

    const current = book.run?.run.id;
    const fromBook = book.workbook?.id;
    const tries = mine
      .filter((r) => r.run.id !== current && r.run.number >= book.number && !active(r.run) && !(fromBook && r.run.draftId === fromBook))
      .sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt))
      .map((r): EarlierTry => ({ runId: r.run.id, number: r.run.number, at: r.run.createdAt, text: tryText(r, stored, (x) => !!(x.draftId && voided.has(x.draftId)) || voidedOver(x), now) }));
    out.push({ ...book, tries });
  }
  return out;
}

export const isV2Draft = (book: Pick<Book, "stage" | "run" | "workbook">): boolean => book.stage === "review" && !book.run && book.workbook?.generator === "v2";
export const V2_DRAFT_LINE = "The v2 book is ready: check its PDF and approve it for print.";

export function stageCounts(books: readonly Book[]): { stage: Stage; count: number; faces: Book[]; needsYou: boolean }[] {
  return STAGES.map((stage) => {
    const here = books.filter((b) => b.stage === stage && !b.test);
    return { stage, count: here.length, faces: here.slice(0, 4), needsYou: NEEDS_YOU.includes(stage) && here.length > 0 };
  });
}

export const needsYouCount = (books: readonly Book[]) => books.filter((b) => !b.test && NEEDS_YOU.includes(b.stage)).length;

export const GROUPS = [
  { key: "you", title: "Needs you", hint: "Review a draft or start a first workbook.", stages: ["review", "none"] },
  { key: "making", title: "In progress", hint: "The AI is writing these now.", stages: ["making"] },
  { key: "out", title: "Out the door", hint: "Approved, printed or on the way.", stages: ["approved", "printed", "shipped"] },
  { key: "done", title: "Done", hint: "At the family's home.", stages: ["delivered"] },
] as const satisfies readonly { key: string; title: string; hint: string; stages: readonly Stage[] }[];

export const DONE_SHORT = 12;
export const DONE_DAYS = 30;

export interface Group {
  key: (typeof GROUPS)[number]["key"];
  title: string;
  hint: string;
  count: number;
  books: Book[];
  older: number;
  olderTests: number;
}

export function groupBooks(books: readonly Book[], now: Date, o: { stage?: Stage | null; showOlder?: boolean } = {}): Group[] {
  const time = (b: Book) => b.at ?? "";
  return GROUPS.map((g) => {
    const stages: readonly Stage[] = g.stages;
    const all = books.filter((b) => stages.includes(b.stage));
    const order = (a: Book, b: Book) => Number(a.test) - Number(b.test) || stages.indexOf(a.stage) - stages.indexOf(b.stage)
      || (g.key === "you" ? time(a).localeCompare(time(b)) : time(b).localeCompare(time(a))) || a.child.localeCompare(b.child);
    let shown = all.filter((b) => !o.stage || b.stage === o.stage).sort(order);
    let older = 0;
    let olderTests = 0;
    const real = all.filter((b) => !b.test).length;
    if (g.key === "done" && !o.showOlder && real > DONE_SHORT) {
      const since = now.getTime() - DONE_DAYS * 86_400_000;
      const hidden = shown.filter((b) => !(b.at && Date.parse(b.at) >= since));
      older = hidden.filter((b) => !b.test).length;
      olderTests = hidden.length - older;
      shown = shown.filter((b) => !hidden.includes(b));
    }
    return { key: g.key, title: g.title, hint: g.hint, count: real, books: shown, older, olderTests };
  });
}

export function checkLines(counts: DraftCounts | null | undefined, notRendered: number | null | undefined, oldFormat = false): { tone: "ok" | "warn"; text: string }[] {
  if (oldFormat) return [{ tone: "warn", text: "Made in an old format. Prepare a new draft to review it." }];
  if (!counts) return [];
  const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const out: { tone: "ok" | "warn"; text: string }[] = [];
  if (counts.failed > 0) out.push({ tone: "warn", text: `${pl(counts.failed, "question needs", "questions need")} fixing` });
  if (counts.failedPages > 0) out.push({ tone: "warn", text: `${pl(counts.failedPages, "page does", "pages do")} not fit` });
  if (notRendered) out.push({ tone: "warn", text: `${pl(notRendered, "page is", "pages are")} missing from the PDF` });
  if (counts.notChecked > 0) out.push({ tone: "warn", text: `${counts.notChecked} to check by hand` });
  const checked = counts.questions - counts.failed - counts.notChecked;
  out.push({ tone: "ok", text: checked === counts.questions ? `Math check passed for all ${counts.questions} questions` : `Math check passed for ${checked} of ${counts.questions} questions` });
  return out;
}

export function makingView(run: WorkbookRun, activity: RunActivity | undefined, now: Date): {
  waiting: boolean; percent: number | null; line: string; timeLeft: string | null; warn: string | null;
} {
  if (run.status === "queued") {
    const quiet = now.getTime() - Date.parse(run.createdAt) > STALE_SECONDS * 1000 && run.runner !== "mac";
    return { waiting: true, percent: null, line: "Waiting to start.", timeLeft: null, warn: quiet ? `No progress for ${STALE_SECONDS / 60} minutes.` : null };
  }
  const v = runProgress(run, activity, now);
  const percent = v.pages ? Math.min(100, Math.floor((v.pages.done / v.pages.total) * 100)) : null;
  const stale = now.getTime() - Date.parse(run.heartbeatAt ?? run.createdAt) > STALE_SECONDS * 1000;
  return {
    waiting: false, percent,
    line: [v.step, v.pages && `page ${v.pages.done} of ${v.pages.total}`, v.tries].filter(Boolean).join(", "),
    timeLeft: /^About /.test(v.timeLeft) ? v.timeLeft : null,
    warn: stale ? `No progress for ${STALE_SECONDS / 60} minutes. Open the run to take it up again.` : v.signal.warn ? "No new work saved for a while. Open the run to see why." : null,
  };
}

function vancouverFormat(locale: string, options: Intl.DateTimeFormatOptions) {
  let formatter: Intl.DateTimeFormat | undefined;
  return (d: Date) => {
    formatter ??= new Intl.DateTimeFormat(locale, { ...options, timeZone: "America/Vancouver" });
    return formatter.format(d);
  };
}

const dayKey = vancouverFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
const clockTime = vancouverFormat("en-US", { hour: "numeric", minute: "2-digit" });
const monthDay = vancouverFormat("en-US", { month: "short", day: "numeric" });
const monthDayYear = vancouverFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export function shortWhen(iso: string | null | undefined, now: Date): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = clockTime(d).replace(" AM", " am").replace(" PM", " pm");
  const day = dayKey(d);
  const today = dayKey(now);
  if (day === today) return `Today, ${time}`;
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day === dayKey(yesterday)) return `Yesterday, ${time}`;
  return day.slice(0, 4) === today.slice(0, 4) ? `${monthDay(d)}, ${time}` : monthDayYear(d);
}

const FACES = ["#ffd9b8", "#c9dbff", "#c8f0dc", "#ffe9a8", "#f3d1ff", "#d6f5ff", "#ffd2c4", "#e4ddff"];
export function faceColor(parentId: string, test: boolean): string {
  if (test) return "#eeeeee";
  let h = 0;
  for (const c of parentId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FACES[h % FACES.length];
}

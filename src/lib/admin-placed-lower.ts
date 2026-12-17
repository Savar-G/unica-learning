// Plans and delivery > "Placed below Level 3" (UNI-383): families with a plan, a saved card, a book or a draft whose child's
// newest finished test is below the levels sold. They can't join the report's waitlist, so the team contacts them. Pure: the
// reads are in admin-placed-lower-server.ts. The rows hold a parent's contact details: never log one or put one in an alert.
import type { KnownPlan } from "@/lib/parent-plan";
import type { WorkbookStatus } from "@/lib/workbook-content";

/**
 * A follow-up is an ordinary private contact note on the child (customer_activity, kept until the family or child is deleted)
 * that opens with these words, so a note about something else never counts as one.
 */
export const FOLLOW_UP_PREFIX = "Level follow-up: ";
/** The longest text staff can add: a contact note holds 2000 characters. */
export const FOLLOW_UP_MAX = 2000 - FOLLOW_UP_PREFIX.length;
export const followUpNote = (text: string): string => `${FOLLOW_UP_PREFIX}${text.trim()}`;

export interface LowerTest {
  childId: string;
  parentId: string;
  completedAt: string;
  /** Such as "Level 2" and "2-7", or null when the newest result could not be read. */
  placed: { level: string; topic: string } | null;
}
export interface ContactNote { at: string; childId: string | null; by: string | null; note: string }

export interface PlacedLowerInput {
  tests: readonly LowerTest[];
  children: readonly { id: string; parent_id: string; first_name: string }[];
  parents: readonly { id: string; name: string; email: string; phone?: string | null }[];
  plans: readonly { child_id: string; kind: KnownPlan["kind"] }[];
  cards: readonly { child_id: string }[];
  books: readonly { id: string; child_id: string; number: number; status: WorkbookStatus }[];
  runs: readonly { child_id: string; number: number; status: string; draft_id: string | null }[];
  /** Each family's contact notes since its oldest listed result, or null when they could not be read. */
  notes: ReadonlyMap<string, readonly ContactNote[] | null>;
}

export interface FollowUp { at: string; by: string | null; text: string }
export interface PlacedLowerRow {
  childId: string;
  parentId: string;
  child: string;
  parent: { name: string; email: string; phone: string | null } | null;
  completedAt: string;
  placed: LowerTest["placed"];
  has: string[];
  /** The newest follow-up since this result; null when there is none; "unread" when the notes could not be read. */
  followUp: FollowUp | null | "unread";
  /** The family's newest other contact note since this result, such as a follow-up about a sibling. */
  otherContact: { at: string; by: string | null } | null;
}

const PLAN_TEXT: Record<KnownPlan["kind"], string | null> = {
  not_started: null, free_month: "Free month", paying: "Paying plan", payment_failed: "Plan with a failed payment",
  paused: "Paused plan", ending: "Plan that is ending", ended: "Ended plan",
};
const BOOK_TEXT: Record<WorkbookStatus, string> = { draft: "draft", approved: "approved", printed: "printed", shipped: "shipped" };

/** What the child has, in the order staff ask about it. Empty: the child only took the test, so the report's waitlist serves them. */
function holdings(childId: string, input: PlacedLowerInput): string[] {
  const mine = <T extends { child_id: string }>(rows: readonly T[]) => rows.filter((row) => row.child_id === childId);
  const books = mine(input.books).sort((a, b) => a.number - b.number);
  const stored = new Set(books.map((book) => book.id));
  const top = books.at(-1)?.number ?? 0;
  // The older maker's drafts are runs until they are approved. A newer stored book replaces an older run.
  const drafts = new Map<number, string>();
  for (const run of mine(input.runs)) {
    if (run.status === "queued" || run.status === "running") drafts.set(run.number, `Book ${run.number} being made`);
    else if (run.status === "done" && run.number > top && !(run.draft_id && stored.has(run.draft_id)) && !drafts.has(run.number)) drafts.set(run.number, `Book ${run.number} draft`);
  }
  return [
    ...mine(input.plans).flatMap((plan) => PLAN_TEXT[plan.kind] ?? []),
    ...(mine(input.cards).length ? ["Saved card"] : []),
    ...books.map((book) => `Book ${book.number} ${BOOK_TEXT[book.status]}`),
    ...[...drafts].sort(([a], [b]) => a - b).map(([, text]) => text),
  ];
}

const newest = <T extends { at: string }>(rows: readonly T[]): T | null => [...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;

/** The list: families not followed up first, the oldest result first, with a family's children together. */
export function placedLowerRows(input: PlacedLowerInput): PlacedLowerRow[] {
  const rows = input.tests.flatMap((test): PlacedLowerRow[] => {
    const has = holdings(test.childId, input);
    if (!has.length) return [];
    const parent = input.parents.find((p) => p.id === test.parentId);
    const notes = input.notes.get(test.parentId);
    const since = (notes ?? []).filter((note) => Date.parse(note.at) >= Date.parse(test.completedAt));
    const isMine = (note: ContactNote) => note.childId === test.childId && note.note.startsWith(FOLLOW_UP_PREFIX);
    const mine = newest(since.filter(isMine)), other = newest(since.filter((note) => !isMine(note)));
    return [{
      childId: test.childId, parentId: test.parentId, completedAt: test.completedAt, placed: test.placed, has,
      child: input.children.find((c) => c.id === test.childId && c.parent_id === test.parentId)?.first_name ?? "Child",
      parent: parent ? { name: parent.name, email: parent.email, phone: parent.phone ?? null } : null,
      followUp: !notes ? "unread" : mine ? { at: mine.at, by: mine.by, text: mine.note.slice(FOLLOW_UP_PREFIX.length) } : null,
      otherContact: other && { at: other.at, by: other.by },
    }];
  });
  const oldest = new Map<string, number>();
  for (const row of rows) oldest.set(row.parentId, Math.min(oldest.get(row.parentId) ?? Infinity, Date.parse(row.completedAt)));
  return rows.sort((a, b) => Number(isFollowedUp(a)) - Number(isFollowedUp(b)) || oldest.get(a.parentId)! - oldest.get(b.parentId)!
    || a.parentId.localeCompare(b.parentId) || Date.parse(a.completedAt) - Date.parse(b.completedAt) || a.childId.localeCompare(b.childId));
}

/** Unread notes are not a follow-up: the row stays in front until someone can check. */
export const isFollowedUp = (row: PlacedLowerRow): boolean => row.followUp !== null && row.followUp !== "unread";
export interface PlacedLowerLoad { rows: PlacedLowerRow[]; unavailable: boolean }

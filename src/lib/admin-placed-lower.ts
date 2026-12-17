// Plans and delivery > "Placed below Level 3" (UNI-383): families with a plan, a saved card, a book or a draft whose child's
// newest finished test is below the levels sold. The team follows up with these families. Pure: the
// reads are in admin-placed-lower-server.ts. The rows hold a parent's contact details: never log one or put one in an alert.
import type { KnownPlan } from "@/lib/parent-plan";
import { isUuid, type OpenWorkbookStatus, type WorkbookStatus } from "@/lib/workbook-content";
import { stampMicros } from "@/lib/admin-curriculum";

const FOLLOW_UP = "Level follow-up: ";
const REOPEN = "Level follow-up reopened: ";
const UUID_EXAMPLE = "00000000-0000-4000-8000-000000000000";
const resultHeader = (resultId: string) => `[result ${resultId}] `;
const reopenHeader = (resultId: string, noteId: string, requestId: string) =>
  `[result ${resultId} reopens ${noteId} request ${requestId}] `;

/** The stored contact note, including its binding, must fit the existing 2,000-character limit. */
export const FOLLOW_UP_MAX = 2000 - REOPEN.length - reopenHeader(UUID_EXAMPLE, UUID_EXAMPLE, UUID_EXAMPLE).length;
export const followUpNote = (resultId: string, text: string) => FOLLOW_UP + resultHeader(resultId) + text.trim();
export const reopenNote = (resultId: string, noteId: string, requestId: string, text: string) =>
  REOPEN + reopenHeader(resultId, noteId, requestId) + text.trim();

/** Only the server-created header identifies a placement action. Older and free-text notes remain contact history. */
export function readLevelFollowUp(note: string) {
  const followUp = /^Level follow-up: \[result ([^ \]]+)\] ([\s\S]+)$/.exec(note);
  if (followUp && isUuid(followUp[1])) {
    return { resultId: followUp[1], text: followUp[2], reopens: null, requestId: null };
  }
  const reopened = /^Level follow-up reopened: \[result ([^ \]]+) reopens ([^ \]]+) request ([^ \]]+)\] ([\s\S]+)$/.exec(note);
  return reopened && isUuid(reopened[1]) && isUuid(reopened[2]) && isUuid(reopened[3])
    ? { resultId: reopened[1], text: reopened[4], reopens: reopened[2], requestId: reopened[3] } : null;
}

/** The activity page displays the note without storage metadata. */
export function contactNoteText(note: string): string {
  const action = readLevelFollowUp(note);
  return action ? (action.reopens ? REOPEN : FOLLOW_UP) + action.text : note;
}

export interface LowerTest {
  resultId: string;
  childId: string;
  parentId: string;
  completedAt: string;
  /** Such as "Level 2" and "2-7", or null when the newest result could not be read. */
  placed: { level: string; topic: string } | null;
}
export interface ContactNote { id: string; at: string; childId: string | null; by: string | null; note: string }

export interface PlacedLowerInput {
  tests: readonly LowerTest[];
  children: readonly { id: string; parent_id: string; first_name: string }[];
  parents: readonly { id: string; name: string; email: string; phone?: string | null }[];
  plans: readonly { child_id: string; kind: KnownPlan["kind"] }[];
  cards: readonly { child_id: string }[];
  books: readonly { id: string; child_id: string; number: number; status: WorkbookStatus; voided_at?: string | null }[];
  runs: readonly { child_id: string; number: number; status: string; draft_id: string | null; created_at?: string }[];
  /** The newer maker's reservations, published or not. A published one has its stored book, under the same id. */
  reservations: readonly { child_id: string; workbook_id: string; workbook_number: number }[];
  /** Joins for the listed children, or null when the read failed. */
  waitlistJoins: readonly { child_id: string; parent_id: string; created_at: string }[] | null;
  /** Each family's contact notes since its oldest listed result, or null when they could not be read. */
  notes: ReadonlyMap<string, readonly ContactNote[] | null>;
}

export interface FollowUp { id: string; at: string; by: string | null; text: string }
export interface PlacedLowerRow {
  resultId: string;
  childId: string;
  parentId: string;
  child: string;
  parent: { name: string; email: string; phone: string | null } | null;
  completedAt: string;
  placed: LowerTest["placed"];
  has: string[];
  waitlist: { kind: "joined"; at: string } | { kind: "not-joined" | "unread" };
  /** The newest follow-up since this result; null when there is none or staff reopened it; "unread" when the notes could not be read. */
  followUp: FollowUp | null | "unread";
  /** The note that reopened the row, while no newer follow-up stands. */
  reopened: FollowUp | null;
  /** The family's newest other contact note since this result, such as a follow-up about a sibling or the one that was reopened. */
  otherContact: { at: string; by: string | null } | null;
}

const PLAN_TEXT: Record<KnownPlan["kind"], string | null> = {
  not_started: null, free_month: "Free month", paying: "Paying plan", payment_failed: "Plan with a failed payment",
  paused: "Paused plan", ending: "Plan that is ending", ended: "Ended plan",
};
const BOOK_TEXT: Record<OpenWorkbookStatus, string> = { draft: "draft", approved: "approved", printed: "printed", shipped: "shipped" };

/** What the child has, in the order staff ask about it. Empty: the child only took the test, so the report's waitlist serves them. */
function holdings(childId: string, input: PlacedLowerInput): string[] {
  const mine = <T extends { child_id: string }>(rows: readonly T[]) => rows.filter((row) => row.child_id === childId);
  const books = mine(input.books).sort((a, b) => a.number - b.number);
  const stored = new Set(books.map((book) => book.id));
  const top = books.findLast((book) => book.status !== "voided")?.number ?? 0;
  const voided = books.filter((book) => book.status === "voided");
  // The older maker's drafts are runs until they are approved. A newer stored book replaces an older run.
  const drafts = new Map<number, string>();
  for (const run of mine(input.runs)) {
    // A void also retires earlier drafts up to that book number. A later replacement still counts.
    if (run.status === "done" && voided.some((book) => book.number >= run.number &&
      (!book.voided_at || !run.created_at || stampMicros(run.created_at) < stampMicros(book.voided_at)))) continue;
    if (run.status === "queued" || run.status === "running") drafts.set(run.number, `Book ${run.number} being made`);
    else if (run.status === "done" && run.number > top && !(run.draft_id && stored.has(run.draft_id)) && !drafts.has(run.number)) drafts.set(run.number, `Book ${run.number} draft`);
  }
  // The newer maker reserves a book before it is stored; once stored, it is a draft until staff approve it.
  const reserved = mine(input.reservations).filter((one) => !stored.has(one.workbook_id)).sort((a, b) => a.workbook_number - b.workbook_number);
  return [
    ...mine(input.plans).flatMap((plan) => PLAN_TEXT[plan.kind] ?? []),
    ...(mine(input.cards).length ? ["Saved card"] : []),
    ...books.flatMap((book) => book.status === "voided" ? [] : `Book ${book.number} ${BOOK_TEXT[book.status]}`),
    ...[...drafts].sort(([a], [b]) => a - b).map(([, text]) => text),
    ...reserved.map((one) => `Book ${one.workbook_number} reserved, not published`),
  ];
}

const newestFirst = (a: ContactNote, b: ContactNote) => stampMicros(b.at) - stampMicros(a.at) || b.id.localeCompare(a.id);
const newest = <T extends ContactNote>(rows: readonly T[]): T | null => [...rows].sort(newestFirst)[0] ?? null;

/** The newest follow-up for this result wins. A later note can reverse only the specific action it names. */
export function levelFollowUpState(
  test: Pick<LowerTest, "resultId" | "childId" | "completedAt">, notes: readonly ContactNote[] | null | undefined,
) {
  const since = (notes ?? []).filter((note) => stampMicros(note.at) >= stampMicros(test.completedAt));
  const actions = since.flatMap((note) => {
    const action = note.childId === test.childId ? readLevelFollowUp(note.note) : null;
    return action?.resultId === test.resultId ? [{ ...note, action }] : [];
  });
  const last = newest(actions.filter(({ action }) => !action.reopens));
  const back = last ? newest(actions.filter(({ action, ...note }) => action.reopens === last.id && newestFirst(note, last) < 0)) : null;
  const hidden = new Set(actions.filter(({ action }) => action.reopens || !back).map(({ id }) => id));
  const other = newest(since.filter(({ id }) => !hidden.has(id)));
  const said = ({ id, at, by, action }: NonNullable<typeof last>): FollowUp => ({ id, at, by, text: action.text });
  return {
    followUp: !notes ? "unread" as const : last && !back ? said(last) : null,
    reopened: back ? said(back) : null,
    reopenRequest: back?.action.requestId ?? null,
    otherContact: other && { at: other.at, by: other.by },
  };
}

/** The list: families not followed up first, the oldest result first, with a family's children together. */
export function placedLowerRows(input: PlacedLowerInput): PlacedLowerRow[] {
  const joins = new Map(input.waitlistJoins?.map((join) => [join.child_id, join]));
  const rows = input.tests.flatMap((test): PlacedLowerRow[] => {
    const has = holdings(test.childId, input);
    if (!has.length) return [];
    const parent = input.parents.find((p) => p.id === test.parentId);
    const join = joins.get(test.childId);
    const { followUp, reopened, otherContact } = levelFollowUpState(test, input.notes.get(test.parentId));
    return [{
      resultId: test.resultId, childId: test.childId, parentId: test.parentId, completedAt: test.completedAt, placed: test.placed, has,
      child: input.children.find((c) => c.id === test.childId && c.parent_id === test.parentId)?.first_name ?? "Child",
      parent: parent ? { name: parent.name, email: parent.email, phone: parent.phone ?? null } : null,
      waitlist: join?.parent_id === test.parentId ? { kind: "joined", at: join.created_at }
        : input.waitlistJoins === null ? { kind: "unread" } : { kind: "not-joined" },
      followUp, reopened, otherContact,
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

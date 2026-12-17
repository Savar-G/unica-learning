// UNI-407: three audited admin actions that move a family onto v2 books without hand-written SQL. Each one is one
// database function (migration 20261213222847_admin_workbook_controls) that makes its change and writes its audit entry
// in the same transaction, and answers 'already' to a retry without writing again:
//   * void an unshipped v1 workbook (admin_void_workbook): the book stays as history, and it no longer holds back the
//     v2 start, the next book number or a v2 publish;
//   * make a bank level live after a full freeze (admin_make_bank_level_live, through bank_write_level);
//   * set a test child's start sheet with no assessment attempt (admin_set_child_start_sheet): test families only. The
//     sheet is the first sheet of the chosen topic in the level's live snapshot, as a placement test would start it.
// Pure: the database is behind WorkbookControlsStore (admin-workbook-controls-server.ts). Each answer is one plain line.
import { findUnknownKeysDeep, isPlainObject } from "@/lib/input-validation";
import { isUuid } from "@/lib/workbook-content";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { START_TRIES, startSheetOf, type LiveSnapshot } from "@/lib/workbook-v2-publish/workbook-start";

/** The admin who acts, as the audit entry records them. */
export interface ControlActor { id: string; email: string }

/** One start sheet write: the first sheet of `topicId` in the live snapshot of `levelId`, whose content hash is `snapshotHash`. */
export interface StartSheetWrite { childId: string; levelId: string; topicId: string; sheetId: string; snapshotHash: string }

/** What the Bank check page read: the level's change time and its newest frozen version (a full freeze). */
export interface LiveRead { expected: string; snapshotId: string; snapshotVersion: number }

/** The database functions, each answering its raw JSON (checked here), and the level's live snapshot. */
export interface WorkbookControlsStore {
  voidWorkbook(workbookId: string, reason: string, actor: ControlActor): Promise<unknown>;
  makeLevelLive(levelId: string, read: LiveRead, actor: ControlActor): Promise<unknown>;
  setStartSheet(write: StartSheetWrite, actor: ControlActor): Promise<unknown>;
  liveSnapshot(levelId: string): Promise<LiveSnapshot>;
}

/** What a route answers: ok with one line (already: a retry found it done), or why not with its HTTP status. */
export type ControlResult = { ok: true; already: boolean; line: string } | { ok: false; status: 400 | 404 | 409 | 503; line: string };

export const VOID_REASON_MAX = 500;
const LEVEL_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TOPIC_CODE = /^(?:[1-9][0-9]?|Calc [12])-[1-9][0-9]?$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const UNAVAILABLE = "We could not confirm the change. Reload the page to check before trying again.";

type Parsed<T> = ({ ok: true } & T) | { ok: false; line: string };

function bodyOf(body: unknown, keys: readonly string[]): Parsed<{ body: Record<string, unknown> }> {
  if (!isPlainObject(body)) return { ok: false, line: "The request has no fields." };
  const unknown = findUnknownKeysDeep(body, Object.fromEntries(keys.map((k) => [k, "primitive" as const])));
  if (unknown.length) return { ok: false, line: `The request has fields it should not have: ${unknown.join(", ")}.` };
  return { ok: true, body };
}

/** { reason }: why the book is voided, 1 to 500 characters once trimmed. */
export function parseVoidBody(body: unknown): Parsed<{ reason: string }> {
  const read = bodyOf(body, ["reason"]);
  if (!read.ok) return read;
  const reason = typeof read.body.reason === "string" ? read.body.reason.trim() : "";
  if (reason.length < 1 || reason.length > VOID_REASON_MAX) return { ok: false, line: `Give a reason of 1 to ${VOID_REASON_MAX} characters.` };
  return { ok: true, reason };
}

/**
 * { expected, snapshotId, snapshotVersion }: the level's last change time as the page read it, and the newest frozen
 * version it showed. A freeze does not change the level's row, so both are sent: a page read before another change or
 * another freeze is refused.
 */
export function parseLiveBody(body: unknown): Parsed<LiveRead> {
  const read = bodyOf(body, ["expected", "snapshotId", "snapshotVersion"]);
  if (!read.ok) return read;
  const { expected, snapshotId, snapshotVersion } = read.body;
  if (typeof expected !== "string" || !ISO_TIME.test(expected) || Number.isNaN(Date.parse(expected))) {
    return { ok: false, line: "The request does not say when the page read the level. Reload the page." };
  }
  if (typeof snapshotId !== "string" || !isUuid(snapshotId) || typeof snapshotVersion !== "number" || !Number.isInteger(snapshotVersion) || snapshotVersion < 1) {
    return { ok: false, line: "The request does not say which frozen version the page showed. Reload the page." };
  }
  return { ok: true, expected, snapshotId: snapshotId.toLowerCase(), snapshotVersion };
}

/** { levelId, topicId }: a bank level and a topic code of it ("3-7"). */
export function parseStartBody(body: unknown): Parsed<{ levelId: string; topicId: string }> {
  const read = bodyOf(body, ["levelId", "topicId"]);
  if (!read.ok) return read;
  const levelId = typeof read.body.levelId === "string" ? read.body.levelId.trim() : "";
  const topicId = typeof read.body.topicId === "string" ? read.body.topicId.trim() : "";
  if (!LEVEL_ID.test(levelId)) return { ok: false, line: "Pick a level." };
  if (!TOPIC_CODE.test(topicId)) return { ok: false, line: "Give a topic code like 3-7." };
  return { ok: true, levelId, topicId };
}

const asRow = (v: unknown): Record<string, unknown> => {
  if (!isPlainObject(v)) throw new Error("unexpected answer");
  return v;
};
const textOf = (v: unknown): string => {
  if (typeof v !== "string" || v.length === 0) throw new Error("unexpected answer");
  return v;
};
const countOf = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new Error("unexpected answer");
  return v;
};
/** "the family is being deleted." from a database reason, never ending in two stops. */
const sentence = (reason: string) => (/[.!?]$/.test(reason) ? reason : `${reason}.`);

async function guarded(run: () => Promise<ControlResult>, what: string): Promise<ControlResult> {
  try {
    return await run();
  } catch (e) {
    console.error(`[admin controls] ${what} failed`, e instanceof Error ? e.message : String(e));
    return { ok: false, status: 503, line: UNAVAILABLE };
  }
}

/** Voids an unshipped v1 workbook, with its audit entry. A retry of a void that happened answers already. */
export async function voidWorkbook(store: WorkbookControlsStore, workbookId: string, body: unknown, actor: ControlActor): Promise<ControlResult> {
  if (!isUuid(workbookId)) return { ok: false, status: 404, line: "This workbook is unavailable." };
  const parsed = parseVoidBody(body);
  if (!parsed.ok) return { ok: false, status: 400, line: parsed.line };
  return guarded(async () => {
    const answer = asRow(await store.voidWorkbook(workbookId.toLowerCase(), parsed.reason, actor));
    switch (answer.status) {
      case "voided": return { ok: true, already: false, line: `Workbook ${countOf(answer.number)} is voided. It stays in the history and no longer holds back a v2 book.` };
      case "already": return { ok: true, already: true, line: `Workbook ${countOf(answer.number)} was already voided.` };
      case "not-found": return { ok: false, status: 404, line: "This workbook is unavailable." };
      case "refused": return { ok: false, status: 409, line: `It was not voided: ${sentence(textOf(answer.reason))}` };
      default: throw new Error("unexpected answer");
    }
  }, "void");
}

/**
 * Makes a draft bank level live from the frozen version the page showed (a full freeze), with its audit entry. A level
 * live already answers already.
 */
export async function makeLevelLive(store: WorkbookControlsStore, levelId: string, body: unknown, actor: ControlActor): Promise<ControlResult> {
  if (!LEVEL_ID.test(levelId)) return { ok: false, status: 404, line: "There is no such level." };
  const parsed = parseLiveBody(body);
  if (!parsed.ok) return { ok: false, status: 400, line: parsed.line };
  return guarded(async () => {
    const { expected, snapshotId, snapshotVersion } = parsed;
    const answer = asRow(await store.makeLevelLive(levelId, { expected, snapshotId, snapshotVersion }, actor));
    switch (answer.status) {
      case "live": return { ok: true, already: false, line: `The level is live, from frozen version ${countOf(answer.snapshotVersion)}.` };
      case "already": return { ok: true, already: true, line: "The level is already live." };
      case "not-found": return { ok: false, status: 404, line: "There is no such level." };
      case "refused": return { ok: false, status: 409, line: `The level did not go live: ${sentence(textOf(answer.reason))}` };
      default: throw new Error("unexpected answer");
    }
  }, "make live");
}

const START_REFUSALS = new Set(["not-test-family", "deleting", "has-start", "has-v2-book", "v1-child", "v1-card", "snapshot-changed", "no-sheet"]);
const notSet = (why: string): ControlResult => ({ ok: false, status: 409, line: `The start sheet was not set: ${why}` });

/**
 * Sets a test child's start sheet: the first sheet of the topic in the level's live snapshot, read here and checked
 * again under the bank lock by the database. A freeze between the read and the write makes it read again, this many
 * tries (START_TRIES), as a placement test's start does.
 */
export async function setStartSheet(store: WorkbookControlsStore, childId: string, body: unknown, actor: ControlActor): Promise<ControlResult> {
  if (!isUuid(childId)) return { ok: false, status: 404, line: "This child is unavailable." };
  const parsed = parseStartBody(body);
  if (!parsed.ok) return { ok: false, status: 400, line: parsed.line };
  const { levelId, topicId } = parsed;
  return guarded(async () => {
    for (let tries = 0; tries < START_TRIES; tries++) {
      const read = await store.liveSnapshot(levelId);
      if (!read.ok && read.notLive) return notSet("the level is not live yet.");
      if (!read.ok) throw new Error(read.problem);
      const bank = validateSnapshot(read.snapshot);
      if (!bank.ok) throw new Error(bank.problems.join(" "));
      const sheetId = startSheetOf(bank.snapshot, { levelId, topicId });
      if (sheetId === null) return notSet(`the live version of the level has no topic ${topicId}.`);
      const answer = asRow(await store.setStartSheet({ childId: childId.toLowerCase(), levelId, topicId, sheetId, snapshotHash: read.hash }, actor));
      if (answer.status === "set") return { ok: true, already: false, line: `The start sheet is set: the first sheet of topic ${topicId}. Prepare the child's next workbook to make Book 1.` };
      if (answer.status === "already") return { ok: true, already: true, line: `The child already starts at the first sheet of topic ${topicId}.` };
      if (answer.status === "not-found") return { ok: false, status: 404, line: "This child is unavailable." };
      if (answer.status !== "refused" || typeof answer.code !== "string" || !START_REFUSALS.has(answer.code)) throw new Error("unexpected answer");
      if (answer.code !== "snapshot-changed") return notSet(sentence(textOf(answer.reason)));
    }
    return notSet("the level kept changing. Reload the page and try again.");
  }, "start sheet");
}

// Comments on a sheet of the working copy (UNI-268, PS 12.2; migration 20261205200000_bank_sheet_review). A comment is
// written on the sheet's current revision, optionally on one seed and side, and stays with the sheet on every later
// revision. Both tables are insert only: a resolution is its own row, at most one per comment. The memory store keeps
// the rules of the database trigger, so tests of the page and the route run on it.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { REVIEW_SEEDS, REVIEW_SIDES, type ReviewSeed } from "./render-plan";

export type CommentSide = (typeof REVIEW_SIDES)[number];
/** The sides a comment may name, as the bank_sheet_comments.side check allows them. */
export const COMMENT_SIDES = REVIEW_SIDES;
export const COMMENT_MOST_CHARS = 4000;

export interface NewComment {
  level_id: string;
  sheet_id: string;
  revision: number;
  seed: ReviewSeed | null;
  side: CommentSide | null;
  author: string;
  body: string;
}

export interface SheetComment extends NewComment {
  id: number;
  created_at: string;
  resolved: { by: string; at: string } | null;
}

export type CommentResult = { ok: true; comment: SheetComment } | { ok: false; problem: string };
export type ResolveResult = { ok: true; resolved: { by: string; at: string } } | { ok: false; problem: string };

export interface SheetCommentStore {
  /** The level of a sheet, retired or not, or null when no level has it. */
  levelOfSheet(sheetId: string): Promise<string | null>;
  /** Every comment of the sheet with its resolution, oldest first, in pages past the PostgREST row cap. */
  readComments(sheetId: string): Promise<SheetComment[]>;
  /** The open comments of each sheet of a level. */
  openCounts(levelId: string): Promise<Map<string, number>>;
  /** Refuses a comment on another revision than the current one, on a retired sheet, or on a sheet of another level. */
  addComment(comment: NewComment): Promise<CommentResult>;
  /** Resolves a comment of the sheet once; a second resolve is refused. */
  resolveComment(sheetId: string, commentId: number, by: string): Promise<ResolveResult>;
}

/** The problem of a comment that no store needs to see, in plain words, or null. */
export function commentProblem(comment: NewComment): string | null {
  const body = comment.body.trim();
  if (body.length === 0) return "Write the comment first.";
  if ([...body].length > COMMENT_MOST_CHARS) return `A comment has ${COMMENT_MOST_CHARS.toLocaleString("en-US")} characters at most.`;
  if (comment.seed !== null && !REVIEW_SEEDS.includes(comment.seed)) return "A comment names seed 1, 2 or 3, or no seed.";
  if (comment.side !== null && !COMMENT_SIDES.includes(comment.side)) return "A comment names the front or the back, or no side.";
  if ((comment.seed === null) !== (comment.side === null)) return "A comment names a seed and a side together, or neither.";
  if (comment.author.trim().length === 0 || comment.author.length > 200) return "A comment names its author.";
  return null;
}

/** What the memory store reads of a sheet: its level, current revision and status. */
export interface SheetState { level_id: string; revision: number; status: string }

/** Comments in memory with the rules of the database. `sheetOf` reads the working copy; `now` is the clock. */
export function memoryCommentStore(sheetOf: (sheetId: string) => SheetState | null, now: () => string): SheetCommentStore & { rows: SheetComment[] } {
  const rows: SheetComment[] = [];
  const copy = (c: SheetComment): SheetComment => ({ ...c, resolved: c.resolved ? { ...c.resolved } : null });
  return {
    rows,
    async levelOfSheet(sheetId) { return sheetOf(sheetId)?.level_id ?? null; },
    async readComments(sheetId) { return rows.filter((c) => c.sheet_id === sheetId).map(copy); },
    async openCounts(levelId) {
      const counts = new Map<string, number>();
      for (const c of rows) if (c.level_id === levelId && !c.resolved) counts.set(c.sheet_id, (counts.get(c.sheet_id) ?? 0) + 1);
      return counts;
    },
    async addComment(comment) {
      const sheet = sheetOf(comment.sheet_id);
      if (!sheet || sheet.level_id !== comment.level_id) return { ok: false, problem: `bank sheet "${comment.sheet_id}" is not a sheet of level ${comment.level_id}, so the comment is refused` };
      if (sheet.status === "retired") return { ok: false, problem: `bank sheet "${comment.sheet_id}" is retired, so the comment is refused` };
      if (sheet.revision !== comment.revision) return { ok: false, problem: `bank sheet "${comment.sheet_id}" is at revision ${sheet.revision}, not revision ${comment.revision}: reload the sheet and comment again` };
      // bank_sheet_comments_place_check: a seed and a side together, or neither (a bug in the caller, so it throws).
      if ((comment.seed === null) !== (comment.side === null)) throw new Error('new row for relation "bank_sheet_comments" violates check constraint "bank_sheet_comments_place_check"');
      const row: SheetComment = { ...comment, id: rows.length + 1, created_at: now(), resolved: null };
      rows.push(row);
      return { ok: true, comment: copy(row) };
    },
    async resolveComment(sheetId, commentId, by) {
      const row = rows.find((c) => c.id === commentId && c.sheet_id === sheetId);
      if (!row) return { ok: false, problem: "That comment is not on this sheet." };
      if (row.resolved) return { ok: false, problem: "That comment is resolved already." };
      row.resolved = { by, at: now() };
      return { ok: true, resolved: { ...row.resolved } };
    },
  };
}

const REFUSED = "PT409";
const TAKEN = "23505";
const PAGE_ROWS = 1000;
const COLUMNS = "id, level_id, sheet_id, revision, seed, side, author, body, created_at, bank_sheet_comment_resolutions(resolved_by, resolved_at)";

interface CommentRecord {
  id: number; level_id: string; sheet_id: string; revision: number; seed: number | null; side: string | null; author: string; body: string; created_at: string;
  bank_sheet_comment_resolutions: { resolved_by: string; resolved_at: string } | { resolved_by: string; resolved_at: string }[] | null;
}

function commentOf(row: CommentRecord): SheetComment {
  const raw = row.bank_sheet_comment_resolutions;
  const resolution = Array.isArray(raw) ? raw[0] ?? null : raw;
  const seed = REVIEW_SEEDS.find((s) => s === row.seed) ?? null;
  const side = COMMENT_SIDES.find((s) => s === row.side) ?? null;
  return {
    id: row.id, level_id: row.level_id, sheet_id: row.sheet_id, revision: row.revision, seed, side, author: row.author, body: row.body, created_at: row.created_at,
    resolved: resolution ? { by: resolution.resolved_by, at: resolution.resolved_at } : null,
  };
}

/** The comments in Supabase. The tables are service-role only: `db` holds the secret key. */
export function supabaseCommentStore(db: SupabaseClient<Database>): SheetCommentStore {
  const fail = (what: string, error: { message: string }) => new Error(`[sheet review] ${what}: ${error.message}`);
  // PostgREST answers 1,000 rows at most, so every list is read in pages until a short one.
  const allPages = async (what: string, column: "sheet_id" | "level_id", value: string): Promise<CommentRecord[]> => {
    const out: CommentRecord[] = [];
    for (let from = 0; ; from += PAGE_ROWS) {
      const { data, error } = await db.from("bank_sheet_comments").select(COLUMNS).eq(column, value).order("id").range(from, from + PAGE_ROWS - 1);
      if (error) throw fail(what, error);
      out.push(...data);
      if (data.length < PAGE_ROWS) return out;
    }
  };
  return {
    async levelOfSheet(sheetId) {
      const { data, error } = await db.from("bank_sheets").select("level_id").eq("sheet_id", sheetId).limit(1);
      if (error) throw fail("sheet level", error);
      return data[0]?.level_id ?? null;
    },
    async readComments(sheetId) {
      return (await allPages("comments", "sheet_id", sheetId)).map(commentOf);
    },
    async openCounts(levelId) {
      const counts = new Map<string, number>();
      for (const c of (await allPages("comment counts", "level_id", levelId)).map(commentOf)) if (!c.resolved) counts.set(c.sheet_id, (counts.get(c.sheet_id) ?? 0) + 1);
      return counts;
    },
    async addComment(comment) {
      const { data, error } = await db.from("bank_sheet_comments").insert(comment).select(COLUMNS).single();
      if (error) {
        if (error.code === REFUSED) return { ok: false, problem: error.message };
        throw fail("add comment", error);
      }
      return { ok: true, comment: commentOf(data) };
    },
    async resolveComment(sheetId, commentId, by) {
      const { data: found, error: readError } = await db.from("bank_sheet_comments").select("id").eq("id", commentId).eq("sheet_id", sheetId).limit(1);
      if (readError) throw fail("find comment", readError);
      if (found.length === 0) return { ok: false, problem: "That comment is not on this sheet." };
      const { data, error } = await db.from("bank_sheet_comment_resolutions").insert({ comment_id: commentId, resolved_by: by }).select("resolved_by, resolved_at").single();
      if (error) {
        if (error.code === TAKEN) return { ok: false, problem: "That comment is resolved already." };
        throw fail("resolve comment", error);
      }
      return { ok: true, resolved: { by: data.resolved_by, at: data.resolved_at } };
    },
  };
}

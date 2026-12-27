import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import { REVIEW_SEEDS, REVIEW_SIDES, type ReviewSeed } from "./render-plan";

export type CommentSide = (typeof REVIEW_SIDES)[number];
export const COMMENT_SIDES = REVIEW_SIDES;
export const COMMENT_MOST_CHARS = 4000;

export type CommentPlace = { seed: ReviewSeed; side: CommentSide } | { seed: null; side: null };

export type NewComment = {
  level_id: string;
  sheet_id: string;
  revision: number;
  author: string;
  body: string;
} & CommentPlace;

export type CommentDraft = Omit<NewComment, "seed" | "side"> & {
  seed: ReviewSeed | null;
  side: CommentSide | null;
};

export type SheetComment = NewComment & {
  id: number;
  created_at: string;
  resolved: { by: string; at: string } | null;
};

export type CommentResult = { ok: true; comment: SheetComment } | { ok: false; problem: string };
export type ResolveResult = { ok: true; resolved: { by: string; at: string } } | { ok: false; problem: string };

export interface SheetCommentStore {
  levelOfSheet(sheetId: string): Promise<string | null>;
  readComments(sheetId: string): Promise<SheetComment[]>;
  openCounts(levelId: string): Promise<Map<string, number>>;
  addComment(comment: NewComment): Promise<CommentResult>;
  resolveComment(sheetId: string, commentId: number, by: string): Promise<ResolveResult>;
}

export function commentProblem(comment: CommentDraft): string | null {
  const body = comment.body.trim();
  if (body.length === 0) return "Write the comment first.";
  if ([...body].length > COMMENT_MOST_CHARS) return `A comment has ${COMMENT_MOST_CHARS.toLocaleString("en-US")} characters at most.`;
  if (comment.seed !== null && !REVIEW_SEEDS.includes(comment.seed)) return "A comment names seed 1, 2 or 3, or no seed.";
  if (comment.side !== null && !COMMENT_SIDES.includes(comment.side)) return "A comment names the front or the back, or no side.";
  if ((comment.seed === null) !== (comment.side === null)) return "A comment names a seed and a side together, or neither.";
  if (comment.author.trim().length === 0 || comment.author.length > 200) return "A comment names its author.";
  return null;
}

export interface SheetState { level_id: string; revision: number; status: string }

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
const COUNT_COLUMNS = "sheet_id, bank_sheet_comment_resolutions(comment_id)";

interface CommentRecord {
  id: number; level_id: string; sheet_id: string; revision: number; seed: number | null; side: string | null; author: string; body: string; created_at: string;
  bank_sheet_comment_resolutions: { resolved_by: string; resolved_at: string } | { resolved_by: string; resolved_at: string }[] | null;
}

function resolutionOf<T>(raw: T | T[] | null): T | null {
  return Array.isArray(raw) ? raw[0] ?? null : raw;
}

function commentOf(row: CommentRecord): SheetComment {
  const resolution = resolutionOf(row.bank_sheet_comment_resolutions);
  const seed = REVIEW_SEEDS.find((s) => s === row.seed) ?? null;
  const side = COMMENT_SIDES.find((s) => s === row.side) ?? null;
  const place: CommentPlace = seed !== null && side !== null ? { seed, side } : { seed: null, side: null };
  return {
    id: row.id, level_id: row.level_id, sheet_id: row.sheet_id, revision: row.revision, ...place, author: row.author, body: row.body, created_at: row.created_at,
    resolved: resolution ? { by: resolution.resolved_by, at: resolution.resolved_at } : null,
  };
}

export function supabaseCommentStore(db: SupabaseClient<Database>): SheetCommentStore {
  const fail = (what: string, error: { message: string }) => new Error(`[sheet review] ${what}: ${error.message}`);
  // External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
  async function* pages<Columns extends string>(what: string, columns: Columns, column: "sheet_id" | "level_id", value: string) {
    for (let from = 0; ; from += PAGE_ROWS) {
      const { data, error } = await db.from("bank_sheet_comments").select(columns).eq(column, value).order("id").range(from, from + PAGE_ROWS - 1);
      if (error) throw fail(what, error);
      yield data;
      if (data.length < PAGE_ROWS) return;
    }
  }
  return {
    async levelOfSheet(sheetId) {
      const { data, error } = await db.from("bank_sheets").select("level_id").eq("sheet_id", sheetId).limit(1);
      if (error) throw fail("sheet level", error);
      return data[0]?.level_id ?? null;
    },
    async readComments(sheetId) {
      const comments: SheetComment[] = [];
      for await (const rows of pages("comments", COLUMNS, "sheet_id", sheetId)) comments.push(...rows.map(commentOf));
      return comments;
    },
    async openCounts(levelId) {
      const counts = new Map<string, number>();
      for await (const rows of pages("comment counts", COUNT_COLUMNS, "level_id", levelId)) {
        for (const row of rows) {
          if (resolutionOf(row.bank_sheet_comment_resolutions)) continue;
          counts.set(row.sheet_id, (counts.get(row.sheet_id) ?? 0) + 1);
        }
      }
      return counts;
    },
    async addComment(comment) {
      const row = {
        level_id: comment.level_id, sheet_id: comment.sheet_id, revision: comment.revision,
        seed: comment.seed, side: comment.side, author: comment.author, body: comment.body,
      };
      const { data, error } = await db.from("bank_sheet_comments").insert(row).select(COLUMNS).single();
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

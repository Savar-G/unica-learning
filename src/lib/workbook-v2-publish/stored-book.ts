import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { readSealedSnapshot, type SealedSheet, type SealedSnapshot } from "@/lib/workbook-v2/bank/sealed-snapshot";
import { FieldReader } from "@/lib/workbook-v2/bank/fields";
import { bookInputHash } from "@/lib/workbook-v2/build/book-input";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import type { SavedInput } from "./input";

export interface StoredBookRow { snapshotId: string; snapshotHash: string; inputHash: string }

export interface SealedBookSheet { sheet: SealedSheet; attempt: number; startsDay: boolean; practice?: true }
export interface SealedBook { snapshot: SealedSnapshot; snapshotHash: string; inputHash: string; sheets: SealedBookSheet[] }

export type SealedBookRead = { ok: true; book: SealedBook } | { ok: false; reason: string };

const refused = (reason: string): SealedBookRead => ({ ok: false, reason });

export const SEALED_SNAPSHOT_MISMATCH = "The saved input of this book names another snapshot than the book row.";
export const SEALED_INPUT_MISMATCH = "The saved input of this book is not the input the book was made from (its hash differs).";
export const SEALED_APPROVAL_MISMATCH = "The approval in the saved input of this book does not match its snapshot and sheets.";

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

function approvalMatches(approval: unknown, snapshotHash: string, sheetIds: readonly unknown[]): boolean {
  if (!isRecord(approval) || !isText(approval.id) || !isText(approval.approvedBy) || !isText(approval.digest)) return false;
  if (!isRecord(approval.issue) || !isText(approval.issue.id) || !isText(approval.issue.authorizedBy) || !isRecord(approval.release)) return false;
  const { composition } = approval;
  if (!isRecord(composition) || composition.snapshotHash !== snapshotHash || !Array.isArray(composition.pairs)) return false;
  return composition.pairs.length === sheetIds.length && composition.pairs.every((pair, i) => isRecord(pair) && isText(pair.id) && pair.id === sheetIds[i]);
}

function readSheets(raw: unknown, snapshot: SealedSnapshot): { ok: true; sheets: SealedBookSheet[] } | { ok: false; problems: string[] } {
  const r = new FieldReader();
  const place = "The book";
  const fields = r.object(place, raw, ["bookId", "childId", "sheets"], ["region", "scenario", "history", "dayPlan", "compositionHash"]);
  if (!fields) return { ok: false, problems: r.problems };
  const sheets = r.list(place, fields, "sheets").flatMap((rawSheet, i): SealedBookSheet[] => {
    const at = `${place}, sheet ${i + 1}`;
    const sheetFields = r.object(at, rawSheet, ["sheetId", "attempt", "qr"], ["startsDay", "pins", "practice"]);
    if (!sheetFields) return [];
    const sheet = typeof sheetFields.sheetId === "string" ? snapshot.sheets.get(sheetFields.sheetId) : undefined;
    if (!sheet) r.problem(at, `the snapshot has no sheet ${JSON.stringify(sheetFields.sheetId)}`);
    const attempt = r.count(at, sheetFields, "attempt");
    const startsDay = Object.hasOwn(sheetFields, "startsDay") ? sheetFields.startsDay : false;
    if (typeof startsDay !== "boolean") r.problem(at, "startsDay must be true or false");
    const practice = Object.hasOwn(sheetFields, "practice") ? sheetFields.practice : undefined;
    if (practice !== undefined && practice !== true) r.problem(at, "practice must be true");
    if (sheet?.composed && !Object.hasOwn(sheetFields, "pins")) r.problem(at, "a composed sheet needs the approved pins for both faces");
    return sheet && attempt !== null && typeof startsDay === "boolean" && (practice === undefined || practice === true)
      ? [{ sheet, attempt, startsDay, ...(practice ? { practice: true as const } : {}) }] : [];
  });
  const { compositionHash, ...request } = fields;
  if (sheets.some((s) => s.sheet.composed) && compositionHash !== sha256(canonicalJson(request))) {
    r.problem(place, "the composed request no longer matches its approved face binding");
  }
  r.unique("sheet and attempt", sheets.map((s) => `${s.sheet.id}, attempt ${s.attempt}`), place);
  return r.problems.length > 0 ? { ok: false, problems: r.problems } : { ok: true, sheets };
}

export function readSealedBook(saved: SavedInput, row: StoredBookRow): SealedBookRead {
  if (!saved.approval) return refused("The saved input of this book has no approval, so it is not read as a sealed book.");
  const snapshotCopy = plainCopy("The snapshot", saved.snapshot);
  const bookCopy = plainCopy("The book", saved.book);
  if (!snapshotCopy.ok || !bookCopy.ok) return refused("The saved input of this book cannot be read: it is not plain JSON.");
  const snapshotHash = sha256(canonicalJson(snapshotCopy.value));
  const snapshotId = isRecord(snapshotCopy.value) ? snapshotCopy.value.id : undefined;
  if (snapshotId !== row.snapshotId || snapshotHash !== row.snapshotHash) return refused(SEALED_SNAPSHOT_MISMATCH);
  const inputHash = bookInputHash(snapshotHash, bookCopy.value);
  if (inputHash !== row.inputHash) return refused(SEALED_INPUT_MISMATCH);
  const sheetIds = isRecord(bookCopy.value) && Array.isArray(bookCopy.value.sheets) ? bookCopy.value.sheets.map((s) => (isRecord(s) ? s.sheetId : undefined)) : [];
  if (!approvalMatches(saved.approval, snapshotHash, sheetIds)) return refused(SEALED_APPROVAL_MISMATCH);

  const read = readSealedSnapshot(snapshotCopy.value);
  if (!read.ok) return refused(`The saved input of this book is not a sealed book: ${read.problems.slice(0, 3).join(" ")}`);
  const book = readSheets(bookCopy.value, read.snapshot);
  if (!book.ok) return refused(`The saved input of this book is not a sealed book: ${book.problems.slice(0, 3).join(" ")}`);
  return { ok: true, book: { snapshot: read.snapshot, snapshotHash, inputHash, sheets: book.sheets } };
}

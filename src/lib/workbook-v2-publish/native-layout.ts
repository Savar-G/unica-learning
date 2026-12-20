import { readAuthoredExample } from "@/lib/workbook-v2/bank/authored-example";
import { FieldReader, isId } from "@/lib/workbook-v2/bank/fields";
import { plainCopy } from "@/lib/workbook-v2/bank/plain";
import { readExampleSource, readNote, readRow, type ExampleSource, type SnapshotRow } from "@/lib/workbook-v2/bank/snapshot";
import { seenPhrasingIds } from "@/lib/workbook-v2/build/book-history";
import { readBookRequest } from "@/lib/workbook-v2/build/book-input";
import { pinnedItems, readPinnedQuestions, type PinnedQuestion } from "@/lib/workbook-v2/build/pinned-questions";
import type { BookItem } from "@/lib/workbook-v2/contract";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { isRecord } from "@/lib/workbook-v2/shapes/shape";
import { readStoryBank } from "@/lib/workbook-v2/themes/bank";
import { bindSheet } from "@/lib/workbook-v2/themes/sheets";
import { validRepeatApproval } from "./approved-request";
import type { SavedInput } from "./input";
import { readSealedBook, SEALED_APPROVAL_MISMATCH, SEALED_INPUT_MISMATCH, SEALED_SNAPSHOT_MISMATCH, type StoredBookRow } from "./stored-book";

const SIDES = ["front", "back"] as const;
const HASH = /^[0-9a-f]{64}$/;
const digest = (value: unknown) => typeof value === "string" && HASH.test(value);
const text = (value: unknown) => typeof value === "string" && value.length > 0;

function snapshotSheets(snapshot: unknown): Record<string, unknown>[] {
  return isRecord(snapshot) && Array.isArray(snapshot.sheets) ? snapshot.sheets.filter(isRecord) : [];
}

export function hasNativeProof(snapshot: unknown): boolean {
  return snapshotSheets(snapshot).some((sheet) => SIDES.some((side) => {
    const face = sheet[side];
    return isRecord(face) && (Object.hasOwn(face, "proofOnly") || Object.hasOwn(face, "presentationRecipeId"));
  }));
}

type LayoutSide = { template: string; rows: SnapshotRow[]; exampleSource?: ExampleSource };
export type NativePage = { id: string; attempt: number; template: string; qr: string; day: number; pageOfDay: number; items: BookItem[] };
export type NativeLayout = { snapshot: { id: string; hash: string }; inputHash: string; bookId: string; childId: string; pages: NativePage[]; items: BookItem[] };
type NativeRead = { ok: true; layout: NativeLayout } | { ok: false; kind: "snapshot" | "input-hash" | "approval" | "input-format" | "plan"; message: string };

function readApprovedPairs(r: FieldReader, raw: unknown) {
  const at = "The approval";
  const approval = r.object(at, raw, ["id", "approvedBy", "digest", "issue", "release", "composition"], ["repeatApproval"]);
  if (!approval) return [];
  const issue = r.object(at + " issue", approval.issue, ["id", "authorizedBy"]);
  const release = r.object(at + " release", approval.release, ["id", "name", "version", "contentHash", "manifestHash"]);
  if (!text(approval.id) || !text(approval.approvedBy) || !digest(approval.digest) ||
      !text(issue?.id) || !text(issue?.authorizedBy) || !text(release?.id) || !text(release?.name) ||
      !Number.isSafeInteger(release?.version) || Number(release?.version) < 1 || !digest(release?.contentHash) || !digest(release?.manifestHash)) {
    r.problem(at, "the approval, issue or release identity is invalid");
  }
  if (Object.hasOwn(approval, "repeatApproval") && !validRepeatApproval(approval.repeatApproval)) r.problem(at, "the repeat approval is invalid");
  const composition = r.object(at + " composition", approval.composition, ["snapshotHash", "owners", "pairs"]);
  if (!composition) return [];
  for (const owner of r.list(at, composition, "owners", { allowEmpty: true })) {
    const own = r.object(at + " owner", owner, ["sheetId", "revision", "decisionId", "approvedBy", "inputsHash", "frozenSheetHash"]);
    if (own && (!isId(own.sheetId) || !Number.isSafeInteger(own.revision) || !Number.isSafeInteger(own.decisionId) ||
      !text(own.approvedBy) || !digest(own.inputsHash) || !digest(own.frozenSheetHash))) r.problem(at, "an owner approval is invalid");
  }
  return r.list(at, composition, "pairs").map((rawPair, index) => {
    const place = `The approved pair ${index + 1}`;
    const pair = r.object(place, rawPair, ["id", ...SIDES]);
    return SIDES.map((side) => {
      const face = pair?.[side];
      if (Array.isArray(face)) return { questions: readPinnedQuestions(r, place, { [side]: face }, side) };
      const fields = r.object(place, face, ["sheetId", "faceId", "questions"]);
      if (!fields) return null;
      if (!isId(fields.sheetId) || !isId(fields.faceId)) r.problem(place, "the approved source face is invalid");
      return { sheetId: fields.sheetId, faceId: fields.faceId, questions: readPinnedQuestions(r, place, fields, "questions") };
    });
  });
}

export function readNativeLayout(raw: unknown, saved: SavedInput, row: StoredBookRow, inputDigest: string): NativeRead {
  const refuse = (kind: Extract<NativeRead, { ok: false }>["kind"], message: string): NativeRead => ({ ok: false, kind, message });
  const sealed = readSealedBook(saved, row);
  if (!sealed.ok) {
    return refuse(sealed.reason === SEALED_SNAPSHOT_MISMATCH ? "snapshot" : sealed.reason === SEALED_INPUT_MISMATCH ? "input-hash"
      : sealed.reason === SEALED_APPROVAL_MISMATCH || !saved.approval ? "approval" : "plan", sealed.reason);
  }
  const copy = plainCopy("The saved input", raw);
  if (!copy.ok) return refuse("input-format", copy.problems.join(" "));
  const r = new FieldReader();
  const top = r.object("The saved input", copy.value, ["format", "snapshot", "book", "approval"], ["checks"]);
  if (isRecord(top?.checks) && isRecord(top.checks.volume)) r.object("The saved volume", top.checks.volume, ["days", "part"]);
  if (!top || r.problems.length) return refuse("input-format", r.problems.join(" "));
  const pairs = readApprovedPairs(r, top.approval);
  if (r.problems.length) return refuse("approval", r.problems.join(" "));

  if (!isRecord(top.snapshot)) return refuse("snapshot", "the sealed snapshot is missing");
  const stories = readStoryBank(r, top.snapshot);
  const sideOf = (place: string, rawSide: unknown): LayoutSide => {
    const face = isRecord(rawSide) ? rawSide : {};
    const exampleSource = Object.hasOwn(face, "exampleSource") ? readExampleSource(r, place, face.exampleSource) : null;
    if (Object.hasOwn(face, "note")) readNote(r, place, face.note);
    if (Object.hasOwn(face, "authoredExample")) readAuthoredExample(r, place, face.authoredExample);
    if (face.rowOrder !== undefined && face.rowOrder !== "authored") r.problem(place, "rowOrder must be authored");
    if (face.rowFit !== undefined && face.rowFit !== "balanced") r.problem(place, "rowFit must be balanced");
    if (face.method !== undefined && !text(face.method)) r.problem(place, "method must be text");
    const rows = r.list(place, face, "rows").flatMap((entry, i) => {
      const row = readRow(r, place, entry, i, { shapes: SHAPES, stories });
      return row ? [row] : [];
    });
    return { template: String(face.template), rows, ...(exampleSource && { exampleSource }) };
  };
  const sheets = new Map(snapshotSheets(top.snapshot).map((sheet) => {
    const id = String(sheet.id);
    const supplemental = isRecord(sheet.front) ? sheet.front.supplementalFaces : undefined;
    if (Array.isArray(supplemental)) supplemental.forEach((face, i) => sideOf(`Sheet ${id}, supplemental face ${i + 1}`, face));
    return [id, { id, front: sideOf(`Sheet ${id}, front`, sheet.front), back: sideOf(`Sheet ${id}, back`, sheet.back) }];
  }));
  if (r.problems.length) return refuse("plan", r.problems.join(" "));
  const book = readBookRequest(top.book, { stories: stories ?? null, sheets });
  if (Array.isArray(book)) return refuse("plan", book.join(" "));

  const pages: NativePage[] = [];
  const seen = seenPhrasingIds(book.history);
  let day = 0;
  let pageOfDay = 0;
  for (const [i, { sheet: unbound, attempt, pins, startsDay, qr }] of book.sheets.entries()) {
    if (startsDay) { day++; pageOfDay = 0; }
    const sheet = stories && book.stories ? bindSheet(unbound, stories, book.stories, seen) : unbound;
    for (const [j, side] of SIDES.entries()) {
      const approved = pairs[i]?.[j];
      const source = sheet[side].exampleSource;
      const exactPins: PinnedQuestion[] | undefined = pins?.[side];
      if (!approved || !source || !exactPins || canonicalJson(approved.questions) !== canonicalJson(exactPins) ||
          (approved.sheetId !== undefined && (approved.sheetId !== source.sheetId || approved.faceId !== (source.supplementalFaceId ?? source.side)))) {
        return refuse("approval", `Sheet "${sheet.id}", ${side}: the saved pins do not match the approved face.`);
      }
      const exact = pinnedItems(sheet, attempt, side, exactPins);
      if ("problems" in exact) return refuse("plan", exact.problems.join(" "));
      pages.push({ id: `${sheet.id}/${attempt}/${side}`, attempt, template: sheet[side].template, qr: qr[side],
        day, pageOfDay: ++pageOfDay, items: exact.items });
    }
  }
  if (!digest(inputDigest) || sha256(canonicalJson(copy.value)) !== inputDigest) {
    return refuse("approval", "the saved input and approval do not match the reserved input digest");
  }
  return { ok: true, layout: { snapshot: { id: row.snapshotId, hash: row.snapshotHash }, inputHash: row.inputHash,
    bookId: book.bookId, childId: book.childId, pages, items: pages.flatMap((page) => page.items) } };
}

// The snapshot of a book that was already made and sealed, read as it was written, for a reader of a stored book only
// (workbook-v2-publish/stored-book.ts). It shares the field lists and readers of snapshot.ts, so a field a snapshot may not
// have is refused here too, but it looks up no template and runs no print rule.
import { canonicalJson, sha256 } from "../hash";
import { isRecord } from "../shapes/shape";
import { SHAPES, type ShapeLibrary } from "../shapes";
import { STORY_FIELDS } from "../themes/bank";
import { FieldReader } from "./fields";
import { plainCopy } from "./plain";
import {
  isRecipeId, joinTopics, nameOf, readExampleSource, readLevel, readTopic, SEALED_SIDE_FIELDS, SIDE_FIELDS, SIDE_OPTIONAL, SNAPSHOT_FORMAT,
  type Snapshot, type SnapshotTopic,
} from "./snapshot";

/** A sheet of a sealed snapshot: its place in the book and its topic. `composed` says that its sides have source faces. */
export interface SealedSheet { id: string; topic: SnapshotTopic; firstPage: number; composed: boolean }
/** The snapshot of a stored, sealed book as `readSealedSnapshot` reads it: its level, and its sheets with their topics. */
export interface SealedSnapshot { id: string; level: Snapshot["level"]; sheets: ReadonlyMap<string, SealedSheet> }
export type SealedSnapshotResult = { ok: true; snapshot: SealedSnapshot; hash: string } | { ok: false; problems: string[] };

/** The fields of a side of a sealed snapshot, with no template looked up and no print rule run again. */
function readSealedSide(r: FieldReader, place: string, raw: unknown): { exampleSource: boolean; rowIds: string[] } | null {
  const fields = r.object(place, raw, SIDE_FIELDS, [...SIDE_OPTIONAL, ...SEALED_SIDE_FIELDS]);
  if (!fields) return null;
  if (typeof fields.instruction !== "string" || fields.instruction === "") r.problem(place, "instruction must be text");
  if (typeof fields.template !== "string" || fields.template === "") r.problem(place, "template must name a template");
  if (Object.hasOwn(fields, "proofOnly") && fields.proofOnly !== true) r.problem(place, "proofOnly must be true");
  if (Object.hasOwn(fields, "presentationRecipeId") && (fields.proofOnly !== true || !isRecipeId(fields.presentationRecipeId))) {
    r.problem(place, "a presentation recipe ID must be a SHA-256 in lower-case hex on a proof-only side");
  }
  const rowIds = r.list(place, fields, "rows").flatMap((row, i) => {
    const at = `${place}, ${nameOf("row", row, i)}`;
    const read = r.object(at, row, ["id", "shape", "items", "limits"]);
    const id = read && r.id(at, read);
    return id ? [id] : [];
  });
  const exampleSource = Object.hasOwn(fields, "exampleSource") ? readExampleSource(r, place, fields.exampleSource) : undefined;
  return exampleSource === null ? null : { exampleSource: exampleSource !== undefined, rowIds };
}

function readSealedSheet(r: FieldReader, raw: unknown, index: number): Omit<SealedSheet, "topic"> | null {
  const place = nameOf("Sheet", raw, index);
  const fields = r.object(place, raw, ["id", "firstPage", "front", "back"]);
  if (!fields) return null;
  const id = r.id(place, fields);
  const firstPage = r.count(place, fields, "firstPage");
  if (firstPage !== null && firstPage % 2 === 0) r.problem(place, "firstPage must be odd, because the front of a sheet is a right-hand page");
  const rawFront = fields.front;
  const hasSupplemental = isRecord(rawFront) && Object.hasOwn(rawFront, "supplementalFaces");
  const faces = hasSupplemental ? r.list(place, rawFront, "supplementalFaces") : [];
  faces.forEach((face, i) => {
    const at = `${place}, supplemental face ${i + 1}`;
    if (!isRecord(face)) return void r.problem(at, "this must be an object");
    if (!Object.hasOwn(face, "id")) r.problem(at, "id is missing");
    else r.id(at, face);
    readSealedSide(r, at, Object.fromEntries(Object.entries(face).filter(([key]) => key !== "id")));
  });
  const regularFront = hasSupplemental ? Object.fromEntries(Object.entries(rawFront).filter(([key]) => key !== "supplementalFaces")) : rawFront;
  const front = readSealedSide(r, `${place}, front side`, regularFront);
  const back = readSealedSide(r, `${place}, back side`, fields.back);
  const composed = id !== null && /^composed-[0-9a-f]{24}$/.test(id);
  if (front && back && (composed ? !front.exampleSource || !back.exampleSource : front.exampleSource || back.exampleSource)) {
    r.problem(place, "only composed sheets have source faces, one for each side");
  }
  r.unique("row id", [...(front?.rowIds ?? []), ...(back?.rowIds ?? [])], place);
  return id !== null && firstPage !== null && front && back ? { id, firstPage, composed } : null;
}

/**
 * The snapshot of a book that was already made and sealed, read as it was written: every field must still be one that a
 * snapshot, sheet, side or row may have (a sealed side may be `proofOnly` with a `presentationRecipeId`), and the topics and
 * sheets must still join, but no template is looked up and no print rule is run again (instruction length, fit, notes,
 * worked examples). Those rules were the publisher's when it made the book, and the book row's snapshot and input hashes
 * prove these are its bytes. Only `readSealedBook` (workbook-v2-publish/stored-book.ts) calls it, after it has checked those
 * hashes and the approval of the saved input; a bank, draft, composition, plan or build of a new book never does, and
 * reads every snapshot with `validateSnapshot`.
 */
export function readSealedSnapshot(given: unknown, shapes: ShapeLibrary = SHAPES): SealedSnapshotResult {
  if (!isRecord(given)) return { ok: false, problems: ["The snapshot must be an object."] };
  const place = "The snapshot";
  const plain = plainCopy(place, given);
  if (!plain.ok) return plain;
  const r = new FieldReader();
  const fields = r.object(place, plain.value, ["format", "id", "level", "topics", "sheets"], STORY_FIELDS);
  if (!fields) return { ok: false, problems: r.problems };
  if (fields.format !== SNAPSHOT_FORMAT) r.problem(place, `format must be ${SNAPSHOT_FORMAT}`);
  const id = r.id(place, fields);
  const level = readLevel(r, fields);
  const rawSheets = r.list(place, fields, "sheets");
  const topics = level ? r.list(place, fields, "topics").map((t, i) => readTopic(r, t, i, level.name, shapes, false)).filter((t) => t !== null) : [];
  const sheets = rawSheets.map((s, i) => readSealedSheet(r, s, i)).filter((s) => s !== null);
  r.unique("topic id", topics.map((t) => t.id));
  r.unique("sheet id", sheets.map((s) => s.id));
  r.unique("page number", sheets.map((s) => s.firstPage));
  const known = new Set(rawSheets.filter(isRecord).map((s) => s.id).filter((s) => typeof s === "string"));
  const joined = joinTopics(r, topics, sheets, known);
  if (r.problems.length > 0 || id === null || level === null) return { ok: false, problems: r.problems };
  return { ok: true, snapshot: { id, level, sheets: joined }, hash: sha256(canonicalJson(plain.value)) };
}

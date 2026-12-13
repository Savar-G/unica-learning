// A saved input in the form the native publisher writes it, for the tests of the book cover: an invented Level 5 snapshot whose
// sheets are composed faces, each side `proofOnly` with a sealed `presentationRecipeId`, and a book request with the exact
// pins of every face, its day plan and its composition hash. Every name, topic and question is invented.
import { bookForComposition, composeWorkbookFaces } from "../assemble/compose-faces";
import { validateSnapshot } from "../bank/snapshot";
import { planBook, wholeBook } from "../build/build-book";
import { bookInputHash } from "../build/book-input";
import type { PinnedQuestion } from "../build/pinned-questions";
import bookFacts from "../fixtures/book-facts.json";
import snapshotFacts from "../fixtures/snapshot-facts.json";
import { canonicalJson, sha256 } from "../hash";
import { TEMPLATES } from "../layout/templates";
import { SHAPES } from "../shapes";

const SIDES = ["front", "back"] as const;
/** The pages a day of the saved checks. */
export const NATIVE_PAGES_PER_DAY = 4;

/** The invented Level 2 facts snapshot as a Level 5 one: one topic of five sheets. */
function level5Source() {
  const source = structuredClone(snapshotFacts);
  source.id = "invented-level-5-facts-v1";
  source.level = { id: "level-5", name: "5" };
  source.topics = source.topics.map((topic) => ({ ...topic, code: "5-7" }));
  return source;
}

/** Two days: sheets 1 and 2, then sheets 3 to 5. */
function level5Request() {
  const book = structuredClone(bookFacts) as typeof bookFacts & { dayPlan?: number[] };
  book.sheets = book.sheets.map((sheet, i) => ({ ...sheet, startsDay: i === 0 || i === 2 }));
  book.dayPlan = [2, 3];
  return book;
}

/** A sealed recipe ID for a face: any 64 lower-case hex digits; these are made from the face's place. */
const recipeId = (sheetId: string, side: string) => sha256(`invented-recipe/${sheetId}/${side}`);

export interface NativeSavedInput {
  saved: { format: 1; snapshot: Record<string, unknown> & { sheets: Record<string, unknown>[] }; book: Record<string, unknown> & { sheets: Record<string, unknown>[] }; checks: ReturnType<typeof wholeBook> };
  snapshotId: string;
  snapshotHash: string;
  inputHash: string;
  pagesPerDay: number;
}

/**
 * The saved input and the hashes its book row holds. The sheets keep their pages, days and topic, and every side is
 * proof-only with its pins, as the native publisher seals it.
 */
export function nativeSavedInput(): NativeSavedInput {
  const snapshot = level5Source();
  const book = level5Request();
  const approved = planBook({ snapshot, book }, undefined, undefined, { legacyContent: true });
  if (!approved.ok) throw new Error(approved.problems.join("\n"));
  const checked = validateSnapshot(snapshot);
  if (!checked.ok) throw new Error(checked.problems.join("\n"));
  const face = (sheetId: string, side: (typeof SIDES)[number]) => ({
    sheetId, side,
    questions: approved.items.filter((item) => item.sheetId === sheetId && item.side === side)
      .map((item): PinnedQuestion => ({ rowId: item.rowId, question: item.question, answers: item.answer.parts })),
  });
  const topic = snapshot.topics[0];
  // One face moves, as a duplex proof moves a continuation: the third sheet's front prints on the second sheet's back.
  const continuation = topic.sheets[2];
  const pairs = topic.sheets.map((id) => ({ id, front: face(id, "front"), back: face(id, "back") }));
  pairs[1].back = face(continuation, "front");
  pairs[2].front = face(topic.sheets[1], "back");
  const composition = composeWorkbookFaces(snapshot, {
    sourceHash: checked.hash, requestHash: sha256(canonicalJson(book)), snapshotId: "invented-level-5-native-v1",
    topics: [{ id: topic.id, pairs, continuationSheets: [continuation] }],
  });
  if (!composition.ok) throw new Error(composition.problems.join("\n"));
  const sheets = (composition.snapshot.sheets as Record<string, Record<string, unknown>>[]).map((sheet) => ({
    ...sheet,
    ...Object.fromEntries(SIDES.map((side) => [side, { ...sheet[side], proofOnly: true, presentationRecipeId: recipeId(String(sheet.id), side) }])),
  }));
  const sealed = { ...composition.snapshot, sheets };
  const request = bookForComposition(book, composition) as NativeSavedInput["saved"]["book"];
  const final = validateSnapshot(sealed, SHAPES, TEMPLATES, { sealedProofSides: true });
  if (!final.ok) throw new Error(final.problems.join("\n"));
  return {
    saved: { format: 1, snapshot: sealed, book: request, checks: wholeBook(NATIVE_PAGES_PER_DAY) },
    snapshotId: final.snapshot.id,
    snapshotHash: final.hash,
    inputHash: bookInputHash(final.hash, request),
    pagesPerDay: NATIVE_PAGES_PER_DAY,
  };
}

/** A copy of the saved input with `change` applied to the front side of its first sheet. */
export function withFirstFront(input: NativeSavedInput["saved"], change: (front: Record<string, unknown>) => Record<string, unknown>): NativeSavedInput["saved"] {
  const copy = structuredClone(input);
  const [first, ...rest] = copy.snapshot.sheets;
  copy.snapshot.sheets = [{ ...first, front: change(first.front as Record<string, unknown>) }, ...rest];
  return copy;
}

/**
 * A saved input of the plain facts book whose first front is proof-only, with no pins: a sheet that is not composed takes
 * none, so no book can be planned from it. Its hashes are not a book row's; the plan stops first.
 */
export function proofOnlyWithoutPins(): { format: 1; snapshot: unknown; book: unknown } {
  const snapshot = structuredClone(snapshotFacts);
  const [first, ...rest] = snapshot.sheets;
  return { format: 1, snapshot: { ...snapshot, sheets: [{ ...first, front: { ...first.front, proofOnly: true } }, ...rest] }, book: structuredClone(bookFacts) };
}

/** Two invented sentences that the native publisher prints on two lines: longer than the one line of 80 characters a new book has. */
export const TWO_LINE_INSTRUCTION = "Share each invented number into equal groups. Then write what is left over in the box.";
/** A template that only the native publisher has: an example template with a reviewed fit. This code has no such template. */
export const NATIVE_ONLY_TEMPLATE = "example-book-invented-reviewed-2x4";

/**
 * The saved input of an issued book of the native publisher, in the form it seals: `nativeSavedInput` with the approval it
 * saves (its composition names the snapshot hash and the sheets in order), the first back with an instruction of two lines
 * over 80 characters, and the second front on a template that only the native publisher has. The hashes are those its book
 * row holds. Every name, ID and digest is invented.
 */
export function nativeApprovedInput(): NativeSavedInput & { saved: NativeSavedInput["saved"] & { approval: Record<string, unknown> } } {
  const native = nativeSavedInput();
  const snapshot = structuredClone(native.saved.snapshot);
  const [first, second, ...rest] = snapshot.sheets as Record<string, Record<string, unknown>>[];
  snapshot.sheets = [
    { ...first, back: { ...first.back, instruction: TWO_LINE_INSTRUCTION } },
    { ...second, front: { ...second.front, template: NATIVE_ONLY_TEMPLATE } },
    ...rest,
  ];
  const snapshotHash = sha256(canonicalJson(snapshot));
  const { book } = native.saved;
  const pins = book.sheets as { sheetId: string; pins: Record<string, unknown> }[];
  const approval = {
    id: "invented-approval", approvedBy: "invented-reviewer", digest: sha256("invented-approval-digest"),
    issue: { id: "invented-issue", authorizedBy: "invented-issuer" },
    release: { id: "invented-release", name: "invented", version: 1, contentHash: sha256("invented-content"), manifestHash: sha256("invented-manifest") },
    composition: { snapshotHash, owners: [], pairs: pins.map((s) => ({ id: s.sheetId, front: s.pins.front, back: s.pins.back })) },
  };
  return {
    saved: { ...native.saved, snapshot, approval },
    snapshotId: native.snapshotId,
    snapshotHash,
    inputHash: bookInputHash(snapshotHash, book),
    pagesPerDay: native.pagesPerDay,
  };
}

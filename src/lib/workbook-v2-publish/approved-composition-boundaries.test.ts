import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { validateSnapshot, supplementalPreviewSheet, type SnapshotSheet } from "@/lib/workbook-v2/bank/snapshot";
import { workedExample } from "@/lib/workbook-v2/layout/example";
import { canonicalJson, sha256 } from "@/lib/workbook-v2/hash";
import { divFact } from "@/lib/workbook-v2/shapes/div-fact";
import { compileApprovedComposition } from "@/lib/workbook-v2-publish/approved-composition";
import { requestProblem } from "@/lib/workbook-v2-publish/input";

const hash = (value: unknown) => sha256(canonicalJson(value));
const limits = { divisors: [2, 3, 4, 5, 6], quotient: { min: 1, max: 9 }, order: "mixed", form: "line" };
const worksheet = (id: string, template = "facts-2x10") => ({
  instruction: "Divide.", template, rows: [{ id, shape: "div.fact", items: 1, limits }],
});
const owner = {
  id: "synthetic-owner", firstPage: 1,
  front: { ...worksheet("regular-front"), supplementalFaces: [
    { id: "extra-front", ...worksheet("extra-front-row", "example-facts-2x7") },
    { id: "extra-back", ...worksheet("extra-back-row") },
  ] },
  back: worksheet("regular-back"),
};
const next = { id: "synthetic-next", firstPage: 3, front: worksheet("next-front"), back: worksheet("next-back") };
const approval = { sheetId: owner.id, revision: 1, decisionId: 1, approvedBy: "33333333-3333-4333-8333-333333333333", inputsHash: sha256("synthetic preview"), frozenSheetHash: hash(owner) };
const face = (faceId: string, rowId: string, dividend: number) => {
  const question = { dividend, divisor: 2, form: "line", parts: 1 } as const;
  return { sheetId: owner.id, faceId, questions: [{ rowId, question, answers: divFact.answer(question).parts }] };
};
const composition = { owners: [approval], pairs: [
  { id: "pair-one", front: face("front", "regular-front", 4), back: face("extra-front", "extra-front-row", 6) },
  { id: "pair-two", front: face("back", "regular-back", 8), back: face("extra-back", "extra-back-row", 10) },
] };
function input(includeNext: boolean) {
  const snapshot = {
    format: 1, id: "synthetic-source", level: { id: "level-5", name: "5" },
    topics: [{ id: "intro", code: "5-1", title: "Dividing", sheets: includeNext ? [owner.id, next.id] : [owner.id] }],
    sheets: includeNext ? [owner, next] : [owner],
  };
  const request = {
    childId: "00000000-0000-4000-8000-000000000123", requestKey: "composed-book-test", pagesPerDay: 6,
    sheets: composition.pairs.map((pair, i) => ({ sheetId: pair.id, attempt: 1, startsDay: i === 0, day: 1 })),
    snapshot,
  };
  return { snapshot, request, run: compileApprovedComposition(request, hash(snapshot), composition, [approval]) };
}
describe("composed publisher source validation", () => {
  it("keeps the shortened final day only at the end of the frozen release", () => {
    const end = input(false);
    assert(end.run.ok, JSON.stringify(end.run));
    assert.equal(requestProblem(end.run.request), null);
    const early = input(true);
    assert(!early.run.ok && /day 1/.test(early.run.problem), JSON.stringify(early.run));
  });

  it("binds the two approved face lists on a compiled pair and refuses a different frozen-face pin", () => {
    const { snapshot, request } = input(false);
    const sheets = snapshot.sheets.map(sheet => ({
      ...sheet,
      front: { ...sheet.front, setQuestions: composition.pairs[0].front.questions.map(({ rowId, question }) => ({ rowId, question })) },
      back: { ...sheet.back, setQuestions: composition.pairs[1].front.questions.map(({ rowId, question }) => ({ rowId, question })) },
    }));
    const marked = { ...snapshot, sheets };
    const accepted = { ...composition, owners: [{ ...approval, frozenSheetHash: hash(sheets[0]) }] };
    const compiled = compileApprovedComposition({ ...request, snapshot: marked }, hash(marked), accepted, accepted.owners);
    assert(compiled.ok, JSON.stringify(compiled));
    const parsed = validateSnapshot(compiled.request.snapshot);
    assert(parsed.ok);
    for (const pair of compiled.composition.pairs) {
      const sheet: SnapshotSheet = parsed.snapshot.sheets.get(pair.id)!;
      for (const side of ["front", "back"] as const) {
        assert.deepEqual(sheet[side].setQuestions, pair[side].questions.map(({ rowId, question }) => ({ rowId, question })));
      }
    }
    const changed = structuredClone(accepted);
    changed.pairs[0].front = face("front", "regular-front", 12);
    const rejected = compileApprovedComposition({ ...request, snapshot: marked }, hash(marked), changed, accepted.owners);
    assert.deepEqual(rejected, { ok: false, problem: "synthetic-owner/front pins do not match the frozen questions" });
  });

  it("keeps the generated worked example from the supplemental preview when the face moves", () => {
    const end = input(false);
    assert(end.run.ok);
    const base = validateSnapshot(end.snapshot), built = validateSnapshot(end.run.request.snapshot);
    assert(base.ok && built.ok);
    const original = base.snapshot.sheets.get(owner.id)!;
    const supplemental = supplementalPreviewSheet(original, original.supplementalFaces![0]);
    const sheet = built.snapshot.sheets.get(end.run.composition.pairs[0].id)!;
    const preview = workedExample(supplemental, "back");
    const print = workedExample(sheet, "back");
    assert(preview && print);
    assert.deepEqual(print, preview);
  });
});

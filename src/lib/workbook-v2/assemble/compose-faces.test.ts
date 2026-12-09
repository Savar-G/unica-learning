import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import type { PinnedQuestion } from "../build/pinned-questions";
import book from "../fixtures/book-facts.json";
import snapshot from "../fixtures/snapshot-facts.json";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { bookForComposition, composeWorkbookFaces } from "./compose-faces";

const sides = ["front", "back"] as const;
const approved = planBook({ snapshot, book });
if (!approved.ok) throw new Error(approved.problems.join("\n"));

const makePlan = (source: unknown = snapshot) => {
  const checked = validateSnapshot(source);
  if (!checked.ok) throw new Error(checked.problems.join("\n"));
  const topic = snapshot.topics[0];
  const sheets = topic.sheets;
  const continuation = sheets[2];
  const sourceFace = (sheetId: string, side: typeof sides[number]) => ({
    sheetId, side,
    questions: approved.items.filter((item) => item.sheetId === sheetId && item.side === side).map((item): PinnedQuestion => ({
      rowId: item.rowId, question: item.question, answers: item.answer.parts,
    })),
  });
  const pairs = sheets.map((id) => ({ id, front: sourceFace(id, "front"), back: sourceFace(id, "back") }));
  pairs[1].back = sourceFace(continuation, "front");
  pairs[2].front = sourceFace(sheets[1], "back");
  return { sourceHash: checked.hash, snapshotId: "duplex-composition", topics: [{ id: topic.id, pairs, continuationSheets: [continuation] }] };
};

describe("native workbook face composition", () => {
  it("fits a one-face shift between two continuation faces while keeping the opener and every exact key", () => {
    const original = structuredClone(snapshot);
    const plan = makePlan();
    const result = composeWorkbookFaces(original, plan);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(original).toEqual(snapshot);
    expect(result.sourceHash).toBe(plan.sourceHash);
    const sheets = result.snapshot.sheets as typeof snapshot.sheets;
    const prior = new Map(snapshot.sheets.map((sheet) => [sheet.id, sheet]));
    const made = planBook({ snapshot: result.snapshot, book: bookForComposition(book, result) });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    expect(made.pages).toHaveLength(10);
    for (const [i, pair] of result.pairs.entries()) {
      expect(pair.composedSheetId).not.toEqual(pair.id);
      expect(pair.topicId).toBe(plan.topics[0].id);
      const chosen = sheets.find((sheet) => sheet.id === pair.composedSheetId)!;
      expect(chosen.firstPage).toBe(prior.get(pair.id)!.firstPage);
      for (const [j, side] of sides.entries()) {
        const source = pair[side];
        expect(chosen[side]).toEqual(prior.get(source.sheetId)![source.side]);
        expect(made.pages[2 * i + j]).toMatchObject({
          page: chosen.firstPage + j, side, template: chosen[side].template, qr: book.sheets[i].qr[side],
        });
        const actual = made.items.filter((item) => item.sheetId === chosen.id && item.side === side);
        expect(actual.map(({ rowId, question, answer }) => ({ rowId, question, answers: answer.parts }))).toEqual(source.questions);
      }
    }
    expect(new Set(made.pages.map((page) => page.qr)).size).toBe(10);
  });

  it.skipIf(skipTypstTests())("renders the moved faces, reads back the QR and verifies all pinned answers with real Typst", async () => {
    const composed = composeWorkbookFaces(snapshot, makePlan());
    if (!composed.ok) throw new Error(composed.problems.join("\n"));
    const result = await buildBook({ snapshot: composed.snapshot, book: bookForComposition(book, composed) }, await openRenderer(testAssets()), PART_OF_BOOK);
    expect(result.status === "built" ? [] : result.problems).toEqual([]);
    if (result.status === "built") expect(result.pages.map((page) => page.model.page)).toEqual(approved.pages.map((page) => page.page));
  });

  it("refuses a reused source face, a missing source face and a stale source pin", () => {
    const plan = makePlan();
    const pairs = plan.topics[0].pairs;
    pairs[0].back = pairs[1].back;
    expect(composeWorkbookFaces(snapshot, plan)).toMatchObject({ ok: false, problems: expect.arrayContaining([
      expect.stringContaining("is used more than once"), expect.stringContaining(`source face ${pairs[0].id}/back is missing`),
    ]) });
    expect(composeWorkbookFaces(snapshot, { ...makePlan(), sourceHash: "0".repeat(64) })).toMatchObject({
      ok: false, problems: [expect.stringContaining("pins another source snapshot")],
    });
  });

  it("refuses reordered pairs and a shift that wraps the opening face", () => {
    const reorder = makePlan();
    [reorder.topics[0].pairs[0], reorder.topics[0].pairs[1]] = [reorder.topics[0].pairs[1], reorder.topics[0].pairs[0]];
    expect(composeWorkbookFaces(snapshot, reorder)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("sheet order")]) });
    const wrapped = makePlan();
    const pairs = wrapped.topics[0].pairs;
    [pairs[0].front, pairs.at(-1)!.back] = [pairs.at(-1)!.back, pairs[0].front];
    expect(composeWorkbookFaces(snapshot, wrapped)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("opening face must print first")]) });
  });

  it("refuses source faces and target IDs from another topic and leaves that topic untouched", () => {
    const extended = structuredClone(snapshot);
    const extra = { ...structuredClone(snapshot.sheets[0]), id: "another-sheet", firstPage: 131 };
    extended.sheets.push(extra);
    extended.topics.push({ ...snapshot.topics[0], id: "another-topic", code: "2-8", sheets: [extra.id] });
    const plan = makePlan(extended);
    const valid = composeWorkbookFaces(extended, plan);
    if (!valid.ok) throw new Error(valid.problems.join("\n"));
    expect((valid.snapshot.sheets as typeof snapshot.sheets).at(-1)).toEqual(extra);
    expect((valid.snapshot.topics as typeof extended.topics).at(-1)).toEqual(extended.topics.at(-1));
    plan.topics[0].pairs[0].front.sheetId = extra.id;
    expect(composeWorkbookFaces(extended, plan)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("another-sheet/front is outside the topic")]),
    });
    const wrongTarget = makePlan(extended);
    wrongTarget.topics[0].pairs[0].id = extra.id;
    expect(composeWorkbookFaces(extended, wrongTarget)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("source topic's sheet order")]),
    });
  });

  it("refuses a moved face without proof and a valid operand with incorrect entered keys", () => {
    const unpinned = makePlan();
    Reflect.deleteProperty(unpinned.topics[0].pairs[1].back, "questions");
    expect(composeWorkbookFaces(snapshot, unpinned)).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringContaining("needs its approved question pins")]) });
    const wrong = makePlan();
    wrong.topics[0].pairs[1].back.questions[0] = { ...wrong.topics[0].pairs[1].back.questions[0], answers: [{ name: "answer", kind: "whole-number", value: "0" }] };
    const result = composeWorkbookFaces(snapshot, wrong);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(planBook({ snapshot: result.snapshot, book: bookForComposition(book, result) })).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("answer parts do not match the source proof")]),
    });
  });
});

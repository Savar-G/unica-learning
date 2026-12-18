import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { buildBook, PART_OF_BOOK, planBook } from "../build/build-book";
import type { PinnedQuestion } from "../build/pinned-questions";
import { canonicalJson, sha256 } from "../hash";
import { exampleSheetInput } from "../testing/sample";
import book from "../fixtures/book-facts.json";
import { currentFactsSnapshot } from "../testing/current-facts-snapshot";
import { openRenderer } from "../render/typst";
import { skipTypstTests, testAssets } from "../testing/typst";
import { bookForComposition, composeWorkbookFaces } from "./compose-faces";

const snapshot = {
  ...currentFactsSnapshot,
  sheets: currentFactsSnapshot.sheets.map(sheet => ({
    ...sheet,
    front: { ...sheet.front, rows: sheet.front.rows.map(row => ({ ...row, id: sheet.id + "-" + row.id })) },
    back: { ...sheet.back, rows: sheet.back.rows.map(row => ({ ...row, id: sheet.id + "-" + row.id })) },
  })),
};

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
  return { sourceHash: checked.hash, requestHash: sha256(canonicalJson(book)), snapshotId: "duplex-composition", topics: [{ id: topic.id, pairs, continuationSheets: [continuation] }] };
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
        expect(chosen[side]).toEqual({
          ...prior.get(source.sheetId)![source.side], exampleSource: { sheetId: source.sheetId, side: source.side },
        });
        expect(made.pages[2 * i + j]).toMatchObject({
          page: chosen.firstPage + j, side, template: chosen[side].template, qr: book.sheets[i].qr[side],
        });
        const actual = made.items.filter((item) => item.sheetId === chosen.id && item.side === side);
        expect(actual.map(({ rowId, question, answer }) => ({ rowId, question, answers: answer.parts }))).toEqual(source.questions);
      }
    }
    expect(new Set(made.pages.map((page) => page.qr)).size).toBe(10);
  });

  it("keeps supplemental faces with their owning sheet when its regular front moves to another back", () => {
    const source = structuredClone(snapshot);
    const owner = source.sheets[2];
    const supplementalFaces = [{
      ...structuredClone(owner.front), id: "extra-practice",
      rows: owner.front.rows.map(row => ({ ...row, id: `extra-${row.id}` })),
    }];
    Object.assign(owner.front, { supplementalFaces });

    const result = composeWorkbookFaces(source, makePlan(source));
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const [moved, owning] = result.pairs.slice(1, 3);
    expect(moved.back).toMatchObject({ sheetId: owner.id, side: "front" });
    const output = result.snapshot.sheets as typeof source.sheets;
    const destination = output.find(sheet => sheet.id === moved.composedSheetId)!;
    expect(destination.back).not.toHaveProperty("supplementalFaces");
    expect(destination.front).not.toHaveProperty("supplementalFaces");
    expect(output.find(sheet => sheet.id === owning.composedSheetId)?.front)
      .toHaveProperty("supplementalFaces", supplementalFaces);
    expect(output.filter(sheet => Object.hasOwn(sheet.front, "supplementalFaces"))).toHaveLength(1);
    expect(owner.front).toHaveProperty("supplementalFaces", supplementalFaces);
    const replay = planBook({ snapshot: result.snapshot, book: bookForComposition(book, result) });
    if (!replay.ok) throw new Error(replay.problems.join("\n"));
    expect(replay.items.filter(item => item.sheetId === moved.composedSheetId && item.side === "back")
      .map(({ rowId, question, answer }) => ({ rowId, question, answers: answer.parts }))).toEqual(moved.back.questions);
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

  it("refuses an unpinned stationary face and an early continuation", () => {
    const unpinned = makePlan();
    Reflect.deleteProperty(unpinned.topics[0].pairs[0].front, "questions");
    expect(composeWorkbookFaces(snapshot, unpinned)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("needs its approved question pins")]),
    });
    const early = makePlan();
    const [first, second] = early.topics[0].pairs;
    [first.back, second.back] = [second.back, first.back];
    expect(composeWorkbookFaces(snapshot, early)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("must follow the opening face")]),
    });
  });

  it("refuses a continuation whose opening face comes after the next sheet", () => {
    const plan = makePlan();
    const pairs = plan.topics[0].pairs;
    const earlyRegular = pairs[2].front;
    const guide = pairs[1].back;
    const guideBack = pairs[2].back;
    const nextRegular = { front: pairs[3].front, back: pairs[3].back };
    pairs[1].back = earlyRegular;
    pairs[2].front = nextRegular.front;
    pairs[2].back = nextRegular.back;
    pairs[3].front = guide;
    pairs[3].back = guideBack;
    expect(composeWorkbookFaces(snapshot, plan)).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("must open before")]),
    });
  });

  it("binds pins to the exact book request and rejects pins on ordinary sheets", () => {
    const composed = composeWorkbookFaces(snapshot, makePlan());
    if (!composed.ok) throw new Error(composed.problems.join("\n"));
    for (const altered of [
      { ...book, childId: "other-child" },
      { ...book, bookId: "another-book" },
      { ...book, sheets: book.sheets.map(sheet => ({ ...sheet, attempt: sheet.attempt + 1 })) },
    ]) {
      expect(() => bookForComposition(altered, composed)).toThrow("belongs to another book request");
    }
    const remapped = bookForComposition(book, composed) as { childId: string };
    expect(planBook({ snapshot: composed.snapshot, book: { ...remapped, childId: "wrong-child" } })).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("no longer matches its approved face binding")]),
    });
    const ordinary = { ...book, sheets: book.sheets.map(sheet => ({ ...sheet, pins: { front: [], back: [] } })) };
    expect(planBook({ snapshot, book: ordinary })).toMatchObject({
      ok: false, problems: expect.arrayContaining([expect.stringContaining("only a composed sheet accepts question pins")]),
    });
  });

  it("keeps the exact worked example of the approved source face", () => {
    const input = exampleSheetInput();
    const source = input.snapshot as typeof snapshot;
    const before = planBook(input);
    if (!before.ok) throw new Error(before.problems.join("\n"));
    const sideProof = (sheetId: string, side: typeof sides[number]) => ({
      sheetId, side, questions: before.items.filter(item => item.sheetId === sheetId && item.side === side)
        .map(({ rowId, question, answer }) => ({ rowId, question, answers: answer.parts })),
    });
    const proof = composeWorkbookFaces(source, {
      sourceHash: before.snapshot.hash, requestHash: sha256(canonicalJson(input.book)), snapshotId: "composed-example",
      topics: source.topics.map(topic => ({
        id: topic.id, pairs: topic.sheets.map(id => ({ id, front: sideProof(id, "front"), back: sideProof(id, "back") })),
      })),
    });
    if (!proof.ok) throw new Error(proof.problems.join("\n"));
    const after = planBook({ snapshot: proof.snapshot, book: bookForComposition(input.book, proof) });
    if (!after.ok) throw new Error(after.problems.join("\n"));
    const example = before.pages[0].regions.find(region => region.role === "example");
    expect(example?.ink.length).toBeGreaterThan(2);
    expect(after.pages[0].regions.find(region => region.role === "example")?.ink).toEqual(example?.ink);
  });

  it("compares frozen questions against the approved physical face pins before composing", () => {
    const frozen = { ...snapshot, sheets: snapshot.sheets.map(sheet => ({ ...sheet,
      ...Object.fromEntries(sides.map(side => [side, { ...sheet[side], setQuestions: approved.items
        .filter(item => item.sheetId === sheet.id && item.side === side).map(({ rowId, question }) => ({ rowId, question })) }])),
    })) };
    const plan = makePlan(frozen);
    const result = composeWorkbookFaces(frozen, plan);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(planBook({ snapshot: result.snapshot, book: bookForComposition(book, result) })).toMatchObject({ ok: true });
    const pins = plan.topics[0].pairs[0].front.questions;
    [pins[0], pins[1]] = [pins[1], pins[0]];
    expect(composeWorkbookFaces(frozen, plan)).toMatchObject({ ok: false, problems: [
      expect.stringContaining("pins do not match the frozen questions"),
    ] });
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

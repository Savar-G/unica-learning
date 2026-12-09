import { describe, expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { planBook } from "../build/build-book";
import book from "../fixtures/book-facts.json";
import snapshot from "../fixtures/snapshot-facts.json";
import { composeWorkbookFaces } from "./compose-faces";

const makePlan = (source: unknown = snapshot) => {
  const checked = validateSnapshot(source);
  if (!checked.ok) throw new Error(checked.problems.join("\n"));
  const topic = snapshot.topics[0];
  const sheets = topic.sheets;
  return {
    sourceHash: checked.hash, snapshotId: "duplex-composition",
    topics: [{ id: topic.id, pairs: sheets.map((id, i) => ({
      id, front: { sheetId: id, side: "back" as const },
      back: { sheetId: sheets[(i + 1) % sheets.length], side: "front" as const },
    })) }],
  };
};

describe("native workbook face composition", () => {
  it("passes five composed duplex pairs through the native planner and keeps each complete source face", () => {
    const original = structuredClone(snapshot);
    const plan = makePlan();
    const result = composeWorkbookFaces(original, plan);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(original).toEqual(snapshot);
    expect(result.sourceHash).toBe(plan.sourceHash);
    expect(result.pairs).toEqual(plan.topics[0].pairs);
    expect(result.snapshot.topics).toEqual(snapshot.topics);
    const sheets = result.snapshot.sheets as typeof snapshot.sheets;
    const prior = new Map(snapshot.sheets.map((sheet) => [sheet.id, sheet]));
    for (const pair of result.pairs) {
      const chosen = sheets.find((sheet) => sheet.id === pair.id)!;
      expect(chosen.front).toEqual(prior.get(pair.front.sheetId)![pair.front.side]);
      expect(chosen.back).toEqual(prior.get(pair.back.sheetId)![pair.back.side]);
    }
    const made = planBook({ snapshot: result.snapshot, book });
    if (!made.ok) throw new Error(made.problems.join("\n"));
    expect(made.pages).toHaveLength(10);
    expect(made.pages.map(({ side, template, qr, sheetId, page }) => ({ side, template, qr, sheetId, page }))).toEqual(
      book.sheets.flatMap(({ qr, sheetId }) => (["front", "back"] as const).map((side, j) => ({
        qr: qr[side], sheetId, side, template: sheets.find((sheet) => sheet.id === sheetId)![side].template, page: sheets.find((sheet) => sheet.id === sheetId)!.firstPage + j,
      }))),
    );
    expect(new Set(made.pages.map((page) => page.qr)).size).toBe(10);
    expect(made.items.every((item) => sheets.find((sheet) => sheet.id === item.sheetId)![item.side].rows.some((row) => row.id === item.rowId))).toBe(true);
  });

  it("refuses a reused source face, a missing source face and a stale source pin", () => {
    const plan = makePlan();
    const pairs = plan.topics[0].pairs;
    pairs[0].back = pairs[1].back;
    expect(composeWorkbookFaces(snapshot, plan)).toMatchObject({ ok: false, problems: expect.arrayContaining([
      expect.stringContaining("is used more than once"), expect.stringContaining("source face add-and-take-away/front is missing"),
    ]) });
    expect(composeWorkbookFaces(snapshot, { ...makePlan(), sourceHash: "0".repeat(64) })).toMatchObject({
      ok: false, problems: [expect.stringContaining("pins another source snapshot")],
    });
  });

  it("refuses a source face from another topic and leaves that topic outside the plan", () => {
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
      ok: false, problems: expect.arrayContaining([expect.stringContaining("another-sheet/back is outside the topic")]),
    });
  });
});

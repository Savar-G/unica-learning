import { expect, it } from "vitest";
import { validateSnapshot } from "../bank/snapshot";
import { storedQuestion } from "../bank/set-questions";
import { sheetItems } from "../build/items";
import { setOrder } from "../build/set-question-check";
import rawStories from "../fixtures/snapshot-invented-topic.json";
import { bindSheet } from "../themes/sheets";
import { auditFixedProjection } from "./fixed-projection-audit";

function syntheticProjection() {
  const raw = structuredClone(rawStories);
  const local = new Set((raw.questions as { id: string; regions?: unknown }[]).filter(question => question.regions).map(question => question.id));
  for (const sheet of raw.sheets) for (const side of [sheet.front, sheet.back]) for (const row of side.rows) {
    if (row.shape !== "story" || !("questions" in row.limits) || !row.limits.questions) continue;
    row.limits.questions = row.limits.questions.filter(id => !local.has(id));
    row.items = Math.min(row.items, row.limits.questions.length);
  }
  const source = validateSnapshot(raw);
  if (!source.ok || !source.snapshot.stories) throw new Error("Expected a story fixture.");
  const region = [...source.snapshot.stories.packs.keys()][0];
  const sheets = raw.sheets.map(sheet => {
    const bound = bindSheet(source.snapshot.sheets.get(sheet.id)!, source.snapshot.stories!, { region, interest: "default" });
    const chosen = setOrder(bound, sheetItems(bound, "synthetic", 1), false);
    const stored = (side: "front" | "back") => chosen.filter(item => item.side === side).map(item => ({
      rowId: item.rowId,
      question: storedQuestion(item),
    }));
    return { ...sheet, front: { ...sheet.front, setQuestions: stored("front") }, back: { ...sheet.back, setQuestions: stored("back") } };
  });
  const fixed = validateSnapshot({ ...raw, sheets });
  if (!fixed.ok) throw new Error(fixed.problems.join("\n"));
  return { snapshot: fixed.snapshot, region };
}

it("reads back stored story slots, keys and counts with the same content on redo", () => {
  const { snapshot, region } = syntheticProjection();
  const expected = [...snapshot.sheets.values()].flatMap(sheet => (["front", "back"] as const).map((side, i) => {
    return { sheet: sheet.id, side, page: sheet.firstPage + i, count: sheet[side].rows.reduce((n, row) => n + row.items, 0) };
  }));
  const report = auditFixedProjection(snapshot, expected, region);
  expect(report.problems).toEqual([]);
  expect(report.readback).toHaveLength(expected.length);
  expect(report.readback.flatMap(side => side.questions)).toEqual(expect.arrayContaining([
    expect.objectContaining({ shape: "story", answer: expect.any(Object), keys: expect.any(Array) }),
  ]));

  const other = auditFixedProjection(snapshot, expected, "US");
  expect(other.problems).toEqual([]);
  const stored = (result: typeof report) => result.readback.flatMap(side => side.questions.map(question => question.stored));
  expect(stored(other)).toEqual(stored(report));
  expect(other.readback).not.toEqual(report.readback);

  const wrong = expected.map((side, i) => i === 0 ? { ...side, count: side.count + 1 } : side);
  expect(auditFixedProjection(snapshot, wrong, region).problems).toEqual([
    `${expected[0].sheet}/front: page or question count differs from the source inventory.`,
  ]);
});

import { printsSet, setItems, storedQuestion } from "../bank/set-questions";
import type { Snapshot } from "../bank/snapshot";
import { visibleQuestionKeys, visibleSolutionKeys } from "./content-rules";
import type { Side } from "../contract";
import { canonicalJson } from "../hash";
import { bindSheet } from "../themes/sheets";
import { DEFAULT_INTEREST } from "../themes/types";

const SIDES: readonly Side[] = ["front", "back"];

export interface FixedSideExpectation {
  sheet: string;
  side: Side;
  page: number;
  count: number;
}

interface Slot {
  sheet: string;
  side: Side;
  question?: number;
}

export function auditFixedProjection(snapshot: Snapshot, expected: readonly FixedSideExpectation[], region: string) {
  const stories = snapshot.stories;
  if (!stories?.packs.has(region)) throw new Error(`Missing story region ${region}.`);

  const problems: string[] = [];
  const expectedSides = new Map(expected.map(side => [`${side.sheet}/${side.side}`, side]));
  if (expectedSides.size !== expected.length) problems.push("The expected side inventory repeats a side.");
  const owners = new Map<string, Slot[]>();
  const claim = (keys: readonly string[], at: Slot) => {
    for (const key of new Set(keys)) {
      const slots = owners.get(key) ?? [];
      slots.push(at);
      owners.set(key, slots);
    }
  };

  const readback = [...snapshot.sheets.values()].flatMap(raw => {
    const sheet = bindSheet(raw, stories, { region, interest: DEFAULT_INTEREST });
    const first = setItems(sheet, 1);
    const redo = setItems(sheet, 2);
    return SIDES.map((side, offset) => {
      const id = `${sheet.id}/${side}`;
      const reference = expectedSides.get(id);
      expectedSides.delete(id);
      const page = sheet.firstPage + offset;
      const own = sheet[side];
      const items = first?.filter(item => item.side === side) ?? [];
      const repeated = redo?.filter(item => item.side === side) ?? [];
      if (!reference || reference.page !== page || reference.count !== items.length) {
        problems.push(`${id}: page or question count differs from the source inventory.`);
      }
      if (!own.setQuestions || !printsSet(own.setQuestions, items)) {
        problems.push(`${id}: the questions do not match the ordered set.`);
      }
      const signature = (item: (typeof items)[number]) => ({ ...item, id: undefined });
      if (canonicalJson(items.map(signature)) !== canonicalJson(repeated.map(signature))) {
        problems.push(`${id}: the redo changes the ordered questions or answers.`);
      }
      if (own.authoredExample) {
        claim(visibleSolutionKeys(own.authoredExample.equation, own.rows[0].shape.id), { sheet: sheet.id, side });
      }
      const questions = items.map(item => {
        const keys = visibleQuestionKeys(item.face, item.shape, item.question);
        claim(keys, { sheet: sheet.id, side, question: item.number });
        return { number: item.number, row: item.rowId, shape: item.shape, stored: storedQuestion(item), face: item.face, answer: item.answer, keys };
      });
      return { sheet: sheet.id, side, page, solution: own.authoredExample, questions };
    });
  });
  for (const id of expectedSides.keys()) problems.push(`${id}: missing from the projection.`);
  const duplicates = [...owners].filter(([, slots]) => slots.length > 1).map(([key, slots]) => ({ key, slots }));
  return { region, problems, readback, duplicates };
}

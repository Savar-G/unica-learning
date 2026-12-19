import type { FieldReader } from "../bank/fields";
import { isId } from "../bank/fields";
import type { SnapshotSheet } from "../bank/snapshot";
import { rowMembership } from "../checks/membership";
import type { BookItem, Side } from "../contract";
import { canonicalJson } from "../hash";

export interface PinnedQuestion {
  rowId: string;
  question: unknown;
  answers: unknown[];
}

export function readPinnedQuestions(r: FieldReader, place: string, fields: Record<string, unknown>, key: string): PinnedQuestion[] {
  return r.list(place, fields, key).flatMap((raw, i) => {
    const at = `${place}, question ${i + 1}`;
    const row = r.object(at, raw, ["rowId", "question", "answers"]);
    if (!row) return [];
    const { rowId, question } = row;
    if (!isId(rowId)) {
      r.problem(at, "give the row ID from the approved source face");
      return [];
    }
    const answers = r.list(at, row, "answers");
    return [{ rowId, question, answers }];
  });
}

export function pinnedItems(
  sheet: SnapshotSheet,
  attempt: number,
  side: Side,
  pins: readonly PinnedQuestion[],
  has = rowMembership(),
): { items: BookItem[] } | { problems: string[] } {
  const problems: string[] = [];
  const rows = new Map(sheet[side].rows.map((row) => [row.id, row]));
  const counts = new Map<string, number>();
  const location = `Sheet "${sheet.id}", ${side}`;
  const items = pins.flatMap(({ rowId, question, answers }, index): BookItem[] => {
    const number = index + 1;
    const row = rows.get(rowId);
    if (!row || has(row, question) !== true) {
      problems.push(`${location}, question ${number}: the pin is outside source row "${rowId}".`);
      return [];
    }
    const { shape } = row;
    const answer = shape.answer(question);
    if (canonicalJson(answer.parts) !== canonicalJson(answers)) {
      problems.push(`${location}, question ${number}: the answer parts do not match the source proof.`);
      return [];
    }
    counts.set(rowId, (counts.get(rowId) ?? 0) + 1);
    return [{
      id: `${sheet.id}/${attempt}/${side}/${number}`, sheetId: sheet.id, side, rowId, number,
      shape: shape.id, shapeVersion: shape.version, question, answer,
      face: shape.face(question), steps: shape.steps(question), difficulty: shape.difficulty(question),
    }];
  });
  for (const row of rows.values()) {
    if ((counts.get(row.id) ?? 0) !== row.items) {
      problems.push(`${location}: pins must fill all ${row.items} places of row "${row.id}".`);
    } else if (sheet[side].fixedPractice) {
      const runs = row.shape.orderedRuns?.(row.limits, row.items);
      const picked = items.filter(item => item.rowId === row.id).map(item => item.question);
      if (runs && !runs.some(run => canonicalJson(run) === canonicalJson(picked))) {
        problems.push(`${location}: fixed practice must use an ordered run of row "${row.id}".`);
      }
    }
  }
  return problems.length ? { problems } : { items };
}

import type { SnapshotLevel } from "../bank/snapshot-level";
import type { BookItem, Side } from "../contract";
import { expressionFace } from "../shapes/fraction";
import { printedExerciseKey } from "./content-rules";
import { fractionalStoryExpression } from "./story-exercise-key";

type Slot = readonly [sheetId: string, side: Side, number: number, kind: "story" | "equation"];

const repeatPolicies = [{
  id: "level-5",
  name: "5",
  pairs: new Map<string, readonly [Slot, Slot]>([
    ["1/8+5/6", [["l5-t06-s10", "front", 1, "story"], ["l5-t04-s08", "front", 3, "equation"]]],
    ["3/10+3/4", [["l5-t06-s10", "front", 3, "story"], ["l5-t04-s08", "front", 5, "equation"]]],
    ["3/4+5/6", [["l5-t06-s10", "back", 2, "story"], ["l5-t20-s02", "front", 3, "equation"]]],
    ["3/7+9/14", [["l5-t06-s05", "back", 7, "equation"], ["l5-t19-s02", "back", 3, "equation"]]],
    ["1/3+11/15", [["l5-t06-s01", "back", 7, "equation"], ["l5-t19-s02", "back", 4, "equation"]]],
    ["11/16+3/8", [["l5-t09-s06", "front", 2, "equation"], ["l5-t14-s10", "front", 2, "story"]]],
    ["1/8+15/16", [["l5-t09-s07", "back", 2, "equation"], ["l5-t20-s10", "front", 1, "story"]]],
  ]),
}];

function matchesSlot(item: BookItem, [sheetId, side, number, kind]: Slot, key: string): boolean {
  if (item.sheetId !== sheetId || item.side !== side || item.number !== number || item.face.kind !== kind) return false;
  if (kind === "equation") return item.shape === "frac.add" && printedExerciseKey(item.face, item.shape, item.question) === key;
  const expression = fractionalStoryExpression(item.question);
  return item.shape === "story" && expression !== undefined
    && printedExerciseKey(expressionFace(expression), item.shape, item.question) === key;
}

export function allowsSetQuestionRepeat(level: SnapshotLevel | undefined, key: string, item: BookItem,
  owners: readonly (BookItem | undefined)[]): boolean {
  if (!level || owners.length !== 1) return false;
  const policy = repeatPolicies.find(({ id, name }) => id === level.id && name === level.name);
  const pair = policy?.pairs.get(key);
  const [previous] = owners;
  if (!pair || !previous) return false;
  const [left, right] = pair;
  return (matchesSlot(item, left, key) && matchesSlot(previous, right, key)) || (matchesSlot(item, right, key) && matchesSlot(previous, left, key));
}

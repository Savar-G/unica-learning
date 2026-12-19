import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { STORY_SHAPE_ID, type StoryLimits } from "../shapes/story";
import { bindStory } from "./bind";
import { regionalizeExample, regionalizeText, regionalSpellings } from "./regional-spelling";
import type { StoryBank, StoryChoice } from "./types";

function bindSide(side: SnapshotSide, bank: StoryBank, choice: StoryChoice, seen: readonly string[], spellings: ReadonlyMap<string, string>): SnapshotSide {
  const { authoredExample, method } = side;
  const stories = side.rows.some(row => row.shape.id === STORY_SHAPE_ID);
  const hasSolutionText = spellings.size > 0 && (authoredExample || method);
  if (!stories && !hasSolutionText) return side;
  return {
    ...side,
    ...(stories && { rows: side.rows.map(row => row.shape.id === STORY_SHAPE_ID
      ? { ...row, limits: bindStory((row.limits as StoryLimits).ids, bank, choice, seen) } : row) }),
    ...(authoredExample && { authoredExample: regionalizeExample(authoredExample, spellings) }),
    ...(method && { method: regionalizeText(method, spellings) }),
  };
}

export function bindSheet(sheet: SnapshotSheet, bank: StoryBank, choice: StoryChoice & { localizeSolutions?: boolean }, seen: readonly string[] = []): SnapshotSheet {
  const spellings = choice.localizeSolutions ? regionalSpellings(bank, choice.region) : new Map<string, string>();
  const [front, back] = [bindSide(sheet.front, bank, choice, seen, spellings), bindSide(sheet.back, bank, choice, seen, spellings)];
  return front === sheet.front && back === sheet.back ? sheet : { ...sheet, front, back };
}

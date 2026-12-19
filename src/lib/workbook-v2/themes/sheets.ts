import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { STORY_SHAPE_ID, type StoryLimits } from "../shapes/story";
import { bindStory } from "./bind";
import { regionalizeExample, regionalizeText, regionalSpellings } from "./regional-spelling";
import type { StoryBank, StoryChoice } from "./types";

function bindSide(side: SnapshotSide, bank: StoryBank, choice: StoryChoice, seen: readonly string[],
  spellings: ReadonlyMap<string, string>, mathTerms: ReadonlyMap<string, string>,
): SnapshotSide {
  const { authoredExample, method } = side;
  const stories = side.rows.some(row => row.shape.id === STORY_SHAPE_ID);
  const hasSolutionText = spellings.size > 0 && (authoredExample || method);
  const instruction = regionalizeText(side.instruction, mathTerms);
  if (!stories && !hasSolutionText && instruction === side.instruction) return side;
  return {
    ...side,
    instruction,
    ...(stories && { rows: side.rows.map(row => row.shape.id === STORY_SHAPE_ID
      ? { ...row, limits: bindStory((row.limits as StoryLimits).ids, bank, choice, seen) } : row) }),
    ...(authoredExample && { authoredExample: regionalizeExample(authoredExample, spellings) }),
    ...(method && { method: regionalizeText(method, spellings) }),
  };
}

export function bindSheet(sheet: SnapshotSheet, bank: StoryBank, choice: StoryChoice & { localizeSolutions?: boolean }, seen: readonly string[] = []): SnapshotSheet {
  const mathTerms = new Map<string, string>(choice.region === "US" && sheet.topic.code.startsWith("6-")
    ? [["bracket", "parenthesis"], ["brackets", "parentheses"]] : []);
  const spellings = new Map(choice.localizeSolutions ? regionalSpellings(bank, choice.region) : []);
  for (const [source, target] of mathTerms) spellings.set(source, target);
  const front = bindSide(sheet.front, bank, choice, seen, spellings, mathTerms);
  const back = bindSide(sheet.back, bank, choice, seen, spellings, mathTerms);
  return front === sheet.front && back === sheet.back ? sheet : { ...sheet, front, back };
}

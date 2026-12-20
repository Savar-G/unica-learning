import type { SnapshotSheet, SnapshotSide } from "../bank/snapshot";
import { STORY_SHAPE_ID, storyRendering, type StoryLimits } from "../shapes/story";
import { bindStory } from "./bind";
import { DEFAULT_INTEREST, type StoryBank, type StoryChoice } from "./types";

function bindSide(side: SnapshotSide, bank: StoryBank, choice: StoryChoice, seen: readonly string[]): SnapshotSide {
  if (!side.rows.some((row) => row.shape.id === STORY_SHAPE_ID)) return side;
  const storyChoice = side.fixedQuestions ? { region: choice.region, interest: DEFAULT_INTEREST } : choice;
  const rows = side.rows.map(row => row.shape.id === STORY_SHAPE_ID
    ? { ...row, limits: bindStory((row.limits as StoryLimits).ids, bank, storyChoice, seen) } : row);
  const fixedQuestions = side.fixedQuestions?.map(pin => {
    const row = rows.find(candidate => candidate.id === pin.rowId);
    if (row?.shape.id !== STORY_SHAPE_ID) return pin;
    const question = storyRendering(pin.question, row.limits as StoryLimits);
    return question ? { ...pin, question, answers: row.shape.answer(question).parts } : pin;
  });
  return { ...side, rows, ...(fixedQuestions && { fixedQuestions }) };
}

export function bindSheet(sheet: SnapshotSheet, bank: StoryBank, choice: StoryChoice, seen: readonly string[] = []): SnapshotSheet {
  const [front, back] = [bindSide(sheet.front, bank, choice, seen), bindSide(sheet.back, bank, choice, seen)];
  return front === sheet.front && back === sheet.back ? sheet : { ...sheet, front, back };
}

import type { SnapshotSide } from "../bank/snapshot";
import { STORY_SHAPE_ID, type StoryLimits } from "../shapes/story";
import { bindStory } from "./bind";
import type { StoryBank, StoryChoice } from "./types";

type Rows = Pick<SnapshotSide, "rows">;

function bindSide<Side extends Rows>(side: Side, bank: StoryBank, choice: StoryChoice, seen: readonly string[]): Side {
  if (!side.rows.some((row) => row.shape.id === STORY_SHAPE_ID)) return side;
  return { ...side, rows: side.rows.map((row) => (row.shape.id === STORY_SHAPE_ID ? { ...row, limits: bindStory((row.limits as StoryLimits).ids, bank, choice, seen) } : row)) };
}

export function bindSheet<Sheet extends { front: Rows; back: Rows }>(sheet: Sheet, bank: StoryBank, choice: StoryChoice, seen: readonly string[] = []): Sheet {
  const [front, back] = [bindSide(sheet.front, bank, choice, seen), bindSide(sheet.back, bank, choice, seen)];
  return front === sheet.front && back === sheet.back ? sheet : { ...sheet, front, back };
}

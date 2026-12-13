import type { PageModel, Side } from "../contract";
import { exampleBox } from "./variants";

export const REQUIRED_DENSE_SOLUTION_HEIGHT = 47;

export function requiredSolutionBox(side: Side, style: NonNullable<PageModel["solutionPanel"]>) {
  const box = exampleBox(side, "fraction");
  return style === "dense-fraction" ? { ...box, h: REQUIRED_DENSE_SOLUTION_HEIGHT } : box;
}

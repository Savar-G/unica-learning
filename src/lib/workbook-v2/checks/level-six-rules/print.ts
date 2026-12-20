import type { PageModel } from "../../contract";
import { LEVEL_SIX_EQUALS_CLEARANCE } from "../../layout/worksheet-math-ink";
import type { Bounds, PrintedFace } from "./types";

const center = (bounds: Bounds) => (bounds[1] + bounds[3]) / 2;
const contains = (bounds: Bounds, x: number, y: number) =>
  x >= bounds[0] - 0.5 && x <= bounds[2] + 0.5 && y >= bounds[1] - 0.5 && y <= bounds[3] + 0.5;

export function printedAnswerGaps(model: PageModel, printed: PrintedFace) {
  const answers = model.regions.filter(region => region.role === "answer" && region.ink.some(ink => ink.kind === "outline"));
  const boxes = printed.outlines.filter(({ bounds: [x, , right, top], stroke }) => stroke > 0 &&
    answers.some(({ rect }) => Math.abs(rect.x - x) < 0.25 && Math.abs(rect.w - (right - x)) < 0.25 &&
      rect.h > 0 && top > rect.y - 40));
  const labels = printed.lines.flatMap(line => {
    const label = /^\((\d+)\)/.exec(line.text.trim());
    return label ? [{ number: Number(label[1]), x: line.bounds[0], y: center(line.bounds) }] : [];
  });
  return printed.equals.flatMap(equals => {
    if (equals.baseline > 710) return [];
    const box = boxes.filter(({ bounds }) => bounds[0] >= equals.x && contains(bounds, bounds[0], equals.baseline))
      .sort((a, b) => a.bounds[0] - b.bounds[0])[0];
    if (!box) return [];
    const [left] = box.bounds;
    if (printed.lines.some(line => line.bounds[0] > equals.advanceRight + 0.5 && line.bounds[0] < left - 0.5 &&
      equals.baseline >= line.bounds[1] && equals.baseline <= line.bounds[3] && /[\d\p{L}]/u.test(line.text))) return [];
    const label = labels.filter(row => row.x < equals.x && Math.abs(row.y - equals.baseline) < 23)
      .sort((a, b) => b.x - a.x)[0];
    const minimum = LEVEL_SIX_EQUALS_CLEARANCE;
    const gap = left - box.stroke / 2 - equals.advanceRight;
    return [{ question: label?.number, gap, minimum, centerGap: left - equals.advanceRight }];
  });
}

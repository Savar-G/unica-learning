import type { ColumnFace } from "../contract";
import { columnTrailingPlaces } from "../layout/decimal-stack-positions";
import { decimalColumn } from "./expression-shapes";
import { columnCalculation } from "./rational-expression";

const decimalStackFace = ({ expression }: { expression: string }): ColumnFace => {
  const match = columnCalculation.exec(expression);
  if (!match) throw new Error("Invalid decimal stack");
  const [, top, sign, bottom] = match;
  return { kind: "column", top, sign, bottom };
};

// Keep the saved horizontal decimal shape's faces and fingerprints. This shape presents the same exact arithmetic in a stack.
export const decimalStack = {
  ...decimalColumn,
  id: "decimal.stack",
  face: decimalStackFace,
  worstCase(limits: { expressions: string[] }) {
    const width = (expression: string) => {
      const face = decimalStackFace({ expression });
      const [topTrailing, bottomTrailing] = columnTrailingPlaces(face);
      return Math.max(face.top.length + topTrailing, 1 + face.bottom.length + bottomTrailing,
        decimalColumn.answer({ expression }).parts[0].value.length);
    };
    const expression = limits.expressions.reduce((widest, candidate) => width(candidate) > width(widest) ? candidate : widest);
    const question = { expression };
    return { question, answer: decimalColumn.answer(question) };
  },
  solveAgain(rows: readonly string[]) {
    const [top, low] = rows;
    if (rows.length !== 2 || !top || !low) return null;
    const expression = `${top} ${low[0]} ${low.slice(1)}`;
    return decimalColumn.solveAgain([`${expression}=□`]);
  },
};

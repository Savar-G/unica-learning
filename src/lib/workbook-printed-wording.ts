import type { Operation, QuestionPackage } from "./question-package";

/** A whole-number +, -, missing part, × or ÷ of two numbers: an operation code words. */
export function isWorded(op: Operation | null | undefined): op is Operation {
  if (!op || !["add", "subtract", "missing-addend", "multiply", "divide"].includes(op.kind)) return false;
  const ops = op.operands as unknown[];
  return ops.length === 2 && ops.every((x) => Number.isSafeInteger(x) && (x as number) >= 0) && !(op.kind === "divide" && ops[1] === 0)
    && !(op.kind === "subtract" && (ops[0] as number) < (ops[1] as number));
}

/** A question whose printed text code writes (round 7): a whole-number +, -, missing part, × or ÷ at U1 to U9. */
export const isCodeWorded = (p: QuestionPackage) => (p.textSource === "code" || (p.textSource !== "human" && p.textSource !== "ai" && p.level <= 9 && isWorded(p.operation)));
